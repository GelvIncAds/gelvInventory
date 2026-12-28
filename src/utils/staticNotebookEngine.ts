import type {
  AdItem,
  BranchRequest,
  EmployeeAccount,
  NotebookSource,
  StockAuditLog,
} from "../types";
import { OFFICIAL_BRANCHES } from "../data/branches";
import { hasActiveTemporaryClearance, hasAdminDbAccess } from "./roleAccess";
import { getItemStockCondition } from "./stockThresholds";
import { buildMaterialStockMarkdownTables } from "./materialStockReport";

export type NotebookReportMode =
  | "briefing"
  | "faq"
  | "restock_plan"
  | "employee_report"
  | "inventory_report"
  | "requisitions_report"
  | "operations_report";

export interface StaticPortalContext {
  items: AdItem[];
  branchRequests: BranchRequest[];
  auditLogs: StockAuditLog[];
  employees?: EmployeeAccount[];
}

export interface StaticAudioTurn {
  speaker: "Host A" | "Host B";
  line: string;
}

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
  "have", "has", "had", "do", "does", "did", "will", "would", "shall",
  "should", "can", "could", "may", "might", "must", "to", "of", "in",
  "for", "on", "with", "at", "by", "from", "about", "as", "into", "like",
  "through", "after", "over", "between", "out", "against", "during",
  "without", "before", "under", "around", "among", "what", "which", "who",
  "whom", "this", "that", "these", "those", "am", "and", "but", "if", "or",
  "because", "until", "while", "how", "when", "where", "why", "any", "all",
  "me", "my", "our", "your", "give", "show", "tell", "list", "quick", "find",
]);

function tokenizeQuery(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
}

function getEmployeeBreakdown(employees: EmployeeAccount[]) {
  const byStatus: Record<string, number> = {
    Active: 0,
    Locked: 0,
    Suspended: 0,
    "Pending Verification": 0,
  };
  const byRole = new Map<string, number>();
  const byBranch = new Map<string, number>();
  const tempClearances: EmployeeAccount[] = [];
  const restricted: EmployeeAccount[] = [];
  let adminAccessCount = 0;

  for (const emp of employees) {
    const status = emp.status || "Active";
    byStatus[status] = (byStatus[status] || 0) + 1;
    if (status !== "Active") {
      restricted.push(emp);
    }

    const role = emp.role || "Unassigned";
    byRole.set(role, (byRole.get(role) || 0) + 1);

    const branchKey = `${emp.branchName || "Unassigned"} (${emp.branchCode || "N/A"})`;
    byBranch.set(branchKey, (byBranch.get(branchKey) || 0) + 1);

    if (hasActiveTemporaryClearance(emp.temporaryAdminClearance)) {
      tempClearances.push(emp);
    }
    if (hasAdminDbAccess(emp.role, emp.temporaryAdminClearance)) {
      adminAccessCount += 1;
    }
  }

  return {
    total: employees.length,
    byStatus,
    byRole,
    byBranch,
    tempClearances,
    restricted,
    adminAccessCount,
  };
}

function getRequisitionsBreakdown(branchRequests: BranchRequest[]) {
  const byStatus = new Map<string, number>();
  const byPriority = new Map<string, number>();
  const byBranch = new Map<string, number>();
  let totalRequestedUnits = 0;

  for (const req of branchRequests) {
    byStatus.set(req.status, (byStatus.get(req.status) || 0) + 1);
    byPriority.set(req.priority, (byPriority.get(req.priority) || 0) + 1);
    const branchKey = `${req.branchName} (${req.branchCode})`;
    byBranch.set(branchKey, (byBranch.get(branchKey) || 0) + 1);
    for (const item of req.items || []) {
      totalRequestedUnits += Number(item.requestedQuantity || 0);
    }
  }

  const pending = branchRequests.filter((r) => r.status === "Pending HQ Review");
  const urgent = branchRequests.filter(
    (r) =>
      r.status !== "Completed" &&
      r.status !== "Declined" &&
      (r.priority === "Emergency Restock" || r.priority === "High Priority")
  );

  return {
    total: branchRequests.length,
    totalRequestedUnits,
    byStatus,
    byPriority,
    byBranch,
    pending,
    urgent,
  };
}

