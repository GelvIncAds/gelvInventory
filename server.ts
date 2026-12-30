import "dotenv/config";
import express from "express";
import path from "path";
import fs from "fs";
import { createServer as createViteServer } from "vite";
import { INITIAL_INVENTORY } from "./src/data/initialInventory";
import { INITIAL_EMPLOYEES } from "./src/data/initialEmployees";
import { AdItem, StockAuditLog, Inquiry, InventoryStats, BranchRequest, EmployeeAccount, TemporaryAdminClearance, PrintQueueRequest, PrintQueueStatus, PrintQueueSheetConfig, TeamChatMessage, ChatSenderProfile } from "./src/types";
import { computeItemStatusFromStock, getCriticalStockThreshold, getItemStockCondition, getLowStockThreshold, getStockConditionEnum } from "./src/utils/stockThresholds";
import { createNotebookRouter } from "./server/notebookRoutes";
import { hasStockLeftHq, isApprovedRequestStatus } from "./src/utils/materialStockReport";

const DATA_DIR = path.join(process.cwd(), ".data");
const INVENTORY_FILE = path.join(DATA_DIR, "inventory.json");
const LOGS_FILE = path.join(DATA_DIR, "audit_logs.json");
const INQUIRIES_FILE = path.join(DATA_DIR, "inquiries.json");
const BRANCH_REQUESTS_FILE = path.join(DATA_DIR, "branch_requests.json");
const PRINT_QUEUE_FILE = path.join(DATA_DIR, "print_queue.json");
const PRINT_QUEUE_SHEET_FILE = path.join(DATA_DIR, "print_queue_sheet.json");
const EMPLOYEES_FILE = path.join(DATA_DIR, "employees.json");
const TEAM_CHAT_FILE = path.join(DATA_DIR, "team_chat.json");
const TEAM_CHAT_HIDDEN_FILE = path.join(DATA_DIR, "team_chat_hidden.json");
const PROVISIONED_USERS_DIR = path.join(DATA_DIR, "provisioned_users");

// Ensure data directory and provisioned users directory exist
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(PROVISIONED_USERS_DIR)) {
  fs.mkdirSync(PROVISIONED_USERS_DIR, { recursive: true });
}

// In-Memory Database initialized from file cache or initial seed
let inventoryDb: AdItem[] = [];
let auditLogs: StockAuditLog[] = [];
let inquiriesDb: Inquiry[] = [];
let branchRequestsDb: BranchRequest[] = [];
let printQueueDb: PrintQueueRequest[] = [];
let printQueueSheetConfig: PrintQueueSheetConfig | null = null;
let employeesDb: EmployeeAccount[] = [];
let teamChatDb: TeamChatMessage[] = [];
let teamChatHiddenByEmail: Record<string, string[]> = {};
const CHAT_EDIT_WINDOW_MS = 10 * 60 * 1000;

const VALID_CATEGORIES = ['Tarpaulin', 'Panaflex', 'Stickers', 'Photopapers', 'Paperstocks', 'Inks', 'Films', 'Tape', 'Miscellaneous'];

const ADMIN_DB_ROLES = new Set([
  "Admin",
  "Admin Assistant",
  "Admin Executive",
  "Operations Manager",
  "CEO",
]);

function isProbationaryRole(role?: string | null): boolean {
  if (!role || typeof role !== "string") return false;
  return role.trim().toLowerCase().includes("probationary");
}

function hasAdminDbAccess(role?: string | null): boolean {
  if (!role || typeof role !== "string") return false;
  if (isProbationaryRole(role)) return false;
  const trimmed = role.trim();
  if (!trimmed) return false;
  if (ADMIN_DB_ROLES.has(trimmed)) return true;
  const lower = trimmed.toLowerCase();
  if (lower.includes("branch manager")) return false;
  return (
    lower.includes("ceo") ||
    lower.includes("chief executive") ||
    lower.includes("operations manager") ||
    lower.includes("ops manager") ||
    lower.includes("general manager") ||
    lower.includes("admin")
  );
}

function hasActiveTempClearance(clearance?: TemporaryAdminClearance | null): boolean {
  if (!clearance || !clearance.active || clearance.revokedAt) return false;
  const expiresMs = new Date(clearance.expiresAt).getTime();
  return Number.isFinite(expiresMs) && expiresMs > Date.now();
}

function hasEmployeeAdminAccess(emp?: EmployeeAccount | null): boolean {
  if (!emp) return false;
  if (isProbationaryRole(emp.role)) return false;
  return hasAdminDbAccess(emp.role) || hasActiveTempClearance(emp.temporaryAdminClearance);
}

function getProvisionedFilename(user: Partial<EmployeeAccount>): string {
  const sanitizedEmail = (user.email || "user").replace(/[^a-zA-Z0-9_-]/g, "_").toLowerCase();
  return `${user.id || "EMP-USER"}_${sanitizedEmail}.json`;
}

function removeUserProvisioningJson(user: Partial<EmployeeAccount>) {
  try {
    if (!fs.existsSync(PROVISIONED_USERS_DIR)) return;
    const expectedFilename = getProvisionedFilename(user);
    const expectedPath = path.join(PROVISIONED_USERS_DIR, expectedFilename);
    if (fs.existsSync(expectedPath)) {
      fs.unlinkSync(expectedPath);
      console.log(`[Provisioning] Removed provisioning JSON file: ${expectedFilename}`);
    }
    const files = fs.readdirSync(PROVISIONED_USERS_DIR).filter((f) => f.endsWith(".json"));
    const targetEmail = (user.email || "").trim().toLowerCase();
    for (const file of files) {
      if ((user.id && file.startsWith(`${user.id}_`)) || (targetEmail && file === expectedFilename)) {
        const filePath = path.join(PROVISIONED_USERS_DIR, file);
        if (fs.existsSync(filePath)) {
          fs.unlinkSync(filePath);
          console.log(`[Provisioning] Removed stale provisioning JSON file: ${file}`);
        }
      }
    }
  } catch (err) {
    console.error("Error removing user provisioning JSON file:", err);
  }
}

function pruneOrphanProvisioningJsonFiles() {
  try {
    if (!fs.existsSync(PROVISIONED_USERS_DIR)) return;
    const expectedFiles = new Set(employeesDb.map((emp) => getProvisionedFilename(emp)));
    const existingFiles = fs.readdirSync(PROVISIONED_USERS_DIR).filter((f) => f.endsWith(".json"));
    for (const file of existingFiles) {
      if (!expectedFiles.has(file)) {
        fs.unlinkSync(path.join(PROVISIONED_USERS_DIR, file));
        console.log(`[Provisioning] Pruned orphaned provisioning JSON file: ${file}`);
      }
    }
  } catch (err) {
    console.error("Error pruning orphaned provisioning JSON files:", err);
  }
}

// Helper to write individual JSON file for every provisioned employee/user
function saveUserProvisioningJson(user: EmployeeAccount, provisionedBy = "HQ Administrator"): { filename: string; filePath: string; payload: any } {
  try {
    if (!fs.existsSync(PROVISIONED_USERS_DIR)) {
      fs.mkdirSync(PROVISIONED_USERS_DIR, { recursive: true });
    }

    const filename = getProvisionedFilename(user);
    const filePath = path.join(PROVISIONED_USERS_DIR, filename);

    const payload = {
      provisionId: `PROV-${Date.now().toString().slice(-6)}`,
      employeeId: user.id,
      uid: user.uid,
      name: user.name,
      email: user.email,
      branchName: user.branchName,
      branchCode: user.branchCode,
      role: user.role,
      adminDbAccess: hasEmployeeAdminAccess(user),
      temporaryAdminClearance: user.temporaryAdminClearance || null,
      department: user.department || "Operations",
      phone: user.phone || "",
      status: user.status || "Active",
      authProvider: user.authProvider || "password",
      tempPassword: user.tempPassword || "",
      recoveryNote: user.recoveryNote || "",
      createdAt: user.createdAt || new Date().toISOString(),
      provisionedAt: new Date().toISOString(),
      provisionedBy: provisionedBy,
      lastLogin: user.lastLogin || null,
      lastPasswordReset: user.lastPasswordReset || null,
      resetRecoveryToken: user.resetRecoveryToken || null,
      fileName: filename,
      metadata: {
        organization: "GELV INC Advertising",
        system: "Enterprise Employee Provisioning Engine",
        version: "2026.1",
        exportTimestamp: new Date().toISOString()
      }
    };

    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), "utf-8");
    console.log(`[Provisioning] Saved user provisioning JSON file: ${filename}`);
    return { filename, filePath, payload };
  } catch (err) {
    console.error("Error creating user provisioning JSON file:", err);
    return { filename: "", filePath: "", payload: null };
  }
}

function loadData() {
  try {
    if (fs.existsSync(INVENTORY_FILE)) {
      const data = fs.readFileSync(INVENTORY_FILE, "utf-8");
      const loaded: AdItem[] = JSON.parse(data);
      const isLegacy = loaded.some(item => !VALID_CATEGORIES.includes(item.category as string));
      if (isLegacy) {
        inventoryDb = [...INITIAL_INVENTORY];
        saveData();
      } else {
        inventoryDb = Array.isArray(loaded) ? loaded : [];
      }
    } else {
      inventoryDb = [...INITIAL_INVENTORY];
      saveData();
    }

    if (fs.existsSync(LOGS_FILE)) {
      const logsData = fs.readFileSync(LOGS_FILE, "utf-8");
      auditLogs = JSON.parse(logsData);
    }

    if (fs.existsSync(INQUIRIES_FILE)) {
      const inqData = fs.readFileSync(INQUIRIES_FILE, "utf-8");
      inquiriesDb = JSON.parse(inqData);
    }

    if (fs.existsSync(BRANCH_REQUESTS_FILE)) {
      const branchData = fs.readFileSync(BRANCH_REQUESTS_FILE, "utf-8");
      const loadedBranchReqs = JSON.parse(branchData);
      if (Array.isArray(loadedBranchReqs) && loadedBranchReqs.length > 0) {
        branchRequestsDb = loadedBranchReqs;
      } else {
        branchRequestsDb = getSeedBranchRequests();
        saveData();
      }
    } else {
      branchRequestsDb = getSeedBranchRequests();
      saveData();
    }

    if (fs.existsSync(PRINT_QUEUE_FILE)) {
      const pqData = fs.readFileSync(PRINT_QUEUE_FILE, "utf-8");
      const loadedPq = JSON.parse(pqData);
      printQueueDb = Array.isArray(loadedPq) ? loadedPq : [];
    } else {
      printQueueDb = [];
      saveData();
    }

    if (fs.existsSync(PRINT_QUEUE_SHEET_FILE)) {
      try {
        const sheetRaw = fs.readFileSync(PRINT_QUEUE_SHEET_FILE, "utf-8");
        const loadedSheet = JSON.parse(sheetRaw);
        printQueueSheetConfig =
          loadedSheet && loadedSheet.spreadsheetId && loadedSheet.spreadsheetUrl
            ? loadedSheet
            : null;
      } catch {
        printQueueSheetConfig = null;
      }
    } else {
      printQueueSheetConfig = null;
    }

    if (fs.existsSync(TEAM_CHAT_FILE)) {
      try {
        const chatRaw = fs.readFileSync(TEAM_CHAT_FILE, "utf-8");
        const loadedChat = JSON.parse(chatRaw);
        teamChatDb = Array.isArray(loadedChat) ? loadedChat.slice(-600) : [];
      } catch {
        teamChatDb = [];
      }
    } else {
      teamChatDb = [];
    }

    if (fs.existsSync(TEAM_CHAT_HIDDEN_FILE)) {
      try {
        const hiddenRaw = fs.readFileSync(TEAM_CHAT_HIDDEN_FILE, "utf-8");
        const loadedHidden = JSON.parse(hiddenRaw);
        teamChatHiddenByEmail =
          loadedHidden && typeof loadedHidden === "object" && !Array.isArray(loadedHidden)
            ? loadedHidden
            : {};
      } catch {
        teamChatHiddenByEmail = {};
      }
    } else {
      teamChatHiddenByEmail = {};
    }

    if (fs.existsSync(EMPLOYEES_FILE)) {
      const empData = fs.readFileSync(EMPLOYEES_FILE, "utf-8");
      const loadedEmployees = JSON.parse(empData);
      if (Array.isArray(loadedEmployees) && loadedEmployees.length > 0) {
        employeesDb = loadedEmployees;
      } else {
        employeesDb = [...INITIAL_EMPLOYEES];
        saveData();
      }
    } else {
      employeesDb = [...INITIAL_EMPLOYEES];
      saveData();
    }

    // Keep only accounts connected to a @gmail.com address
    const beforeEmpCount = employeesDb.length;
    employeesDb = employeesDb.filter((emp) =>
      String(emp.email || "").trim().toLowerCase().endsWith("@gmail.com")
    );
    if (employeesDb.length !== beforeEmpCount) {
      saveData();
    }

    // Ensure all employees carry accurate adminDbAccess flag, enforce jade.gelv8@gmail.com as Admin Assistant, and write JSON files
    let employeesChanged = false;
    employeesDb = employeesDb.map((emp) => {
      const isJade = emp.email?.trim().toLowerCase() === "jade.gelv8@gmail.com";
      const normalizedRole =
        isJade && (!emp.role || !hasAdminDbAccess(emp.role) || emp.role.trim() === "Admin")
          ? "Admin Assistant"
          : emp.role;
      const updatedEmp: EmployeeAccount = {
        ...emp,
        role: normalizedRole,
        branchName: isJade ? (emp.branchName && emp.branchName !== "Great Print & Sign" ? emp.branchName : "GELV INC Advertising") : emp.branchName,
        branchCode: isJade ? (emp.branchCode && emp.branchCode !== "GPS-02" ? emp.branchCode : "GELV-01") : emp.branchCode,
      };
      const computedAccess = hasEmployeeAdminAccess(updatedEmp);
      if (emp.adminDbAccess !== computedAccess || emp.role !== normalizedRole) {
        employeesChanged = true;
      }
      return {
        ...updatedEmp,
        adminDbAccess: computedAccess,
      };
    });
    if (employeesChanged) {
      saveData();
    }
    employeesDb.forEach((emp) => {
      saveUserProvisioningJson(emp, "System Bootstrapping & Directory Initialization");
    });
    pruneOrphanProvisioningJsonFiles();
  } catch (err) {
    console.error("Error loading stored database, reverting to seed:", err);
    inventoryDb = [...INITIAL_INVENTORY];
    branchRequestsDb = getSeedBranchRequests();
    employeesDb = [...INITIAL_EMPLOYEES];
    employeesDb.forEach((emp) => {
      saveUserProvisioningJson(emp, "System Bootstrapping Seed");
    });
  }
}

function getSeedBranchRequests(): BranchRequest[] {
  return [];
}

const inventorySseClients = new Set<express.Response>();
let inventoryRevision = Date.now();

function broadcastInventoryUpdate(action: string, itemId?: string) {
  inventoryRevision = Date.now();
  if (inventorySseClients.size === 0) return;
  const payload = JSON.stringify({
    type: "inventory_updated",
    action,
    itemId: itemId || null,
    revision: inventoryRevision,
    updatedAt: new Date(inventoryRevision).toISOString(),
  });
  for (const client of inventorySseClients) {
    try {
      client.write(`event: inventory_updated\ndata: ${payload}\n\n`);
    } catch {
      inventorySseClients.delete(client);
    }
  }
}

const printQueueSseClients = new Set<express.Response>();
let printQueueRevision = Date.now();

function broadcastPrintQueueUpdate(action: string, requestId?: string) {
  printQueueRevision = Date.now();
  if (printQueueSseClients.size === 0) return;
  const payload = JSON.stringify({
    type: "print_queue_updated",
    action,
    requestId: requestId || null,
    revision: printQueueRevision,
    updatedAt: new Date(printQueueRevision).toISOString(),
  });
  for (const client of printQueueSseClients) {
    try {
      client.write(`event: print_queue_updated\ndata: ${payload}\n\n`);
    } catch {
      printQueueSseClients.delete(client);
    }
  }
}

const GENERAL_CHAT_ID = "general";
const MAX_GENERAL_CHAT_MESSAGES = 200;
const MAX_DIRECT_CHAT_MESSAGES = 400;

function getDmConversationIdServer(emailA: string, emailB: string): string {
  const normA = emailA.trim().toLowerCase().replace(/[^a-z0-9._@-]/g, "_");
  const normB = emailB.trim().toLowerCase().replace(/[^a-z0-9._@-]/g, "_");
  const [first, second] = [normA, normB].sort();
  return `dm__${first}__${second}`.slice(0, 180);
}

function isMessageVisibleToEmail(msg: TeamChatMessage, callerEmail: string): boolean {
  if (!msg.isDirect) return true;
  if (!callerEmail) return false;
  const norm = callerEmail.trim().toLowerCase();
  if (Array.isArray(msg.participants)) {
    return msg.participants.some((p) => String(p).toLowerCase() === norm);
  }
  return (
    (msg.senderEmail || "").toLowerCase() === norm ||
    (msg.recipientEmail || "").toLowerCase() === norm
  );
}

