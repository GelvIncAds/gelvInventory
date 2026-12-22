import { deleteDoc, doc, getDoc, setDoc } from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import { GoogleUser, PrintQueueRequest, PrintQueueSheetConfig } from "../types";
import { handleFirestoreError, OperationType, safeParseJsonResponse } from "./employeeStore";
import { isGelvMainBranch } from "./printQueueStore";

const SHEET_CONFIG_STORAGE_KEY = "gelv_print_queue_sheet_config";
const SHEET_CONFIG_COLLECTION = "app_config";
const SHEET_CONFIG_DOC_ID = "print_queue_sheet";

export const PRINT_QUEUE_SHEET_HEADERS = [
  "Request ID",
  "Created At",
  "Status",
  "Branch Code",
  "Branch Name",
  "Requester Name",
  "Requester Email",
  "Requester Role",
  "Job Title",
  "Material Type",
  "Dimensions",
  "Quantity",
  "Unit",
  "Priority",
  "Target Date",
  "Machine Reason",
  "Assigned Operator",
  "Processing At",
  "Printed At",
  "Completed At",
  "Last Updated",
  "Artwork Link",
  "Branch Notes",
  "HQ / Production Notes",
  "Status History",
];

export class SheetsAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = "SheetsAuthError";
    this.status = status;
  }
}

function buildHeaders(user: GoogleUser | null, isAdmin: boolean): Record<string, string> {
  const headers: Record<string, string> = {};
  if (user?.email) headers["x-user-email"] = user.email;
  if (user?.name) headers["x-user-name"] = user.name;
  if (user?.branchCode) headers["x-user-branch-code"] = user.branchCode;
  if (user?.branchName) headers["x-user-branch-name"] = user.branchName;
  if (user?.role) headers["x-user-role"] = user.role;
  if (isAdmin) headers["x-admin-session"] = "true";
  return headers;
}

function isGelvCaller(user: GoogleUser | null, isAdmin: boolean): boolean {
  if (user) return isGelvMainBranch(user.branchCode, user.branchName);
  return isAdmin;
}

export function parseSpreadsheetId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  const urlMatch = trimmed.match(/\/spreadsheets\/d\/([a-zA-Z0-9-_]+)/);
  if (urlMatch?.[1]) return urlMatch[1];
  if (/^[a-zA-Z0-9-_]{20,}$/.test(trimmed)) return trimmed;
  return null;
}

function formatSheetTimestamp(iso?: string): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toISOString().replace("T", " ").slice(0, 19);
}

function formatStatusHistory(job: PrintQueueRequest): string {
  if (!Array.isArray(job.statusHistory) || job.statusHistory.length === 0) return "";
  return job.statusHistory
    .map((ev) => {
      const ts = formatSheetTimestamp(ev.timestamp);
      const note = ev.note ? ` — ${ev.note}` : "";
      return `[${ts}] ${ev.status} by ${ev.updatedBy} (${ev.updatedByBranchCode})${note}`;
    })
    .join(" | ");
}

function serializeJobRow(job: PrintQueueRequest): (string | number)[] {
  return [
    job.id || "",
    formatSheetTimestamp(job.createdAt),
    job.status || "",
    job.branchCode || "",
    job.branchName || "",
    job.requesterName || "",
    job.requesterEmail || "",
    job.requesterRole || "",
    job.jobTitle || "",
    job.materialType || "",
    job.dimensions || "",
    Number(job.quantity) || 1,
    job.unit || "",
    job.priority || "",
    job.dueDate || "",
    job.machineReason || "",
    job.assignedOperator || "",
    formatSheetTimestamp(job.processingAt),
    formatSheetTimestamp(job.printedAt),
    formatSheetTimestamp(job.completedAt),
    formatSheetTimestamp(job.updatedAt),
    job.fileLink || "",
    job.notes || "",
    job.hqNotes || "",
    formatStatusHistory(job),
  ];
}