export function resolveLiveSourceText(
  src: NotebookSource,
  ctx: StaticPortalContext
): string {
  if (src.type === "portal_inventory") {
    const items = ctx.items || [];
    const totalUnits = items.reduce((s, i) => s + Number(i.stock || 0), 0);
    const critical = items.filter((i) => getItemStockCondition(i).isCritical);
    const needsOrder = items.filter((i) => {
      const c = getItemStockCondition(i);
      return c.needsOrdering && !c.isCritical;
    });

    const lines = [
      `Total Items: ${items.length} | Total Active Units: ${totalUnits}`,
      `Critical / Sold-Out: ${critical.length} | Needs Ordering: ${needsOrder.length}`,
      "",
      ...items.map((item) => {
        const cond = getItemStockCondition(item);
        return `- [${item.sku || "NO-SKU"}] ${item.title} | Category: ${item.category} | Brand: ${item.brand || "N/A"} | Stock: ${item.stock} ${item.unit || "units"} | Low ≤ ${cond.lowThreshold} | Crit ≤ ${cond.criticalThreshold} | Status: ${cond.label} | Location: ${item.location || "HQ"}`;
      }),
    ];
    return lines.join("\n");
  }

  if (src.type === "portal_requests") {
    const reqs = ctx.branchRequests || [];
    if (reqs.length === 0) {
      return "No branch requisitions currently cached locally. Sign in or connect the live server to sync requisitions.";
    }
    return [
      `Branch Requisitions: ${reqs.length}`,
      "",
      ...reqs.slice(0, 60).map((req) => {
        const itemList = (req.items || [])
          .map((i) => `${i.itemTitle} x${i.requestedQuantity}`)
          .join(", ");
        const approvedAttr =
          req.status === "Approved & Dispatched" || req.status === "Partial Delivery" || req.status === "Completed"
            ? ` | Approved Requester: ${req.requesterName} (${req.requesterEmail}) | Shipping: ${req.shippingStatus || "Preparing for Dispatch"} | Stock Deducted: ${req.stockDeducted ? "Yes" : "No (Pending Dispatch)"}`
            : "";
        return `- ${req.id} | ${req.branchName} (${req.branchCode}) | Status: ${req.status}${approvedAttr} | Priority: ${req.priority} | Needed By: ${req.requiredByDate} | Items: ${itemList} | Purpose: ${req.purpose}`;
      }),
    ].join("\n");
  }

  if (src.type === "portal_employees") {
    const employees = ctx.employees || [];
    if (employees.length === 0) {
      return "No employee directory records currently loaded in this session.";
    }
    const eb = getEmployeeBreakdown(employees);
    const roleSummary = Array.from(eb.byRole.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([r, c]) => `${r}: ${c}`)
      .join(", ");
    const branchSummary = Array.from(eb.byBranch.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([b, c]) => `${b}: ${c}`)
      .join(", ");

    // Strictly sanitized: never include tempPassword or resetRecoveryToken
    return [
      `Employee Directory Total: ${eb.total} | Admin DB Eligible: ${eb.adminAccessCount} | Active Temp Clearances: ${eb.tempClearances.length}`,
      `Status Counts: Active=${eb.byStatus.Active || 0}, Pending Verification=${eb.byStatus["Pending Verification"] || 0}, Locked=${eb.byStatus.Locked || 0}, Suspended=${eb.byStatus.Suspended || 0}`,
      `Roles: ${roleSummary}`,
      `Branches: ${branchSummary}`,
      "",
      ...employees.slice(0, 80).map((emp) => {
        const tempActive = hasActiveTemporaryClearance(emp.temporaryAdminClearance);
        const clearanceNote = tempActive
          ? ` | Temp Admin Clearance Until: ${emp.temporaryAdminClearance?.expiresAt}`
          : "";
        return `- ${emp.id} | ${emp.name} (${emp.email}) | Role: ${emp.role} | Branch: ${emp.branchName} (${emp.branchCode}) | Status: ${emp.status} | Provider: ${emp.authProvider} | Last Login: ${emp.lastLogin || "Never"}${clearanceNote}`;
      }),
    ].join("\n");
  }

  if (src.type === "portal_logs") {
    const logs = ctx.auditLogs || [];
    if (logs.length === 0) {
      return "No audit logs currently loaded in static mode. Stock changes and duplicate-SKU deletions made on the live server appear here when connected.";
    }
    return [
      `Recent Audit Logs: ${logs.length}`,
      "",
      ...logs.slice(0, 60).map(
        (log) =>
          `- ${log.timestamp} | ${log.itemTitle} | ${log.previousStock} -> ${log.newStock} | By: ${log.updatedBy} | Reason: ${log.reason}`
      ),
    ].join("\n");
  }

  if (src.type === "portal_branches") {
    return [
      `Official GELV INC Branches: ${OFFICIAL_BRANCHES.length}`,
      "",
      ...OFFICIAL_BRANCHES.map((b) => `- ${b.name} (${b.code}) — ${b.location}`),
    ].join("\n");
  }

  return String(src.content || "");
}

function getInventoryBreakdown(items: AdItem[]) {
  const totalUnits = items.reduce((sum, i) => sum + Number(i.stock || 0), 0);
  const critical = items.filter((i) => getItemStockCondition(i).isCritical);
  const needsOrdering = items.filter((i) => {
    const c = getItemStockCondition(i);
    return c.needsOrdering && !c.isCritical;
  });
  const healthy = items.filter((i) => !getItemStockCondition(i).needsOrdering);

  const byCategory = new Map<string, { items: number; units: number; alerts: number }>();
  for (const item of items) {
    const cur = byCategory.get(item.category) || { items: 0, units: 0, alerts: 0 };
    cur.items += 1;
    cur.units += Number(item.stock || 0);
    if (getItemStockCondition(item).needsOrdering) cur.alerts += 1;
    byCategory.set(item.category, cur);
  }

  return { totalUnits, critical, needsOrdering, healthy, byCategory };
}