function pruneTeamChatDb(list: TeamChatMessage[]): TeamChatMessage[] {
  const general = list.filter((m) => !m.isDirect).slice(-MAX_GENERAL_CHAT_MESSAGES);
  const direct = list.filter((m) => Boolean(m.isDirect)).slice(-MAX_DIRECT_CHAT_MESSAGES);
  return [...general, ...direct].sort((a, b) => {
    const msA = typeof a.createdAtMs === "number" ? a.createdAtMs : Date.parse(a.createdAt || "") || 0;
    const msB = typeof b.createdAtMs === "number" ? b.createdAtMs : Date.parse(b.createdAt || "") || 0;
    return msA - msB;
  });
}

// Maps each SSE response to its lowercased viewer email ("" for signed-out guests)
const teamChatSseClients = new Map<express.Response, string>();
let teamChatRevision = Date.now();

function buildChatProfilesMap(): Record<string, ChatSenderProfile> {
  const profiles: Record<string, ChatSenderProfile> = {};
  for (const emp of employeesDb) {
    if (!emp?.email) continue;
    const key = emp.email.trim().toLowerCase();
    profiles[key] = {
      email: key,
      name: emp.name,
      ...(emp.nickname ? { nickname: emp.nickname } : {}),
      ...(emp.picture ? { picture: emp.picture } : {}),
      branchName: emp.branchName,
      branchCode: emp.branchCode,
      role: emp.role,
      updatedAt: emp.lastLogin || emp.createdAt,
    };
  }
  return profiles;
}

function broadcastTeamChatMessage(message: TeamChatMessage) {
  teamChatRevision = Date.now();
  if (teamChatSseClients.size === 0) return;
  const payload = JSON.stringify({
    type: "chat_message",
    message,
    revision: teamChatRevision,
  });
  for (const [client, clientEmail] of teamChatSseClients.entries()) {
    if (!isMessageVisibleToEmail(message, clientEmail)) continue;
    try {
      client.write(`event: chat_message\ndata: ${payload}\n\n`);
    } catch {
      teamChatSseClients.delete(client);
    }
  }
}

function broadcastTeamChatMessageUpdated(message: TeamChatMessage) {
  teamChatRevision = Date.now();
  if (teamChatSseClients.size === 0) return;
  const payload = JSON.stringify({
    type: "chat_message_updated",
    message,
    revision: teamChatRevision,
  });
  for (const [client, clientEmail] of teamChatSseClients.entries()) {
    if (!isMessageVisibleToEmail(message, clientEmail)) continue;
    try {
      client.write(`event: chat_message_updated\ndata: ${payload}\n\n`);
    } catch {
      teamChatSseClients.delete(client);
    }
  }
}

function broadcastTeamChatProfile(profile: ChatSenderProfile) {
  teamChatRevision = Date.now();
  if (teamChatSseClients.size === 0) return;
  const payload = JSON.stringify({
    type: "chat_profile_updated",
    profile,
    revision: teamChatRevision,
  });
  for (const client of teamChatSseClients.keys()) {
    try {
      client.write(`event: chat_profile_updated\ndata: ${payload}\n\n`);
    } catch {
      teamChatSseClients.delete(client);
    }
  }
}

function isGelvMainBranchServer(branchCode?: string | null, branchName?: string | null): boolean {
  const code = (branchCode || "").trim().toUpperCase();
  const name = (branchName || "").trim().toLowerCase();
  return code === "GELV-01" || name.includes("gelv inc");
}

function resolvePrintQueueCaller(req: express.Request): {
  email: string;
  name: string;
  branchCode: string;
  branchName: string;
  role: string;
  isGelv: boolean;
  isAuthenticatedCaller: boolean;
} {
  const headerEmail = ((req.headers["x-user-email"] as string | undefined) || (req.body?.requesterEmail as string | undefined) || "").trim().toLowerCase();
  const headerName = ((req.headers["x-user-name"] as string | undefined) || (req.body?.requesterName as string | undefined) || "").trim();
  const headerBranchCode = ((req.headers["x-user-branch-code"] as string | undefined) || (req.body?.branchCode as string | undefined) || "").trim();
  const headerBranchName = ((req.headers["x-user-branch-name"] as string | undefined) || (req.body?.branchName as string | undefined) || "").trim();
  const headerRole = ((req.headers["x-user-role"] as string | undefined) || (req.body?.requesterRole as string | undefined) || "").trim();
  const isAdminSession = (req.headers["x-admin-session"] as string | undefined)?.trim() === "true";

  const matchedEmp = headerEmail
    ? employeesDb.find((e) => e.email.toLowerCase() === headerEmail)
    : undefined;

  if (matchedEmp) {
    return {
      email: matchedEmp.email,
      name: matchedEmp.name || headerName || matchedEmp.email,
      branchCode: matchedEmp.branchCode || headerBranchCode,
      branchName: matchedEmp.branchName || headerBranchName,
      role: matchedEmp.role || headerRole || "Employee",
      isGelv: isGelvMainBranchServer(matchedEmp.branchCode, matchedEmp.branchName),
      isAuthenticatedCaller: true,
    };
  }

  if (headerEmail || headerBranchCode || headerBranchName) {
    return {
      email: headerEmail,
      name: headerName || headerEmail || "Employee",
      branchCode: headerBranchCode,
      branchName: headerBranchName,
      role: headerRole || "Employee",
      isGelv: isGelvMainBranchServer(headerBranchCode, headerBranchName),
      isAuthenticatedCaller: Boolean(headerEmail),
    };
  }

  if (isAdminSession) {
    return {
      email: "jade.gelv8@gmail.com",
      name: "HQ Admin",
      branchCode: "GELV-01",
      branchName: "GELV INC Advertising",
      role: "Admin",
      isGelv: true,
      isAuthenticatedCaller: true,
    };
  }

  return {
    email: "",
    name: "",
    branchCode: "",
    branchName: "",
    role: "",
    isGelv: false,
    isAuthenticatedCaller: false,
  };
}

function saveData() {
  try {
    fs.writeFileSync(INVENTORY_FILE, JSON.stringify(inventoryDb, null, 2), "utf-8");
    fs.writeFileSync(LOGS_FILE, JSON.stringify(auditLogs, null, 2), "utf-8");
    fs.writeFileSync(INQUIRIES_FILE, JSON.stringify(inquiriesDb, null, 2), "utf-8");
    fs.writeFileSync(BRANCH_REQUESTS_FILE, JSON.stringify(branchRequestsDb, null, 2), "utf-8");
    fs.writeFileSync(PRINT_QUEUE_FILE, JSON.stringify(printQueueDb, null, 2), "utf-8");
    if (printQueueSheetConfig) {
      fs.writeFileSync(PRINT_QUEUE_SHEET_FILE, JSON.stringify(printQueueSheetConfig, null, 2), "utf-8");
    } else if (fs.existsSync(PRINT_QUEUE_SHEET_FILE)) {
      fs.unlinkSync(PRINT_QUEUE_SHEET_FILE);
    }
    fs.writeFileSync(EMPLOYEES_FILE, JSON.stringify(employeesDb, null, 2), "utf-8");
    fs.writeFileSync(TEAM_CHAT_FILE, JSON.stringify(pruneTeamChatDb(teamChatDb), null, 2), "utf-8");
    fs.writeFileSync(TEAM_CHAT_HIDDEN_FILE, JSON.stringify(teamChatHiddenByEmail, null, 2), "utf-8");
  } catch (err) {
    console.error("Error saving inventory database:", err);
  }
}

function normalizeSku(sku?: string | null): string {
  return typeof sku === "string" ? sku.trim().toUpperCase() : "";
}

function findItemByNormalizedSku(
  items: AdItem[],
  sku?: string | null,
  excludeId?: string
): AdItem | undefined {
  const norm = normalizeSku(sku);
  if (!norm) return undefined;
  return items.find((item) => item.id !== excludeId && normalizeSku(item.sku) === norm);
}

/**
 * Keeps the earliest entry for each non-empty normalized SKU and removes newer duplicates.
 * New items are unshifted to index 0, so ties keep the item with the larger original index.
 */
function purgeDuplicateSkuEntries(items: AdItem[]): { cleaned: AdItem[]; removed: AdItem[] } {
  const indexed = items.map((item, idx) => {
    const parsedTime = item.lastUpdated ? new Date(item.lastUpdated).getTime() : NaN;
    return { item, idx, time: Number.isFinite(parsedTime) ? parsedTime : 0 };
  });

  // Sort oldest-first so existing entries are kept and newer entries are purged
  indexed.sort((a, b) => {
    if (a.time !== b.time) return a.time - b.time;
    return b.idx - a.idx;
  });

  const seenSkus = new Set<string>();
  const keptIds = new Set<string>();
  const removed: AdItem[] = [];

  for (const entry of indexed) {
    const norm = normalizeSku(entry.item.sku);
    if (norm) {
      if (seenSkus.has(norm)) {
        removed.push(entry.item);
        continue;
      }
      seenSkus.add(norm);
    }
    keptIds.add(entry.item.id);
  }

  return {
    cleaned: items.filter((item) => keptIds.has(item.id)),
    removed,
  };
}

loadData();

// Startup quirk: purge any newer duplicate-SKU entries already present on disk
const startupDedup = purgeDuplicateSkuEntries(inventoryDb);
if (startupDedup.removed.length > 0) {
  inventoryDb = startupDedup.cleaned;
  const nowIso = new Date().toISOString();
  startupDedup.removed.forEach((dup, idx) => {
    auditLogs.unshift({
      id: `log-dedup-sku-${Date.now()}-${idx}`,
      itemId: dup.id,
      itemTitle: `${dup.title} (Auto-Deleted Duplicate SKU)`,
      previousStock: dup.stock,
      newStock: 0,
      updatedBy: "System Duplicate-SKU Guard",
      timestamp: nowIso,
      reason: `Auto-deleted newer entry because SKU '${normalizeSku(dup.sku)}' already exists`,
    });
  });
  saveData();
}

