import type { AdItem, BranchRequest, StockAuditLog } from "../types";
import { getItemStockCondition } from "./stockThresholds";
import {
  buildApprovedRequestAllocations,
  buildMaterialStockChangeRows,
  buildSkuStockReportRows,
  type ApprovedRequestAllocationRow,
  type MaterialStockChangeRow,
  type SkuStockReportRow,
} from "./materialStockReport";
import { SheetsAuthError } from "./googleSheetsService";
import { generateMaterialReportExecutivePdfBlob } from "./materialReportExecutivePdf";

export interface MaterialReportSheetResult {
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  pdfBlob: Blob;
  fileName: string;
  skuCount: number;
  stockChangeCount: number;
  approvedCount: number;
}

const SUMMARY_TAB = "Summary";
const SKU_TAB = "Per-SKU Report";
const CHANGES_TAB = "Stock Changes";
const APPROVED_TAB = "Approved Requests";

const SUMMARY_SKU_HEADERS = [
  "SKU",
  "Material",
  "Condition",
  "Current Stock",
  "Added (+)",
  "Deducted (-)",
  "Net Change",
  "Last Stock Change",
  "Approved Qty",
  "Requested By (Approved Requests Only)",
];

const SKU_HEADERS = [
  "SKU",
  "Material",
  "Category",
  "Brand",
  "Location",
  "Unit",
  "Stock Condition",
  "Thresholds",
  "Current Stock",
  "Added (+)",
  "Deducted (-)",
  "Net Change",
  "Movements",
  "Last Stock Change",
  "Last Changed Date",
  "Approved Qty",
  "Requested By (Approved Requests Only)",
];

const CHANGES_HEADERS = [
  "Date",
  "SKU",
  "Material",
  "Prev Stock",
  "Change",
  "New Stock",
  "Type",
  "Approved Branch",
  "Requested By",
  "Requisition",
  "Explanation",
  "Updated By",
];

const APPROVED_HEADERS = [
  "Requisition ID",
  "Branch",
  "Branch Code",
  "Requested By",
  "Requester Email",
  "Role",
  "Materials Requested",
  "Total Units",
  "Shipping Status",
  "HQ Stock Adjustment",
];

export function formatSheetsConnectError(err: any): string {
  const code = String(err?.code || "");
  const message = String(err?.message || "");
  const currentHost =
    typeof window !== "undefined" && window.location.hostname
      ? window.location.hostname
      : "this domain";
  if (code === "auth/popup-blocked") {
    return "Your browser blocked the Google sign-in popup. Allow pop-ups for this site and click 'Reconnect Google Sheets' again.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "Google sign-in was closed before finishing. Click again and allow Google Sheets permission.";
  }
  if (code === "auth/unauthorized-domain") {
    return `Domain '${currentHost}' is not authorized in Firebase Console -> Authentication -> Settings -> Authorized domains. Add '${currentHost}' (no https:// or path) and try again.`;
  }
  if (code === "auth/account-exists-with-different-credential") {
    return "This email uses a different sign-in method. Sign in with Google directly to connect Google Sheets.";
  }
  if (message) {
    return code && !message.includes(code) ? `${message} (${code})` : message;
  }
  return `Could not connect to Google Sheets${code ? ` (${code})` : ""}. Allow pop-ups and try again.`;
}

async function parseWorkspaceError(res: Response, fallback: string): Promise<Error> {
  let message = fallback;
  let errStatus = "";
  let firstReason = "";
  let detailsText = "";
  try {
    const json = await res.json();
    if (json?.error?.message) {
      message = String(json.error.message);
    }
    errStatus = String(json?.error?.status || "");
    firstReason = String(json?.error?.errors?.[0]?.reason || "");
    detailsText = JSON.stringify(json?.error?.details || "");
  } catch {
    // ignore parse failure
  }

  if (res.status === 401) {
    return new SheetsAuthError(
      "Google Sheets authorization expired. Click 'Reconnect Google Sheets' to sign in again.",
      res.status
    );
  }

  if (res.status === 403) {
    const combined = `${message} ${errStatus} ${firstReason} ${detailsText}`.toLowerCase();
    if (
      combined.includes("has not been used") ||
      combined.includes("is disabled") ||
      combined.includes("accessnotconfigured") ||
      combined.includes("service_disabled")
    ) {
      return new Error(
        "The Google Sheets API is not enabled for this Google Cloud project yet. Enable it in Google Cloud Console and retry, or use 'PDF Snapshot' to download the report directly."
      );
    }
    if (
      combined.includes("insufficient") ||
      combined.includes("scope") ||
      combined.includes("autherror") ||
      combined.includes("unauthenticated") ||
      combined.includes("invalid_token") ||
      combined.includes("access_token_scope_insufficient")
    ) {
      return new SheetsAuthError(
        "Google Sheets permission is missing on your current Google session. Click 'Reconnect Google Sheets' and make sure Google Sheets access is checked.",
        res.status
      );
    }
    return new SheetsAuthError(
      message || "Google Sheets access was denied. Click 'Reconnect Google Sheets' to grant permission.",
      res.status
    );
  }
  return new Error(message);
}