function buildEmployeeReportText(
  employees: EmployeeAccount[],
  sourceTitle: string
): string {
  const generatedAt = new Date().toLocaleString();
  if (employees.length === 0) {
    return [
      `# Employee Management Report`,
      `Generated: ${generatedAt}`,
      "",
      "## Executive Summary",
      `No employee directory records are currently loaded in this browser session [Source: ${sourceTitle}]. Sign in with an HQ Admin account or connect the live server to sync the full directory.`,
      "",
      "## Risks / Action Items",
      "• Connect to the live backend or sign in as Admin to refresh employee accounts, roles, and active clearances.",
    ].join("\n");
  }

  const eb = getEmployeeBreakdown(employees);
  const roleLines = Array.from(eb.byRole.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([role, count]) => `• ${role}: ${count}`);
  const branchLines = Array.from(eb.byBranch.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([branch, count]) => `• ${branch}: ${count}`);

  const clearanceLines =
    eb.tempClearances.length > 0
      ? eb.tempClearances.map(
          (e) =>
            `• ${e.name} (${e.role}, ${e.branchCode}) — Expires: ${new Date(e.temporaryAdminClearance!.expiresAt).toLocaleString()}`
        )
      : ["• No active temporary admin clearances."];

  const restrictedLines =
    eb.restricted.length > 0
      ? eb.restricted.map(
          (e) => `• ${e.name} (${e.email}) — ${e.status} | ${e.role} @ ${e.branchName}`
        )
      : ["• All accounts are currently Active."];

  const actions: string[] = [];
  if (eb.byStatus["Pending Verification"] > 0) {
    actions.push(`• Verify ${eb.byStatus["Pending Verification"]} account(s) currently in Pending Verification status.`);
  }
  if (eb.byStatus.Locked > 0 || eb.byStatus.Suspended > 0) {
    actions.push(`• Audit ${eb.byStatus.Locked} Locked and ${eb.byStatus.Suspended} Suspended account(s) for reactivation or offboarding.`);
  }
  if (eb.tempClearances.length > 0) {
    actions.push(`• Review ${eb.tempClearances.length} active temporary admin clearance(s) before expiration.`);
  }
  if (actions.length === 0) {
    actions.push("• No urgent account restrictions or expiring clearances detected. Maintain periodic role audits.");
  }

  return [
    `# Employee Management Report`,
    `Generated: ${generatedAt}`,
    "",
    "## Executive Summary",
    `GELV INC currently tracks ${eb.total} employee account${eb.total === 1 ? "" : "s"} across ${eb.byBranch.size} branch location${eb.byBranch.size === 1 ? "" : "s"}, with ${eb.byStatus.Active || 0} active, ${eb.adminAccessCount} Admin DB-eligible, and ${eb.tempClearances.length} holding temporary trainee admin clearance [Source: ${sourceTitle}]. Passwords and recovery tokens are strictly excluded from this report.`,
    "",
    "## Key Metrics",
    `• Total Accounts: ${eb.total}`,
    `• Active: ${eb.byStatus.Active || 0} | Pending Verification: ${eb.byStatus["Pending Verification"] || 0} | Locked: ${eb.byStatus.Locked || 0} | Suspended: ${eb.byStatus.Suspended || 0}`,
    `• Admin DB Access Eligible: ${eb.adminAccessCount}`,
    `• Active Temporary Clearances: ${eb.tempClearances.length}`,
    "",
    "## Detailed Breakdown",
    "Roles:",
    ...roleLines,
    "",
    "Headcount by Branch:",
    ...branchLines,
    "",
    "Active Temporary Admin Clearances:",
    ...clearanceLines,
    "",
    "Non-Active / Flagged Accounts:",
    ...restrictedLines,
    "",
    "## Risks / Action Items",
    ...actions,
  ].join("\n");
}

function buildInventoryReportText(
  items: AdItem[],
  auditLogs: StockAuditLog[],
  branchRequests: BranchRequest[],
  sourceTitle: string,
  logSourceTitle?: string
): string {
  const generatedAt = new Date().toLocaleString();
  const stats = getInventoryBreakdown(items);
  const dupLogs = auditLogs.filter((l) =>
    `${l.itemTitle} ${l.reason}`.toLowerCase().includes("duplicate")
  );
  const {
    skuBreakdownTable,
    stockChangesTable,
    approvedAllocationsTable,
    skuRows,
    stockRows,
    approvedRows,
  } = buildMaterialStockMarkdownTables(auditLogs, items, branchRequests);

  const activeSkusWithActivity = skuRows.filter(
    (s) => s.movementCount > 0 || s.approvedRequesters.length > 0
  ).length;

  const catLines = Array.from(stats.byCategory.entries())
    .sort((a, b) => b[1].units - a[1].units)
    .map(
      ([cat, val]) =>
        `• ${cat}: ${val.units} units across ${val.items} SKU${val.items === 1 ? "" : "s"}${val.alerts ? ` (${val.alerts} alert${val.alerts === 1 ? "" : "s"})` : ""}`
    );

  const criticalLines =
    stats.critical.length > 0
      ? stats.critical.slice(0, 15).map((i) => {
          const c = getItemStockCondition(i);
          return `• [${i.sku || "NO-SKU"}] ${i.title} — ${i.stock} ${i.unit || "units"} (Crit ≤ ${c.criticalThreshold}, ${c.label})`;
        })
      : ["• No SKUs currently at critical or sold-out levels."];

  const lowLines =
    stats.needsOrdering.length > 0
      ? stats.needsOrdering.slice(0, 15).map((i) => {
          const c = getItemStockCondition(i);
          return `• [${i.sku || "NO-SKU"}] ${i.title} — ${i.stock} ${i.unit || "units"} (Low ≤ ${c.lowThreshold})`;
        })
      : ["• No additional SKUs currently marked Needs Ordering."];

  const actions: string[] = [];
  if (stats.critical.length > 0) {
    actions.push(`• Expedite purchase orders for ${stats.critical.length} critical/sold-out SKU(s) immediately.`);
  }
  if (stats.needsOrdering.length > 0) {
    actions.push(`• Schedule replenishment for ${stats.needsOrdering.length} low-stock SKU(s) below reorder thresholds.`);
  }
  const pendingDispatchApproved = approvedRows.filter((r) => !r.stockDeducted).length;
  if (pendingDispatchApproved > 0) {
    actions.push(`• ${pendingDispatchApproved} approved requisition(s) are still awaiting dispatch; HQ stock will automatically deduct once marked Dispatched / leaves HQ.`);
  }
  if (dupLogs.length > 0 && logSourceTitle) {
    actions.push(`• ${dupLogs.length} duplicate-SKU entry attempt(s) were automatically removed by the SKU guard [Source: ${logSourceTitle}].`);
  }
  if (actions.length === 0) {
    actions.push("• Stock health is balanced across all categories. Continue routine cycle counts.");
  }

  return [
    `# Material Update & Stocks Report`,
    `Generated: ${generatedAt}`,
    "",
    "## Executive Summary",
    `The catalog holds ${items.length} tracked SKU${items.length === 1 ? "" : "s"} totaling ${stats.totalUnits} active units across ${stats.byCategory.size} categories [Source: ${sourceTitle}]. ${stats.critical.length} item${stats.critical.length === 1 ? " is" : "s are"} critical or sold out, and ${stats.needsOrdering.length} additional item${stats.needsOrdering.length === 1 ? " requires" : "s require"} ordering. ${activeSkusWithActivity} SKU(s) show logged stock number changes or approved branch requests, with ${stockRows.length} recorded movement(s) and ${approvedRows.length} approved requisition(s) attributed to specific branches and requesters.`,
    "",
    "## Key Metrics",
    `• Total SKUs: ${items.length} (${activeSkusWithActivity} with stock movements or approved requests)`,
    `• Total Active Units: ${stats.totalUnits}`,
    `• Healthy: ${stats.healthy.length} | Needs Ordering: ${stats.needsOrdering.length} | Critical / Sold-Out: ${stats.critical.length}`,
    `• Recorded Material Stock Changes: ${stockRows.length}`,
    `• Approved Branch Requests (Attributed): ${approvedRows.length} (${approvedRows.filter((r) => r.stockDeducted).length} dispatched/deducted, ${pendingDispatchApproved} awaiting dispatch)`,
    `• Duplicate-SKU Deletions Logged: ${dupLogs.length}`,
    "",
    "## Per-SKU Stock Changes & Requesters (Approved Requests Only)",
    "Shows exact stock number changes per SKU (Current, Added, Deducted, Net Change, Last Change) and enumerates who requested each SKU strictly from approved requests.",
    skuBreakdownTable,
    "",
    "## Material Stock Changes Sheet (Tabled)",
    "Note: Stock is automatically deducted only when an approved requisition enters Dispatched status or leaves HQ. Branch and requester attribution applies exclusively to approved requests.",
    stockChangesTable,
    "",
    "## Approved Branch Allocations (Approved Requests Only)",
    approvedAllocationsTable,
    "",
    "## Detailed Breakdown",
    "Stock by Category:",
    ...(catLines.length > 0 ? catLines : ["• No inventory items loaded."]),
    "",
    "Critical & Sold-Out SKUs:",
    ...criticalLines,
    "",
    "Needs Ordering (Low Stock):",
    ...lowLines,
    "",
    "## Risks / Action Items",
    ...actions,
  ].join("\n");
}