async function startServer() {
  const app = express();
  const PORT = 3000;

  app.use(express.json({ limit: "2mb" }));

  const authorizeAdminSubStrainCaller = (req: express.Request): {
    authorized: boolean;
    error?: string;
    context?: Record<string, any>;
  } => {
    const callerEmail = (req.headers["x-user-email"] as string | undefined)?.trim().toLowerCase();
    const callerRole = (req.headers["x-user-role"] as string | undefined)?.trim();
    const callerAdminSession = (req.headers["x-admin-session"] as string | undefined)?.trim() === "true";

    const SERVER_ADMIN_EMAILS = new Set([
      "jade.gelv8@gmail.com",
    ]);

    if (callerEmail) {
      const emp = employeesDb.find((e) => e.email.toLowerCase() === callerEmail);
      const isKnownAdminEmail = SERVER_ADMIN_EMAILS.has(callerEmail);
      let effectiveRole = emp ? emp.role : callerRole;
      if (isKnownAdminEmail && (!effectiveRole || !hasAdminDbAccess(effectiveRole))) {
        effectiveRole = callerEmail === "jade.gelv8@gmail.com" ? "Admin Assistant" : "Admin";
      }
      const tempActive = emp && !isProbationaryRole(effectiveRole) ? hasActiveTempClearance(emp.temporaryAdminClearance) : false;
      const authorized = Boolean(!isProbationaryRole(effectiveRole) && ((effectiveRole && hasAdminDbAccess(effectiveRole)) || tempActive || isKnownAdminEmail));
      if (!authorized) {
        return {
          authorized: false,
          error: `Access denied: Role '${effectiveRole || "Standard User"}' has branch-only access and does not have Admin Sub-Strain clearance. Required: Admin Assistant/Executive, Operations Manager, CEO, or active Temporary Trainee Clearance.`,
        };
      }
      return {
        authorized: true,
        context: {
          subStrainActive: true,
          email: callerEmail,
          role: effectiveRole || "Admin Assistant",
          isTemporary: tempActive && !hasAdminDbAccess(effectiveRole),
          temporaryAdminClearance: tempActive ? emp?.temporaryAdminClearance : null,
          branchCode: emp?.branchCode || (req.headers["x-user-branch-code"] as string | undefined) || "GELV-01",
        },
      };
    }

    if (callerRole) {
      if (!hasAdminDbAccess(callerRole)) {
        return {
          authorized: false,
          error: `Access denied: Role '${callerRole}' does not have Admin Sub-Strain clearance.`,
        };
      }
      return {
        authorized: true,
        context: {
          subStrainActive: true,
          role: callerRole,
          isTemporary: false,
        },
      };
    }

    if (callerAdminSession) {
      return {
        authorized: true,
        context: {
          subStrainActive: true,
          role: "HQ Admin Passcode Session",
          isTemporary: false,
        },
      };
    }

    return {
      authorized: false,
      error: "Admin Sub-Strain access denied: Valid Admin, Operations Manager, CEO role or HQ Admin clearance required.",
    };
  };

  // Admin Sub-Strain access guard for /api/admin/* endpoints
  app.use("/api/admin", (req, res, next) => {
    const publicAuthPaths = [
      "/employees/verify-login",
      "/employees/sync-user",
    ];
    if (publicAuthPaths.includes(req.path) || req.path.startsWith("/provisioned-users/by-id/")) {
      return next();
    }

    const authResult = authorizeAdminSubStrainCaller(req);
    if (!authResult.authorized) {
      return res.status(403).json({
        success: false,
        error: authResult.error,
      });
    }

    (req as any).adminSubStrain = authResult.context;
    return next();
  });

  // GET /api/admin/substrain/status - Verify and return Admin Sub-Strain clearance metadata
  app.get("/api/admin/substrain/status", (req, res) => {
    const ctx = (req as any).adminSubStrain || { subStrainActive: true, role: "HQ Admin", isTemporary: false };
    const roleLower = String(ctx.role || "").toLowerCase();
    const clearanceRank = ctx.isTemporary
      ? 2
      : roleLower.includes("ceo")
      ? 5
      : roleLower.includes("operations manager") || roleLower.includes("ops manager") || roleLower.includes("general manager")
      ? 4
      : 2;

    res.json({
      success: true,
      subStrainActive: true,
      role: ctx.role,
      isTemporary: Boolean(ctx.isTemporary),
      temporaryAdminClearance: ctx.temporaryAdminClearance || null,
      tierLabel: ctx.isTemporary
        ? "Trainee Admin (Temporary)"
        : clearanceRank >= 5
        ? "Executive Tier"
        : clearanceRank >= 4
        ? "Senior Management Tier"
        : "Admin Tier",
      clearanceRank,
      permissions: {
        viewAllRequisitions: true,
        manageEmployees: true,
        manageInventory: true,
        resetDatabase: !ctx.isTemporary,
        recoverAccounts: true,
      },
    });
  });

  // === API ROUTES ===

  // GET /api/auth/employee-role - Resolve authoritative role & Admin DB access from Employee Directory
  app.get("/api/auth/employee-role", (req, res) => {
    const email = (req.query.email as string | undefined)?.trim().toLowerCase();
    if (!email) {
      return res.status(400).json({ success: false, error: "Email query parameter required" });
    }
    const emp = employeesDb.find((e) => e.email.toLowerCase() === email);
    if (!emp) {
      return res.json({ success: true, found: false, data: null });
    }
    const activeTemp = hasActiveTempClearance(emp.temporaryAdminClearance)
      ? emp.temporaryAdminClearance
      : emp.temporaryAdminClearance
      ? { ...emp.temporaryAdminClearance, active: false }
      : null;
    res.json({
      success: true,
      found: true,
      data: {
        id: emp.id,
        name: emp.name,
        nickname: emp.nickname || "",
        picture: emp.picture || "",
        email: emp.email,
        branchName: emp.branchName,
        branchCode: emp.branchCode,
        role: emp.role,
        status: emp.status,
        adminDbAccess: hasEmployeeAdminAccess(emp),
        temporaryAdminClearance: activeTemp,
      },
    });
  });

  // GET /api/inventory - Search and filter inventory in real-time
  app.get("/api/inventory", (req, res) => {
    const { q, search, category, location, status, minPrice, maxPrice, inStockOnly } = req.query;

    let results = [...inventoryDb];
    const rawSearch = typeof q === "string" && q.trim()
      ? q
      : typeof search === "string" && search.trim()
      ? search
      : "";

    if (rawSearch) {
      const queryLower = rawSearch.toLowerCase().trim();
      results = results.filter(
        (item) =>
          item.title.toLowerCase().includes(queryLower) ||
          (item.sku && item.sku.toLowerCase().includes(queryLower)) ||
          (item.brand && item.brand.toLowerCase().includes(queryLower)) ||
          (item.thickness && item.thickness.toLowerCase().includes(queryLower)) ||
          (item.dimensions && item.dimensions.toLowerCase().includes(queryLower)) ||
          (item.location && item.location.toLowerCase().includes(queryLower)) ||
          item.category.toLowerCase().includes(queryLower) ||
          item.description.toLowerCase().includes(queryLower)
      );
    }

    if (category && typeof category === "string" && category !== "All") {
      results = results.filter((item) => item.category === category);
    }

    if (location && typeof location === "string" && location !== "All") {
      const locLower = location.toLowerCase().trim();
      results = results.filter(
        (item) =>
          (item.location && item.location.toLowerCase().includes(locLower)) ||
          (item.city && item.city.toLowerCase().includes(locLower))
      );
    }

    if (status && typeof status === "string" && status !== "All") {
      results = results.filter((item) => item.status === status);
    }

    if (inStockOnly === "true") {
      results = results.filter((item) => item.stock > 0);
    }

    if (minPrice && !isNaN(Number(minPrice))) {
      results = results.filter((item) => (item.dailyPrice || 0) >= Number(minPrice));
    }

    if (maxPrice && !isNaN(Number(maxPrice))) {
      results = results.filter((item) => (item.dailyPrice || 0) <= Number(maxPrice));
    }

    res.json({
      success: true,
      count: results.length,
      data: results,
      revision: inventoryRevision,
      lastSynced: new Date().toISOString(),
    });
  });

  // GET /api/inventory/events - Real-time SSE stream for instant catalog auto-updates
  app.get("/api/inventory/events", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }

    inventorySseClients.add(res);
    res.write(
      `event: connected\ndata: ${JSON.stringify({
        revision: inventoryRevision,
        connectedAt: new Date().toISOString(),
      })}\n\n`
    );

    const keepAlive = setInterval(() => {
      try {
        res.write(": keepalive\n\n");
      } catch {
        clearInterval(keepAlive);
        inventorySseClients.delete(res);
      }
    }, 25000);

    req.on("close", () => {
      clearInterval(keepAlive);
      inventorySseClients.delete(res);
    });
  });

  // GET /api/inventory/:id
  app.get("/api/inventory/:id", (req, res) => {
    const item = inventoryDb.find((i) => i.id === req.params.id);
    if (!item) {
      return res.status(404).json({ success: false, error: "Advertising space not found" });
    }
    res.json({ success: true, data: item });
  });

  // GET /api/stats
  app.get("/api/stats", (_req, res) => {
    const totalItems = inventoryDb.length;
    const totalStockAvailable = inventoryDb.reduce((acc, curr) => acc + curr.stock, 0);
    const totalDailyReach = inventoryDb.reduce((acc, curr) => acc + curr.dailyImpressions, 0);
    const lowStockCount = inventoryDb.filter((i) => {
      const cond = getItemStockCondition(i);
      return i.stock > 0 && cond.needsOrdering;
    }).length;
    const soldOutCount = inventoryDb.filter((i) => i.stock === 0).length;

    const categoriesCount: Record<string, number> = {};
    inventoryDb.forEach((item) => {
      categoriesCount[item.category] = (categoriesCount[item.category] || 0) + 1;
    });

    const stats: InventoryStats = {
      totalItems,
      totalStockAvailable,
      totalDailyReach,
      lowStockCount,
      soldOutCount,
      categoriesCount,
    };

    res.json({ success: true, data: stats });
  });

  // PUT /api/admin/inventory/:id/stock - ADMIN MANUAL STOCK CHANGE VIA DATABASE
  app.put("/api/admin/inventory/:id/stock", (req, res) => {
    const {
      newStock,
      lowStockThreshold,
      criticalStockThreshold,
      updatedBy = "Admin",
      reason = "Manual Database Stock Adjustment",
    } = req.body;

    if (typeof newStock !== "number" || newStock < 0) {
      return res.status(400).json({ success: false, error: "Valid non-negative stock number required" });
    }

    const itemIndex = inventoryDb.findIndex((i) => i.id === req.params.id);
    if (itemIndex === -1) {
      return res.status(404).json({ success: false, error: "Inventory item not found" });
    }

    const item = inventoryDb[itemIndex];
    const previousStock = item.stock;

    if (typeof lowStockThreshold === "number" && Number.isFinite(lowStockThreshold) && lowStockThreshold >= 0) {
      item.lowStockThreshold = Math.floor(lowStockThreshold);
    }
    if (typeof criticalStockThreshold === "number" && Number.isFinite(criticalStockThreshold) && criticalStockThreshold >= 0) {
      const low = getLowStockThreshold(item);
      item.criticalStockThreshold = Math.min(low, Math.floor(criticalStockThreshold));
    }

    // Update stock and status dynamically using per-item threshold
    item.stock = newStock;
    const lowThresh = getLowStockThreshold(item);
    item.status = computeItemStatusFromStock(newStock, lowThresh);
    item.stockCondition = getStockConditionEnum({
      stock: newStock,
      lowStockThreshold: lowThresh,
      criticalStockThreshold: item.criticalStockThreshold,
    });
    item.lastUpdated = new Date().toISOString();

    // Record audit log
    const log: StockAuditLog = {
      id: `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      itemId: item.id,
      itemTitle: item.title,
      previousStock,
      newStock,
      updatedBy,
      timestamp: new Date().toISOString(),
      reason,
    };
    auditLogs.unshift(log);

    saveData();
    broadcastInventoryUpdate("stock_updated", item.id);

    res.json({
      success: true,
      message: `Stock updated successfully for '${item.title}'`,
      data: item,
      auditLog: log,
    });
  });

  // POST /api/admin/inventory/bulk-csv - BULK CSV STOCK & PER-ITEM THRESHOLD IMPORTER
  app.post("/api/admin/inventory/bulk-csv", (req, res) => {
    const {
      rows,
      createMissing = true,
      updatedBy = "Admin CSV Importer",
      sourceFileName = "stock_import.csv",
    } = req.body;

    if (!Array.isArray(rows) || rows.length === 0) {
      return res.status(400).json({ success: false, error: "No valid CSV rows provided for import." });
    }

    const touchedItems: AdItem[] = [];
    const now = new Date().toISOString();
    let updatedCount = 0;
    let createdCount = 0;
    let duplicatesRemovedCount = 0;
    const removedDuplicateSkus: string[] = [];
    let needsOrderingCount = 0;
    let criticalCount = 0;

    rows.forEach((rawRow: any, idx: number) => {
      const productName = typeof rawRow?.productName === "string" ? rawRow.productName.trim() : "";
      if (!productName) return;

      const stockNum = Number(rawRow.stock);
      if (!Number.isFinite(stockNum) || stockNum < 0) return;
      const newStock = Math.floor(stockNum);

      const rawSku = normalizeSku(rawRow.sku) || undefined;

      const matchedBySku = rawSku ? findItemByNormalizedSku(inventoryDb, rawSku) : undefined;
      const matchedIndex = inventoryDb.findIndex((item) => {
        if (rawRow.matchedItemId && item.id === rawRow.matchedItemId) return true;
        if (rawSku && normalizeSku(item.sku) === rawSku) return true;
        return item.title.trim().toLowerCase() === productName.toLowerCase();
      });

      const existing = matchedIndex !== -1 ? inventoryDb[matchedIndex] : undefined;

      // Quirk: if a CSV row explicitly tries to create a NEW entry with an existing SKU, auto-delete it
      const isNewRowWithExistingSku =
        rawRow.isNewItem === true && Boolean(rawSku) && Boolean(matchedBySku);
      if (isNewRowWithExistingSku && rawSku && matchedBySku) {
        duplicatesRemovedCount++;
        removedDuplicateSkus.push(rawSku);
        auditLogs.unshift({
          id: `log-csv-dup-${Date.now()}-${idx}`,
          itemId: `discarded-${Date.now()}-${idx}`,
          itemTitle: `${productName} (Auto-Deleted Duplicate SKU)`,
          previousStock: 0,
          newStock: 0,
          updatedBy,
          timestamp: now,
          reason: `Auto-deleted new CSV entry — SKU '${rawSku}' already exists for '${matchedBySku.title}'`,
        });
        return;
      }

      const lowThresh =
        typeof rawRow.lowStockThreshold === "number" && Number.isFinite(rawRow.lowStockThreshold) && rawRow.lowStockThreshold >= 0
          ? Math.floor(rawRow.lowStockThreshold)
          : getLowStockThreshold({ lowStockThreshold: existing?.lowStockThreshold });

      const critThresh =
        typeof rawRow.criticalStockThreshold === "number" &&
        Number.isFinite(rawRow.criticalStockThreshold) &&
        rawRow.criticalStockThreshold >= 0
          ? Math.min(lowThresh, Math.floor(rawRow.criticalStockThreshold))
          : getCriticalStockThreshold({
              lowStockThreshold: lowThresh,
              criticalStockThreshold: existing?.criticalStockThreshold,
            });

      const explicitCond =
        rawRow.stockCondition === "Available" ||
        rawRow.stockCondition === "Needs Ordering" ||
        rawRow.stockCondition === "Critical Condition" ||
        rawRow.stockCondition === "Sold Out"
          ? rawRow.stockCondition
          : undefined;

      const condInfo = getItemStockCondition({
        stock: newStock,
        lowStockThreshold: lowThresh,
        criticalStockThreshold: critThresh,
        stockCondition: explicitCond,
      });

      const resolvedCondition = getStockConditionEnum({
        stock: newStock,
        lowStockThreshold: lowThresh,
        criticalStockThreshold: critThresh,
        stockCondition: explicitCond,
      });

      const computedStatus = computeItemStatusFromStock(newStock, lowThresh);

      if (condInfo.isCritical) criticalCount++;
      else if (condInfo.needsOrdering) needsOrderingCount++;

      if (existing) {
        const previousStock = existing.stock;
        const updatedItem: AdItem = {
          ...existing,
          stock: newStock,
          lowStockThreshold: lowThresh,
          criticalStockThreshold: critThresh,
          stockCondition: resolvedCondition,
          status: computedStatus,
          sku: rawSku || existing.sku,
          category:
            rawRow.category && VALID_CATEGORIES.includes(rawRow.category)
              ? rawRow.category
              : existing.category,
          dimensions: rawRow.dimensions ? String(rawRow.dimensions).trim() : existing.dimensions,
          thickness: rawRow.thickness ? String(rawRow.thickness).trim() : existing.thickness,
          brand: rawRow.brand ? String(rawRow.brand).trim() : existing.brand,
          location: rawRow.location ? String(rawRow.location).trim() : existing.location,
          unit: rawRow.unit ? String(rawRow.unit).trim() : existing.unit,
          description: rawRow.description ? String(rawRow.description).trim() : existing.description,
          dailyPrice:
            typeof rawRow.dailyPrice === "number" && Number.isFinite(rawRow.dailyPrice)
              ? rawRow.dailyPrice
              : existing.dailyPrice,
          lastUpdated: now,
        };
        inventoryDb[matchedIndex] = updatedItem;
        touchedItems.push(updatedItem);
        updatedCount++;

        auditLogs.unshift({
          id: `log-csv-${Date.now()}-${idx}`,
          itemId: updatedItem.id,
          itemTitle: updatedItem.title,
          previousStock,
          newStock,
          updatedBy,
          timestamp: now,
          reason: `CSV Stock Import (${sourceFileName}) • Low Threshold: ≤${lowThresh} • Condition: ${condInfo.label}`,
        });
      } else if (createMissing) {
        const dupExisting = rawSku ? findItemByNormalizedSku(inventoryDb, rawSku) : undefined;
        if (dupExisting && rawSku) {
          duplicatesRemovedCount++;
          removedDuplicateSkus.push(rawSku);
          auditLogs.unshift({
            id: `log-csv-dup-${Date.now()}-${idx}`,
            itemId: `discarded-${Date.now()}-${idx}`,
            itemTitle: `${productName} (Auto-Deleted Duplicate SKU)`,
            previousStock: 0,
            newStock: 0,
            updatedBy,
            timestamp: now,
            reason: `Auto-deleted new CSV entry — SKU '${rawSku}' already exists for '${dupExisting.title}'`,
          });
          return;
        }
        const safeCategory = VALID_CATEGORIES.includes(rawRow.category) ? rawRow.category : "Miscellaneous";
        const newItem: AdItem = {
          id: `ad-csv-${Date.now()}-${idx}-${Math.floor(Math.random() * 1000)}`,
          sku: rawSku,
          brand: rawRow.brand ? String(rawRow.brand).trim() : undefined,
          title: productName,
          category: safeCategory as AdItem["category"],
          location: rawRow.location ? String(rawRow.location).trim() : "Sucat Door 11 (Main HQ)",
          ...(rawRow.dimensions && String(rawRow.dimensions).trim()
            ? { dimensions: String(rawRow.dimensions).trim() }
            : {}),
          ...(rawRow.thickness && String(rawRow.thickness).trim()
            ? { thickness: String(rawRow.thickness).trim() }
            : {}),
          unit: rawRow.unit ? String(rawRow.unit).trim() : "rolls",
          dailyImpressions: 100000,
          dailyPrice: typeof rawRow.dailyPrice === "number" && Number.isFinite(rawRow.dailyPrice) ? rawRow.dailyPrice : 0,
          stock: newStock,
          lowStockThreshold: lowThresh,
          criticalStockThreshold: critThresh,
          stockCondition: resolvedCondition,
          status: computedStatus,
          description: rawRow.description
            ? String(rawRow.description).trim()
            : `Imported via CSV Stocks Updater (${sourceFileName}).`,
          specs: { resolution: "Full HD", operatingHours: "24/7" },
          lastUpdated: now,
        };
        inventoryDb.unshift(newItem);
        touchedItems.push(newItem);
        createdCount++;

        auditLogs.unshift({
          id: `log-csv-new-${Date.now()}-${idx}`,
          itemId: newItem.id,
          itemTitle: newItem.title,
          previousStock: 0,
          newStock,
          updatedBy,
          timestamp: now,
          reason: `Created via CSV Stock Import (${sourceFileName}) • Low Threshold: ≤${lowThresh} • Condition: ${condInfo.label}`,
        });
      }
    });

    const dedupResult = purgeDuplicateSkuEntries(inventoryDb);
    if (dedupResult.removed.length > 0) {
      inventoryDb = dedupResult.cleaned;
      duplicatesRemovedCount += dedupResult.removed.length;
      dedupResult.removed.forEach((dup) => {
        const dupSku = normalizeSku(dup.sku);
        if (dupSku) removedDuplicateSkus.push(dupSku);
      });
    }

    saveData();
    broadcastInventoryUpdate("bulk_csv_import");

    const dupNote =
      duplicatesRemovedCount > 0
        ? `, ${duplicatesRemovedCount} duplicate SKU entr${duplicatesRemovedCount === 1 ? "y" : "ies"} auto-deleted`
        : "";

    res.json({
      success: true,
      message: `CSV import applied: ${updatedCount} updated, ${createdCount} added${dupNote} (${needsOrderingCount} needs ordering, ${criticalCount} critical).`,
      summary: {
        updated: updatedCount,
        created: createdCount,
        duplicatesRemoved: duplicatesRemovedCount,
        removedDuplicateSkus,
        needsOrdering: needsOrderingCount,
        critical: criticalCount,
      },
      data: touchedItems,
      allItems: inventoryDb,
    });
  });

  // POST /api/admin/inventory - ADMIN ADD NEW ITEM
  app.post("/api/admin/inventory", (req, res) => {
    const {
      sku,
      brand,
      title,
      category,
      location,
      city,
      dimensions,
      thickness,
      unit,
      dailyImpressions,
      dailyPrice,
      monthlyPrice,
      dailyReach,
      totalCapacity,
      stock,
      lowStockThreshold,
      criticalStockThreshold,
      description,
      specs,
    } = req.body;

    if (!title || !category) {
      return res.status(400).json({ success: false, error: "Missing required fields: title, category" });
    }

    const normalizedIncomingSku = normalizeSku(sku);
    const existingWithSku = normalizedIncomingSku
      ? findItemByNormalizedSku(inventoryDb, normalizedIncomingSku)
      : undefined;
    if (existingWithSku && normalizedIncomingSku) {
      auditLogs.unshift({
        id: `log-dup-sku-${Date.now()}`,
        itemId: `discarded-${Date.now()}`,
        itemTitle: `${title} (Auto-Deleted Duplicate SKU)`,
        previousStock: 0,
        newStock: 0,
        updatedBy: "System Duplicate-SKU Guard",
        timestamp: new Date().toISOString(),
        reason: `Auto-deleted new entry '${title}' — SKU '${normalizedIncomingSku}' already exists for '${existingWithSku.title}'`,
      });
      saveData();
      return res.status(409).json({
        success: false,
        duplicateSku: true,
        deletedDuplicate: true,
        existingItem: {
          id: existingWithSku.id,
          title: existingWithSku.title,
          sku: existingWithSku.sku,
        },
        error: `New entry deleted: SKU '${normalizedIncomingSku}' already exists for '${existingWithSku.title}'.`,
      });
    }

    const newItemStock = typeof stock === "number" ? stock : 1;
    const lowThresh =
      typeof lowStockThreshold === "number" && Number.isFinite(lowStockThreshold) && lowStockThreshold >= 0
        ? Math.floor(lowStockThreshold)
        : 2;
    const critThresh =
      typeof criticalStockThreshold === "number" && Number.isFinite(criticalStockThreshold) && criticalStockThreshold >= 0
        ? Math.min(lowThresh, Math.floor(criticalStockThreshold))
        : getCriticalStockThreshold({ lowStockThreshold: lowThresh });

    const newItem: AdItem = {
      id: `ad-${Date.now()}`,
      sku: sku ? String(sku).trim().toUpperCase() : undefined,
      brand: brand ? String(brand).trim() : undefined,
      title,
      category,
      location: location ? String(location).trim() : undefined,
      city: city ? String(city).trim() : undefined,
      ...(dimensions && String(dimensions).trim() ? { dimensions: String(dimensions).trim() } : {}),
      ...(thickness && String(thickness).trim() ? { thickness: String(thickness).trim() } : {}),
      unit: unit ? String(unit).trim() : undefined,
      dailyImpressions: Number(dailyImpressions) || 100000,
      dailyPrice: dailyPrice !== undefined ? Number(dailyPrice) : 0,
      monthlyPrice: monthlyPrice !== undefined ? Number(monthlyPrice) : undefined,
      dailyReach: dailyReach !== undefined ? Number(dailyReach) : undefined,
      totalCapacity: totalCapacity !== undefined ? Number(totalCapacity) : undefined,
      stock: newItemStock,
      lowStockThreshold: lowThresh,
      criticalStockThreshold: critThresh,
      status: computeItemStatusFromStock(newItemStock, lowThresh),
      stockCondition: getStockConditionEnum({
        stock: newItemStock,
        lowStockThreshold: lowThresh,
        criticalStockThreshold: critThresh,
      }),
      description: description || "Premium outdoor printing and advertising substrate with high-durability finish.",
      specs: specs || { resolution: "Full HD", operatingHours: "24/7" },
      lastUpdated: new Date().toISOString(),
    };

    inventoryDb.unshift(newItem);

    auditLogs.unshift({
      id: `log-${Date.now()}`,
      itemId: newItem.id,
      itemTitle: newItem.title,
      previousStock: 0,
      newStock: newItemStock,
      updatedBy: "Admin",
      timestamp: new Date().toISOString(),
      reason: `Added new material to database (Low Threshold: ≤${lowThresh})`,
    });

    saveData();
    broadcastInventoryUpdate("item_added", newItem.id);

    res.status(201).json({ success: true, data: newItem });
  });

  // PUT /api/admin/inventory/:id - ADMIN UPDATE ITEM DETAILS
  app.put("/api/admin/inventory/:id", (req, res) => {
    const itemIndex = inventoryDb.findIndex((i) => i.id === req.params.id);
    if (itemIndex === -1) {
      return res.status(404).json({ success: false, error: "Inventory item not found" });
    }

    const existing = inventoryDb[itemIndex];
    if (req.body.sku !== undefined) {
      const nextNormSku = normalizeSku(req.body.sku);
      const conflict = nextNormSku
        ? findItemByNormalizedSku(inventoryDb, nextNormSku, existing.id)
        : undefined;
      if (conflict && nextNormSku) {
        return res.status(409).json({
          success: false,
          duplicateSku: true,
          error: `Cannot assign SKU '${nextNormSku}' — it already exists for '${conflict.title}'.`,
        });
      }
      req.body.sku = nextNormSku || undefined;
    }
    const updatedStock = req.body.stock !== undefined ? Number(req.body.stock) : existing.stock;
    const lowThresh =
      typeof req.body.lowStockThreshold === "number" && Number.isFinite(req.body.lowStockThreshold) && req.body.lowStockThreshold >= 0
        ? Math.floor(req.body.lowStockThreshold)
        : getLowStockThreshold(existing);
    const critThresh =
      typeof req.body.criticalStockThreshold === "number" && Number.isFinite(req.body.criticalStockThreshold) && req.body.criticalStockThreshold >= 0
        ? Math.min(lowThresh, Math.floor(req.body.criticalStockThreshold))
        : getCriticalStockThreshold({
            lowStockThreshold: lowThresh,
            criticalStockThreshold: existing.criticalStockThreshold,
          });

    const status = computeItemStatusFromStock(updatedStock, lowThresh);
    const stockCondition = getStockConditionEnum({
      stock: updatedStock,
      lowStockThreshold: lowThresh,
      criticalStockThreshold: critThresh,
    });

    const updatedItem: AdItem = {
      ...existing,
      ...req.body,
      stock: updatedStock,
      lowStockThreshold: lowThresh,
      criticalStockThreshold: critThresh,
      status,
      stockCondition,
      lastUpdated: new Date().toISOString(),
    };

    if (existing.stock !== updatedStock) {
      auditLogs.unshift({
        id: `log-${Date.now()}`,
        itemId: existing.id,
        itemTitle: existing.title,
        previousStock: existing.stock,
        newStock: updatedStock,
        updatedBy: "Admin",
        timestamp: new Date().toISOString(),
        reason: "Item details updated via Admin Portal",
      });
    }

    inventoryDb[itemIndex] = updatedItem;
    saveData();
    broadcastInventoryUpdate("item_updated", updatedItem.id);

    res.json({ success: true, data: updatedItem });
  });

  // DELETE /api/admin/inventory/:id
  app.delete("/api/admin/inventory/:id", (req, res) => {
    const itemIndex = inventoryDb.findIndex((i) => i.id === req.params.id);
    if (itemIndex === -1) {
      return res.status(404).json({ success: false, error: "Item not found" });
    }

    const deleted = inventoryDb.splice(itemIndex, 1)[0];
    
    // Add audit log entry for deletion
    auditLogs.unshift({
      id: `log-${Date.now()}`,
      itemId: deleted.id,
      itemTitle: `${deleted.title} (Deleted)`,
      previousStock: deleted.stock,
      newStock: 0,
      updatedBy: "Admin System",
      timestamp: new Date().toISOString(),
      reason: "Permanent Item Deletion from Inventory DB",
    });

    saveData();
    broadcastInventoryUpdate("item_deleted", deleted.id);

    res.json({ success: true, message: `Deleted ${deleted.title}` });
  });

  // POST /api/admin/reset - Reset database to initial seed
  app.post("/api/admin/reset", (_req, res) => {
    inventoryDb = [...INITIAL_INVENTORY];
    auditLogs = [{
      id: `log-${Date.now()}`,
      itemId: "all",
      itemTitle: "Database Reset",
      previousStock: 0,
      newStock: inventoryDb.reduce((a, b) => a + b.stock, 0),
      updatedBy: "Admin System",
      timestamp: new Date().toISOString(),
      reason: "Full Database Reset to Factory Seed Data",
    }];
    saveData();
    broadcastInventoryUpdate("database_reset");
    res.json({ success: true, message: "Database reset to initial sample data", data: inventoryDb });
  });

  // GET /api/admin/audit-logs
  app.get("/api/admin/audit-logs", (_req, res) => {
    res.json({ success: true, count: auditLogs.length, data: auditLogs });
  });

  // POST /api/inquiries - Users with Google Account place inquiries or stock holds
  app.post("/api/inquiries", (req, res) => {
    const { itemId, userEmail, userName, durationDays, requestedUnits, startDate, pdfDataUrl, sentToAdmins } = req.body;

    if (!itemId || !userEmail || !durationDays || !requestedUnits) {
      return res.status(400).json({ success: false, error: "Missing inquiry details" });
    }

    const item = inventoryDb.find((i) => i.id === itemId);
    if (!item) {
      return res.status(404).json({ success: false, error: "Advertising space not found" });
    }

    if (item.stock < requestedUnits) {
      return res.status(400).json({
        success: false,
        error: `Insufficient stock. Only ${item.stock} unit(s) currently available.`,
      });
    }

    // Automatically decrement stock on reservation
    const previousStock = item.stock;
    item.stock -= requestedUnits;
    const lowThresh = getLowStockThreshold(item);
    item.status = computeItemStatusFromStock(item.stock, lowThresh);
    item.stockCondition = getStockConditionEnum({
      stock: item.stock,
      lowStockThreshold: lowThresh,
      criticalStockThreshold: item.criticalStockThreshold,
    });
    item.lastUpdated = new Date().toISOString();

    const totalAmount = item.dailyPrice * durationDays * requestedUnits;
    const defaultAdmins = ["jade.gelv8@gmail.com", "admingelv@gmail.com"];
    const adminRecipients = sentToAdmins && Array.isArray(sentToAdmins) ? sentToAdmins : defaultAdmins;

    const newInquiry: Inquiry = {
      id: `inq-${Date.now()}`,
      itemId: item.id,
      itemTitle: item.title,
      userEmail,
      userName: userName || "Google User",
      durationDays: Number(durationDays),
      requestedUnits: Number(requestedUnits),
      startDate: startDate || new Date().toISOString().split("T")[0],
      totalAmount,
      status: "Confirmed",
      createdAt: new Date().toISOString(),
      pdfDataUrl: pdfDataUrl || undefined,
      sentToAdmins: adminRecipients,
    };

    inquiriesDb.unshift(newInquiry);

    auditLogs.unshift({
      id: `log-${Date.now()}`,
      itemId: item.id,
      itemTitle: item.title,
      previousStock,
      newStock: item.stock,
      updatedBy: `User (${userEmail})`,
      timestamp: new Date().toISOString(),
      reason: `Slot reserved & Request Form dispatched to jade.gelv8@gmail.com and admin team`,
    });

    saveData();

    res.status(201).json({
      success: true,
      message: `Reservation confirmed for ${item.title}! PDF Request Form dispatched directly to jade.gelv8@gmail.com and operations team.`,
      data: newInquiry,
      updatedStock: item.stock,
    });
  });

  // GET /api/inquiries
  app.get("/api/inquiries", (_req, res) => {
    res.json({ success: true, count: inquiriesDb.length, data: inquiriesDb });
  });

  // === BRANCH REQUEST PORTAL APIs ===

  // GET /api/branch-requests
  app.get("/api/branch-requests", (req, res) => {
    const { branchCode, branchName, email, status } = req.query;
    const callerEmail = (req.headers["x-user-email"] as string | undefined)?.trim().toLowerCase();
    const callerRole = (req.headers["x-user-role"] as string | undefined)?.trim();
    const callerBranchCode = (req.headers["x-user-branch-code"] as string | undefined)?.trim();
    const callerBranchName = (req.headers["x-user-branch-name"] as string | undefined)?.trim();
    const callerAdminSession = (req.headers["x-admin-session"] as string | undefined)?.trim() === "true";

    const matchedEmp = callerEmail
      ? employeesDb.find((e) => e.email.toLowerCase() === callerEmail)
      : undefined;

    const effectiveRole = matchedEmp ? matchedEmp.role : callerRole;
    const effectiveBranchCode = matchedEmp?.branchCode || callerBranchCode;
    const effectiveBranchName = matchedEmp?.branchName || callerBranchName;

    // Exceptions: Admins (Admin Assistant / Admin Executive), Operations Manager, CEO,
    // and trainee admins with active temporary clearance can view all requisitions.
    // Branch Managers and staff are strictly scoped to their own branch.
    // Also allow explicit admin-passcode HQ sessions when no non-privileged employee identity is bound.
    const canViewAllRequisitions = Boolean(
      (effectiveRole && hasAdminDbAccess(effectiveRole)) ||
      (matchedEmp && hasActiveTempClearance(matchedEmp.temporaryAdminClearance)) ||
      (!callerEmail && !callerRole && callerAdminSession)
    );

    let list = [...branchRequestsDb];

    if (!canViewAllRequisitions) {
      // Strict branch isolation: branch staff only see requisitions from their own assigned branch
      if (!effectiveBranchCode && !effectiveBranchName) {
        return res.json({ success: true, count: 0, scope: "unauthenticated", data: [] });
      }

      list = list.filter((r) => {
        const matchesCode =
          Boolean(effectiveBranchCode) &&
          r.branchCode.toLowerCase() === effectiveBranchCode!.toLowerCase();
        const matchesName =
          Boolean(effectiveBranchName) &&
          r.branchName.toLowerCase() === effectiveBranchName!.toLowerCase();
        return matchesCode || matchesName;
      });
    } else {
      // Privileged roles (Admin, Operations Manager, CEO) can filter across any branch or view all
      if (branchCode && typeof branchCode === "string" && branchCode !== "All") {
        list = list.filter(r => r.branchCode.toLowerCase() === branchCode.toLowerCase());
      } else if (branchName && typeof branchName === "string" && branchName !== "All") {
        list = list.filter(r => r.branchName.toLowerCase() === branchName.toLowerCase());
      }
    }

    if (email && typeof email === "string" && email !== "All") {
      list = list.filter(r => r.requesterEmail.toLowerCase() === email.toLowerCase());
    }

    if (status && typeof status === "string" && status !== "All") {
      list = list.filter(r => r.status === status);
    }

    res.json({
      success: true,
      count: list.length,
      scope: canViewAllRequisitions ? "all" : "branch",
      data: list,
    });
  });

  // POST /api/branch-requests - Create a new branch item request to HQ
  app.post("/api/branch-requests", (req, res) => {
    const {
      branchName,
      branchCode,
      requesterName,
      requesterEmail,
      activeAccountEmail,
      requesterRole,
      requiredByDate,
      priority,
      purpose,
      items,
      pdfDataUrl
    } = req.body;

    if (!branchName || !requesterName || !requesterEmail || !items || !Array.isArray(items) || items.length === 0) {
      return res.status(400).json({ success: false, error: "Missing required branch requisition fields or empty item list" });
    }

    const jadeEmail = "jade.gelv8@gmail.com";
    const adminGelvEmail = "admingelv@gmail.com";
    const normalizedRequester = String(requesterEmail || "").trim().toLowerCase();
    const normalizedAccount = String(activeAccountEmail || req.header("x-user-email") || "").trim().toLowerCase();
    const actor =
      normalizedRequester === jadeEmail || normalizedRequester === adminGelvEmail
        ? normalizedRequester
        : normalizedAccount === jadeEmail || normalizedAccount === adminGelvEmail
        ? normalizedAccount
        : normalizedRequester || normalizedAccount;

    const targetEmails =
      actor === jadeEmail
        ? [adminGelvEmail]
        : actor === adminGelvEmail
        ? [jadeEmail]
        : [jadeEmail, adminGelvEmail];
    const primaryTargetEmail = targetEmails.join(", ");

    const newReq: BranchRequest = {
      id: `BR-${Date.now().toString().slice(-6)}`,
      branchName,
      branchCode: branchCode || "BR-GEN",
      requesterName,
      requesterEmail,
      requesterRole: requesterRole || "Branch Staff",
      requiredByDate: requiredByDate || new Date(Date.now() + 7 * 86400000).toISOString().split("T")[0],
      priority: priority || "Normal",
      purpose: purpose || "Branch inventory replenishment",
      items,
      status: "Pending HQ Review",
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      pdfDataUrl: pdfDataUrl || undefined,
      dispatchedToEmail: primaryTargetEmail,
      sentToEmails: [...targetEmails],
    };

    branchRequestsDb.unshift(newReq);

    // Audit log
    auditLogs.unshift({
      id: `log-${Date.now()}`,
      itemId: "HQ-REQUISITION",
      itemTitle: `Branch Requisition from ${branchName}`,
      previousStock: 0,
      newStock: 0,
      updatedBy: `${requesterName} (${branchName})`,
      timestamp: new Date().toISOString(),
      reason: `Submitted requisition request (${newReq.id}) with ${items.length} line(s) — ready to email ${primaryTargetEmail}`,
    });

    saveData();

    res.status(201).json({
      success: true,
      message: `Branch Requisition ${newReq.id} filed and PDF generated. Ready to email ${primaryTargetEmail}!`,
      data: newReq
    });
  });

  // PATCH /api/branch-requests/:id/status - HQ Admin approves/declines/updates status & notifies requester
  app.patch("/api/branch-requests/:id/status", (req, res) => {
    const authResult = authorizeAdminSubStrainCaller(req);
    if (!authResult.authorized) {
      return res.status(403).json({ success: false, error: authResult.error });
    }
    const {
      status,
      hqNotes,
      autoDecrement = true,
      notifyRequester = true,
      notificationMessage,
      shippingStatus,
      courierName,
      trackingNumber,
      estimatedDeliveryDate,
      adminName = "HQ Admin (jade.gelv8@gmail.com)",
    } = req.body;
    const requestIndex = branchRequestsDb.findIndex(r => r.id === req.params.id);

    if (requestIndex === -1) {
      return res.status(404).json({ success: false, error: "Branch request not found" });
    }

    const targetReq = branchRequestsDb[requestIndex];
    const oldStatus = targetReq.status;
    targetReq.status = status || targetReq.status;
    targetReq.updatedAt = new Date().toISOString();
    if (hqNotes !== undefined) {
      targetReq.hqNotes = hqNotes;
    }

    if (shippingStatus) {
      targetReq.shippingStatus = shippingStatus;
      if ((shippingStatus === "Dispatched" || shippingStatus === "Shipped Out & En Route") && !targetReq.shippedAt) {
        targetReq.shippedAt = new Date().toISOString();
      } else if (shippingStatus === "Delivered") {
        targetReq.deliveredAt = new Date().toISOString();
      }
    } else if (status === "Approved & Dispatched" && !targetReq.shippingStatus) {
      targetReq.shippingStatus = "Preparing for Dispatch";
    }

    if (courierName !== undefined) targetReq.courierName = courierName;
    if (trackingNumber !== undefined) targetReq.trackingNumber = trackingNumber;
    if (estimatedDeliveryDate !== undefined) targetReq.estimatedDeliveryDate = estimatedDeliveryDate;

    // Helper: Deduct HQ stock ONLY when an approved request enters Dispatched / leaves HQ
    const releaseStockForDispatchedReq = (r: BranchRequest, actorLabel: string): number => {
      if (r.stockDeducted || !isApprovedRequestStatus(r.status) || !hasStockLeftHq(r.shippingStatus)) {
        return 0;
      }
      const nowIso = new Date().toISOString();
      let deductedItems = 0;
      r.items.forEach((reqItem) => {
        const invItem = inventoryDb.find((i) => i.id === reqItem.itemId);
        if (invItem) {
          const prevStock = invItem.stock;
          const qtyToSubtract = Math.min(invItem.stock, reqItem.requestedQuantity);
          invItem.stock -= qtyToSubtract;
          const lowThresh = getLowStockThreshold(invItem);
          invItem.status = computeItemStatusFromStock(invItem.stock, lowThresh);
          invItem.stockCondition = getStockConditionEnum({
            stock: invItem.stock,
            lowStockThreshold: lowThresh,
            criticalStockThreshold: invItem.criticalStockThreshold,
          });
          invItem.lastUpdated = nowIso;
          deductedItems += 1;

          auditLogs.unshift({
            id: `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            itemId: invItem.id,
            itemTitle: invItem.title,
            previousStock: prevStock,
            newStock: invItem.stock,
            updatedBy: actorLabel,
            timestamp: nowIso,
            reason: `Dispatched ${qtyToSubtract} unit(s) to ${r.branchName} (${r.branchCode}) — Requested by ${r.requesterName} (${r.requesterEmail}) [Requisition ${r.id}, Status: ${r.shippingStatus}]`,
            requestId: r.id,
            requestStatus: r.status,
            branchName: r.branchName,
            branchCode: r.branchCode,
            requesterName: r.requesterName,
            requesterEmail: r.requesterEmail,
          });
        }
      });
      r.stockDeducted = true;
      r.stockDeductedAt = nowIso;
      return deductedItems;
    };

    // Only deduct stock automatically when the request is approved AND enters Dispatched / leaves HQ
    const stockDeductedCount =
      autoDecrement && hasStockLeftHq(targetReq.shippingStatus) && isApprovedRequestStatus(targetReq.status)
        ? releaseStockForDispatchedReq(targetReq, adminName)
        : 0;

    // Attach notification if requested
    if (notifyRequester) {
      if (!targetReq.notifications) targetReq.notifications = [];

      let notifType: 'Approval Notice' | 'Shipped Out' | 'Delivered' | 'General Update' | 'Request Declined' = 'Approval Notice';
      if (status === "Approved & Dispatched") {
        notifType = targetReq.shippingStatus === "Shipped Out & En Route" ? "Shipped Out" : "Approval Notice";
      } else if (status === "Declined") {
        notifType = "Request Declined";
      } else if (status === "Completed" || targetReq.shippingStatus === "Delivered") {
        notifType = "Delivered";
      } else {
        notifType = "General Update";
      }

      const notifTitle = notificationMessage && req.body.notificationTitle
        ? req.body.notificationTitle
        : notifType === "Shipped Out"
        ? `Requisition ${targetReq.id} Shipped Out by HQ`
        : notifType === "Approval Notice"
        ? `Requisition ${targetReq.id} Approved by HQ`
        : notifType === "Request Declined"
        ? `Requisition ${targetReq.id} Declined by HQ Admin`
        : `Requisition ${targetReq.id} Status Update`;

      const notifMsg = notificationMessage || (
        notifType === "Shipped Out"
          ? `Your requested materials have been packed and shipped out via ${targetReq.courierName || 'GELV Logistics Fleet'}. Tracking: ${targetReq.trackingNumber || 'N/A'}. ETA: ${targetReq.estimatedDeliveryDate || 'Upcoming delivery'}.`
          : notifType === "Approval Notice"
          ? `HQ has approved your branch requisition of ${targetReq.items.length} material item(s). Warehouse preparation is underway.`
          : notifType === "Request Declined"
          ? `HQ has declined your branch requisition (${targetReq.id}). Reason: ${targetReq.hqNotes || 'Material unavailable or request specifications could not be fulfilled at this time.'}`
          : `Requisition status updated to '${targetReq.status}' with note: ${targetReq.hqNotes || 'No notes provided.'}`
      );

      const notifRecord = {
        id: `notif-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        type: notifType,
        title: notifTitle,
        message: notifMsg,
        timestamp: new Date().toISOString(),
        sentBy: adminName,
        recipientEmail: targetReq.requesterEmail,
        details: {
          shippingStatus: targetReq.shippingStatus,
          courierName: targetReq.courierName,
          trackingNumber: targetReq.trackingNumber,
          estimatedDeliveryDate: targetReq.estimatedDeliveryDate,
        }
      };

      targetReq.notifications.unshift(notifRecord);
      targetReq.lastNotifiedAt = new Date().toISOString();

      auditLogs.unshift({
        id: `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
        itemId: targetReq.id,
        itemTitle: `Notification Dispatched to ${targetReq.requesterName}`,
        previousStock: 0,
        newStock: 0,
        updatedBy: adminName,
        timestamp: new Date().toISOString(),
        reason: `Dispatched ${notifType} email/notification to requestor (${targetReq.requesterEmail}) for Requisition ${targetReq.id}`,
      });
    }

    saveData();

    res.json({
      success: true,
      message:
        stockDeductedCount > 0
          ? `Requisition ${targetReq.id} updated and HQ stock deducted for ${stockDeductedCount} item(s).`
          : isApprovedRequestStatus(targetReq.status) && !targetReq.stockDeducted
          ? `Requisition ${targetReq.id} approved. Stock will automatically deduct once marked Dispatched / leaves HQ.`
          : `Requisition ${targetReq.id} status updated to '${targetReq.status}' and requestor notified!`,
      stockAdjusted: stockDeductedCount > 0,
      stockDeductedCount,
      data: targetReq,
    });
  });

  function canManageBranchRequest(req: express.Request, targetReq: BranchRequest): boolean {
    const callerEmail = (req.headers["x-user-email"] as string | undefined)?.trim().toLowerCase() || "";
    const callerRole = (req.headers["x-user-role"] as string | undefined)?.trim() || "";
    const callerBranchCode = (req.headers["x-user-branch-code"] as string | undefined)?.trim().toLowerCase() || "";
    const callerBranchName = (req.headers["x-user-branch-name"] as string | undefined)?.trim().toLowerCase() || "";
    const callerAdminSession = (req.headers["x-admin-session"] as string | undefined)?.trim() === "true";

    const matchedEmp = callerEmail
      ? employeesDb.find((e) => e.email.toLowerCase() === callerEmail)
      : undefined;

    const effectiveRole = matchedEmp ? matchedEmp.role : callerRole;
    const effectiveBranchCode = (matchedEmp?.branchCode || callerBranchCode).toLowerCase();
    const effectiveBranchName = (matchedEmp?.branchName || callerBranchName).toLowerCase();

    const isPrivileged = Boolean(
      (effectiveRole && hasAdminDbAccess(effectiveRole)) ||
      (matchedEmp && hasActiveTempClearance(matchedEmp.temporaryAdminClearance)) ||
      (!callerEmail && !callerRole && callerAdminSession)
    );
    if (isPrivileged) return true;

    if (callerEmail && targetReq.requesterEmail.toLowerCase() === callerEmail) return true;
    if (effectiveBranchCode && targetReq.branchCode.toLowerCase() === effectiveBranchCode) return true;
    if (effectiveBranchName && targetReq.branchName.toLowerCase() === effectiveBranchName) return true;
    return false;
  }

  // POST /api/branch-requests/:id/cancel - Cancel a pre-existing branch requisition
  app.post("/api/branch-requests/:id/cancel", (req, res) => {
    const requestIndex = branchRequestsDb.findIndex((r) => r.id === req.params.id);
    if (requestIndex === -1) {
      return res.status(404).json({ success: false, error: "Branch request not found." });
    }

    const targetReq = branchRequestsDb[requestIndex];
    if (!canManageBranchRequest(req, targetReq)) {
      return res.status(403).json({
        success: false,
        error: "You do not have permission to cancel this requisition.",
      });
    }

    if (targetReq.status === "Completed" || targetReq.shippingStatus === "Delivered") {
      return res.status(400).json({
        success: false,
        error: "Completed or delivered requisitions cannot be cancelled.",
      });
    }

    const actor =
      String(req.body?.actorName || req.headers["x-user-name"] || req.headers["x-user-email"] || "Employee").trim();
    const reason = String(req.body?.reason || "").trim().slice(0, 300);
    const now = new Date().toISOString();

    targetReq.status = "Cancelled";
    targetReq.updatedAt = now;
    targetReq.hqNotes = reason
      ? `Cancelled by ${actor}: ${reason}`
      : `Cancelled by ${actor} on ${new Date(now).toLocaleDateString()}.`;

    auditLogs.unshift({
      id: `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      itemId: targetReq.id,
      itemTitle: `Requisition Cancelled: ${targetReq.id}`,
      previousStock: 0,
      newStock: 0,
      updatedBy: actor,
      timestamp: now,
      reason: reason
        ? `Cancelled branch requisition ${targetReq.id} (${targetReq.branchName}) - ${reason}`
        : `Cancelled branch requisition ${targetReq.id} (${targetReq.branchName})`,
    });

    saveData();

    res.json({
      success: true,
      message: `Requisition ${targetReq.id} has been cancelled.`,
      data: targetReq,
    });
  });

  // POST /api/branch-requests/:id/mark-emailed - Record verified client-side Gmail send metadata
  app.post("/api/branch-requests/:id/mark-emailed", (req, res) => {
    const requestIndex = branchRequestsDb.findIndex((r) => r.id === req.params.id);
    if (requestIndex === -1) {
      return res.status(404).json({ success: false, error: "Branch request not found." });
    }

    const targetReq = branchRequestsDb[requestIndex];
    const sentTo = String(req.body?.emailSentTo || targetReq.dispatchedToEmail || "").trim().slice(0, 320);
    const messageId = String(req.body?.emailMessageId || "sent").trim().slice(0, 128);
    const sentAt = new Date().toISOString();

    targetReq.emailSentAt = sentAt;
    targetReq.emailSentTo = sentTo;
    targetReq.emailMessageId = messageId;
    targetReq.updatedAt = sentAt;

    auditLogs.unshift({
      id: `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      itemId: targetReq.id,
      itemTitle: `Requisition Emailed: ${targetReq.id}`,
      previousStock: 0,
      newStock: 0,
      updatedBy: String(req.body?.actorName || req.headers["x-user-name"] || req.headers["x-user-email"] || targetReq.requesterName).trim(),
      timestamp: sentAt,
      reason: `Branch requisition ${targetReq.id} PDF emailed via Gmail to ${sentTo}`,
    });

    saveData();

    res.json({
      success: true,
      data: targetReq,
    });
  });

  // DELETE /api/branch-requests/:id - Permanently delete a pre-existing branch requisition
  app.delete("/api/branch-requests/:id", (req, res) => {
    const requestIndex = branchRequestsDb.findIndex((r) => r.id === req.params.id);
    if (requestIndex === -1) {
      return res.status(404).json({ success: false, error: "Branch request not found." });
    }

    const targetReq = branchRequestsDb[requestIndex];
    const isAdminSessionActive = (req.headers["x-admin-session"] as string | undefined)?.trim() === "true";
    const authResult = authorizeAdminSubStrainCaller(req);
    if (!isAdminSessionActive || !authResult.authorized) {
      return res.status(403).json({
        success: false,
        error: "Only active administrators can permanently delete requisitions.",
      });
    }

    const actor =
      String(req.body?.actorName || req.headers["x-user-name"] || req.headers["x-user-email"] || "Employee").trim();
    branchRequestsDb.splice(requestIndex, 1);

    auditLogs.unshift({
      id: `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      itemId: targetReq.id,
      itemTitle: `Requisition Deleted: ${targetReq.id}`,
      previousStock: 0,
      newStock: 0,
      updatedBy: actor,
      timestamp: new Date().toISOString(),
      reason: `Deleted branch requisition ${targetReq.id} (${targetReq.branchName}, submitted by ${targetReq.requesterEmail})`,
    });

    saveData();

    res.json({
      success: true,
      message: `Requisition ${targetReq.id} has been deleted.`,
      deletedId: targetReq.id,
    });
  });

  // === PRINT QUEUE ROUTES ===

  // GET /api/print-queue/events - Real-time SSE stream for instant print queue updates
  app.get("/api/print-queue/events", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }

    printQueueSseClients.add(res);
    res.write(
      `event: connected\ndata: ${JSON.stringify({
        revision: printQueueRevision,
        connectedAt: new Date().toISOString(),
      })}\n\n`
    );

    const keepAlive = setInterval(() => {
      try {
        res.write(": keepalive\n\n");
      } catch {
        clearInterval(keepAlive);
        printQueueSseClients.delete(res);
      }
    }, 25000);

    req.on("close", () => {
      clearInterval(keepAlive);
      printQueueSseClients.delete(res);
    });
  });

  // GET /api/print-queue - List print queue requests (6-day UI window by default; full archive only for GELV INC with includeAll=true)
  app.get("/api/print-queue", (req, res) => {
    const caller = resolvePrintQueueCaller(req);
    const branchCodeFilter = (req.query.branchCode as string | undefined)?.trim().toLowerCase();
    const statusFilter = (req.query.status as string | undefined)?.trim();
    const includeAll = req.query.includeAll === "true" && caller.isGelv;
    const SIX_DAYS_MS = 6 * 24 * 60 * 60 * 1000;
    const cutoffMs = Date.now() - SIX_DAYS_MS;

    let list = [...printQueueDb];

    if (caller.isGelv) {
      if (branchCodeFilter && branchCodeFilter !== "all") {
        list = list.filter((item) => item.branchCode.toLowerCase() === branchCodeFilter);
      }
    } else if (caller.branchCode || caller.branchName) {
      list = list.filter((item) => {
        const codeMatch = Boolean(caller.branchCode) && item.branchCode.toLowerCase() === caller.branchCode.toLowerCase();
        const nameMatch = Boolean(caller.branchName) && item.branchName.toLowerCase() === caller.branchName.toLowerCase();
        return codeMatch || nameMatch;
      });
    } else {
      return res.json({ success: true, count: 0, data: [], revision: printQueueRevision });
    }

    if (!includeAll) {
      list = list.filter((item) => {
        const createdMs = new Date(item.createdAt).getTime();
        return Number.isNaN(createdMs) ? true : createdMs >= cutoffMs;
      });
    }

    if (statusFilter && statusFilter !== "All") {
      list = list.filter((item) => item.status === statusFilter);
    }

    list.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

    res.json({
      success: true,
      count: list.length,
      data: list,
      revision: printQueueRevision,
      maxAgeDays: includeAll ? null : 6,
    });
  });

  // GET /api/print-queue/sheet-config - Strictly GELV INC employees only
  app.get("/api/print-queue/sheet-config", (req, res) => {
    const caller = resolvePrintQueueCaller(req);
    if (!caller.isGelv) {
      return res.status(403).json({
        success: false,
        error: "Only GELV INC employees are allowed to view the Google Sheet configuration.",
      });
    }
    res.json({ success: true, data: printQueueSheetConfig });
  });

  // POST /api/print-queue/sheet-config - Save linked Google Sheet metadata (GELV INC only)
  app.post("/api/print-queue/sheet-config", (req, res) => {
    const caller = resolvePrintQueueCaller(req);
    if (!caller.isGelv) {
      return res.status(403).json({
        success: false,
        error: "Only GELV INC employees are allowed to configure the Google Sheet.",
      });
    }
    const {
      spreadsheetId,
      spreadsheetUrl,
      title,
      sheetTitle,
      connectedByEmail,
      connectedByName,
      connectedAt,
      lastSyncedAt,
      lastSyncedCount,
    } = req.body || {};

    if (!spreadsheetId || !spreadsheetUrl || !/^https:\/\/docs\.google\.com\/spreadsheets\//i.test(String(spreadsheetUrl))) {
      return res.status(400).json({
        success: false,
        error: "Valid Google Spreadsheet ID and URL are required.",
      });
    }

    printQueueSheetConfig = {
      spreadsheetId: String(spreadsheetId).trim(),
      spreadsheetUrl: String(spreadsheetUrl).trim(),
      title: String(title || "GELV INC - Print Queue History").trim(),
      sheetTitle: String(sheetTitle || "Print Queue History").trim(),
      connectedByEmail: String(connectedByEmail || caller.email || "").trim(),
      connectedByName: String(connectedByName || caller.name || "").trim(),
      connectedAt: String(connectedAt || new Date().toISOString()),
      ...(lastSyncedAt ? { lastSyncedAt: String(lastSyncedAt) } : {}),
      ...(typeof lastSyncedCount === "number" ? { lastSyncedCount } : {}),
    };
    saveData();
    res.json({ success: true, data: printQueueSheetConfig });
  });

  // DELETE /api/print-queue/sheet-config - Disconnect sheet link (GELV INC only; does not delete the Google Sheet itself)
  app.delete("/api/print-queue/sheet-config", (req, res) => {
    const caller = resolvePrintQueueCaller(req);
    if (!caller.isGelv) {
      return res.status(403).json({
        success: false,
        error: "Only GELV INC employees are allowed to disconnect the Google Sheet.",
      });
    }
    printQueueSheetConfig = null;
    saveData();
    res.json({ success: true, data: null });
  });

  // POST /api/print-queue - Create print request (non-GELV branches ONLY; always starts as "Pending Completion")
  app.post("/api/print-queue", (req, res) => {
    const caller = resolvePrintQueueCaller(req);
    if (!caller.isAuthenticatedCaller || (!caller.branchCode && !caller.branchName)) {
      return res.status(401).json({
        success: false,
        error: "Please sign in with your branch employee account to submit a print request.",
      });
    }

    if (caller.isGelv) {
      return res.status(403).json({
        success: false,
        error: "GELV INC (main branch) fulfills print requests and cannot submit print jobs to the queue.",
      });
    }

    const {
      jobTitle,
      materialType,
      dimensions,
      quantity,
      unit,
      machineReason,
      priority,
      dueDate,
      fileLink,
      notes,
    } = req.body || {};

    if (!jobTitle || !String(jobTitle).trim() || !materialType || !String(materialType).trim() || !dimensions || !String(dimensions).trim()) {
      return res.status(400).json({
        success: false,
        error: "Missing required fields: jobTitle, materialType, and dimensions.",
      });
    }

    const parsedQty = Math.max(1, Math.floor(Number(quantity) || 1));
    const allowedPriorities = new Set(["Normal", "Urgent", "Rush"]);
    const resolvedPriority = allowedPriorities.has(priority) ? priority : "Normal";
    const now = new Date().toISOString();
    const safeFileLink =
      fileLink && typeof fileLink === "string" && /^https?:\/\//i.test(fileLink.trim())
        ? fileLink.trim()
        : undefined;

    const newJob: PrintQueueRequest = {
      id: `PQ-${Date.now().toString().slice(-6)}`,
      jobTitle: String(jobTitle).trim(),
      branchName: caller.branchName || caller.branchCode,
      branchCode: caller.branchCode || "BR-GEN",
      requesterName: caller.name || caller.email,
      requesterEmail: caller.email,
      requesterRole: caller.role || "Employee",
      materialType: String(materialType).trim(),
      dimensions: String(dimensions).trim(),
      quantity: parsedQty,
      unit: unit ? String(unit).trim() : "pcs",
      machineReason: machineReason ? String(machineReason).trim() : "Exceeds branch unit print capacity",
      priority: resolvedPriority,
      dueDate: dueDate && String(dueDate).trim()
        ? String(dueDate).trim()
        : new Date(Date.now() + 2 * 86400000).toISOString().split("T")[0],
      ...(safeFileLink ? { fileLink: safeFileLink } : {}),
      ...(notes && String(notes).trim() ? { notes: String(notes).trim() } : {}),
      status: "Pending Completion",
      statusHistory: [
        {
          status: "Pending Completion",
          updatedBy: caller.name || caller.email,
          updatedByEmail: caller.email,
          updatedByBranch: caller.branchName || caller.branchCode,
          updatedByBranchCode: caller.branchCode || "BR-GEN",
          timestamp: now,
          note: "Print job submitted to GELV INC main branch queue.",
        },
      ],
      createdAt: now,
      updatedAt: now,
    };

    printQueueDb.unshift(newJob);
    saveData();
    broadcastPrintQueueUpdate("job_created", newJob.id);

    res.status(201).json({
      success: true,
      message: `Print job ${newJob.id} submitted with status 'Pending Completion'.`,
      data: newJob,
    });
  });

  // PATCH /api/print-queue/:id/status - Enforce strict branch-based status transition rules
  app.patch("/api/print-queue/:id/status", (req, res) => {
    const caller = resolvePrintQueueCaller(req);
    if (!caller.isAuthenticatedCaller) {
      return res.status(401).json({
        success: false,
        error: "Please sign in with your employee account to update print job status.",
      });
    }

    const idx = printQueueDb.findIndex((j) => j.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: "Print queue job not found." });
    }

    const job = printQueueDb[idx];
    const { status: nextStatus, note } = req.body || {};
    const validStatuses: PrintQueueStatus[] = ["Pending Completion", "Processing", "Printed", "Completed"];
    if (!validStatuses.includes(nextStatus)) {
      return res.status(400).json({ success: false, error: "Invalid print queue status." });
    }

    if (job.status === "Completed") {
      return res.status(400).json({
        success: false,
        error: "This print job is already Completed and cannot be modified further.",
      });
    }

    // Non-GELV INC employees cannot change any request status until it reaches "Printed"
    if (!caller.isGelv && job.status !== "Printed") {
      return res.status(403).json({
        success: false,
        error: "Employees outside GELV INC cannot change a request status until it reaches 'Printed' status.",
      });
    }

    if (nextStatus === "Pending Completion") {
      return res.status(400).json({
        success: false,
        error: "Cannot revert a print job back to Pending Completion.",
      });
    }

    if (nextStatus === "Processing") {
      if (!caller.isGelv) {
        return res.status(403).json({
          success: false,
          error: "Only GELV INC employees can change a print job to Processing.",
        });
      }
      if (job.status !== "Pending Completion") {
        return res.status(400).json({
          success: false,
          error: "Only Pending Completion jobs can be moved to Processing.",
        });
      }
    } else if (nextStatus === "Printed") {
      if (!caller.isGelv) {
        return res.status(403).json({
          success: false,
          error: "Only GELV INC employees can change a print job to Printed.",
        });
      }
      if (job.status !== "Processing") {
        return res.status(400).json({
          success: false,
          error: "Only Processing jobs can be marked as Printed.",
        });
      }
    } else if (nextStatus === "Completed") {
      if (caller.isGelv) {
        return res.status(403).json({
          success: false,
          error: "GELV INC employees cannot mark a print job as Completed. Only the receiving branch can confirm delivery.",
        });
      }
      const sameBranch =
        (Boolean(caller.branchCode) && job.branchCode.toLowerCase() === caller.branchCode.toLowerCase()) ||
        (Boolean(caller.branchName) && job.branchName.toLowerCase() === caller.branchName.toLowerCase());
      if (!sameBranch) {
        return res.status(403).json({
          success: false,
          error: "Only employees from the requesting branch can mark this print job as Completed.",
        });
      }
      if (job.status !== "Printed") {
        return res.status(400).json({
          success: false,
          error: "Only Printed jobs can be marked as Completed upon delivery.",
        });
      }
    }

    const now = new Date().toISOString();
    const cleanedNote = note && String(note).trim() ? String(note).trim() : undefined;

    job.status = nextStatus;
    job.updatedAt = now;
    if (nextStatus === "Processing") {
      job.processingAt = now;
      job.assignedOperator = caller.name || caller.email;
      if (cleanedNote) job.hqNotes = cleanedNote;
    } else if (nextStatus === "Printed") {
      job.printedAt = now;
      if (!job.assignedOperator) job.assignedOperator = caller.name || caller.email;
      if (cleanedNote) job.hqNotes = cleanedNote;
    } else if (nextStatus === "Completed") {
      job.completedAt = now;
    }

    if (!Array.isArray(job.statusHistory)) job.statusHistory = [];
    job.statusHistory.push({
      status: nextStatus,
      updatedBy: caller.name || caller.email,
      updatedByEmail: caller.email,
      updatedByBranch: caller.branchName || caller.branchCode,
      updatedByBranchCode: caller.branchCode || "BR-GEN",
      timestamp: now,
      ...(cleanedNote ? { note: cleanedNote } : {}),
    });

    printQueueDb[idx] = job;
    saveData();
    broadcastPrintQueueUpdate("status_updated", job.id);

    res.json({
      success: true,
      message: `Print job ${job.id} updated to '${nextStatus}'.`,
      data: job,
    });
  });

  // === TEAM CHAT & PROFILE IDENTITY ROUTES ===

  // GET /api/chat/events - Real-time SSE stream for floating employee chat
  app.get("/api/chat/events", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    if (typeof res.flushHeaders === "function") {
      res.flushHeaders();
    }

    const viewerEmail = String(req.query.email || req.headers["x-user-email"] || "")
      .trim()
      .toLowerCase();
    teamChatSseClients.set(res, viewerEmail);
    res.write(
      `event: connected\ndata: ${JSON.stringify({
        revision: teamChatRevision,
        connectedAt: new Date().toISOString(),
      })}\n\n`
    );

    const keepAlive = setInterval(() => {
      try {
        res.write(": keepalive\n\n");
      } catch {
        clearInterval(keepAlive);
        teamChatSseClients.delete(res);
      }
    }, 25000);

    req.on("close", () => {
      clearInterval(keepAlive);
      teamChatSseClients.delete(res);
    });
  });

  // GET /api/chat/messages - Fetch general chat + caller's private DMs, sender profiles, and hidden IDs
  app.get("/api/chat/messages", (req, res) => {
    const callerEmail = String(req.headers["x-user-email"] || req.query.email || "")
      .trim()
      .toLowerCase();
    const hiddenIds =
      callerEmail && Array.isArray(teamChatHiddenByEmail[callerEmail])
        ? teamChatHiddenByEmail[callerEmail]
        : [];
    const visible = teamChatDb.filter((m) => isMessageVisibleToEmail(m, callerEmail));
    res.json({
      success: true,
      data: visible,
      profiles: buildChatProfilesMap(),
      hiddenIds,
    });
  });

  // POST /api/chat/messages - Send a message to General Chat or a private 1-to-1 Direct Message
  app.post("/api/chat/messages", (req, res) => {
    const body = req.body || {};
    const senderEmail = String(body.senderEmail || req.headers["x-user-email"] || "")
      .trim()
      .toLowerCase();
    const text = String(body.text || "").trim().slice(0, 500);
    const isDirect = body.isDirect === true;
    const rawRecipient = String(body.recipientEmail || "").trim().toLowerCase();

    if (!senderEmail) {
      return res.status(401).json({ success: false, error: "Sign in required to send messages." });
    }
    if (!text) {
      return res.status(400).json({ success: false, error: "Message text cannot be empty." });
    }
    if (isDirect) {
      if (!rawRecipient) {
        return res.status(400).json({ success: false, error: "Recipient email is required for direct messages." });
      }
      if (rawRecipient === senderEmail) {
        return res.status(400).json({ success: false, error: "Cannot send a direct message to yourself." });
      }
    }

    const rawId = String(body.id || `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);
    const id = rawId.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 128) || `MSG-${Date.now()}`;

    // Idempotency check
    const existing = teamChatDb.find((m) => m.id === id);
    if (existing) {
      if (!isMessageVisibleToEmail(existing, senderEmail)) {
        return res.status(403).json({ success: false, error: "Not authorized for this conversation." });
      }
      return res.json({ success: true, data: existing });
    }

    const matchedEmp = employeesDb.find((e) => e.email.toLowerCase() === senderEmail);
    const senderNickname =
      typeof body.senderNickname === "string"
        ? body.senderNickname.replace(/\s+/g, " ").trim().slice(0, 32)
        : matchedEmp?.nickname || "";
    const rawPic =
      typeof body.senderPicture === "string" && body.senderPicture.trim()
        ? body.senderPicture.trim()
        : matchedEmp?.picture || "";
    const safePic =
      rawPic.length <= 75000 && (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(rawPic) || /^https?:\/\//i.test(rawPic))
        ? rawPic
        : "";

    const nowIso =
      typeof body.createdAt === "string" && body.createdAt.length >= 10
        ? body.createdAt.slice(0, 40)
        : new Date().toISOString();
    const parsedCreatedMs = Date.parse(nowIso);
    const createdAtMs =
      typeof body.createdAtMs === "number" && Number.isFinite(body.createdAtMs) && body.createdAtMs > 0
        ? body.createdAtMs
        : Number.isFinite(parsedCreatedMs)
        ? parsedCreatedMs
        : Date.now();

    const normalizedSender = senderEmail.slice(0, 160);
    const normalizedRecipient = isDirect ? rawRecipient.slice(0, 160) : undefined;
    const conversationId = isDirect && normalizedRecipient
      ? getDmConversationIdServer(normalizedSender, normalizedRecipient)
      : GENERAL_CHAT_ID;
    const participants = isDirect && normalizedRecipient
      ? [normalizedSender, normalizedRecipient].sort()
      : undefined;

    const msg: TeamChatMessage = {
      id,
      senderUid: String(body.senderUid || matchedEmp?.uid || senderEmail).slice(0, 128),
      senderName: String(body.senderName || matchedEmp?.name || senderEmail.split("@")[0]).slice(0, 120),
      ...(senderNickname ? { senderNickname } : {}),
      senderEmail: normalizedSender,
      ...(safePic ? { senderPicture: safePic } : {}),
      senderBranchName: String(body.senderBranchName || matchedEmp?.branchName || "GELV INC Advertising").slice(0, 120),
      senderBranchCode: String(body.senderBranchCode || matchedEmp?.branchCode || "GELV-01").slice(0, 40),
      senderRole: String(body.senderRole || matchedEmp?.role || "Employee").slice(0, 80),
      text,
      createdAt: nowIso,
      createdAtMs,
      conversationId,
      isDirect,
      ...(isDirect && normalizedRecipient ? { recipientEmail: normalizedRecipient, participants } : {}),
    };

    teamChatDb.push(msg);
    teamChatDb = pruneTeamChatDb(teamChatDb);
    saveData();
    broadcastTeamChatMessage(msg);

    res.status(201).json({ success: true, data: msg });
  });

  // PATCH /api/chat/messages/:id - Edit a sent message (sender only, strictly within 10 minutes)
  app.patch("/api/chat/messages/:id", (req, res) => {
    const id = String(req.params.id || "").trim();
    const callerEmail = String(req.headers["x-user-email"] || req.body?.senderEmail || "")
      .trim()
      .toLowerCase();
    const nextText = String(req.body?.text || "").trim().slice(0, 500);

    if (!callerEmail) {
      return res.status(401).json({ success: false, error: "Sign in required to edit messages." });
    }
    if (!nextText) {
      return res.status(400).json({ success: false, error: "Message text cannot be empty." });
    }

    const idx = teamChatDb.findIndex((m) => m.id === id);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: "Message not found." });
    }
    const target = teamChatDb[idx];
    if (target.senderEmail.toLowerCase() !== callerEmail) {
      return res.status(403).json({ success: false, error: "You can only edit your own messages." });
    }
    if (target.deletedForEveryone) {
      return res.status(400).json({ success: false, error: "Deleted messages cannot be edited." });
    }

    const createdMs =
      typeof target.createdAtMs === "number" && Number.isFinite(target.createdAtMs)
        ? target.createdAtMs
        : Date.parse(target.createdAt);
    if (!Number.isFinite(createdMs) || Date.now() - createdMs > CHAT_EDIT_WINDOW_MS) {
      return res.status(403).json({
        success: false,
        error: "Messages can only be edited within the first 10 minutes after sending.",
      });
    }

    const updated: TeamChatMessage = {
      ...target,
      text: nextText,
      editedAt: new Date().toISOString(),
    };
    teamChatDb[idx] = updated;
    saveData();
    broadcastTeamChatMessageUpdated(updated);

    res.json({ success: true, data: updated });
  });

  // POST /api/chat/messages/:id/delete-for-everyone - Replace message text for all users (sender only)
  app.post("/api/chat/messages/:id/delete-for-everyone", (req, res) => {
    const id = String(req.params.id || "").trim();
    const callerEmail = String(req.headers["x-user-email"] || req.body?.senderEmail || "")
      .trim()
      .toLowerCase();

    if (!callerEmail) {
      return res.status(401).json({ success: false, error: "Sign in required to delete messages." });
    }

    const idx = teamChatDb.findIndex((m) => m.id === id);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: "Message not found." });
    }
    const target = teamChatDb[idx];
    if (target.senderEmail.toLowerCase() !== callerEmail) {
      return res.status(403).json({
        success: false,
        error: "Only the sender can delete a message for everyone.",
      });
    }
    if (target.deletedForEveryone) {
      return res.json({ success: true, data: target });
    }

    const matchedEmp = employeesDb.find((e) => e.email.toLowerCase() === callerEmail);
    const displayName = (
      (typeof req.body?.deletedByName === "string" ? req.body.deletedByName.trim() : "") ||
      matchedEmp?.nickname?.trim() ||
      target.senderNickname?.trim() ||
      matchedEmp?.name ||
      target.senderName ||
      callerEmail.split("@")[0]
    ).slice(0, 120);

    const updated: TeamChatMessage = {
      ...target,
      text: `${displayName} has deleted a message`,
      deletedForEveryone: true,
      deletedAt: new Date().toISOString(),
      deletedByName: displayName,
    };
    teamChatDb[idx] = updated;
    saveData();
    broadcastTeamChatMessageUpdated(updated);

    res.json({ success: true, data: updated });
  });

  // POST /api/chat/messages/:id/delete-for-me - Hide a message strictly for the calling user
  app.post("/api/chat/messages/:id/delete-for-me", (req, res) => {
    const id = String(req.params.id || "").trim();
    const callerEmail = String(req.headers["x-user-email"] || req.body?.email || "")
      .trim()
      .toLowerCase();

    if (!callerEmail) {
      return res.status(401).json({ success: false, error: "Sign in required." });
    }
    if (!id) {
      return res.status(400).json({ success: false, error: "Message ID required." });
    }

    const current = Array.isArray(teamChatHiddenByEmail[callerEmail])
      ? teamChatHiddenByEmail[callerEmail]
      : [];
    if (!current.includes(id)) {
      teamChatHiddenByEmail[callerEmail] = [...current, id].slice(-500);
      saveData();
    }

    res.json({
      success: true,
      hiddenIds: teamChatHiddenByEmail[callerEmail],
    });
  });

  // POST /api/profile/update - Persist custom nickname and/or profile picture for signed-in employee
  app.post("/api/profile/update", (req, res) => {
    const email = String(req.body?.email || req.headers["x-user-email"] || "")
      .trim()
      .toLowerCase();
    if (!email) {
      return res.status(400).json({ success: false, error: "Employee email is required." });
    }

    const hasNickname = req.body && Object.prototype.hasOwnProperty.call(req.body, "nickname");
    const hasPicture = req.body && Object.prototype.hasOwnProperty.call(req.body, "picture");

    const cleanedNickname = hasNickname
      ? String(req.body.nickname || "").replace(/\s+/g, " ").trim().slice(0, 32)
      : undefined;

    let cleanedPicture: string | undefined = undefined;
    if (hasPicture) {
      const rawPic = String(req.body.picture || "").trim();
      if (!rawPic) {
        cleanedPicture = "";
      } else if (
        rawPic.length <= 75000 &&
        (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(rawPic) || /^https?:\/\//i.test(rawPic))
      ) {
        cleanedPicture = rawPic;
      } else {
        return res.status(400).json({
          success: false,
          error: "Invalid profile picture format or image is too large.",
        });
      }
    }

    const now = new Date().toISOString();
    const empIdx = employeesDb.findIndex((e) => e.email.toLowerCase() === email);
    let updatedProfile: ChatSenderProfile;

    if (empIdx !== -1) {
      const emp = employeesDb[empIdx];
      if (cleanedNickname !== undefined) {
        emp.nickname = cleanedNickname || undefined;
      }
      if (cleanedPicture !== undefined) {
        emp.picture = cleanedPicture || undefined;
      }
      employeesDb[empIdx] = emp;
      saveUserProvisioningJson(emp, "Profile Identity Update");
      saveData();

      updatedProfile = {
        email,
        name: emp.name,
        ...(emp.nickname ? { nickname: emp.nickname } : {}),
        ...(emp.picture ? { picture: emp.picture } : {}),
        branchName: emp.branchName,
        branchCode: emp.branchCode,
        role: emp.role,
        updatedAt: now,
      };
    } else {
      updatedProfile = {
        email,
        name: String(req.body?.name || email.split("@")[0]).slice(0, 120),
        ...(cleanedNickname ? { nickname: cleanedNickname } : {}),
        ...(cleanedPicture ? { picture: cleanedPicture } : {}),
        branchName: String(req.body?.branchName || "GELV INC Advertising").slice(0, 120),
        branchCode: String(req.body?.branchCode || "GELV-01").slice(0, 40),
        role: String(req.body?.role || "Employee").slice(0, 80),
        updatedAt: now,
      };
    }

    broadcastTeamChatProfile(updatedProfile);
    res.json({ success: true, data: updatedProfile });
  });

  // POST /api/branch-requests/:id/notify - Admin sends explicit shipment/approval notification to requestor
  app.post("/api/branch-requests/:id/notify", (req, res) => {
    const authResult = authorizeAdminSubStrainCaller(req);
    if (!authResult.authorized) {
      return res.status(403).json({ success: false, error: authResult.error });
    }
    const {
      notificationType = "Shipped Out",
      title,
      message,
      shippingStatus,
      courierName,
      trackingNumber,
      estimatedDeliveryDate,
      adminName = "HQ Admin (jade.gelv8@gmail.com)",
    } = req.body;

    const requestIndex = branchRequestsDb.findIndex(r => r.id === req.params.id);
    if (requestIndex === -1) {
      return res.status(404).json({ success: false, error: "Branch request not found" });
    }

    const targetReq = branchRequestsDb[requestIndex];
    if (!targetReq.notifications) targetReq.notifications = [];

    if (shippingStatus) {
      targetReq.shippingStatus = shippingStatus;
      if ((shippingStatus === "Dispatched" || shippingStatus === "Shipped Out & En Route") && !targetReq.shippedAt) {
        targetReq.shippedAt = new Date().toISOString();
      } else if (shippingStatus === "Delivered") {
        targetReq.deliveredAt = new Date().toISOString();
      }
    }
    if (courierName !== undefined) targetReq.courierName = courierName;
    if (trackingNumber !== undefined) targetReq.trackingNumber = trackingNumber;
    if (estimatedDeliveryDate !== undefined) targetReq.estimatedDeliveryDate = estimatedDeliveryDate;

    // Automatically deduct HQ inventory once an approved requisition enters Dispatched / leaves HQ
    let stockDeductedCount = 0;
    if (
      !targetReq.stockDeducted &&
      isApprovedRequestStatus(targetReq.status) &&
      hasStockLeftHq(targetReq.shippingStatus)
    ) {
      const nowIso = new Date().toISOString();
      targetReq.items.forEach((reqItem) => {
        const invItem = inventoryDb.find((i) => i.id === reqItem.itemId);
        if (invItem) {
          const prevStock = invItem.stock;
          const qtyToSubtract = Math.min(invItem.stock, reqItem.requestedQuantity);
          invItem.stock -= qtyToSubtract;
          const lowThresh = getLowStockThreshold(invItem);
          invItem.status = computeItemStatusFromStock(invItem.stock, lowThresh);
          invItem.stockCondition = getStockConditionEnum({
            stock: invItem.stock,
            lowStockThreshold: lowThresh,
            criticalStockThreshold: invItem.criticalStockThreshold,
          });
          invItem.lastUpdated = nowIso;
          stockDeductedCount += 1;

          auditLogs.unshift({
            id: `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            itemId: invItem.id,
            itemTitle: invItem.title,
            previousStock: prevStock,
            newStock: invItem.stock,
            updatedBy: adminName,
            timestamp: nowIso,
            reason: `Dispatched ${qtyToSubtract} unit(s) to ${targetReq.branchName} (${targetReq.branchCode}) — Requested by ${targetReq.requesterName} (${targetReq.requesterEmail}) [Requisition ${targetReq.id}, Status: ${targetReq.shippingStatus}]`,
            requestId: targetReq.id,
            requestStatus: targetReq.status,
            branchName: targetReq.branchName,
            branchCode: targetReq.branchCode,
            requesterName: targetReq.requesterName,
            requesterEmail: targetReq.requesterEmail,
          });
        }
      });
      targetReq.stockDeducted = true;
      targetReq.stockDeductedAt = nowIso;
    }

    const defaultTitle = notificationType === "Shipped Out"
      ? `Materials Shipped Out for Requisition ${targetReq.id}`
      : notificationType === "Approval Notice"
      ? `Requisition ${targetReq.id} Approved`
      : notificationType === "Request Declined"
      ? `Requisition ${targetReq.id} Declined by HQ Admin`
      : `HQ Supply Update for Requisition ${targetReq.id}`;

    const defaultMessage = message || (
      notificationType === "Shipped Out"
        ? `Items have been dispatched from Headquarters via ${targetReq.courierName || 'Logistics Fleet'} (Waybill: ${targetReq.trackingNumber || 'Pending'}). Expected delivery: ${targetReq.estimatedDeliveryDate || 'Soon'}.`
        : notificationType === "Request Declined"
        ? `HQ Admin has declined your branch requisition ${targetReq.id}. Reason: ${targetReq.hqNotes || 'Material unavailable or request specifications could not be fulfilled at this time.'}`
        : `Your branch requisition ${targetReq.id} has been processed by HQ Admin.`
    );

    const newNotification = {
      id: `notif-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      type: notificationType,
      title: title || defaultTitle,
      message: defaultMessage,
      timestamp: new Date().toISOString(),
      sentBy: adminName,
      recipientEmail: targetReq.requesterEmail,
      details: {
        shippingStatus: targetReq.shippingStatus,
        courierName: targetReq.courierName,
        trackingNumber: targetReq.trackingNumber,
        estimatedDeliveryDate: targetReq.estimatedDeliveryDate,
      }
    };

    targetReq.notifications.unshift(newNotification);
    targetReq.lastNotifiedAt = new Date().toISOString();
    targetReq.updatedAt = new Date().toISOString();

    auditLogs.unshift({
      id: `log-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
      itemId: targetReq.id,
      itemTitle: `HQ Notification Sent to ${targetReq.requesterName}`,
      previousStock: 0,
      newStock: 0,
      updatedBy: adminName,
      timestamp: new Date().toISOString(),
      reason: `Sent '${notificationType}' notification to ${targetReq.requesterEmail} (Requisition ${targetReq.id})`,
    });

    saveData();

    res.json({
      success: true,
      message:
        stockDeductedCount > 0
          ? `Notification sent and HQ stock deducted for ${stockDeductedCount} item(s)!`
          : `Notification sent to ${targetReq.requesterEmail}!`,
      stockAdjusted: stockDeductedCount > 0,
      stockDeductedCount,
      data: targetReq,
      notification: newNotification,
    });
  });

  // === EMPLOYEE ACCOUNTS & RECOVERY APIs ===

  // GET /api/admin/employees - Fetch all employee accounts
  app.get("/api/admin/employees", (req, res) => {
    const { branch, status, search } = req.query;
    let list = [...employeesDb];

    if (branch && typeof branch === "string" && branch !== "All") {
      list = list.filter(e => e.branchName.toLowerCase() === branch.toLowerCase() || e.branchCode.toLowerCase() === branch.toLowerCase());
    }

    if (status && typeof status === "string" && status !== "All") {
      list = list.filter(e => e.status === status);
    }

    if (search && typeof search === "string" && search.trim()) {
      const q = search.toLowerCase().trim();
      list = list.filter(e => 
        e.name.toLowerCase().includes(q) ||
        e.email.toLowerCase().includes(q) ||
        e.role.toLowerCase().includes(q) ||
        (e.department && e.department.toLowerCase().includes(q)) ||
        (e.phone && e.phone.includes(q))
      );
    }

    res.json({ success: true, count: list.length, data: list });
  });

  // POST /api/admin/employees - Create new employee profile
  app.post("/api/admin/employees", (req, res) => {
    const {
      name,
      email,
      branchName,
      branchCode,
      role,
      department,
      phone,
      status,
      authProvider,
      recoveryNote,
      tempPassword,
      temporaryAdminClearance,
    } = req.body;

    const cleanName = typeof name === "string" ? name.trim() : "";
    const cleanEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
    const cleanBranch = typeof branchName === "string" ? branchName.trim() : "";

    if (!cleanName || !cleanEmail || !cleanBranch) {
      return res.status(400).json({ success: false, error: "Full Name, Corporate Email, and Branch are required." });
    }

    const existing = employeesDb.find(e => e.email.toLowerCase() === cleanEmail);
    if (existing) {
      return res.status(400).json({ success: false, error: `An employee with email '${cleanEmail}' already exists.` });
    }

    const assignedRole = (typeof role === "string" && role.trim()) ? role.trim() : "Graphic Artist";
    const normalizedTempClearance: TemporaryAdminClearance | undefined =
      temporaryAdminClearance && temporaryAdminClearance.active && temporaryAdminClearance.expiresAt
        ? {
            active: true,
            grantedAt: temporaryAdminClearance.grantedAt || new Date().toISOString(),
            expiresAt: temporaryAdminClearance.expiresAt,
            grantedBy: temporaryAdminClearance.grantedBy || "HQ Administrator",
            reason: temporaryAdminClearance.reason || "Trainee Admin Temporary Clearance",
          }
        : undefined;

    let newEmpId = `EMP-${Date.now().toString().slice(-6)}`;
    while (employeesDb.some(e => e.id === newEmpId)) {
      newEmpId = `EMP-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 90)}`;
    }

    const cleanTempPass = typeof tempPassword === "string" && tempPassword.trim().length >= 6
      ? tempPassword.trim()
      : "GelvInc@2026";

    const newEmp: EmployeeAccount = {
      id: newEmpId,
      uid: `uid-emp-${Date.now()}`,
      name: cleanName,
      email: cleanEmail,
      branchName: cleanBranch,
      branchCode: branchCode || "GELV-01",
      role: assignedRole,
      adminDbAccess: hasAdminDbAccess(assignedRole) || hasActiveTempClearance(normalizedTempClearance),
      temporaryAdminClearance: normalizedTempClearance,
      department: department || "Operations",
      phone: phone || "",
      status: (status as any) || "Active",
      authProvider: (authProvider as any) || "password",
      tempPassword: cleanTempPass,
      createdAt: new Date().toISOString(),
      lastLogin: undefined,
      recoveryNote: recoveryNote || `Account created by HQ Admin on ${new Date().toLocaleDateString()}`
    };

    employeesDb.unshift(newEmp);

    // Save dedicated JSON provisioning file for new user
    const { filename: provFileName, payload: provPayload } = saveUserProvisioningJson(newEmp, "HQ Administrator Provisioning");

    auditLogs.unshift({
      id: `log-${Date.now()}`,
      itemId: newEmp.id,
      itemTitle: `Employee Account Created: ${newEmp.name}`,
      previousStock: 0,
      newStock: 0,
      updatedBy: "HQ Administrator",
      timestamp: new Date().toISOString(),
      reason: `Provisioned new employee profile (${newEmp.email}) for branch ${newEmp.branchName}${normalizedTempClearance ? " with Temporary Trainee Admin Clearance" : ""} [File: ${provFileName}]`,
    });

    saveData();

    res.status(201).json({
      success: true,
      message: `Employee account for ${newEmp.name} created successfully! Provisioning JSON generated: ${provFileName}`,
      data: newEmp,
      provisionedFile: provFileName,
      provisionedJson: provPayload
    });
  });

  // PUT /api/admin/employees/:id - Update employee profile details
  app.put("/api/admin/employees/:id", (req, res) => {
    const { name, email, branchName, branchCode, role, department, phone, status, recoveryNote, tempPassword, newPassword } = req.body;
    const empIndex = employeesDb.findIndex(e => e.id === req.params.id || e.email === req.params.id);

    if (empIndex === -1) {
      return res.status(404).json({ success: false, error: "Employee profile not found" });
    }

    const emp = employeesDb[empIndex];
    const prevEmail = emp.email;
    const prevId = emp.id;
    if (name) emp.name = name.trim();
    if (email) emp.email = email.trim().toLowerCase();
    if (branchName) emp.branchName = branchName;
    if (branchCode) emp.branchCode = branchCode;
    if (role) {
      emp.role = role;
    }
    emp.adminDbAccess = hasEmployeeAdminAccess(emp);
    if (department !== undefined) emp.department = department;
    if (phone !== undefined) emp.phone = phone;
    if (status) emp.status = status;
    if (recoveryNote !== undefined) emp.recoveryNote = recoveryNote;
    const passToSet = newPassword || tempPassword;
    if (passToSet && passToSet.trim().length >= 6) {
      emp.tempPassword = passToSet.trim();
      emp.lastPasswordReset = new Date().toISOString();
    }

    if (prevEmail && prevEmail.toLowerCase() !== emp.email.toLowerCase()) {
      removeUserProvisioningJson({ id: prevId, email: prevEmail });
    }
    // Update provisioning JSON file
    const { filename: provFileName } = saveUserProvisioningJson(emp, "HQ Administrator (Profile Update)");

    auditLogs.unshift({
      id: `log-${Date.now()}`,
      itemId: emp.id,
      itemTitle: `Employee Profile Updated: ${emp.name}`,
      previousStock: 0,
      newStock: 0,
      updatedBy: "HQ Administrator",
      timestamp: new Date().toISOString(),
      reason: `Updated employee credentials and role details for ${emp.email}${passToSet ? " (Updated password)" : ""} [File: ${provFileName}]`,
    });

    saveData();

    res.json({
      success: true,
      message: `Profile for ${emp.name} updated successfully!`,
      data: emp
    });
  });

  // POST /api/admin/employees/:id/set-password - Manually assign a new corporate password
  app.post("/api/admin/employees/:id/set-password", (req, res) => {
    const { newPassword, adminReason, clearRestrictions } = req.body;
    const empIndex = employeesDb.findIndex(e => e.id === req.params.id || e.email === req.params.id);

    if (empIndex === -1) {
      return res.status(404).json({ success: false, error: "Employee account not found" });
    }

    if (!newPassword || typeof newPassword !== "string" || newPassword.trim().length < 6) {
      return res.status(400).json({ success: false, error: "New password must be at least 6 characters long." });
    }

    const emp = employeesDb[empIndex];
    emp.tempPassword = newPassword.trim();
    emp.lastPasswordReset = new Date().toISOString();
    emp.authProvider = "password";

    if (clearRestrictions || emp.status === "Locked" || emp.status === "Suspended") {
      emp.status = "Active";
    }

    const reasonText = adminReason ? adminReason.trim() : "Admin manual password update";
    emp.recoveryNote = `${reasonText} (Password manually set on ${new Date().toLocaleDateString()})`;

    // Update provisioning JSON file
    saveUserProvisioningJson(emp, "HQ Administrator (Manual Password Set)");

    auditLogs.unshift({
      id: `log-${Date.now()}`,
      itemId: emp.id,
      itemTitle: `Manual Password Set: ${emp.name}`,
      previousStock: 0,
      newStock: 0,
      updatedBy: "HQ Administrator",
      timestamp: new Date().toISOString(),
      reason: `Administrative manual password override set for ${emp.email}. Note: ${reasonText}`,
    });

    saveData();

    res.json({
      success: true,
      message: `New password for ${emp.name} (${emp.email}) was successfully set and activated.`,
      data: {
        employee: emp,
        newPassword: newPassword.trim(),
        updatedAt: new Date().toISOString()
      }
    });
  });

  // POST /api/admin/employees/verify-login - Verify employee credentials fallback
  app.post("/api/admin/employees/verify-login", (req, res) => {
    const { email, password } = req.body;
    if (!email || !password) {
      return res.status(400).json({ success: false, error: "Email and password required" });
    }

    const normalized = email.toLowerCase().trim();
    const emp = employeesDb.find(e => e.email.toLowerCase() === normalized);

    if (!emp) {
      return res.status(404).json({ success: false, error: "Employee not found with this email" });
    }

    if (emp.status === "Locked" || emp.status === "Suspended") {
      return res.status(403).json({ success: false, error: `Account access is currently ${emp.status}. Please contact HQ Admin.` });
    }

    // Match password (either specific tempPassword or fallback default)
    const isValid = emp.tempPassword 
      ? emp.tempPassword === password 
      : (password === "gelvinc2026" || password === "password123" || password.length >= 6);

    if (!isValid) {
      return res.status(401).json({ success: false, error: "Incorrect password" });
    }

    emp.lastLogin = new Date().toISOString();
    saveData();

    res.json({
      success: true,
      message: "Authentication successful",
      data: emp
    });
  });

  // DELETE /api/admin/employees/:id - Delete employee profile
  app.delete("/api/admin/employees/:id", (req, res) => {
    const empIndex = employeesDb.findIndex(e => e.id === req.params.id || e.email === req.params.id);
    if (empIndex === -1) {
      return res.status(404).json({ success: false, error: "Employee account not found" });
    }

    const deleted = employeesDb.splice(empIndex, 1)[0];
    removeUserProvisioningJson(deleted);

    auditLogs.unshift({
      id: `log-${Date.now()}`,
      itemId: deleted.id,
      itemTitle: `Employee Account Removed: ${deleted.name}`,
      previousStock: 0,
      newStock: 0,
      updatedBy: "HQ Administrator",
      timestamp: new Date().toISOString(),
      reason: `Permanently removed employee record (${deleted.email}) from database`,
    });

    saveData();

    res.json({
      success: true,
      message: `Employee account ${deleted.name} (${deleted.email}) deleted.`,
      data: deleted
    });
  });

  // POST /api/admin/employees/:id/temp-clearance - Grant or update Temporary Admin Clearance for trainee admins
  app.post("/api/admin/employees/:id/temp-clearance", (req, res) => {
    const { durationHours, customExpiresAt, reason, grantedBy } = req.body;
    const empIndex = employeesDb.findIndex(e => e.id === req.params.id || e.email.toLowerCase() === req.params.id.toLowerCase());

    if (empIndex === -1) {
      return res.status(404).json({ success: false, error: "Employee account not found" });
    }

    const now = Date.now();
    let expiresMs: number;
    if (customExpiresAt) {
      expiresMs = new Date(customExpiresAt).getTime();
      if (!Number.isFinite(expiresMs) || expiresMs <= now) {
        return res.status(400).json({ success: false, error: "Custom expiration date/time must be in the future." });
      }
    } else {
      const hours = Number(durationHours);
      if (!Number.isFinite(hours) || hours <= 0 || hours > 24 * 30) {
        return res.status(400).json({ success: false, error: "Duration hours must be between 0.5 and 720 hours (30 days)." });
      }
      expiresMs = now + hours * 3600000;
    }

    const emp = employeesDb[empIndex];
    const adminActor = grantedBy || (req as any).adminSubStrain?.email || "HQ Administrator";
    const clearance: TemporaryAdminClearance = {
      active: true,
      grantedAt: new Date(now).toISOString(),
      expiresAt: new Date(expiresMs).toISOString(),
      grantedBy: adminActor,
      reason: (reason && String(reason).trim()) || "Trainee Admin Temporary Clearance",
    };

    emp.temporaryAdminClearance = clearance;
    emp.adminDbAccess = true;

    const { filename: provFileName } = saveUserProvisioningJson(emp, `${adminActor} (Temp Trainee Clearance)`);

    auditLogs.unshift({
      id: `log-${Date.now()}`,
      itemId: emp.id,
      itemTitle: `Temporary Admin Clearance Granted: ${emp.name}`,
      previousStock: 0,
      newStock: 0,
      updatedBy: adminActor,
      timestamp: new Date().toISOString(),
      reason: `Granted temporary trainee admin clearance to ${emp.email} until ${new Date(expiresMs).toLocaleString()}. Reason: ${clearance.reason} [File: ${provFileName}]`,
    });

    saveData();

    res.json({
      success: true,
      message: `Temporary Trainee Admin Clearance activated for ${emp.name} until ${new Date(expiresMs).toLocaleString()}.`,
      data: emp,
    });
  });

  // DELETE /api/admin/employees/:id/temp-clearance - Revoke Temporary Admin Clearance
  app.delete("/api/admin/employees/:id/temp-clearance", (req, res) => {
    const empIndex = employeesDb.findIndex(e => e.id === req.params.id || e.email.toLowerCase() === req.params.id.toLowerCase());

    if (empIndex === -1) {
      return res.status(404).json({ success: false, error: "Employee account not found" });
    }

    const emp = employeesDb[empIndex];
    const adminActor = (req as any).adminSubStrain?.email || "HQ Administrator";
    const revokedAt = new Date().toISOString();

    if (emp.temporaryAdminClearance) {
      emp.temporaryAdminClearance = {
        ...emp.temporaryAdminClearance,
        active: false,
        revokedAt,
      };
    }
    emp.adminDbAccess = hasAdminDbAccess(emp.role);

    const { filename: provFileName } = saveUserProvisioningJson(emp, `${adminActor} (Revoked Temp Clearance)`);

    auditLogs.unshift({
      id: `log-${Date.now()}`,
      itemId: emp.id,
      itemTitle: `Temporary Admin Clearance Revoked: ${emp.name}`,
      previousStock: 0,
      newStock: 0,
      updatedBy: adminActor,
      timestamp: revokedAt,
      reason: `Revoked temporary trainee admin clearance for ${emp.email} [File: ${provFileName}]`,
    });

    saveData();

    res.json({
      success: true,
      message: `Temporary Trainee Admin Clearance revoked for ${emp.name}.`,
      data: emp,
    });
  });

  // POST /api/admin/employees/:id/recover - Reset/Recover password & generate emergency access pass
  app.post("/api/admin/employees/:id/recover", (req, res) => {
    const { actionType, newPassword, adminReason } = req.body;
    const empIndex = employeesDb.findIndex(e => e.id === req.params.id || e.email === req.params.id);

    if (empIndex === -1) {
      return res.status(404).json({ success: false, error: "Employee account not found" });
    }

    const emp = employeesDb[empIndex];
    const recoveryToken = `RCV-${Math.random().toString(36).substring(2, 8).toUpperCase()}-${Date.now().toString().slice(-4)}`;
    
    emp.lastPasswordReset = new Date().toISOString();
    emp.resetRecoveryToken = recoveryToken;
    if (emp.status === "Locked" || emp.status === "Suspended") {
      emp.status = "Active";
    }

    if (adminReason) {
      emp.recoveryNote = `${adminReason} (Recovered on ${new Date().toLocaleDateString()})`;
    }

    auditLogs.unshift({
      id: `log-${Date.now()}`,
      itemId: emp.id,
      itemTitle: `Account Recovery & Token Generated: ${emp.name}`,
      previousStock: 0,
      newStock: 0,
      updatedBy: "HQ Administrator",
      timestamp: new Date().toISOString(),
      reason: `Issued recovery token [${recoveryToken}] for ${emp.email}. Action: ${actionType || 'Credential Reset'}. Note: ${adminReason || 'Admin recovery'}`,
    });

    saveData();

    res.json({
      success: true,
      message: `Account recovery executed for ${emp.name}! Recovery Token: ${recoveryToken}`,
      data: {
        employee: emp,
        recoveryToken,
        generatedAt: new Date().toISOString(),
        resetInstructions: `Instruct ${emp.name} (${emp.email}) to use recovery verification code ${recoveryToken} or check their official inbox for reset link.`
      }
    });
  });

  // POST /api/admin/employees/sync-user - Automatically register or update logged-in Google / Password user
  app.post("/api/admin/employees/sync-user", (req, res) => {
    const { name, email, branchName, branchCode, role, picture, authProvider } = req.body;
    if (!email) return res.status(400).json({ success: false, error: "Email required" });

    const normalizedEmail = email.toLowerCase().trim();
    const isJadeAdmin = normalizedEmail === "jade.gelv8@gmail.com";

    const existingIndex = employeesDb.findIndex(e => e.email.toLowerCase() === normalizedEmail);
    if (existingIndex !== -1) {
      const existing = employeesDb[existingIndex];
      existing.lastLogin = new Date().toISOString();
      // Preserve custom uploaded/saved profile picture unless none exists yet
      if (picture && !existing.picture) {
        existing.picture = picture;
      } else if (picture && existing.picture && existing.picture.includes("api.dicebear.com") && !picture.includes("api.dicebear.com")) {
        existing.picture = picture;
      }
      // Preserve authoritative directory branch and role for existing employees; only populate if missing
      if (!existing.branchName && branchName) existing.branchName = branchName;
      if (!existing.branchCode && branchCode) existing.branchCode = branchCode;
      if (!existing.role && role) existing.role = role;
      if (isJadeAdmin && !hasAdminDbAccess(existing.role)) {
        existing.role = "Admin Assistant";
        existing.branchName = existing.branchName || "GELV INC Advertising";
        existing.branchCode = existing.branchCode || "GELV-01";
      }
      existing.adminDbAccess = hasEmployeeAdminAccess(existing);
      saveUserProvisioningJson(existing, "User Session Sync");
      saveData();
      return res.json({ success: true, message: "Employee session synced", data: existing });
    }

    const assignedRole = isJadeAdmin
      ? "Admin Assistant"
      : "Probationary Employee";
    const newEmp: EmployeeAccount = {
      id: `EMP-${Date.now().toString().slice(-4)}`,
      uid: `uid-${Date.now()}`,
      name: name || email.split("@")[0],
      email: normalizedEmail,
      branchName: isJadeAdmin ? "GELV INC Advertising" : (branchName || "GELV INC Advertising"),
      branchCode: isJadeAdmin ? "GELV-01" : (branchCode || "GELV-01"),
      role: assignedRole,
      adminDbAccess: isJadeAdmin ? true : false,
      department: isJadeAdmin ? "Administration" : "Probationary",
      status: "Active",
      authProvider: (authProvider as any) || "google",
      createdAt: new Date().toISOString(),
      lastLogin: new Date().toISOString(),
      picture: picture || undefined,
      recoveryNote: isJadeAdmin
        ? "Auto-registered via authenticated sign-in"
        : "Auto-registered as Probationary Employee (no admin access)"
    };

    employeesDb.unshift(newEmp);
    const { filename: provFileName, payload: provPayload } = saveUserProvisioningJson(newEmp, "User Authentication Self-Registration");
    saveData();

    res.status(201).json({
      success: true,
      message: "New employee auto-registered and provisioning JSON created",
      data: newEmp,
      provisionedFile: provFileName,
      provisionedJson: provPayload
    });
  });

  // GET /api/admin/provisioned-users - List all generated user provisioning JSON files
  app.get("/api/admin/provisioned-users", (_req, res) => {
    try {
      if (!fs.existsSync(PROVISIONED_USERS_DIR)) {
        fs.mkdirSync(PROVISIONED_USERS_DIR, { recursive: true });
      }

      const files = fs.readdirSync(PROVISIONED_USERS_DIR).filter(f => f.endsWith(".json"));
      const records = files.map(file => {
        const fullPath = path.join(PROVISIONED_USERS_DIR, file);
        const stats = fs.statSync(fullPath);
        let content: any = null;
        try {
          content = JSON.parse(fs.readFileSync(fullPath, "utf-8"));
        } catch {
          // invalid json fallback
        }
        return {
          fileName: file,
          sizeBytes: stats.size,
          createdAt: stats.birthtime,
          updatedAt: stats.mtime,
          employeeId: content?.employeeId || file.split("_")[0],
          name: content?.name || "Unknown",
          email: content?.email || "Unknown",
          role: content?.role || "Staff",
          branchName: content?.branchName || "HQ",
          provisionedAt: content?.provisionedAt || stats.birthtime,
          provisionedBy: content?.provisionedBy || "HQ Administrator",
          content
        };
      }).sort((a, b) => new Date(b.provisionedAt).getTime() - new Date(a.provisionedAt).getTime());

      res.json({
        success: true,
        count: records.length,
        data: records,
        directory: ".data/provisioned_users"
      });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message || "Failed to list provisioned user files" });
    }
  });

  // GET /api/admin/provisioned-users/:filename - Download or view specific JSON file
  app.get("/api/admin/provisioned-users/:filename", (req, res) => {
    try {
      const filename = path.basename(req.params.filename);
      const filePath = path.join(PROVISIONED_USERS_DIR, filename);

      if (!fs.existsSync(filePath)) {
        return res.status(404).json({ success: false, error: "Provisioned user JSON file not found" });
      }

      if (req.query.download === "true") {
        res.setHeader("Content-Disposition", `attachment; filename="${filename}"`);
        res.setHeader("Content-Type", "application/json");
        return res.sendFile(filePath);
      }

      const raw = fs.readFileSync(filePath, "utf-8");
      const json = JSON.parse(raw);
      res.json({ success: true, fileName: filename, data: json });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message || "Failed to read provisioned user JSON file" });
    }
  });

  // GET /api/admin/provisioned-users/by-id/:id - Fetch or generate JSON for employee
  app.get("/api/admin/provisioned-users/by-id/:id", (req, res) => {
    try {
      const emp = employeesDb.find(
        e => e.id === req.params.id || e.uid === req.params.id || e.email.toLowerCase() === req.params.id.toLowerCase()
      );
      if (!emp) {
        return res.status(404).json({ success: false, error: "Employee account not found" });
      }

      const { filename, payload } = saveUserProvisioningJson(emp, "HQ User Query Archive");
      res.json({ success: true, fileName: filename, data: payload });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message });
    }
  });

  // GET /api/admin/gas-migration/files - Serve the migrated Google Apps Script project files
  app.get("/api/admin/gas-migration/files", (_req, res) => {
    try {
      const gasDir = path.join(process.cwd(), "google-apps-script");
      const fileSpecs = [
        {
          fileName: "Code.gs",
          language: "javascript",
          description: "Server-side Google Apps Script backend (Google Sheets DB, Drive JSON provisioning, MailApp HQ/branch dispatch, RBAC & Temp Trainee Clearance)",
        },
        {
          fileName: "index.html",
          language: "html",
          description: "Complete Google Apps Script HTML Service UI (Catalog, Branch Request Portal, Profile/Settings, Admin Sub-Strain Console)",
        },
        {
          fileName: "appsscript.json",
          language: "json",
          description: "Google Apps Script V8 manifest with Asia/Manila timezone and Sheets, Drive, Mail, Userinfo scopes",
        },
        {
          fileName: "README.md",
          language: "markdown",
          description: "Deployment guide for script.google.com and clasp CLI",
        },
      ];

      const data = fileSpecs
        .filter((spec) => fs.existsSync(path.join(gasDir, spec.fileName)))
        .map((spec) => {
          const fullPath = path.join(gasDir, spec.fileName);
          const content = fs.readFileSync(fullPath, "utf-8");
          const stats = fs.statSync(fullPath);
          return {
            fileName: spec.fileName,
            language: spec.language,
            description: spec.description,
            sizeBytes: stats.size,
            lineCount: content.split("\n").length,
            content,
          };
        });

      res.json({ success: true, count: data.length, data });
    } catch (err: any) {
      res.status(500).json({ success: false, error: err.message || "Failed to read Google Apps Script files" });
    }
  });

  // === NOTEBOOKLM WORKSPACE ROUTES (SERVER-SIDE GEMINI + TTS) ===
  app.use(
    "/api/notebooks",
    createNotebookRouter({
      getInventory: () => inventoryDb,
      getBranchRequests: () => branchRequestsDb,
      getAuditLogs: () => auditLogs,
      getEmployees: () => employeesDb,
    })
  );

  // === LIVE SYNC VERSION ENDPOINT ===
  const serverStartIso = new Date().toISOString();
  app.get("/api/version", (_req, res) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    try {
      const versionFilePath = path.join(process.cwd(), "dist", "version.json");
      if (fs.existsSync(versionFilePath)) {
        const raw = fs.readFileSync(versionFilePath, "utf-8");
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed.buildId === "string") {
          return res.json(parsed);
        }
      }
    } catch {
      // fall through to runtime fallback
    }
    return res.json({
      buildId: process.env.NODE_ENV === "production" ? serverStartIso : "dev",
      builtAt: serverStartIso,
    });
  });

  // Guard unmatched /api/* requests with JSON 404 instead of SPA HTML
  app.use("/api", (_req, res) => {
    res.status(404).json({ success: false, error: "API route not found" });
  });

  // === VITE / STATIC MIDDLEWARE ===
  if (process.env.NODE_ENV !== "production") {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.join(process.cwd(), "dist");
    const setNoStoreHeaders = (res: express.Response) => {
      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");
    };

    app.use(
      express.static(distPath, {
        index: false,
        setHeaders: (res, filePath) => {
          const baseName = path.basename(filePath).toLowerCase();
          if (baseName === "index.html" || baseName === "version.json" || baseName === "404.html") {
            setNoStoreHeaders(res);
          } else if (filePath.includes(`${path.sep}assets${path.sep}`)) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          }
        },
      })
    );

    // Return true 404 for missing static assets instead of HTML fallback
    app.get("/assets/*", (_req, res) => {
      res.status(404).end();
    });

    app.get("*", (_req, res) => {
      setNoStoreHeaders(res);
      res.sendFile(path.join(distPath, "index.html"));
    });
  }

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