function formatApprovedRequestersMultiline(row: SkuStockReportRow): string {
  if (row.approvedRequesters.length === 0) return "—";
  return row.approvedRequesters
    .map(
      (r) =>
        `${r.requesterName} (${r.branchName}, ${r.branchCode}) — ${r.quantity} ${r.unit} [${r.requestId} · ${
          r.stockDeducted ? "Deducted" : "Pending Dispatch"
        }]`
    )
    .join("\n");
}

function padRow(row: (string | number)[], width: number): (string | number)[] {
  if (row.length >= width) return row;
  return [...row, ...Array(width - row.length).fill("")];
}

function buildSummaryValues(
  items: AdItem[],
  skuRows: SkuStockReportRow[],
  stockRows: MaterialStockChangeRow[],
  approvedRows: ApprovedRequestAllocationRow[],
  generatedAt: string
): {
  values: (string | number)[][];
  categoryHeaderRowIndex: number;
  skuSectionBannerRowIndex: number;
  skuHeaderRowIndex: number;
  skuDataStartRowIndex: number;
  skuDataEndRowIndex: number;
} {
  const cols = SUMMARY_SKU_HEADERS.length;
  const totalUnits = items.reduce((sum, i) => sum + Number(i.stock || 0), 0);
  const criticalCount = items.filter((i) => getItemStockCondition(i).isCritical).length;
  const lowCount = items.filter((i) => {
    const c = getItemStockCondition(i);
    return c.needsOrdering && !c.isCritical;
  }).length;
  const healthyCount = Math.max(0, items.length - criticalCount - lowCount);
  const deductedApproved = approvedRows.filter((r) => r.stockDeducted).length;
  const pendingDispatchApproved = approvedRows.length - deductedApproved;
  const totalOut = stockRows.filter((r) => r.delta < 0).reduce((s, r) => s + Math.abs(r.delta), 0);
  const totalIn = stockRows.filter((r) => r.delta > 0).reduce((s, r) => s + r.delta, 0);
  const activeSkuCount = skuRows.filter(
    (s) => s.movementCount > 0 || s.approvedRequesters.length > 0
  ).length;

  const byCategory = new Map<string, { skus: number; units: number; alerts: number }>();
  for (const item of items) {
    const cur = byCategory.get(item.category) || { skus: 0, units: 0, alerts: 0 };
    cur.skus += 1;
    cur.units += Number(item.stock || 0);
    if (getItemStockCondition(item).needsOrdering) cur.alerts += 1;
    byCategory.set(item.category, cur);
  }

  const categoryRows = Array.from(byCategory.entries())
    .sort((a, b) => b[1].units - a[1].units)
    .map(([cat, v]) => padRow([cat, v.skus, v.units, v.alerts], cols));

  const values: (string | number)[][] = [
    padRow(["GELV INC Advertising — Material Update & Stocks Report"], cols),
    padRow(["Generated", generatedAt], cols),
    padRow(["Stock Rule", "HQ stock deducts ONLY when an approved request enters Dispatched / leaves HQ."], cols),
    padRow(["Attribution Rule", "Branch & requester attribution applies exclusively to approved requests."], cols),
    padRow([], cols),
    padRow(["KEY METRICS", "Value"], cols),
    padRow(["Total Tracked SKUs", skuRows.length], cols),
    padRow(["SKUs with Movements / Approved Requests", activeSkuCount], cols),
    padRow(["Total Active Units", totalUnits], cols),
    padRow(["Healthy SKUs", healthyCount], cols),
    padRow(["Needs Ordering (Low Stock)", lowCount], cols),
    padRow(["Critical / Sold-Out SKUs", criticalCount], cols),
    padRow(["Recorded Material Stock Changes", stockRows.length], cols),
    padRow(["Units Added (Restocks)", totalIn], cols),
    padRow(["Units Deducted (Outbound)", totalOut], cols),
    padRow(["Approved Branch Requests (Total)", approvedRows.length], cols),
    padRow(["Approved — Dispatched / Deducted", deductedApproved], cols),
    padRow(["Approved — Pending Dispatch (At HQ)", pendingDispatchApproved], cols),
    padRow([], cols),
  ];

  const categoryHeaderRowIndex = values.length;
  values.push(padRow(["STOCK BY CATEGORY", "SKUs", "Active Units", "Low/Critical Alerts"], cols));
  if (categoryRows.length > 0) {
    values.push(...categoryRows);
  } else {
    values.push(padRow(["No inventory loaded", 0, 0, 0], cols));
  }

  values.push(padRow([], cols));
  const skuSectionBannerRowIndex = values.length;
  values.push(padRow([`ALL SKUs — STOCK CHANGES & APPROVED REQUESTERS (${skuRows.length} SKUs)`], cols));
  const skuHeaderRowIndex = values.length;
  values.push(SUMMARY_SKU_HEADERS);
  const skuDataStartRowIndex = values.length;

  if (skuRows.length === 0) {
    values.push(["—", "No tracked SKUs loaded", "—", 0, 0, 0, 0, "—", 0, "—"]);
  } else {
    for (const row of skuRows) {
      values.push([
        row.sku,
        row.itemTitle,
        row.stockConditionLabel,
        row.currentStock,
        row.unitsAdded,
        row.unitsDeducted > 0 ? -row.unitsDeducted : 0,
        row.netChange,
        row.lastChangeSummary,
        row.approvedTotalRequested,
        formatApprovedRequestersMultiline(row),
      ]);
    }
  }
  const skuDataEndRowIndex = values.length;

  return {
    values,
    categoryHeaderRowIndex,
    skuSectionBannerRowIndex,
    skuHeaderRowIndex,
    skuDataStartRowIndex,
    skuDataEndRowIndex,
  };
}