function buildRequisitionsReportText(
  branchRequests: BranchRequest[],
  sourceTitle: string
): string {
  const generatedAt = new Date().toLocaleString();
  if (branchRequests.length === 0) {
    return [
      `# Branch Requisitions Report`,
      `Generated: ${generatedAt}`,
      "",
      "## Executive Summary",
      `No branch requisitions are currently cached in this browser session [Source: ${sourceTitle}].`,
      "",
      "## Risks / Action Items",
      "• Connect to the live backend or submit/sync branch requisitions to populate dispatch and approval metrics.",
    ].join("\n");
  }

  const rb = getRequisitionsBreakdown(branchRequests);
  const statusLines = Array.from(rb.byStatus.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([status, count]) => `• ${status}: ${count}`);
  const priorityLines = Array.from(rb.byPriority.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([priority, count]) => `• ${priority}: ${count}`);
  const branchLines = Array.from(rb.byBranch.entries())
    .sort((a, b) => b[1] - a[1])
    .map(([branch, count]) => `• ${branch}: ${count} requisition${count === 1 ? "" : "s"}`);

  const pendingLines =
    rb.pending.length > 0
      ? rb.pending.slice(0, 12).map(
          (r) =>
            `• ${r.id} | ${r.branchName} (${r.branchCode}) | ${r.priority} | Needed by ${r.requiredByDate} | ${r.items.length} line item${r.items.length === 1 ? "" : "s"}`
        )
      : ["• No requisitions currently pending HQ review."];

  const actions: string[] = [];
  if (rb.urgent.length > 0) {
    actions.push(`• Fast-track ${rb.urgent.length} active High Priority / Emergency Restock requisition(s).`);
  }
  if (rb.pending.length > 0) {
    actions.push(`• Complete HQ review for ${rb.pending.length} pending branch requisition(s).`);
  }
  if (actions.length === 0) {
    actions.push("• All loaded branch requisitions are closed or progressing normally.");
  }

  return [
    `# Branch Requisitions Report`,
    `Generated: ${generatedAt}`,
    "",
    "## Executive Summary",
    `There are ${rb.total} loaded branch requisition${rb.total === 1 ? "" : "s"} requesting ${rb.totalRequestedUnits} total units across ${rb.byBranch.size} branch${rb.byBranch.size === 1 ? "" : "es"}, with ${rb.pending.length} awaiting HQ review and ${rb.urgent.length} active high-priority/emergency request${rb.urgent.length === 1 ? "" : "s"} [Source: ${sourceTitle}].`,
    "",
    "## Key Metrics",
    `• Total Requisitions: ${rb.total}`,
    `• Total Requested Units: ${rb.totalRequestedUnits}`,
    `• Pending HQ Review: ${rb.pending.length}`,
    `• Active Urgent / High Priority: ${rb.urgent.length}`,
    "",
    "## Detailed Breakdown",
    "By Status:",
    ...statusLines,
    "",
    "By Priority:",
    ...priorityLines,
    "",
    "By Branch:",
    ...branchLines,
    "",
    "Pending HQ Review Queue:",
    ...pendingLines,
    "",
    "## Risks / Action Items",
    ...actions,
  ].join("\n");
}

