import type { AdItem, BranchRequest, StockAuditLog } from "../types";
import { getItemStockCondition } from "./stockThresholds";

export const APPROVED_REQUEST_STATUSES = new Set<string>([
  "Approved & Dispatched",
  "Partial Delivery",
  "Completed",
]);

export const DISPATCH_STOCK_RELEASE_STATUSES = new Set<string>([
  "Dispatched",
  "Shipped Out & En Route",
  "Delivered",
]);

export function isApprovedRequestStatus(status?: string | null): boolean {
  if (!status) return false;
  return APPROVED_REQUEST_STATUSES.has(status.trim());
}

export function hasStockLeftHq(shippingStatus?: string | null): boolean {
  if (!shippingStatus) return false;
  return DISPATCH_STOCK_RELEASE_STATUSES.has(shippingStatus.trim());
}

export function shouldDeductStockForRequest(
  req: Pick<BranchRequest, "status" | "shippingStatus" | "stockDeducted">,
  nextStatus?: string | null,
  nextShippingStatus?: string | null
): boolean {
  if (req.stockDeducted) return false;
  const effectiveStatus = nextStatus || req.status;
  const effectiveShipping = nextShippingStatus || req.shippingStatus;
  return isApprovedRequestStatus(effectiveStatus) && hasStockLeftHq(effectiveShipping);
}

export interface MaterialStockChangeRow {
  id: string;
  timestamp: string;
  sku: string;
  itemId: string;
  itemTitle: string;
  previousStock: number;
  newStock: number;
  delta: number;
  changeType: "Dispatch Deduction" | "Restock / Increase" | "Manual Adjustment";
  updatedBy: string;
  reason: string;
  /** Populated ONLY when linked to an approved requisition. */
  isApprovedRequest: boolean;
  requestId: string;
  requestStatus: string;
  shippingStatus: string;
  branchName: string;
  branchCode: string;
  requesterName: string;
  requesterEmail: string;
}

export interface ApprovedRequestAllocationRow {
  requestId: string;
  branchName: string;
  branchCode: string;
  requesterName: string;
  requesterEmail: string;
  requesterRole: string;
  status: string;
  shippingStatus: string;
  stockDeducted: boolean;
  stockDeductedAt?: string;
  updatedAt: string;
  itemsSummary: string;
  totalUnits: number;
}

export interface SkuRequesterEntry {
  requestId: string;
  branchName: string;
  branchCode: string;
  requesterName: string;
  requesterEmail: string;
  quantity: number;
  unit: string;
  shippingStatus: string;
  stockDeducted: boolean;
}

export interface SkuStockReportRow {
  itemId: string;
  sku: string;
  itemTitle: string;
  category: string;
  brand: string;
  location: string;
  unit: string;
  stockConditionLabel: string;
  lowThreshold: number;
  criticalThreshold: number;
  currentStock: number;
  unitsAdded: number;
  unitsDeducted: number;
  netChange: number;
  movementCount: number;
  lastChangeSummary: string;
  lastChangeTimestamp: string;
  /** Strictly from approved requisitions only. */
  approvedTotalRequested: number;
  approvedRequesters: SkuRequesterEntry[];
  approvedRequestersSummary: string;
}

function extractRequestIdFromLog(log: StockAuditLog): string {
  if (log.requestId && log.requestId.trim()) return log.requestId.trim();
  const haystack = `${log.reason || ""} ${log.itemId || ""}`;
  const match = haystack.match(/\b((?:BR|REQ)-[A-Z0-9-]+)\b/i);
  return match ? match[1].toUpperCase() : "";
}

