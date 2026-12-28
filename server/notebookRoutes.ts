import express from "express";
import fs from "fs";
import path from "path";
import { GoogleGenAI } from "@google/genai";
import type {
  AdItem,
  BranchRequest,
  EmployeeAccount,
  NotebookSource,
  NotebookWorkspace,
  StockAuditLog,
} from "../src/types";
import { getItemStockCondition } from "../src/utils/stockThresholds";
import { OFFICIAL_BRANCHES } from "../src/data/branches";
import { buildMaterialStockMarkdownTables, isApprovedRequestStatus } from "../src/utils/materialStockReport";

const DATA_DIR = path.join(process.cwd(), ".data");
const NOTEBOOKS_FILE = path.join(DATA_DIR, "notebooks.json");

// Shared module-scope Gemini clients (server-side only)
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

// Dedicated v1beta client for Gemini 3.8 TTS Audio Overviews
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: { headers: { "User-Agent": "aistudio-build" } },
});

export interface NotebookRouteDeps {
  getInventory: () => AdItem[];
  getBranchRequests: () => BranchRequest[];
  getAuditLogs: () => StockAuditLog[];
  getEmployees: () => EmployeeAccount[];
}

function createDefaultNotebook(): NotebookWorkspace {
  const now = new Date().toISOString();
  return {
    id: "nb-gelv-supply-chain",
    title: "GELV Supply Chain Knowledge Base",
    description:
      "Grounded research notebook linked live to inventory stock levels, low/critical alerts, branch requisitions, and audit logs.",
    sources: [
      {
        id: "src-live-inventory",
        title: "Live Inventory Catalog & Thresholds",
        type: "portal_inventory",
        content: "Automatically synced from the live GELV INC inventory catalog.",
        enabled: true,
        addedAt: now,
      },
      {
        id: "src-live-requests",
        title: "Branch Requisitions & Dispatch Log",
        type: "portal_requests",
        content: "Automatically synced from live branch material requisitions.",
        enabled: true,
        addedAt: now,
      },
      {
        id: "src-live-logs",
        title: "Inventory Audit & Duplicate-SKU Guard Log",
        type: "portal_logs",
        content: "Automatically synced from recent stock adjustments and auto-deleted duplicate SKUs.",
        enabled: true,
        addedAt: now,
      },
      {
        id: "src-live-branches",
        title: "Official Branch Directory",
        type: "portal_branches",
        content: "Official GELV INC HQ and branch network directory.",
        enabled: false,
        addedAt: now,
      },
      {
        id: "src-live-employees",
        title: "Employee Accounts & Roles Directory",
        type: "portal_employees",
        content: "Sanitized summary of employee accounts, branches, roles, and statuses (passwords and tokens excluded).",
        enabled: true,
        addedAt: now,
      },
    ],
    messages: [],
    notes: [],
    createdAt: now,
    updatedAt: now,
    createdBy: "GELV INC HQ",
  };
}

function ensurePortalEmployeeSource(list: NotebookWorkspace[]): NotebookWorkspace[] {
  const now = new Date().toISOString();
  return list.map((nb) => {
    const hasEmp = (nb.sources || []).some((s) => s.type === "portal_employees");
    if (hasEmp) return nb;
    return {
      ...nb,
      sources: [
        ...(nb.sources || []),
        {
          id: `src-live-employees-${nb.id}`,
          title: "Employee Accounts & Roles Directory",
          type: "portal_employees",
          content: "Sanitized summary of employee accounts, branches, roles, and statuses (passwords and tokens excluded).",
          enabled: true,
          addedAt: now,
        },
      ],
    };
  });
}

function loadNotebooks(): NotebookWorkspace[] {
  try {
    if (fs.existsSync(NOTEBOOKS_FILE)) {
      const raw = fs.readFileSync(NOTEBOOKS_FILE, "utf-8");
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return ensurePortalEmployeeSource(parsed);
      }
    }
  } catch (err) {
    console.warn("Could not read notebooks.json, initializing starter notebook:", err);
  }
  const initial = [createDefaultNotebook()];
  saveNotebooks(initial);
  return initial;
}