function buildOperationsReportText(
  ctx: StaticPortalContext,
  titles: { inv?: string; req?: string; emp?: string; log?: string }
): string {
  const generatedAt = new Date().toLocaleString();
  const employees = ctx.employees || [];
  const stats = getInventoryBreakdown(ctx.items);
  const rb = getRequisitionsBreakdown(ctx.branchRequests);
  const eb = getEmployeeBreakdown(employees);
  const dupLogs = ctx.auditLogs.filter((l) =>
    `${l.itemTitle} ${l.reason}`.toLowerCase().includes("duplicate")
  );

  const summaryParts = [
    `Inventory tracks ${ctx.items.length} SKUs (${stats.totalUnits} units; ${stats.critical.length} critical, ${stats.needsOrdering.length} low)${titles.inv ? ` [Source: ${titles.inv}]` : ""}.`,
    `Requisitions show ${rb.total} loaded requests (${rb.pending.length} pending HQ review, ${rb.urgent.length} active urgent)${titles.req ? ` [Source: ${titles.req}]` : ""}.`,
    `Workforce tracks ${eb.total} employee accounts (${eb.byStatus.Active || 0} active, ${eb.tempClearances.length} temp admin clearances)${titles.emp ? ` [Source: ${titles.emp}]` : ""}.`,
  ];

  const actions: string[] = [];
  if (stats.critical.length > 0) actions.push(`• Restock ${stats.critical.length} critical/sold-out SKU(s) immediately.`);
  if (rb.urgent.length > 0) actions.push(`• Dispatch/review ${rb.urgent.length} active urgent branch requisition(s).`);
  if (rb.pending.length > 0) actions.push(`• Clear ${rb.pending.length} requisition(s) awaiting HQ approval.`);
  if (eb.byStatus["Pending Verification"] > 0 || eb.byStatus.Locked > 0 || eb.byStatus.Suspended > 0) {
    actions.push(
      `• Resolve non-active staff accounts (${eb.byStatus["Pending Verification"]} pending, ${eb.byStatus.Locked} locked, ${eb.byStatus.Suspended} suspended).`
    );
  }
  if (eb.tempClearances.length > 0) actions.push(`• Monitor ${eb.tempClearances.length} active temporary admin clearance(s).`);
  if (dupLogs.length > 0 && titles.log) {
    actions.push(`• Confirm ${dupLogs.length} auto-deleted duplicate SKU event(s) [Source: ${titles.log}].`);
  }
  if (actions.length === 0) actions.push("• Operations look healthy across inventory, requisitions, and employee access.");

  return [
    `# Combined Operations Report`,
    `Generated: ${generatedAt}`,
    "",
    "## Executive Summary",
    summaryParts.join(" "),
    "",
    "## Key Metrics",
    `• Inventory: ${ctx.items.length} SKUs | ${stats.totalUnits} units | ${stats.critical.length} critical | ${stats.needsOrdering.length} low`,
    `• Requisitions: ${rb.total} total | ${rb.totalRequestedUnits} requested units | ${rb.pending.length} pending HQ | ${rb.urgent.length} urgent`,
    `• Employees: ${eb.total} total | ${eb.byStatus.Active || 0} active | ${eb.adminAccessCount} Admin DB-eligible | ${eb.tempClearances.length} temp clearances`,
    `• Audit Logs: ${ctx.auditLogs.length} loaded | ${dupLogs.length} duplicate-SKU deletions`,
    "",
    "## Detailed Breakdown",
    "Top Urgent Inventory Alerts:",
    ...(stats.critical.length > 0
      ? stats.critical.slice(0, 6).map((i) => `• [${i.sku || "NO-SKU"}] ${i.title}: ${i.stock} ${i.unit || "units"}`)
      : ["• No critical/sold-out SKUs."]),
    "",
    "Pending Branch Requisitions:",
    ...(rb.pending.length > 0
      ? rb.pending.slice(0, 6).map((r) => `• ${r.id} (${r.branchName}) — ${r.priority}, needed by ${r.requiredByDate}`)
      : ["• No pending HQ requisitions."]),
    "",
    "Workforce Status & Roles:",
    ...Array.from(eb.byRole.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([role, count]) => `• ${role}: ${count}`),
    ...(employees.length === 0 ? ["• No employee records currently loaded."] : []),
    "",
    "## Risks / Action Items",
    ...actions,
  ].join("\n");
}