function buildSkuValues(skuRows: SkuStockReportRow[]): (string | number)[][] {
  if (skuRows.length === 0) {
    return [
      SKU_HEADERS,
      ["—", "No tracked SKUs loaded", "—", "—", "—", "—", "—", "—", 0, 0, 0, 0, 0, "—", "—", 0, "—"],
    ];
  }

  return [
    SKU_HEADERS,
    ...skuRows.map((row) => [
      row.sku,
      row.itemTitle,
      row.category,
      row.brand,
      row.location,
      row.unit,
      row.stockConditionLabel,
      row.lowThreshold > 0 || row.criticalThreshold > 0
        ? `Low <= ${row.lowThreshold} | Crit <= ${row.criticalThreshold}`
        : "—",
      row.currentStock,
      row.unitsAdded,
      row.unitsDeducted > 0 ? -row.unitsDeducted : 0,
      row.netChange,
      row.movementCount,
      row.lastChangeSummary,
      row.lastChangeTimestamp
        ? new Date(row.lastChangeTimestamp).toLocaleString()
        : "—",
      row.approvedTotalRequested,
      formatApprovedRequestersMultiline(row),
    ]),
  ];
}

function buildChangesValues(stockRows: MaterialStockChangeRow[]): (string | number)[][] {
  if (stockRows.length === 0) {
    return [
      CHANGES_HEADERS,
      [
        "—",
        "—",
        "No material stock changes logged yet",
        0,
        0,
        0,
        "—",
        "—",
        "—",
        "—",
        "Adjust stock or mark an approved requisition as Dispatched to populate this sheet.",
        "—",
      ],
    ];
  }

  return [
    CHANGES_HEADERS,
    ...stockRows.map((row) => [
      new Date(row.timestamp).toLocaleString(),
      row.sku,
      row.itemTitle,
      row.previousStock,
      row.delta > 0 ? `+${row.delta}` : row.delta,
      row.newStock,
      row.changeType,
      row.isApprovedRequest ? `${row.branchName} (${row.branchCode})` : "—",
      row.isApprovedRequest ? `${row.requesterName} (${row.requesterEmail})` : "—",
      row.isApprovedRequest
        ? `${row.requestId}${row.shippingStatus ? ` (${row.shippingStatus})` : ""}`
        : "—",
      row.reason,
      row.updatedBy,
    ]),
  ];
}