function saveNotebooks(list: NotebookWorkspace[]): void {
  try {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    // Strip large inline audio blobs from disk JSON if a workspace has many notes
    const compact = list.map((nb) => ({
      ...nb,
      notes: (nb.notes || []).map((n) => ({
        ...n,
        audioBase64: n.audioBase64 ? undefined : undefined,
      })),
    }));
    fs.writeFileSync(NOTEBOOKS_FILE, JSON.stringify(compact, null, 2), "utf-8");
  } catch (err) {
    console.error("Failed to persist notebooks.json:", err);
  }
}

function buildLiveInventorySourceText(items: AdItem[]): string {
  const totalUnits = items.reduce((sum, i) => sum + Number(i.stock || 0), 0);
  const critical = items.filter((i) => getItemStockCondition(i).isCritical);
  const needsOrdering = items.filter((i) => {
    const c = getItemStockCondition(i);
    return c.needsOrdering && !c.isCritical;
  });

  const lines = items.slice(0, 180).map((item) => {
    const cond = getItemStockCondition(item);
    return `- [${item.sku || "NO-SKU"}] ${item.title} | Cat: ${item.category} | Brand: ${item.brand || "N/A"} | Stock: ${item.stock} ${item.unit || "units"} | Low≤${cond.lowThreshold} | Crit≤${cond.criticalThreshold} | Condition: ${cond.label} | Loc: ${item.location || "HQ"}`;
  });

  return [
    `LIVE INVENTORY SUMMARY (${new Date().toISOString()})`,
    `Total SKUs/Items: ${items.length} | Total Active Units: ${totalUnits}`,
    `Critical / Sold-Out Items: ${critical.length} | Needs Ordering Items: ${needsOrdering.length}`,
    critical.length > 0
      ? `Urgent Critical SKUs: ${critical.slice(0, 20).map((i) => `${i.title} (${i.sku || "NO-SKU"}: ${i.stock})`).join("; ")}`
      : "Urgent Critical SKUs: None",
    "",
    "ITEM DETAILS:",
    ...lines,
  ].join("\n");
}

function buildLiveRequestsSourceText(requests: BranchRequest[]): string {
  if (!requests.length) return "No branch requisitions currently recorded.";
  const lines = requests.slice(0, 60).map((req) => {
    const itemsSummary = (req.items || [])
      .map((i) => `${i.sku ? `[${i.sku}] ` : ""}${i.itemTitle} x${i.requestedQuantity}`)
      .join(", ");
    const approvedInfo = isApprovedRequestStatus(req.status)
      ? ` | APPROVED REQUEST ATTRIBUTION: Branch=${req.branchName} (${req.branchCode}), Requested By=${req.requesterName} (${req.requesterEmail}), Shipping=${req.shippingStatus || "Preparing for Dispatch"}, StockDeducted=${req.stockDeducted ? "Yes (Dispatched / Left HQ)" : "No (Still at HQ)"}`
      : ` | Not Approved (exclude from approved stock attribution)`;
    return `- ${req.id} | ${req.branchName} (${req.branchCode}) | Status: ${req.status}${approvedInfo} | Priority: ${req.priority} | Needed By: ${req.requiredByDate} | Items: ${itemsSummary} | Purpose: ${req.purpose}`;
  });
  return [`LIVE BRANCH REQUISITIONS (${requests.length} total, showing up to 60):`, ...lines].join("\n");
}