export function answerFromLocalSources(
  question: string,
  sources: NotebookSource[],
  ctx: StaticPortalContext
): { answer: string; citations: string[] } {
  const enabled = sources.filter((s) => s.enabled !== false);
  if (enabled.length === 0) {
    return {
      answer: "Please enable at least one source on the left before searching your notebook.",
      citations: [],
    };
  }

  const qLower = question.toLowerCase();
  const invSrc = enabled.find((s) => s.type === "portal_inventory");
  const reqSrc = enabled.find((s) => s.type === "portal_requests");
  const empSrc = enabled.find((s) => s.type === "portal_employees");
  const logSrc = enabled.find((s) => s.type === "portal_logs");
  const branchSrc = enabled.find((s) => s.type === "portal_branches");

  const wantsReport =
    /(report|summary|overview|breakdown|audit|status|full\s*ops|combined)/i.test(qLower);
  const asksEmployees =
    /(employee|staff|account|role|roster|headcount|clearance|locked|suspended|pending verification|personnel|team)/i.test(
      qLower
    );
  const asksInventory =
    /(inventory|stock|sku|catalog|low\s*stock|critical|sold\s*out|restock|unit)/i.test(qLower);
  const asksRequisitions =
    /(requisition|request|dispatch|shipment|pending hq|approval|branch request)/i.test(qLower);
  const asksCombined =
    /(combined|full\s*ops|operations report|all three|everything)/i.test(qLower) ||
    [asksEmployees, asksInventory, asksRequisitions].filter(Boolean).length >= 2;

  if (wantsReport) {
    if (asksCombined && (invSrc || reqSrc || empSrc)) {
      const citations = [invSrc?.title, reqSrc?.title, empSrc?.title, logSrc?.title].filter(
        (t): t is string => Boolean(t)
      );
      return {
        answer: `${buildOperationsReportText(ctx, {
          inv: invSrc?.title,
          req: reqSrc?.title,
          emp: empSrc?.title,
          log: logSrc?.title,
        })}\n\n(Generated locally from active sources. Connect a live Gemini backend for custom narrative synthesis.)`,
        citations,
      };
    }

    if (asksEmployees && empSrc) {
      return {
        answer: `${buildEmployeeReportText(ctx.employees || [], empSrc.title)}\n\n(Generated locally from active sources. Passwords and recovery tokens are omitted.)`,
        citations: [empSrc.title],
      };
    }

    if (asksRequisitions && reqSrc) {
      return {
        answer: `${buildRequisitionsReportText(ctx.branchRequests, reqSrc.title)}\n\n(Generated locally from active sources.)`,
        citations: [reqSrc.title],
      };
    }

    if (asksInventory && invSrc) {
      const citations = [invSrc.title, ...(reqSrc ? [reqSrc.title] : []), ...(logSrc ? [logSrc.title] : [])];
      return {
        answer: `${buildInventoryReportText(ctx.items, ctx.auditLogs, ctx.branchRequests, invSrc.title, logSrc?.title)}\n\n(Generated locally from active sources.)`,
        citations,
      };
    }
  }

  const stats = getInventoryBreakdown(ctx.items);
  const citations: string[] = [];
  const sections: string[] = [];

  // Intent 0: Employee management quick Q&A
  if (empSrc && asksEmployees) {
    citations.push(empSrc.title);
    const emps = ctx.employees || [];
    if (emps.length === 0) {
      sections.push(`No employee records are currently loaded in this session [Source: ${empSrc.title}].`);
    } else {
      const eb = getEmployeeBreakdown(emps);
      const roles = Array.from(eb.byRole.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([r, c]) => `• ${r}: ${c}`)
        .join("\n");
      sections.push(
        `Employee Directory (${eb.total} total — ${eb.byStatus.Active || 0} Active, ${eb.byStatus["Pending Verification"] || 0} Pending Verification, ${eb.byStatus.Locked || 0} Locked, ${eb.byStatus.Suspended || 0} Suspended, ${eb.tempClearances.length} Temp Admin Clearances) [Source: ${empSrc.title}]:\n${roles}`
      );
    }
  }

  // Intent 1: Critical / sold out / low stock / restock
  if (
    invSrc &&
    /(critical|sold\s*out|out of stock|low\s*stock|restock|urgent|needs ordering|alert|shortage)/i.test(
      qLower
    )
  ) {
    citations.push(invSrc.title);
    const critLines =
      stats.critical.length > 0
        ? stats.critical
            .slice(0, 12)
            .map(
              (i) =>
                `• ${i.title} (${i.sku || "NO-SKU"}): ${i.stock} ${i.unit || "units"} — ${getItemStockCondition(i).label}`
            )
            .join("\n")
        : "• None currently at critical or sold-out levels.";

    const orderLines =
      stats.needsOrdering.length > 0
        ? stats.needsOrdering
            .slice(0, 10)
            .map(
              (i) =>
                `• ${i.title} (${i.sku || "NO-SKU"}): ${i.stock} ${i.unit || "units"} (reorder ≤ ${getItemStockCondition(i).lowThreshold})`
            )
            .join("\n")
        : "• None currently marked Needs Ordering.";

    sections.push(
      `Critical / Sold-Out Items (${stats.critical.length}) [Source: ${invSrc.title}]:\n${critLines}\n\nNeeds Ordering (${stats.needsOrdering.length}):\n${orderLines}`
    );
  }

  // Intent 2: Category breakdown / total stock overview
  if (
    invSrc &&
    /(category|categories|total|overview|summary|how many|inventory count|active stock)/i.test(
      qLower
    )
  ) {
    if (!citations.includes(invSrc.title)) citations.push(invSrc.title);
    const catLines = Array.from(stats.byCategory.entries())
      .sort((a, b) => b[1].units - a[1].units)
      .map(
        ([cat, val]) =>
          `• ${cat}: ${val.units} units across ${val.items} item${val.items === 1 ? "" : "s"}${val.alerts ? ` (${val.alerts} alert${val.alerts === 1 ? "" : "s"})` : ""}`
      )
      .join("\n");

    sections.push(
      `Inventory Totals: ${ctx.items.length} items, ${stats.totalUnits} total active units [Source: ${invSrc.title}].\n${catLines}`
    );
  }

  // Intent 3: Branch requisitions
  if (
    reqSrc &&
    /(request|requisition|branch|pending|approved|dispatch|shipment|hq)/i.test(qLower)
  ) {
    citations.push(reqSrc.title);
    if (ctx.branchRequests.length === 0) {
      sections.push(
        `No branch requisitions are currently cached in this static browser session [Source: ${reqSrc.title}].`
      );
    } else {
      const pending = ctx.branchRequests.filter((r) => r.status === "Pending HQ Review");
      const reqLines = ctx.branchRequests
        .slice(0, 8)
        .map(
          (r) =>
            `• ${r.id} (${r.branchName}) — ${r.status} | Priority: ${r.priority} | Items: ${r.items.length}`
        )
        .join("\n");
      sections.push(
        `Branch Requisitions: ${ctx.branchRequests.length} total (${pending.length} pending HQ review) [Source: ${reqSrc.title}].\n${reqLines}`
      );
    }
  }

  // Intent 4: Audit logs & duplicate SKU guard
  if (logSrc && /(audit|log|duplicate|sku|deleted|history|changed)/i.test(qLower)) {
    citations.push(logSrc.title);
    if (ctx.auditLogs.length === 0) {
      sections.push(
        `No server audit logs are loaded in this static session [Source: ${logSrc.title}]. New entries with duplicate SKUs are automatically discarded by the client & server guards.`
      );
    } else {
      const dupLogs = ctx.auditLogs.filter((l) =>
        `${l.itemTitle} ${l.reason}`.toLowerCase().includes("duplicate")
      );
      const shown = (dupLogs.length > 0 ? dupLogs : ctx.auditLogs).slice(0, 8);
      sections.push(
        `Audit Logs (${ctx.auditLogs.length} loaded, ${dupLogs.length} duplicate-SKU entries) [Source: ${logSrc.title}]:\n${shown
          .map((l) => `• ${l.itemTitle} — ${l.reason}`)
          .join("\n")}`
      );
    }
  }

  // Intent 5: Branches directory
  if (branchSrc && /(branch|location|address|directory|office|where)/i.test(qLower)) {
    citations.push(branchSrc.title);
    sections.push(
      `Official Branches (${OFFICIAL_BRANCHES.length}) [Source: ${branchSrc.title}]:\n${OFFICIAL_BRANCHES.map(
        (b) => `• ${b.name} (${b.code}) — ${b.location}`
      ).join("\n")}`
    );
  }

  // Keyword retrieval across all enabled sources (especially custom notes & uploaded files)
  const tokens = tokenizeQuery(question);
  if (tokens.length > 0) {
    const scored: Array<{ score: number; sourceTitle: string; line: string }> = [];
    for (const src of enabled) {
      const text = resolveLiveSourceText(src, ctx);
      const rawLines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 4);
      for (const line of rawLines) {
        const lower = line.toLowerCase();
        let score = 0;
        for (const tok of tokens) {
          if (lower.includes(tok)) {
            score += tok.length >= 4 ? 2 : 1;
          }
        }
        if (score > 0) {
          scored.push({ score, sourceTitle: src.title, line });
        }
      }
    }

    scored.sort((a, b) => b.score - a.score);
    const topMatches = scored.slice(0, 8);
    if (topMatches.length > 0 && (sections.length === 0 || topMatches.some((m) => !citations.includes(m.sourceTitle)))) {
      for (const m of topMatches) {
        if (!citations.includes(m.sourceTitle)) citations.push(m.sourceTitle);
      }
      sections.push(
        `Matching Source Passages:\n${topMatches
          .map((m) => `• ${m.line.slice(0, 220)} [Source: ${m.sourceTitle}]`)
          .join("\n")}`
      );
    }
  }

  if (sections.length === 0) {
    return {
      answer: `I didn't find an exact keyword match across your ${enabled.length} active source${enabled.length === 1 ? "" : "s"} in static browser mode. Try asking for an "employee management report", "inventory stocks report", "branch requisitions report", or click "Export .md" to open the full bundle in Google NotebookLM.`,
      citations: enabled.map((s) => s.title),
    };
  }

  return {
    answer: `${sections.join("\n\n")}\n\n(Answered locally from active static sources. Connect a live Gemini backend or click "Export .md" + "Open NotebookLM" for full AI synthesis.)`,
    citations,
  };
}