function buildApprovedValues(approvedRows: ApprovedRequestAllocationRow[]): (string | number)[][] {
  if (approvedRows.length === 0) {
    return [
      APPROVED_HEADERS,
      [
        "—",
        "—",
        "—",
        "No approved requisitions yet",
        "—",
        "—",
        "Pending, declined, and cancelled requests are excluded.",
        0,
        "—",
        "—",
      ],
    ];
  }

  return [
    APPROVED_HEADERS,
    ...approvedRows.map((row) => [
      row.requestId,
      row.branchName,
      row.branchCode,
      row.requesterName,
      row.requesterEmail,
      row.requesterRole,
      row.itemsSummary ? row.itemsSummary.split(", ").join("\n") : "—",
      row.totalUnits,
      row.shippingStatus,
      row.stockDeducted
        ? `Deducted${row.stockDeductedAt ? ` (${new Date(row.stockDeductedAt).toLocaleDateString()})` : ""}`
        : "Pending Dispatch (Still at HQ)",
    ]),
  ];
}

function columnWidthRequest(sheetId: number, colIndex: number, pixelSize: number) {
  return {
    updateDimensionProperties: {
      range: {
        sheetId,
        dimension: "COLUMNS",
        startIndex: colIndex,
        endIndex: colIndex + 1,
      },
      properties: { pixelSize },
      fields: "pixelSize",
    },
  };
}

function headerFormatRequest(sheetId: number, rowIndex: number, endColumnIndex: number) {
  return {
    repeatCell: {
      range: {
        sheetId,
        startRowIndex: rowIndex,
        endRowIndex: rowIndex + 1,
        startColumnIndex: 0,
        endColumnIndex,
      },
      cell: {
        userEnteredFormat: {
          backgroundColor: { red: 0.06, green: 0.09, blue: 0.16 },
          textFormat: {
            foregroundColor: { red: 0.96, green: 0.98, blue: 1 },
            bold: true,
            fontSize: 9,
          },
          verticalAlignment: "MIDDLE",
          horizontalAlignment: "LEFT",
          wrapStrategy: "WRAP",
        },
      },
      fields:
        "userEnteredFormat(backgroundColor,textFormat,verticalAlignment,horizontalAlignment,wrapStrategy)",
    },
  };
}