function buildLiveLogsSourceText(logs: StockAuditLog[], items: AdItem[], requests: BranchRequest[]): string {
  if (!logs.length && !items.length && !requests.length) {
    return "No audit logs currently recorded.";
  }
  const { skuBreakdownTable, stockChangesTable, approvedAllocationsTable } =
    buildMaterialStockMarkdownTables(logs, items, requests);
  const lines = logs.slice(0, 60).map(
    (log) =>
      `- ${log.timestamp} | ${log.itemTitle} | ${log.previousStock} -> ${log.newStock} | By: ${log.updatedBy} | Reason: ${log.reason}`
  );
  return [
    `PER-SKU STOCK CHANGES & REQUESTERS TABLE (Exact stock changes per SKU; requester list ONLY from approved requests):`,
    skuBreakdownTable,
    "",
    `MATERIAL STOCK CHANGES TABLE (Branch & Requester ONLY for approved requests):`,
    stockChangesTable,
    "",
    `APPROVED BRANCH ALLOCATIONS TABLE (Approved Requests Only):`,
    approvedAllocationsTable,
    "",
    logs.length > 0
      ? `RAW RECENT AUDIT LOGS (${logs.length} total, showing up to 60):\n${lines.join("\n")}`
      : "RAW RECENT AUDIT LOGS: None currently recorded.",
  ].join("\n");
}

function buildLiveBranchesSourceText(): string {
  return [
    "OFFICIAL GELV INC BRANCH DIRECTORY:",
    ...OFFICIAL_BRANCHES.map(
      (b) => `- ${b.name} (${b.code}) | ${b.location}`
    ),
  ].join("\n");
}

function buildLiveEmployeesSourceText(employees: EmployeeAccount[]): string {
  if (!employees.length) return "No employee accounts currently recorded.";
  const byStatus = new Map<string, number>();
  const byRole = new Map<string, number>();
  const byBranch = new Map<string, number>();
  let activeTempClearanceCount = 0;
  const nowMs = Date.now();

  for (const emp of employees) {
    const st = emp.status || "Active";
    byStatus.set(st, (byStatus.get(st) || 0) + 1);
    const role = emp.role || "Unassigned";
    byRole.set(role, (byRole.get(role) || 0) + 1);
    const branch = emp.branchName || emp.branchCode || "HQ";
    byBranch.set(branch, (byBranch.get(branch) || 0) + 1);
    if (
      emp.temporaryAdminClearance?.active &&
      !emp.temporaryAdminClearance.revokedAt &&
      new Date(emp.temporaryAdminClearance.expiresAt).getTime() > nowMs
    ) {
      activeTempClearanceCount++;
    }
  }

  // Strictly omit sensitive credentials (tempPassword, resetRecoveryToken)
  const lines = employees.slice(0, 120).map((emp) => {
    const hasTemp =
      emp.temporaryAdminClearance?.active &&
      !emp.temporaryAdminClearance.revokedAt &&
      new Date(emp.temporaryAdminClearance.expiresAt).getTime() > nowMs;
    return `- ${emp.name} (${emp.email}) | Role: ${emp.role || "N/A"} | Branch: ${emp.branchName} (${emp.branchCode}) | Status: ${emp.status} | Provider: ${emp.authProvider}${hasTemp ? " | Active Temp Admin Clearance" : ""} | Last Login: ${emp.lastLogin || "Never"}`;
  });

  return [
    `LIVE EMPLOYEE MANAGEMENT SUMMARY (${employees.length} accounts total)`,
    `By Status: ${Array.from(byStatus.entries()).map(([k, v]) => `${k}: ${v}`).join(", ")}`,
    `By Role: ${Array.from(byRole.entries()).map(([k, v]) => `${k}: ${v}`).join(", ")}`,
    `By Branch: ${Array.from(byBranch.entries()).map(([k, v]) => `${k}: ${v}`).join(", ")}`,
    `Active Temporary Admin Clearances: ${activeTempClearanceCount}`,
    "",
    "EMPLOYEE ROSTER (credentials excluded):",
    ...lines,
  ].join("\n");
}