function quoteSheetName(sheetTitle: string): string {
  return `'${sheetTitle.replace(/'/g, "''")}'`;
}

async function parseGoogleError(res: Response, fallback: string): Promise<Error> {
  let message = fallback;
  try {
    const json = await res.json();
    if (json?.error?.message) {
      message = json.error.message;
    }
  } catch {
    // ignore parse failure
  }
  if (res.status === 401 || res.status === 403) {
    return new SheetsAuthError(
      message || "Google Sheets authorization expired or missing. Please reconnect your Google account.",
      res.status
    );
  }
  return new Error(message);
}

export async function getSpreadsheetMetadata(
  accessToken: string,
  spreadsheetId: string
): Promise<{
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheetTitle: string;
  sheetId: number;
}> {
  const fields = "spreadsheetId,spreadsheetUrl,properties.title,sheets(properties(sheetId,title,index))";
  const res = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}?fields=${encodeURIComponent(fields)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!res.ok) {
    throw await parseGoogleError(res, "Could not load Google Sheet metadata.");
  }
  const data = await res.json();
  const sheets = Array.isArray(data.sheets) ? data.sheets : [];
  const firstSheet =
    sheets.find((s: any) => s?.properties?.title === "Print Queue History") ||
    sheets[0];
  const sheetTitle = firstSheet?.properties?.title || "Sheet1";
  const sheetId = Number(firstSheet?.properties?.sheetId ?? 0);

  return {
    spreadsheetId: data.spreadsheetId || spreadsheetId,
    title: data.properties?.title || "Print Queue History",
    spreadsheetUrl:
      data.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`,
    sheetTitle,
    sheetId,
  };
}

export async function createPrintQueueHistorySheet(
  accessToken: string,
  title = "GELV INC - Print Queue History"
): Promise<{
  spreadsheetId: string;
  title: string;
  spreadsheetUrl: string;
  sheetTitle: string;
}> {
  const sheetTitle = "Print Queue History";
  const res = await fetch("https://sheets.googleapis.com/v4/spreadsheets", {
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
            title: sheetTitle,
            gridProperties: {
              frozenRowCount: 1,
              columnCount: PRINT_QUEUE_SHEET_HEADERS.length,
            },
          },
        },
      ],
    }),
  });
  if (!res.ok) {
    throw await parseGoogleError(res, "Failed to create Google Sheet.");
  }
  const created = await res.json();
  const spreadsheetId = created.spreadsheetId;
  const spreadsheetUrl =
    created.spreadsheetUrl || `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;
  const createdSheetId = Number(created.sheets?.[0]?.properties?.sheetId ?? 0);

  // Seed header row immediately
  await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(`${quoteSheetName(sheetTitle)}!A1:Y1`)}?valueInputOption=USER_ENTERED`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values: [PRINT_QUEUE_SHEET_HEADERS] }),
    }
  );

  // Apply crisp dark header styling (best-effort)
  fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(spreadsheetId)}:batchUpdate`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        requests: [
          {
            repeatCell: {
              range: {
                sheetId: createdSheetId,
                startRowIndex: 0,
                endRowIndex: 1,
                startColumnIndex: 0,
                endColumnIndex: PRINT_QUEUE_SHEET_HEADERS.length,
              },
              cell: {
                userEnteredFormat: {
                  backgroundColor: { red: 0.06, green: 0.09, blue: 0.16 },
                  textFormat: {
                    foregroundColor: { red: 0.95, green: 0.97, blue: 0.99 },
                    bold: true,
                    fontSize: 10,
                  },
                  verticalAlignment: "MIDDLE",
                },
              },
              fields: "userEnteredFormat(backgroundColor,textFormat,verticalAlignment)",
            },
          },
          {
            setBasicFilter: {
              filter: {
                range: {
                  sheetId: createdSheetId,
                  startRowIndex: 0,
                  startColumnIndex: 0,
                  endColumnIndex: PRINT_QUEUE_SHEET_HEADERS.length,
                },
              },
            },
          },
        ],
      }),
    }
  ).catch(() => {
    // Non-critical styling failure
  });

  return { spreadsheetId, title, spreadsheetUrl, sheetTitle };
}