export async function createMaterialReportGoogleSheet(
  accessToken: string,
  data: {
    items: AdItem[];
    branchRequests: BranchRequest[];
    auditLogs: StockAuditLog[];
  }
): Promise<{
  spreadsheetId: string;
  spreadsheetUrl: string;
  title: string;
  skuCount: number;
  stockChangeCount: number;
  approvedCount: number;
}> {
  const now = new Date();
  const dateTag = now.toISOString().slice(0, 10);
  const generatedAt = now.toLocaleString();
  const title = `GELV INC - Material Report (${dateTag})`;

  const skuRows = buildSkuStockReportRows(data.items, data.auditLogs, data.branchRequests);
  const stockRows = buildMaterialStockChangeRows(data.auditLogs, data.items, data.branchRequests);
  const approvedRows = buildApprovedRequestAllocations(data.branchRequests);

  const summary = buildSummaryValues(data.items, skuRows, stockRows, approvedRows, generatedAt);
  const summaryValues = summary.values;
  const skuValues = buildSkuValues(skuRows);
  const changesValues = buildChangesValues(stockRows);
  const approvedValues = buildApprovedValues(approvedRows);

  // 1. Create spreadsheet with 4 structured sheets
  const createRes = await fetch("https://sheets.googleapis.com/v4/spreadsheets", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      properties: { title },
      sheets: [
        {
          properties: {
            sheetId: 0,
            index: 0,
            title: SUMMARY_TAB,
            gridProperties: {
              rowCount: Math.max(summaryValues.length + 4, 36),
              columnCount: SUMMARY_SKU_HEADERS.length,
              hideGridlines: false,
            },
          },
        },
        {
          properties: {
            sheetId: 3,
            index: 1,
            title: SKU_TAB,
            gridProperties: {
              rowCount: Math.max(skuValues.length + 4, 24),
              columnCount: SKU_HEADERS.length,
              frozenRowCount: 1,
            },
          },
        },
        {
          properties: {
            sheetId: 1,
            index: 2,
            title: CHANGES_TAB,
            gridProperties: {
              rowCount: Math.max(changesValues.length + 4, 20),
              columnCount: CHANGES_HEADERS.length,
              frozenRowCount: 1,
            },
          },
        },
        {
          properties: {
            sheetId: 2,
            index: 3,
            title: APPROVED_TAB,
            gridProperties: {
              rowCount: Math.max(approvedValues.length + 4, 20),
              columnCount: APPROVED_HEADERS.length,
              frozenRowCount: 1,
            },
          },
        },
      ],
    }),
  });

  if (!createRes.ok) {
    throw await parseWorkspaceError(createRes, "Failed to create Material Report Google Sheet.");
  }

  const created = await createRes.json();
  const spreadsheetId: string = created.spreadsheetId;
  const spreadsheetUrl: string =
    created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

  // 2. Write all 4 tabs in one batchUpdate
  const valuesRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        valueInputOption: "USER_ENTERED",
        data: [
          {
            range: `'${SUMMARY_TAB}'!A1:J${summaryValues.length}`,
            values: summaryValues,
          },
          {
            range: `'${SKU_TAB}'!A1:Q${skuValues.length}`,
            values: skuValues,
          },
          {
            range: `'${CHANGES_TAB}'!A1:L${changesValues.length}`,
            values: changesValues,
          },
          {
            range: `'${APPROVED_TAB}'!A1:J${approvedValues.length}`,
            values: approvedValues,
          },
        ],
      }),
    }
  );

  if (!valuesRes.ok) {
    throw await parseWorkspaceError(valuesRes, "Failed to populate Material Report Google Sheet.");
  }

  // 3. Apply clean formatting & column widths so the exported PDF is crisp and tabled (best-effort)
  const formatRequests: any[] = [
    // Summary banner row
    {
      repeatCell: {
        range: {
          sheetId: 0,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: SUMMARY_SKU_HEADERS.length,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.06, green: 0.09, blue: 0.16 },
            textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true, fontSize: 12 },
            verticalAlignment: "MIDDLE",
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
      },
    },
    {
      mergeCells: {
        range: {
          sheetId: 0,
          startRowIndex: 0,
          endRowIndex: 1,
          startColumnIndex: 0,
          endColumnIndex: SUMMARY_SKU_HEADERS.length,
        },
        mergeType: "MERGE_ALL",
      },
    },
    headerFormatRequest(0, 5, 4),
    headerFormatRequest(0, summary.categoryHeaderRowIndex, 4),
    {
      repeatCell: {
        range: {
          sheetId: 0,
          startRowIndex: summary.skuSectionBannerRowIndex,
          endRowIndex: summary.skuSectionBannerRowIndex + 1,
          startColumnIndex: 0,
          endColumnIndex: SUMMARY_SKU_HEADERS.length,
        },
        cell: {
          userEnteredFormat: {
            backgroundColor: { red: 0.13, green: 0.36, blue: 0.27 },
            textFormat: { foregroundColor: { red: 1, green: 1, blue: 1 }, bold: true, fontSize: 10 },
            verticalAlignment: "MIDDLE",
          },
        },
        fields: "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
      },
    },
    {
      mergeCells: {
        range: {
          sheetId: 0,
          startRowIndex: summary.skuSectionBannerRowIndex,
          endRowIndex: summary.skuSectionBannerRowIndex + 1,
          startColumnIndex: 0,
          endColumnIndex: SUMMARY_SKU_HEADERS.length,
        },
        mergeType: "MERGE_ALL",
      },
    },
    headerFormatRequest(0, summary.skuHeaderRowIndex, SUMMARY_SKU_HEADERS.length),
    {
      repeatCell: {
        range: {
          sheetId: 0,
          startRowIndex: summary.skuDataStartRowIndex,
          endRowIndex: Math.max(summary.skuDataEndRowIndex, summary.skuDataStartRowIndex + 1),
          startColumnIndex: 0,
          endColumnIndex: SUMMARY_SKU_HEADERS.length,
        },
        cell: {
          userEnteredFormat: {
            verticalAlignment: "TOP",
            wrapStrategy: "WRAP",
            textFormat: { fontSize: 9 },
          },
        },
        fields: "userEnteredFormat(verticalAlignment,wrapStrategy,textFormat)",
      },
    },
    {
      repeatCell: {
        range: {
          sheetId: 0,
          startRowIndex: summary.skuDataStartRowIndex,
          endRowIndex: Math.max(summary.skuDataEndRowIndex, summary.skuDataStartRowIndex + 1),
          startColumnIndex: 4,
          endColumnIndex: 7,
        },
        cell: {
          userEnteredFormat: {
            horizontalAlignment: "RIGHT",
            numberFormat: { type: "NUMBER", pattern: "+#,##0;-#,##0;0" },
          },
        },
        fields: "userEnteredFormat(horizontalAlignment,numberFormat)",
      },
    },
    columnWidthRequest(0, 0, 125),  // SKU / Metric label
    columnWidthRequest(0, 1, 210),  // Material / Value
    columnWidthRequest(0, 2, 125),  // Condition / Active Units
    columnWidthRequest(0, 3, 95),   // Current Stock / Alerts
    columnWidthRequest(0, 4, 80),   // Added (+)
    columnWidthRequest(0, 5, 85),   // Deducted (-)
    columnWidthRequest(0, 6, 85),   // Net Change
    columnWidthRequest(0, 7, 140),  // Last Stock Change
    columnWidthRequest(0, 8, 85),   // Approved Qty
    columnWidthRequest(0, 9, 320),  // Requested By (Approved Only)

    // Per-SKU Report header & wrap/widths (17 columns)
    headerFormatRequest(3, 0, SKU_HEADERS.length),
    {
      repeatCell: {
        range: {
          sheetId: 3,
          startRowIndex: 1,
          endRowIndex: Math.max(skuValues.length, 2),
          startColumnIndex: 0,
          endColumnIndex: SKU_HEADERS.length,
        },
        cell: {
          userEnteredFormat: {
            verticalAlignment: "TOP",
            wrapStrategy: "WRAP",
            textFormat: { fontSize: 9 },
          },
        },
        fields: "userEnteredFormat(verticalAlignment,wrapStrategy,textFormat)",
      },
    },
    {
      repeatCell: {
        range: {
          sheetId: 3,
          startRowIndex: 1,
          endRowIndex: Math.max(skuValues.length, 2),
          startColumnIndex: 8,
          endColumnIndex: 9,
        },
        cell: { userEnteredFormat: { horizontalAlignment: "RIGHT" } },
        fields: "userEnteredFormat(horizontalAlignment)",
      },
    },
    {
      repeatCell: {
        range: {
          sheetId: 3,
          startRowIndex: 1,
          endRowIndex: Math.max(skuValues.length, 2),
          startColumnIndex: 9,
          endColumnIndex: 12,
        },
        cell: {
          userEnteredFormat: {
            horizontalAlignment: "RIGHT",
            numberFormat: { type: "NUMBER", pattern: "+#,##0;-#,##0;0" },
          },
        },
        fields: "userEnteredFormat(horizontalAlignment,numberFormat)",
      },
    },
    {
      repeatCell: {
        range: {
          sheetId: 3,
          startRowIndex: 1,
          endRowIndex: Math.max(skuValues.length, 2),
          startColumnIndex: 12,
          endColumnIndex: 13,
        },
        cell: { userEnteredFormat: { horizontalAlignment: "RIGHT" } },
        fields: "userEnteredFormat(horizontalAlignment)",
      },
    },
    {
      repeatCell: {
        range: {
          sheetId: 3,
          startRowIndex: 1,
          endRowIndex: Math.max(skuValues.length, 2),
          startColumnIndex: 15,
          endColumnIndex: 16,
        },
        cell: { userEnteredFormat: { horizontalAlignment: "RIGHT" } },
        fields: "userEnteredFormat(horizontalAlignment)",
      },
    },
    columnWidthRequest(3, 0, 105),  // SKU
    columnWidthRequest(3, 1, 200),  // Material
    columnWidthRequest(3, 2, 115),  // Category
    columnWidthRequest(3, 3, 115),  // Brand
    columnWidthRequest(3, 4, 110),  // Location
    columnWidthRequest(3, 5, 70),   // Unit
    columnWidthRequest(3, 6, 125),  // Stock Condition
    columnWidthRequest(3, 7, 130),  // Thresholds
    columnWidthRequest(3, 8, 85),   // Current Stock
    columnWidthRequest(3, 9, 80),   // Added (+)
    columnWidthRequest(3, 10, 85),  // Deducted (-)
    columnWidthRequest(3, 11, 85),  // Net Change
    columnWidthRequest(3, 12, 80),  // Movements
    columnWidthRequest(3, 13, 140), // Last Stock Change
    columnWidthRequest(3, 14, 135), // Last Changed Date
    columnWidthRequest(3, 15, 85),  // Approved Qty
    columnWidthRequest(3, 16, 340), // Requested By (Approved Only)
    {
      setBasicFilter: {
        filter: {
          range: {
            sheetId: 3,
            startRowIndex: 0,
            endRowIndex: skuValues.length,
            startColumnIndex: 0,
            endColumnIndex: SKU_HEADERS.length,
          },
        },
      },
    },

    // Stock Changes header & wrap/widths
    headerFormatRequest(1, 0, CHANGES_HEADERS.length),
    {
      repeatCell: {
        range: {
          sheetId: 1,
          startRowIndex: 1,
          endRowIndex: Math.max(changesValues.length, 2),
          startColumnIndex: 0,
          endColumnIndex: CHANGES_HEADERS.length,
        },
        cell: {
          userEnteredFormat: {
            verticalAlignment: "TOP",
            wrapStrategy: "WRAP",
            textFormat: { fontSize: 9 },
          },
        },
        fields: "userEnteredFormat(verticalAlignment,wrapStrategy,textFormat)",
      },
    },
    {
      repeatCell: {
        range: {
          sheetId: 1,
          startRowIndex: 1,
          endRowIndex: Math.max(changesValues.length, 2),
          startColumnIndex: 3,
          endColumnIndex: 6,
        },
        cell: { userEnteredFormat: { horizontalAlignment: "RIGHT" } },
        fields: "userEnteredFormat(horizontalAlignment)",
      },
    },
    columnWidthRequest(1, 0, 135), // Date
    columnWidthRequest(1, 1, 95),  // SKU
    columnWidthRequest(1, 2, 185), // Material
    columnWidthRequest(1, 3, 70),  // Prev
    columnWidthRequest(1, 4, 65),  // Change
    columnWidthRequest(1, 5, 70),  // New
    columnWidthRequest(1, 6, 125), // Type
    columnWidthRequest(1, 7, 155), // Approved Branch
    columnWidthRequest(1, 8, 175), // Requested By
    columnWidthRequest(1, 9, 135), // Requisition
    columnWidthRequest(1, 10, 260), // Explanation
    columnWidthRequest(1, 11, 145), // Updated By
    {
      setBasicFilter: {
        filter: {
          range: {
            sheetId: 1,
            startRowIndex: 0,
            endRowIndex: changesValues.length,
            startColumnIndex: 0,
            endColumnIndex: CHANGES_HEADERS.length,
          },
        },
      },
    },

    // Approved Requests header & wrap/widths
    headerFormatRequest(2, 0, APPROVED_HEADERS.length),
    {
      repeatCell: {
        range: {
          sheetId: 2,
          startRowIndex: 1,
          endRowIndex: Math.max(approvedValues.length, 2),
          startColumnIndex: 0,
          endColumnIndex: APPROVED_HEADERS.length,
        },
        cell: {
          userEnteredFormat: {
            verticalAlignment: "TOP",
            wrapStrategy: "WRAP",
            textFormat: { fontSize: 9 },
          },
        },
        fields: "userEnteredFormat(verticalAlignment,wrapStrategy,textFormat)",
      },
    },
    columnWidthRequest(2, 0, 125), // Requisition
    columnWidthRequest(2, 1, 165), // Branch
    columnWidthRequest(2, 2, 85),  // Branch Code
    columnWidthRequest(2, 3, 145), // Requested By
    columnWidthRequest(2, 4, 195), // Email
    columnWidthRequest(2, 5, 115), // Role
    columnWidthRequest(2, 6, 260), // Materials
    columnWidthRequest(2, 7, 80),  // Total Units
    columnWidthRequest(2, 8, 145), // Shipping Status
    columnWidthRequest(2, 9, 165), // HQ Stock Adjustment
    {
      setBasicFilter: {
        filter: {
          range: {
            sheetId: 2,
            startRowIndex: 0,
            endRowIndex: approvedValues.length,
            startColumnIndex: 0,
            endColumnIndex: APPROVED_HEADERS.length,
          },
        },
      },
    },
  ];

  // Color-code positive/negative net changes on Summary and Per-SKU Report tabs
  skuRows.forEach((row, idx) => {
    if (row.netChange === 0) return;
    const fgColor =
      row.netChange > 0
        ? { red: 0.02, green: 0.59, blue: 0.41 }
        : { red: 0.88, green: 0.11, blue: 0.28 };
    formatRequests.push(
      {
        repeatCell: {
          range: {
            sheetId: 0,
            startRowIndex: summary.skuDataStartRowIndex + idx,
            endRowIndex: summary.skuDataStartRowIndex + idx + 1,
            startColumnIndex: 6,
            endColumnIndex: 7,
          },
          cell: {
            userEnteredFormat: {
              textFormat: { bold: true, foregroundColor: fgColor },
            },
          },
          fields: "userEnteredFormat.textFormat",
        },
      },
      {
        repeatCell: {
          range: {
            sheetId: 3,
            startRowIndex: idx + 1,
            endRowIndex: idx + 2,
            startColumnIndex: 11,
            endColumnIndex: 12,
          },
          cell: {
            userEnteredFormat: {
              textFormat: { bold: true, foregroundColor: fgColor },
            },
          },
          fields: "userEnteredFormat.textFormat",
        },
      }
    );
  });

  // Color-code positive/negative deltas on Stock Changes tab
  stockRows.forEach((row, idx) => {
    if (row.delta === 0) return;
    formatRequests.push({
      repeatCell: {
        range: {
          sheetId: 1,
          startRowIndex: idx + 1,
          endRowIndex: idx + 2,
          startColumnIndex: 4,
          endColumnIndex: 5,
        },
        cell: {
          userEnteredFormat: {
            textFormat: {
              bold: true,
              foregroundColor:
                row.delta > 0
                  ? { red: 0.02, green: 0.59, blue: 0.41 }
                  : { red: 0.88, green: 0.11, blue: 0.28 },
            },
          },
        },
        fields: "userEnteredFormat.textFormat",
      },
    });
  });

  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ requests: formatRequests }),
    }
  ).catch(() => {
    // Non-critical styling failure
  });

  return {
    spreadsheetId,
    spreadsheetUrl,
    title,
    skuCount: skuRows.length,
    stockChangeCount: stockRows.length,
    approvedCount: approvedRows.length,
  };
}