export function generateStaticStudioArtifact(
  mode: NotebookReportMode,
  sources: NotebookSource[],
  ctx: StaticPortalContext
): { title: string; mode: NotebookReportMode; content: string; citations: string[] } {
  const enabled = sources.filter((s) => s.enabled !== false);
  const citations = enabled.map((s) => s.title);
  const stats = getInventoryBreakdown(ctx.items);
  const pendingReqs = ctx.branchRequests.filter((r) => r.status === "Pending HQ Review");
  const customSources = enabled.filter((s) => s.type === "note" || s.type === "file");

  const invTitle = enabled.find((s) => s.type === "portal_inventory")?.title || "Live Inventory Catalog & Thresholds";
  const reqTitle = enabled.find((s) => s.type === "portal_requests")?.title || "Branch Requisitions & Dispatch Log";
  const empTitle = enabled.find((s) => s.type === "portal_employees")?.title || "Employee Accounts & Roles Directory";
  const logTitle = enabled.find((s) => s.type === "portal_logs")?.title;

  if (mode === "employee_report") {
    return {
      title: "Employee Management Report",
      mode,
      content: buildEmployeeReportText(ctx.employees || [], empTitle),
      citations: [empTitle],
    };
  }

  if (mode === "inventory_report") {
    return {
      title: "Material Report (Stock Changes Sheet)",
      mode,
      content: buildInventoryReportText(ctx.items, ctx.auditLogs, ctx.branchRequests, invTitle, logTitle),
      citations: [invTitle, reqTitle, ...(logTitle ? [logTitle] : [])],
    };
  }

  if (mode === "requisitions_report") {
    return {
      title: "Branch Requisitions Report",
      mode,
      content: buildRequisitionsReportText(ctx.branchRequests, reqTitle),
      citations: [reqTitle],
    };
  }

  if (mode === "operations_report") {
    return {
      title: "Combined Operations Report",
      mode,
      content: buildOperationsReportText(ctx, {
        inv: invTitle,
        req: reqTitle,
        emp: empTitle,
        log: logTitle,
      }),
      citations,
    };
  }

  if (mode === "faq") {
    const qa = [
      `Q: How many total materials and units are currently tracked?\nA: ${ctx.items.length} inventory entries holding ${stats.totalUnits} total active units across ${stats.byCategory.size} categories [Source: ${invTitle}].`,
      `Q: Which items require immediate attention?\nA: ${stats.critical.length} critical/sold-out items and ${stats.needsOrdering.length} items marked Needs Ordering.${stats.critical.length > 0 ? " Top urgent items: " + stats.critical.slice(0, 5).map((i) => `${i.title} (${i.sku || "NO-SKU"}: ${i.stock})`).join(", ") + "." : ""}`,
      `Q: Are duplicate SKUs allowed in the catalog?\nA: No. Any new manual or CSV entry with an existing SKU is automatically discarded/deleted while keeping the original entry intact.`,
      `Q: How many branch requisitions are pending HQ review?\nA: ${pendingReqs.length} pending out of ${ctx.branchRequests.length} currently loaded requisitions.`,
      `Q: How many employee accounts are tracked?\nA: ${(ctx.employees || []).length} employee accounts across roles and branches (passwords strictly excluded).`,
      `Q: How many GELV INC branches are in the directory?\nA: ${OFFICIAL_BRANCHES.length} official locations starting with ${OFFICIAL_BRANCHES.slice(0, 3).map((b) => `${b.name} (${b.code})`).join(", ")}.`,
    ];
    return {
      title: "Operations FAQ Guide (Static)",
      mode,
      content: qa.join("\n\n"),
      citations,
    };
  }

  if (mode === "restock_plan") {
    const immediate =
      stats.critical.length > 0
        ? stats.critical
            .map((i) => `• [${i.sku || "NO-SKU"}] ${i.title} — Current: ${i.stock} ${i.unit || "units"} (Crit ≤ ${getItemStockCondition(i).criticalThreshold})`)
            .join("\n")
        : "• No critical or sold-out items right now.";

    const shortTerm =
      stats.needsOrdering.length > 0
        ? stats.needsOrdering
            .map((i) => `• [${i.sku || "NO-SKU"}] ${i.title} — Current: ${i.stock} ${i.unit || "units"} (Low ≤ ${getItemStockCondition(i).lowThreshold})`)
            .join("\n")
        : "• No additional items currently below reorder threshold.";

    const reqCheck =
      pendingReqs.length > 0
        ? pendingReqs
            .slice(0, 10)
            .map((r) => `• Review ${r.id} from ${r.branchName} (${r.priority}, needed by ${r.requiredByDate})`)
            .join("\n")
        : "• No pending branch requisitions loaded locally.";

    return {
      title: "Restock & Procurement Action Plan (Static)",
      mode,
      content: [
        `1. IMMEDIATE — Critical & Sold-Out (${stats.critical.length})`,
        immediate,
        "",
        `2. SHORT-TERM — Needs Ordering (${stats.needsOrdering.length})`,
        shortTerm,
        "",
        `3. OPERATIONAL CHECKS — Pending Branch Requisitions (${pendingReqs.length})`,
        reqCheck,
      ].join("\n"),
      citations,
    };
  }

  // Default: Executive Briefing Doc
  const eb = getEmployeeBreakdown(ctx.employees || []);
  const catSummary = Array.from(stats.byCategory.entries())
    .sort((a, b) => b[1].units - a[1].units)
    .map(([cat, v]) => `• ${cat}: ${v.units} units (${v.items} SKUs${v.alerts ? `, ${v.alerts} low/critical` : ""})`)
    .join("\n");

  const customNoteLine =
    customSources.length > 0
      ? `\n4. Custom Notes & Uploaded Sources (${customSources.length})\n${customSources
          .map((s) => `• ${s.title} (${s.content.length} chars)`)
          .join("\n")}`
      : "";

  return {
    title: "Executive Briefing Doc (Static)",
    mode: "briefing",
    content: [
      `Generated from ${enabled.length} active static source${enabled.length === 1 ? "" : "s"} on ${new Date().toLocaleString()}.`,
      "",
      `1. Key Snapshot`,
      `• Total Inventory Entries: ${ctx.items.length} (${stats.totalUnits} total active units)`,
      `• Healthy Items: ${stats.healthy.length} | Needs Ordering: ${stats.needsOrdering.length} | Critical/Sold-Out: ${stats.critical.length}`,
      `• Loaded Branch Requisitions: ${ctx.branchRequests.length} (${pendingReqs.length} pending HQ review)`,
      `• Tracked Employees: ${eb.total} (${eb.byStatus.Active || 0} active, ${eb.tempClearances.length} temp admin clearances)`,
      "",
      `2. Category Breakdown`,
      catSummary || "• No inventory items loaded.",
      "",
      `3. Urgent Stock Highlights`,
      stats.critical.length > 0
        ? stats.critical
            .slice(0, 8)
            .map((i) => `• ${i.title} (${i.sku || "NO-SKU"}): ${i.stock} ${i.unit || "units"}`)
            .join("\n")
        : "• All items are currently above critical stock levels.",
      customNoteLine,
    ]
      .filter(Boolean)
      .join("\n"),
    citations,
  };
}