function escapeCell(value: string | number | undefined | null): string {
  return String(value ?? "").replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

function escapeCsvCell(value: string | number | undefined | null): string {
  const s = String(value ?? "").replace(/\r?\n/g, " ");
  if (/[",]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function normalizeSkuKey(sku?: string | null): string {
  return String(sku || "").trim().toUpperCase();
}

export function buildMaterialStockChangeRows(
  auditLogs: StockAuditLog[] = [],
  items: AdItem[] = [],
  branchRequests: BranchRequest[] = []
): MaterialStockChangeRow[] {
  const itemMap = new Map<string, AdItem>();
  for (const item of items) {
    itemMap.set(item.id, item);
  }

  const reqMap = new Map<string, BranchRequest>();
  for (const req of branchRequests) {
    reqMap.set(req.id.toUpperCase(), req);
  }

  const rows: MaterialStockChangeRow[] = [];

  for (const log of auditLogs) {
    const prev = Number(log.previousStock ?? 0);
    const next = Number(log.newStock ?? 0);
    const delta = next - prev;
    const reasonLower = (log.reason || "").toLowerCase();
    const titleLower = (log.itemTitle || "").toLowerCase();

    // Skip non-stock entries such as notification dispatches, deletions, or account recovery logs
    const isNonStockMetaLog =
      delta === 0 &&
      (titleLower.startsWith("notification dispatched") ||
        titleLower.startsWith("hq notification sent") ||
        titleLower.startsWith("requisition cancelled") ||
        titleLower.startsWith("requisition deleted") ||
        titleLower.startsWith("requisition emailed") ||
        reasonLower.includes("duplicate") ||
        reasonLower.includes("notification") ||
        reasonLower.includes("password") ||
        reasonLower.includes("recovery"));
    if (isNonStockMetaLog) continue;

    // Keep entries representing actual stock deltas or catalog item updates
    if (delta === 0 && !itemMap.has(log.itemId)) continue;

    const invItem = itemMap.get(log.itemId);
    const reqIdCandidate = extractRequestIdFromLog(log);
    const linkedReq = reqIdCandidate ? reqMap.get(reqIdCandidate.toUpperCase()) : undefined;
    const isApprovedReq = Boolean(
      (linkedReq && isApprovedRequestStatus(linkedReq.status)) ||
        (!linkedReq && log.requestStatus && isApprovedRequestStatus(log.requestStatus))
    );

    const changeType: MaterialStockChangeRow["changeType"] =
      delta < 0 && isApprovedReq
        ? "Dispatch Deduction"
        : delta > 0
        ? "Restock / Increase"
        : "Manual Adjustment";

    rows.push({
      id: log.id,
      timestamp: log.timestamp,
      sku: invItem?.sku || "NO-SKU",
      itemId: log.itemId,
      itemTitle: log.itemTitle || invItem?.title || log.itemId,
      previousStock: prev,
      newStock: next,
      delta,
      changeType,
      updatedBy: log.updatedBy || "System",
      reason: log.reason || "Stock level updated",
      isApprovedRequest: isApprovedReq,
      requestId: isApprovedReq ? (linkedReq?.id || log.requestId || reqIdCandidate) : "",
      requestStatus: isApprovedReq ? (linkedReq?.status || log.requestStatus || "") : "",
      shippingStatus: isApprovedReq ? (linkedReq?.shippingStatus || "") : "",
      branchName: isApprovedReq ? (linkedReq?.branchName || log.branchName || "") : "",
      branchCode: isApprovedReq ? (linkedReq?.branchCode || log.branchCode || "") : "",
      requesterName: isApprovedReq ? (linkedReq?.requesterName || log.requesterName || "") : "",
      requesterEmail: isApprovedReq ? (linkedReq?.requesterEmail || log.requesterEmail || "") : "",
    });
  }

  return rows.sort(
    (a, b) => new Date(b.timestamp).getTime() - new Date(a.timestamp).getTime()
  );
}

export function buildSkuStockReportRows(
  items: AdItem[] = [],
  auditLogs: StockAuditLog[] = [],
  branchRequests: BranchRequest[] = []
): SkuStockReportRow[] {
  const stockRows = buildMaterialStockChangeRows(auditLogs, items, branchRequests);

  const byItemId = new Map<string, SkuStockReportRow>();
  const bySkuKey = new Map<string, SkuStockReportRow>();

  const registerRow = (row: SkuStockReportRow) => {
    byItemId.set(row.itemId, row);
    const skuKey = normalizeSkuKey(row.sku);
    if (skuKey && skuKey !== "NO-SKU") {
      bySkuKey.set(skuKey, row);
    }
  };

  for (const item of items) {
    const cond = getItemStockCondition(item);
    registerRow({
      itemId: item.id,
      sku: item.sku || "NO-SKU",
      itemTitle: item.title,
      category: item.category || "Other",
      brand: item.brand || "—",
      location: item.location || "HQ",
      unit: item.unit || "units",
      stockConditionLabel: cond.label,
      lowThreshold: cond.lowThreshold,
      criticalThreshold: cond.criticalThreshold,
      currentStock: Number(item.stock || 0),
      unitsAdded: 0,
      unitsDeducted: 0,
      netChange: 0,
      movementCount: 0,
      lastChangeSummary: "No logged change",
      lastChangeTimestamp: "",
      approvedTotalRequested: 0,
      approvedRequesters: [],
      approvedRequestersSummary: "—",
    });
  }

  const findOrCreateSkuRow = (info: {
    itemId?: string;
    sku?: string;
    itemTitle?: string;
    category?: string;
    unit?: string;
  }): SkuStockReportRow => {
    if (info.itemId && byItemId.has(info.itemId)) {
      return byItemId.get(info.itemId)!;
    }
    const skuKey = normalizeSkuKey(info.sku);
    if (skuKey && skuKey !== "NO-SKU" && bySkuKey.has(skuKey)) {
      return bySkuKey.get(skuKey)!;
    }
    const row: SkuStockReportRow = {
      itemId: info.itemId || `sku-${skuKey || info.itemTitle || Math.random().toString(36).slice(2)}`,
      sku: info.sku || "NO-SKU",
      itemTitle: info.itemTitle || info.sku || "Unknown Material",
      category: info.category || "Other",
      brand: "—",
      location: "HQ",
      unit: info.unit || "units",
      stockConditionLabel: "Not in Catalog",
      lowThreshold: 0,
      criticalThreshold: 0,
      currentStock: 0,
      unitsAdded: 0,
      unitsDeducted: 0,
      netChange: 0,
      movementCount: 0,
      lastChangeSummary: "No logged change",
      lastChangeTimestamp: "",
      approvedTotalRequested: 0,
      approvedRequesters: [],
      approvedRequestersSummary: "—",
    };
    registerRow(row);
    return row;
  };

  // Aggregate exact stock number changes per SKU (stockRows is sorted newest-first)
  for (const logRow of stockRows) {
    const skuRow = findOrCreateSkuRow({
      itemId: logRow.itemId,
      sku: logRow.sku,
      itemTitle: logRow.itemTitle,
    });
    if (logRow.delta > 0) {
      skuRow.unitsAdded += logRow.delta;
    } else if (logRow.delta < 0) {
      skuRow.unitsDeducted += Math.abs(logRow.delta);
    }
    skuRow.netChange = skuRow.unitsAdded - skuRow.unitsDeducted;
    skuRow.movementCount += 1;
    if (!skuRow.lastChangeTimestamp) {
      skuRow.lastChangeTimestamp = logRow.timestamp;
      const deltaStr = logRow.delta > 0 ? `+${logRow.delta}` : String(logRow.delta);
      skuRow.lastChangeSummary = `${logRow.previousStock} -> ${logRow.newStock} (${deltaStr})`;
    }
  }

  // Enumerate who requested each SKU — strictly approved requests only
  for (const req of branchRequests) {
    if (!isApprovedRequestStatus(req.status)) continue;
    for (const reqItem of req.items || []) {
      const skuRow = findOrCreateSkuRow({
        itemId: reqItem.itemId,
        sku: reqItem.sku,
        itemTitle: reqItem.itemTitle,
        category: reqItem.category,
        unit: reqItem.unit,
      });
      const qty = Number(reqItem.requestedQuantity || 0);
      skuRow.approvedTotalRequested += qty;
      skuRow.approvedRequesters.push({
        requestId: req.id,
        branchName: req.branchName,
        branchCode: req.branchCode,
        requesterName: req.requesterName,
        requesterEmail: req.requesterEmail,
        quantity: qty,
        unit: reqItem.unit || skuRow.unit || "u",
        shippingStatus: req.shippingStatus || "Preparing for Dispatch",
        stockDeducted: Boolean(req.stockDeducted),
      });
    }
  }

  const results = Array.from(new Set(byItemId.values()));
  for (const row of results) {
    if (row.approvedRequesters.length > 0) {
      row.approvedRequestersSummary = row.approvedRequesters
        .map(
          (r) =>
            `${r.requesterName} (${r.branchCode}, ${r.quantity} ${r.unit}, ${r.requestId} — ${
              r.stockDeducted ? "Deducted" : "Pending Dispatch"
            })`
        )
        .join("; ");
    }
  }

  // Show SKUs with stock movements or approved requesters first, then alphabetically by SKU
  return results.sort((a, b) => {
    const aActive = a.movementCount + a.approvedRequesters.length;
    const bActive = b.movementCount + b.approvedRequesters.length;
    if (aActive !== bActive) return bActive - aActive;
    return a.sku.localeCompare(b.sku);
  });
}

export function buildApprovedRequestAllocations(
  branchRequests: BranchRequest[] = []
): ApprovedRequestAllocationRow[] {
  return branchRequests
    .filter((req) => isApprovedRequestStatus(req.status))
    .map((req) => {
      const itemsList = req.items || [];
      const totalUnits = itemsList.reduce(
        (sum, i) => sum + Number(i.requestedQuantity || 0),
        0
      );
      const itemsSummary = itemsList
        .map((i) => {
          const skuTag = i.sku ? `[${i.sku}] ` : "";
          return `${skuTag}${i.itemTitle} (${i.requestedQuantity} ${i.unit || "u"})`;
        })
        .join(", ");
      return {
        requestId: req.id,
        branchName: req.branchName,
        branchCode: req.branchCode,
        requesterName: req.requesterName,
        requesterEmail: req.requesterEmail,
        requesterRole: req.requesterRole || "Branch Staff",
        status: req.status,
        shippingStatus: req.shippingStatus || "Preparing for Dispatch",
        stockDeducted: Boolean(req.stockDeducted),
        stockDeductedAt: req.stockDeductedAt,
        updatedAt: req.updatedAt || req.createdAt,
        itemsSummary,
        totalUnits,
      };
    })
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
}

export function buildMaterialStockMarkdownTables(
  auditLogs: StockAuditLog[] = [],
  items: AdItem[] = [],
  branchRequests: BranchRequest[] = []
): {
  skuBreakdownTable: string;
  stockChangesTable: string;
  approvedAllocationsTable: string;
  skuRows: SkuStockReportRow[];
  stockRows: MaterialStockChangeRow[];
  approvedRows: ApprovedRequestAllocationRow[];
} {
  const skuRows = buildSkuStockReportRows(items, auditLogs, branchRequests);
  const stockRows = buildMaterialStockChangeRows(auditLogs, items, branchRequests);
  const approvedRows = buildApprovedRequestAllocations(branchRequests);

  const skuLines: string[] = [
    "| SKU | Material | Current Stock | Added | Deducted | Net Change | Last Change | Approved Qty | Requested By (Approved Requests Only) |",
    "| --- | --- | ---: | ---: | ---: | ---: | --- | ---: | --- |",
  ];

  if (skuRows.length === 0) {
    skuLines.push(
      "| — | No tracked SKUs loaded | 0 | +0 | -0 | 0 | — | 0 | — |"
    );
  } else {
    for (const row of skuRows.slice(0, 80)) {
      const netStr = row.netChange > 0 ? `+${row.netChange}` : String(row.netChange);
      skuLines.push(
        `| ${escapeCell(row.sku)} | ${escapeCell(row.itemTitle)} | ${row.currentStock} | +${row.unitsAdded} | -${row.unitsDeducted} | ${netStr} | ${escapeCell(row.lastChangeSummary)} | ${row.approvedTotalRequested} | ${escapeCell(row.approvedRequestersSummary)} |`
      );
    }
  }

  const stockTableLines: string[] = [
    "| Date | SKU | Material | Prev | Change | New | Type | Approved Branch | Requested By | Requisition | Explanation |",
    "| --- | --- | --- | ---: | ---: | ---: | --- | --- | --- | --- | --- |",
  ];

  if (stockRows.length === 0) {
    stockTableLines.push(
      "| — | — | No material stock changes logged yet | 0 | 0 | 0 | — | — | — | — | Connect live backend or adjust/dispatch stock to populate this table. |"
    );
  } else {
    for (const row of stockRows.slice(0, 60)) {
      const dateStr = new Date(row.timestamp).toLocaleString();
      const deltaStr = row.delta > 0 ? `+${row.delta}` : String(row.delta);
      const branchCell = row.isApprovedRequest
        ? `${row.branchName}${row.branchCode ? ` (${row.branchCode})` : ""}`
        : "—";
      const requesterCell = row.isApprovedRequest
        ? `${row.requesterName}${row.requesterEmail ? ` (${row.requesterEmail})` : ""}`
        : "—";
      const reqCell = row.isApprovedRequest
        ? `${row.requestId}${row.shippingStatus ? ` (${row.shippingStatus})` : ""}`
        : "—";

      stockTableLines.push(
        `| ${escapeCell(dateStr)} | ${escapeCell(row.sku)} | ${escapeCell(row.itemTitle)} | ${row.previousStock} | ${deltaStr} | ${row.newStock} | ${escapeCell(row.changeType)} | ${escapeCell(branchCell)} | ${escapeCell(requesterCell)} | ${escapeCell(reqCell)} | ${escapeCell(row.reason)} |`
      );
    }
  }

  const allocTableLines: string[] = [
    "| Requisition | Branch | Requested By | Materials Requested (by SKU) | Total Units | Shipping Status | Stock Adjustment |",
    "| --- | --- | --- | --- | ---: | --- | --- |",
  ];

  if (approvedRows.length === 0) {
    allocTableLines.push(
      "| — | — | No approved requisitions yet | — | 0 | — | — |"
    );
  } else {
    for (const row of approvedRows.slice(0, 60)) {
      const stockLabel = row.stockDeducted
        ? `Deducted${row.stockDeductedAt ? ` (${new Date(row.stockDeductedAt).toLocaleDateString()})` : ""}`
        : "Pending Dispatch (Still at HQ)";
      allocTableLines.push(
        `| ${escapeCell(row.requestId)} | ${escapeCell(`${row.branchName} (${row.branchCode})`)} | ${escapeCell(`${row.requesterName} (${row.requesterEmail})`)} | ${escapeCell(row.itemsSummary)} | ${row.totalUnits} | ${escapeCell(row.shippingStatus)} | ${escapeCell(stockLabel)} |`
      );
    }
  }

  return {
    skuBreakdownTable: skuLines.join("\n"),
    stockChangesTable: stockTableLines.join("\n"),
    approvedAllocationsTable: allocTableLines.join("\n"),
    skuRows,
    stockRows,
    approvedRows,
  };
}

export function buildMaterialReportCsv(
  stockRows: MaterialStockChangeRow[],
  approvedRows: ApprovedRequestAllocationRow[],
  skuRows: SkuStockReportRow[] = []
): string {
  const lines: string[] = [];

  if (skuRows.length > 0) {
    lines.push("SECTION: PER-SKU STOCK CHANGES & REQUESTERS (APPROVED ONLY)");
    lines.push(
      [
        "SKU",
        "Material",
        "Category",
        "Current Stock",
        "Units Added",
        "Units Deducted",
        "Net Change",
        "Movement Count",
        "Last Change",
        "Approved Qty Requested",
        "Requested By (Approved Requests Only)",
      ]
        .map(escapeCsvCell)
        .join(",")
    );

    for (const s of skuRows) {
      lines.push(
        [
          s.sku,
          s.itemTitle,
          s.category,
          s.currentStock,
          `+${s.unitsAdded}`,
          `-${s.unitsDeducted}`,
          s.netChange > 0 ? `+${s.netChange}` : s.netChange,
          s.movementCount,
          s.lastChangeSummary,
          s.approvedTotalRequested,
          s.approvedRequestersSummary === "—" ? "" : s.approvedRequestersSummary,
        ]
          .map(escapeCsvCell)
          .join(",")
      );
    }
    lines.push("");
  }

  lines.push("SECTION: MATERIAL STOCK CHANGES");
  lines.push(
    [
      "Date",
      "SKU",
      "Material",
      "Previous Stock",
      "Change",
      "New Stock",
      "Change Type",
      "Approved Branch",
      "Requested By",
      "Requester Email",
      "Requisition ID",
      "Shipping Status",
      "Updated By",
      "Explanation",
    ]
      .map(escapeCsvCell)
      .join(",")
  );

  for (const r of stockRows) {
    lines.push(
      [
        new Date(r.timestamp).toLocaleString(),
        r.sku,
        r.itemTitle,
        r.previousStock,
        r.delta > 0 ? `+${r.delta}` : r.delta,
        r.newStock,
        r.changeType,
        r.isApprovedRequest ? `${r.branchName} (${r.branchCode})` : "",
        r.isApprovedRequest ? r.requesterName : "",
        r.isApprovedRequest ? r.requesterEmail : "",
        r.isApprovedRequest ? r.requestId : "",
        r.isApprovedRequest ? r.shippingStatus : "",
        r.updatedBy,
        r.reason,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }

  lines.push("");
  lines.push("SECTION: APPROVED REQUEST ALLOCATIONS");
  lines.push(
    [
      "Requisition ID",
      "Branch",
      "Requested By",
      "Requester Email",
      "Role",
      "Status",
      "Shipping Status",
      "Stock Deducted From HQ",
      "Total Units",
      "Materials (by SKU)",
    ]
      .map(escapeCsvCell)
      .join(",")
  );

  for (const a of approvedRows) {
    lines.push(
      [
        a.requestId,
        `${a.branchName} (${a.branchCode})`,
        a.requesterName,
        a.requesterEmail,
        a.requesterRole,
        a.status,
        a.shippingStatus,
        a.stockDeducted ? "Yes (Dispatched / Left HQ)" : "No (Still at HQ)",
        a.totalUnits,
        a.itemsSummary,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }

  return lines.join("\n");
}