function assembleSourceContext(
  sources: NotebookSource[],
  deps: NotebookRouteDeps
): { contextText: string; activeTitles: string[] } {
  const enabled = (sources || []).filter((s) => s && s.enabled !== false);
  const blocks: string[] = [];
  const activeTitles: string[] = [];

  for (const src of enabled) {
    let body = "";
    if (src.type === "portal_inventory") {
      body = buildLiveInventorySourceText(deps.getInventory());
    } else if (src.type === "portal_requests") {
      body = buildLiveRequestsSourceText(deps.getBranchRequests());
    } else if (src.type === "portal_logs") {
      body = buildLiveLogsSourceText(deps.getAuditLogs(), deps.getInventory(), deps.getBranchRequests());
    } else if (src.type === "portal_branches") {
      body = buildLiveBranchesSourceText();
    } else if (src.type === "portal_employees") {
      body = buildLiveEmployeesSourceText(deps.getEmployees());
    } else {
      body = String(src.content || "").slice(0, 20000);
    }

    if (body.trim()) {
      activeTitles.push(src.title);
      blocks.push(`=== SOURCE: ${src.title} ===\n${body}\n=== END SOURCE: ${src.title} ===`);
    }
  }

  return {
    contextText: blocks.join("\n\n").slice(0, 90000),
    activeTitles,
  };
}

function extractGeminiError(err: any): { status: number; message: string } {
  const raw = err?.message || String(err || "Gemini request failed");
  const lower = raw.toLowerCase();
  if (lower.includes("api_key_invalid") || lower.includes("permission_denied") || lower.includes("403")) {
    return {
      status: 403,
      message: "Gemini API key was rejected or lacks permission. Please verify your API key in Settings > Secrets.",
    };
  }
  if (lower.includes("resource_exhausted") || lower.includes("429") || lower.includes("quota")) {
    return {
      status: 429,
      message: "Gemini API quota exceeded. Please try again later or select a billing-enabled key in Settings > Secrets.",
    };
  }
  return { status: 500, message: raw };
}