export async function exportGoogleSheetToPdfBlob(
  accessToken: string,
  spreadsheetId: string
): Promise<Blob> {
  const url = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(spreadsheetId)}/export?mimeType=application%2Fpdf`;
  const res = await fetch(url, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (!res.ok) {
    throw await parseWorkspaceError(
      res,
      "Failed to export Google Sheet as PDF. Make sure Google Drive permission is granted."
    );
  }

  return await res.blob();
}

export function triggerPdfBlobDownload(blob: Blob, fileName: string): void {
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = objectUrl;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function openGoogleSheetInNewTab(spreadsheetUrl: string): void {
  if (!spreadsheetUrl) return;
  const a = document.createElement("a");
  a.href = spreadsheetUrl;
  a.target = "_blank";
  a.rel = "noopener noreferrer";
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function createAndExportMaterialReportPdf(
  accessToken: string,
  data: {
    items: AdItem[];
    branchRequests: BranchRequest[];
    auditLogs: StockAuditLog[];
  }
): Promise<MaterialReportSheetResult> {
  const sheet = await createMaterialReportGoogleSheet(accessToken, data);
  const { blob: pdfBlob, fileName } = generateMaterialReportExecutivePdfBlob({
    items: data.items,
    branchRequests: data.branchRequests,
    auditLogs: data.auditLogs,
    sheetUrl: sheet.spreadsheetUrl,
  });
  triggerPdfBlobDownload(pdfBlob, fileName);
  // Immediately open the newly created Google Sheets copy in a new tab
  openGoogleSheetInNewTab(sheet.spreadsheetUrl);

  return {
    ...sheet,
    pdfBlob,
    fileName,
  };
}