export function generateStaticAudioScript(
  sources: NotebookSource[],
  ctx: StaticPortalContext
): { title: string; script: string; turns: StaticAudioTurn[] } {
  const stats = getInventoryBreakdown(ctx.items);
  const eb = getEmployeeBreakdown(ctx.employees || []);
  const pendingReqs = ctx.branchRequests.filter((r) => r.status === "Pending HQ Review");
  const topCritical = stats.critical
    .slice(0, 3)
    .map((i) => `${i.title} with ${i.stock} ${i.unit || "units"}`)
    .join(", ");

  const turns: StaticAudioTurn[] = [
    {
      speaker: "Host A",
      line: `Welcome to the GELV INC operations briefing. We are looking at ${ctx.items.length} tracked inventory items totaling ${stats.totalUnits} active units, and ${eb.total} employee accounts.`,
    },
    {
      speaker: "Host B",
      line:
        stats.critical.length > 0
          ? `The headline alert right now is ${stats.critical.length} critical or sold-out items, including ${topCritical}.`
          : `Good news on stock health today: zero items are currently in critical or sold-out condition.`,
    },
    {
      speaker: "Host A",
      line: `We also have ${stats.needsOrdering.length} additional items sitting in the needs-ordering zone, ready for proactive procurement.`,
    },
    {
      speaker: "Host B",
      line:
        pendingReqs.length > 0
          ? `On the branch side, there are ${pendingReqs.length} requisitions waiting for HQ review out of ${ctx.branchRequests.length} loaded requests.`
          : `Branch requisition queues look clear in this browser session, and duplicate SKU entries are automatically blocked on import.`,
    },
    {
      speaker: "Host A",
      line: `To dive deeper with full cloud AI synthesis, generate any of the four Operations Reports in Studio or export this notebook to Google NotebookLM.`,
    },
  ];

  return {
    title: "Supply Chain Audio Overview (Browser Speech)",
    script: turns.map((t) => `${t.speaker}: ${t.line}`).join("\n\n"),
    turns,
  };
}