export async function syncAllPrintQueueHistoryToSheet(
  accessToken: string,
  config: PrintQueueSheetConfig,
  jobs: PrintQueueRequest[]
): Promise<{ syncedCount: number; lastSyncedAt: string; sheetTitle: string }> {
  // Always inspect metadata to avoid hardcoding sheet tab names
  const meta = await getSpreadsheetMetadata(accessToken, config.spreadsheetId);
  const sheetTitle = meta.sheetTitle;
  const quoted = quoteSheetName(sheetTitle);

  // Sort chronologically (oldest -> newest) so the sheet serves as a permanent ledger
  const sorted = [...jobs].sort(
    (a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
  );

  // Clear existing range first so stale/duplicate rows are cleanly replaced
  const clearRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(`${quoted}!A:Y`)}:clear`,
    {
      method: "POST",
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!clearRes.ok) {
    throw await parseGoogleError(clearRes, "Failed to clear sheet range before sync.");
  }

  const rows: (string | number)[][] = [
    PRINT_QUEUE_SHEET_HEADERS,
    ...sorted.map(serializeJobRow),
  ];

  const writeRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(`${quoted}!A1:Y${rows.length}`)}?valueInputOption=USER_ENTERED`,
    {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values: rows }),
    }
  );
  if (!writeRes.ok) {
    throw await parseGoogleError(writeRes, "Failed to write print queue history to Google Sheet.");
  }

  return {
    syncedCount: sorted.length,
    lastSyncedAt: new Date().toISOString(),
    sheetTitle,
  };
}