export function createNotebookRouter(deps: NotebookRouteDeps): express.Router {
  const router = express.Router();
  router.use((req, res, next) => {
    res.setHeader("Access-Control-Allow-Origin", "*");
    res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, x-user-email, x-user-role, x-admin-auth");
    if (req.method === "OPTIONS") {
      return res.status(204).end();
    }
    next();
  });
  router.use(express.json({ limit: "2mb" }));

  let notebooks: NotebookWorkspace[] = loadNotebooks();

  router.get("/", (_req, res) => {
    res.json({ success: true, data: notebooks });
  });

  router.post("/", (req, res) => {
    const title = typeof req.body?.title === "string" ? req.body.title.trim() : "";
    if (!title) {
      return res.status(400).json({ success: false, error: "Notebook title is required." });
    }
    const now = new Date().toISOString();
    const created: NotebookWorkspace = {
      id: `nb-${Date.now()}`,
      title: title.slice(0, 120),
      description: typeof req.body?.description === "string" ? req.body.description.trim().slice(0, 300) : "",
      sources: Array.isArray(req.body?.sources) && req.body.sources.length > 0
        ? req.body.sources
        : [
            {
              id: `src-inv-${Date.now()}`,
              title: "Live Inventory Catalog & Thresholds",
              type: "portal_inventory",
              content: "Automatically synced from the live GELV INC inventory catalog.",
              enabled: true,
              addedAt: now,
            },
          ],
      messages: [],
      notes: [],
      createdAt: now,
      updatedAt: now,
      createdBy: typeof req.body?.createdBy === "string" ? req.body.createdBy : "Portal User",
    };
    notebooks.unshift(created);
    saveNotebooks(notebooks);
    res.status(201).json({ success: true, data: created });
  });

  router.put("/:id", (req, res) => {
    const idx = notebooks.findIndex((n) => n.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: "Notebook not found." });
    }
    const existing = notebooks[idx];
    const updated: NotebookWorkspace = {
      ...existing,
      title: typeof req.body?.title === "string" && req.body.title.trim()
        ? req.body.title.trim().slice(0, 120)
        : existing.title,
      description: typeof req.body?.description === "string"
        ? req.body.description.trim().slice(0, 300)
        : existing.description,
      sources: Array.isArray(req.body?.sources) ? req.body.sources : existing.sources,
      messages: Array.isArray(req.body?.messages) ? req.body.messages.slice(-80) : existing.messages,
      notes: Array.isArray(req.body?.notes) ? req.body.notes.slice(0, 40) : existing.notes,
      updatedAt: new Date().toISOString(),
    };
    notebooks[idx] = updated;
    saveNotebooks(notebooks);
    res.json({ success: true, data: updated });
  });

  router.delete("/:id", (req, res) => {
    if (notebooks.length <= 1) {
      return res.status(400).json({
        success: false,
        error: "At least one notebook workspace must remain.",
      });
    }
    const idx = notebooks.findIndex((n) => n.id === req.params.id);
    if (idx === -1) {
      return res.status(404).json({ success: false, error: "Notebook not found." });
    }
    notebooks.splice(idx, 1);
    saveNotebooks(notebooks);
    res.json({ success: true });
  });

  // Grounded Q&A strictly citing enabled notebook sources
  router.post("/ask", async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        success: false,
        error: "Gemini API key is not configured. Please add it in Settings > Secrets.",
      });
    }

    const question = typeof req.body?.question === "string" ? req.body.question.trim() : "";
    const sources: NotebookSource[] = Array.isArray(req.body?.sources) ? req.body.sources : [];
    const history: Array<{ role: string; content: string }> = Array.isArray(req.body?.history)
      ? req.body.history.slice(-8)
      : [];

    if (!question) {
      return res.status(400).json({ success: false, error: "Question is required." });
    }

    const { contextText, activeTitles } = assembleSourceContext(sources, deps);
    if (!contextText) {
      return res.status(400).json({
        success: false,
        error: "Enable or upload at least one source before asking a question.",
      });
    }

    const historyText = history
      .map((m) => `${m.role === "assistant" ? "Assistant" : "User"}: ${String(m.content || "").slice(0, 1500)}`)
      .join("\n");

    const systemInstruction = [
      "You are the grounded reporting & research assistant inside the GELV INC Advertising NotebookLM workspace.",
      "Answer strictly from the provided SOURCES. Do not invent stock counts, SKUs, employee records, dates, or policies not supported by the sources.",
      "Never expose passwords, temporary passwords, or recovery tokens.",
      "When the user asks about employee management, inventory stocks, or branch requisitions (especially for a report, summary, overview, status, or breakdown), produce a well-structured Report with these sections: Title, Executive Summary, Key Metrics, Detailed Breakdown (bullet list or concise table rows), Risks / Action Items, and inline [Source: Exact Source Title] citations.",
      "If the sources do not contain the answer, clearly state what is missing.",
    ].join(" ");

    const promptInput = [
      contextText,
      historyText ? `\nRECENT CONVERSATION:\n${historyText}` : "",
      `\nUSER QUESTION:\n${question}`,
    ]
      .filter(Boolean)
      .join("\n\n");

    try {
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        system_instruction: systemInstruction,
        input: promptInput,
        store: false,
      });
      const answer = interaction.output_text?.trim();
      if (!answer) {
        return res.status(502).json({
          success: false,
          error: "Gemini returned an empty response. Please try rephrasing your question.",
        });
      }

      const cited = activeTitles.filter((title) =>
        answer.toLowerCase().includes(title.toLowerCase())
      );

      res.json({
        success: true,
        answer,
        citations: cited.length > 0 ? cited : activeTitles,
      });
    } catch (err: any) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ success: false, error: mapped.message });
    }
  });

  // Studio Guides: Briefing Doc, FAQ, Restock Action Plan
  router.post("/studio", async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        success: false,
        error: "Gemini API key is not configured. Please add it in Settings > Secrets.",
      });
    }

    const mode = String(req.body?.mode || "briefing");
    const sources: NotebookSource[] = Array.isArray(req.body?.sources) ? req.body.sources : [];
    const { contextText, activeTitles } = assembleSourceContext(sources, deps);

    if (!contextText) {
      return res.status(400).json({
        success: false,
        error: "Enable or add at least one source before generating a Studio guide.",
      });
    }

    const modePrompts: Record<string, { title: string; instruction: string }> = {
      briefing: {
        title: "Executive Briefing Doc",
        instruction:
          "Write a concise Executive Briefing Doc with: 1) Key Snapshot, 2) Critical Risks & Low-Stock Alerts, 3) Notable Branch Activity & Audit Signals, 4) Recommended Priorities. Cite [Source: ...] inline.",
      },
      faq: {
        title: "Operations FAQ Guide",
        instruction:
          "Create a practical Operations FAQ with 6 to 8 sharp Q&A entries grounded strictly in the sources (covering stock availability, SKUs, critical items, pending requisitions, and procedures). Cite [Source: ...] inline.",
      },
      restock_plan: {
        title: "Restock & Procurement Action Plan",
        instruction:
          "Create a prioritized Restock & Procurement Action Plan grouped by Immediate (Critical/Sold-Out), Short-Term (Needs Ordering), and Operational Checks (branch requests, duplicate-SKU audit notes). Include exact SKU codes and counts.",
      },
      employee_report: {
        title: "Employee Management Report",
        instruction:
          "Generate a formal Employee Management Report grounded strictly in the sources with: 1) Executive Summary, 2) Account Status Breakdown (Active, Locked, Suspended, Pending Verification), 3) Role & Branch Headcount Distribution, 4) Active Temporary Admin Clearances & Sign-In Activity, 5) Recommended HR/Admin Actions. Do not include any passwords or recovery tokens. Cite [Source: ...] inline.",
      },
      inventory_report: {
        title: "Material Report (Stock Changes Sheet)",
        instruction:
          "Generate a formal Material Update & Stocks Report grounded strictly in the sources with: 1) Executive Summary & KPI Totals, 2) A Markdown table titled 'Per-SKU Stock Changes & Requesters (Approved Requests Only)' showing exact stock number changes per SKU (columns: SKU | Material | Current Stock | Added | Deducted | Net Change | Last Change | Approved Qty | Requested By (Approved Requests Only)) — explicitly list every requester's name, branch, quantity, and requisition ID per SKU ONLY for approved requests (use '—' if none), 3) A Markdown table titled 'Material Stock Changes Sheet' explaining every stock change (columns: Date | SKU | Material | Prev | Change | New | Type | Approved Branch | Requested By | Requisition | Explanation) — ONLY populate Approved Branch and Requested By when linked to an approved request (otherwise use '—'), 4) A Markdown table titled 'Approved Branch Allocations (Approved Requests Only)' enumerating which branch and who specifically requested stock per SKU, plus whether stock has been deducted from HQ (only deducted once status enters Dispatched / leaves HQ), 5) Stock Health & Category Breakdown, 6) Urgent Restock List & Action Items. Cite [Source: ...] inline.",
      },
      requisitions_report: {
        title: "Branch Requisitions Report",
        instruction:
          "Generate a formal Branch Requisitions Report grounded strictly in the sources with: 1) Executive Summary, 2) Status & Priority Breakdown, 3) Branch-by-Branch Activity, 4) Most Requested Materials & Pending HQ Approvals, 5) Fulfillment Risks & Next Steps. Cite [Source: ...] inline.",
      },
      operations_report: {
        title: "Combined Operations Report",
        instruction:
          "Generate a comprehensive Combined Operations Report covering Employee Management, Inventory Stocks, and Branch Requisitions with: 1) Executive Overview, 2) Employee Management Highlights, 3) Inventory Stocks & Critical Alerts, 4) Branch Requisitions & Fulfillment Status, 5) Cross-Team Priority Action Plan. Cite [Source: ...] inline.",
      },
    };

    const selected = modePrompts[mode] || modePrompts.briefing;

    try {
      const interaction = await ai.interactions.create({
        model: "gemini-helium",
        system_instruction:
          "You are the NotebookLM Studio generator for GELV INC Advertising. Ground every claim, count, and SKU strictly in the provided sources.",
        input: `${contextText}\n\nTASK:\n${selected.instruction}`,
        store: false,
      });

      const content = interaction.output_text?.trim();
      if (!content) {
        return res.status(502).json({
          success: false,
          error: "Gemini returned an empty Studio artifact.",
        });
      }

      res.json({
        success: true,
        title: selected.title,
        mode,
        content,
        citations: activeTitles,
      });
    } catch (err: any) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ success: false, error: mapped.message });
    }
  });

  // Real Dual-Speaker NotebookLM-style Audio Overview (Script via gemini-helium + WAV via gemini-3.8-flash-tts)
  router.post("/audio-overview", async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      return res.status(503).json({
        success: false,
        error: "Gemini API key is not configured. Please add it in Settings > Secrets.",
      });
    }

    const sources: NotebookSource[] = Array.isArray(req.body?.sources) ? req.body.sources : [];
    const { contextText } = assembleSourceContext(sources, deps);

    if (!contextText) {
      return res.status(400).json({
        success: false,
        error: "Enable or add at least one source before generating an Audio Overview.",
      });
    }

    try {
      const scriptInteraction = await ai.interactions.create({
        model: "gemini-helium",
        system_instruction:
          "Write a natural, punchy 6-to-8 turn dual-speaker Audio Overview podcast briefing summarizing the GELV INC sources. Speakers must be exactly 'Host A' and 'Host B'. Keep total spoken words around 140 to 190 words. Ground every number and SKU in the sources.",
        input: `${contextText}\n\nGenerate the dual-speaker podcast turns as JSON.`,
        store: false,
        response_format: {
          type: "text",
          mime_type: "application/json",
          schema: {
            type: "object",
            properties: {
              title: { type: "string" },
              turns: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    speaker: { type: "string", enum: ["Host A", "Host B"] },
                    style: { type: "string" },
                    line: { type: "string" },
                  },
                  required: ["speaker", "style", "line"],
                },
              },
            },
            required: ["title", "turns"],
          },
        },
      });

      const parsed = JSON.parse(scriptInteraction.output_text?.trim() || "{}");
      const turns: Array<{ speaker: string; style: string; line: string }> = Array.isArray(parsed.turns)
        ? parsed.turns.slice(0, 10)
        : [];

      if (turns.length === 0) {
        return res.status(502).json({
          success: false,
          error: "Could not produce an Audio Overview script from the selected sources.",
        });
      }

      const transcript = turns.map((t) => `${t.speaker}: ${t.line}`).join("\n\n");

      const ttsInteraction = await audioAi.interactions.create({
        model: "gemini-3.8-flash-tts",
        input: turns.map((turn) => ({
          type: "text" as const,
          text: `${turn.speaker}: ${turn.line}`,
          annotations: [
            {
              type: "speech_metadata" as const,
              speaker: turn.speaker === "Host B" ? "Host B" : "Host A",
              style: turn.style || (turn.speaker === "Host B" ? "Sharp, analytical co-host" : "Warm, energetic host"),
            },
          ],
        })),
        response_format: { type: "audio" },
        generation_config: {
          speech_config: {
            speakers: [
              { speaker: "Host A", voice: "Puck" },
              { speaker: "Host B", voice: "Kore" },
            ],
          },
        },
        store: false,
      });

      const audioData = ttsInteraction.output_audio?.data;
      if (!audioData) {
        return res.status(502).json({
          success: false,
          error: "Audio synthesis completed without audio data. Please try again.",
        });
      }

      res.json({
        success: true,
        title: parsed.title || "Supply Chain Audio Overview",
        script: transcript,
        audioBase64: audioData,
        audioMimeType: ttsInteraction.output_audio?.mime_type || "audio/wav",
      });
    } catch (err: any) {
      const mapped = extractGeminiError(err);
      res.status(mapped.status).json({ success: false, error: mapped.message });
    }
  });

  return router;
}