export async function upsertPrintQueueRowInSheet(
  accessToken: string,
  config: PrintQueueSheetConfig,
  job: PrintQueueRequest
): Promise<boolean> {
  const meta = await getSpreadsheetMetadata(accessToken, config.spreadsheetId);
  const quoted = quoteSheetName(meta.sheetTitle);

  // Read column A (Request IDs) to update in-place if present, else append
  const colRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(`${quoted}!A:A`)}`,
    {
      headers: { Authorization: `Bearer ${accessToken}` },
    }
  );
  if (!colRes.ok) {
    throw await parseGoogleError(colRes, "Failed to read Request ID column from Google Sheet.");
  }
  const colData = await colRes.json();
  const values: string[][] = Array.isArray(colData.values) ? colData.values : [];

  const rowValues = serializeJobRow(job);

  // Ensure header exists on empty sheets
  if (values.length === 0) {
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(`${quoted}!A1:Y2`)}?valueInputOption=USER_ENTERED`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ values: [PRINT_QUEUE_SHEET_HEADERS, rowValues] }),
      }
    );
    return true;
  }

  const rowIdx = values.findIndex((r, i) => i > 0 && r?.[0] === job.id);
  if (rowIdx >= 0) {
    const rowNumber = rowIdx + 1;
    const putRes = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(`${quoted}!A${rowNumber}:Y${rowNumber}`)}?valueInputOption=USER_ENTERED`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ values: [rowValues] }),
      }
    );
    if (!putRes.ok) {
      throw await parseGoogleError(putRes, "Failed to update print request row in Google Sheet.");
    }
    return true;
  }

  const appendRes = await fetch(
    `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(config.spreadsheetId)}/values/${encodeURIComponent(`${quoted}!A:Y`)}:append?valueInputOption=USER_ENTERED&insertDataOption=INSERT_ROWS`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${accessToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ values: [rowValues] }),
    }
  );
  if (!appendRes.ok) {
    throw await parseGoogleError(appendRes, "Failed to append print request row to Google Sheet.");
  }
  return true;
}

function saveLocalSheetConfig(config: PrintQueueSheetConfig | null): void {
  if (typeof window === "undefined") return;
  try {
    if (config) {
      localStorage.setItem(SHEET_CONFIG_STORAGE_KEY, JSON.stringify(config));
    } else {
      localStorage.removeItem(SHEET_CONFIG_STORAGE_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

function getLocalSheetConfig(): PrintQueueSheetConfig | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(SHEET_CONFIG_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.spreadsheetId && parsed.spreadsheetUrl) {
      return parsed as PrintQueueSheetConfig;
    }
  } catch {
    // ignore parse error
  }
  return null;
}

export async function fetchPrintQueueSheetConfig(
  user: GoogleUser | null,
  isAdmin: boolean
): Promise<PrintQueueSheetConfig | null> {
  if (!isGelvCaller(user, isAdmin)) return null;

  // 1. Try Express backend first
  try {
    const res = await fetch(`/api/print-queue/sheet-config?_t=${Date.now()}`, {
      cache: "no-store",
      headers: buildHeaders(user, isAdmin),
    });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success) {
      const cfg = (parsed.data.data || null) as PrintQueueSheetConfig | null;
      if (cfg) {
        saveLocalSheetConfig(cfg);
        return cfg;
      }
    }
  } catch {
    // fallback to Firestore / localStorage
  }

  // 2. Try Firestore config doc
  if (auth.currentUser) {
    try {
      const snap = await getDoc(doc(db, SHEET_CONFIG_COLLECTION, SHEET_CONFIG_DOC_ID));
      if (snap.exists()) {
        const cfg = snap.data() as PrintQueueSheetConfig;
        if (cfg?.spreadsheetId && cfg?.spreadsheetUrl) {
          saveLocalSheetConfig(cfg);
          return cfg;
        }
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.GET, `${SHEET_CONFIG_COLLECTION}/${SHEET_CONFIG_DOC_ID}`);
      } catch (logged) {
        console.warn("Sheet config Firestore read warning:", logged);
      }
    }
  }

  return getLocalSheetConfig();
}

export async function savePrintQueueSheetConfig(
  config: PrintQueueSheetConfig,
  user: GoogleUser | null,
  isAdmin: boolean
): Promise<PrintQueueSheetConfig> {
  if (!isGelvCaller(user, isAdmin)) {
    throw new Error("Only GELV INC employees can configure the print history Google Sheet.");
  }

  saveLocalSheetConfig(config);

  try {
    await fetch("/api/print-queue/sheet-config", {
      method: "POST",
      headers: {
        ...buildHeaders(user, isAdmin),
        "Content-Type": "application/json",
      },
      body: JSON.stringify(config),
    });
  } catch {
    // non-fatal when static/offline
  }

  if (auth.currentUser) {
    try {
      await setDoc(doc(db, SHEET_CONFIG_COLLECTION, SHEET_CONFIG_DOC_ID), config, { merge: true });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `${SHEET_CONFIG_COLLECTION}/${SHEET_CONFIG_DOC_ID}`);
      } catch (logged) {
        console.warn("Sheet config Firestore write warning:", logged);
      }
    }
  }

  return config;
}

export async function disconnectPrintQueueSheetConfig(
  user: GoogleUser | null,
  isAdmin: boolean
): Promise<void> {
  if (!isGelvCaller(user, isAdmin)) {
    throw new Error("Only GELV INC employees can disconnect the print history Google Sheet.");
  }

  saveLocalSheetConfig(null);

  try {
    await fetch("/api/print-queue/sheet-config", {
      method: "DELETE",
      headers: buildHeaders(user, isAdmin),
    });
  } catch {
    // non-fatal
  }

  if (auth.currentUser) {
    try {
      await deleteDoc(doc(db, SHEET_CONFIG_COLLECTION, SHEET_CONFIG_DOC_ID));
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `${SHEET_CONFIG_COLLECTION}/${SHEET_CONFIG_DOC_ID}`);
      } catch (logged) {
        console.warn("Sheet config Firestore delete warning:", logged);
      }
    }
  }
}
