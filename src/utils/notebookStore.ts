import { collection, deleteDoc, doc, getDocs, limit, query, setDoc } from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import type {
  AdItem,
  BranchRequest,
  EmployeeAccount,
  NotebookSource,
  NotebookWorkspace,
  StockAuditLog,
} from "../types";
import { safeParseJsonResponse } from "./employeeStore";
import {
  answerFromLocalSources,
  generateStaticAudioScript,
  generateStaticStudioArtifact,
  resolveLiveSourceText,
  type NotebookReportMode,
  type StaticAudioTurn,
  type StaticPortalContext,
} from "./staticNotebookEngine";

const NOTEBOOKS_STORAGE_KEY = "gelv_notebooklm_workspaces";

export function getNotebookApiBase(): string {
  const configured = (import.meta.env.VITE_API_BASE_URL || "").trim();
  return configured ? configured.replace(/\/+$/, "") : "";
}

function notebookUrl(subPath: string): string {
  const base = getNotebookApiBase();
  return `${base}/api/notebooks${subPath}`;
}

function isStaticFallbackError(res: Response | null, parsed: { isJson: boolean; data?: any } | null): boolean {
  if (!res) return true;
  if (!parsed?.isJson) return true;
  if (res.status === 404 && !parsed.data?.error) return true;
  return false;
}

function createStarterNotebook(): NotebookWorkspace {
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
        id: "src-live-employees",
        title: "Employee Accounts & Roles Directory",
        type: "portal_employees",
        content: "Sanitized live feed of employee roles, branches, statuses, and clearances (passwords omitted).",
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
    ],
    messages: [],
    notes: [],
    createdAt: now,
    updatedAt: now,
    createdBy: "GELV INC HQ",
  };
}

function ensurePortalEmployeeSource(nb: NotebookWorkspace): NotebookWorkspace {
  const sources = Array.isArray(nb.sources) ? nb.sources : [];
  if (sources.some((s) => s.type === "portal_employees")) {
    return nb;
  }
  return {
    ...nb,
    sources: [
      ...sources,
      {
        id: `src-live-employees-${nb.id}`,
        title: "Employee Accounts & Roles Directory",
        type: "portal_employees",
        content: "Sanitized live feed of employee roles, branches, statuses, and clearances (passwords omitted).",
        enabled: true,
        addedAt: new Date().toISOString(),
      },
    ],
  };
}

function readLocalNotebooks(): NotebookWorkspace[] {
  if (typeof window === "undefined") return [createStarterNotebook()];
  try {
    const raw = localStorage.getItem(NOTEBOOKS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.map(ensurePortalEmployeeSource);
      }
    }
  } catch {
    // ignore storage errors
  }
  return [createStarterNotebook()];
}

function saveLocalNotebooks(list: NotebookWorkspace[]): void {
  if (typeof window === "undefined") return;
  try {
    const compact = list.map((nb) => ({
      ...nb,
      notes: (nb.notes || []).map((n) => ({
        ...n,
        audioBase64: undefined,
      })),
    }));
    localStorage.setItem(NOTEBOOKS_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // ignore quota errors
  }
}

function stripLargeAudioForFirestore(nb: NotebookWorkspace): NotebookWorkspace {
  return {
    ...nb,
    notes: (nb.notes || []).map((n) => {
      const { audioBase64: _drop, audioMimeType: _dropMime, ...rest } = n;
      return rest;
    }),
  };
}

async function syncNotebookToFirestore(nb: NotebookWorkspace): Promise<void> {
  if (!auth.currentUser) return;
  try {
    await setDoc(doc(db, "notebooks", nb.id), stripLargeAudioForFirestore(nb), { merge: true });
  } catch (err) {
    console.warn("Firestore notebook sync skipped:", err);
  }
}

export async function fetchNotebooks(): Promise<{
  notebooks: NotebookWorkspace[];
  backendMode: "live" | "static";
}> {
  try {
    const res = await fetch(notebookUrl(`?_t=${Date.now()}`), { cache: "no-store" });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && Array.isArray(parsed.data.data)) {
      const normalized = parsed.data.data.map(ensurePortalEmployeeSource);
      saveLocalNotebooks(normalized);
      return { notebooks: normalized, backendMode: "live" };
    }
  } catch {
    // Static hosting / offline fallback
  }

  if (auth.currentUser) {
    try {
      const snap = await getDocs(query(collection(db, "notebooks"), limit(50)));
      if (!snap.empty) {
        const list = snap.docs.map((d) => ensurePortalEmployeeSource(d.data() as NotebookWorkspace));
        saveLocalNotebooks(list);
        return { notebooks: list, backendMode: "static" };
      }
    } catch {
      // ignore Firestore read error
    }
  }

  return { notebooks: readLocalNotebooks(), backendMode: "static" };
}

export async function createNotebookWorkspace(
  title: string,
  description?: string,
  createdBy?: string
): Promise<NotebookWorkspace> {
  try {
    const res = await fetch(notebookUrl(""), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, description, createdBy }),
    });
    const parsed = await safeParseJsonResponse(res);
    if (!isStaticFallbackError(res, parsed)) {
      if (res.ok && parsed.data?.success && parsed.data.data) {
        const list = readLocalNotebooks();
        list.unshift(parsed.data.data);
        saveLocalNotebooks(list);
        await syncNotebookToFirestore(parsed.data.data);
        return parsed.data.data;
      }
      if (parsed.data?.error) throw new Error(parsed.data.error);
    }
  } catch (err: any) {
    if (err?.message && !err.message.toLowerCase().includes("fetch") && !err.message.toLowerCase().includes("network")) {
      throw err;
    }
  }

  const now = new Date().toISOString();
  const created: NotebookWorkspace = {
    id: `nb-${Date.now()}`,
    title: title.trim(),
    description: description?.trim() || "",
    sources: [
      {
        id: `src-inv-${Date.now()}`,
        title: "Live Inventory Catalog & Thresholds",
        type: "portal_inventory",
        content: "Automatically synced from the live GELV INC inventory catalog.",
        enabled: true,
        addedAt: now,
      },
      {
        id: `src-req-${Date.now()}`,
        title: "Branch Requisitions & Dispatch Log",
        type: "portal_requests",
        content: "Automatically synced from live branch material requisitions.",
        enabled: true,
        addedAt: now,
      },
      {
        id: `src-emp-${Date.now()}`,
        title: "Employee Accounts & Roles Directory",
        type: "portal_employees",
        content: "Sanitized live feed of employee roles, branches, statuses, and clearances (passwords omitted).",
        enabled: true,
        addedAt: now,
      },
    ],
    messages: [],
    notes: [],
    createdAt: now,
    updatedAt: now,
    createdBy,
  };
  const list = readLocalNotebooks();
  list.unshift(created);
  saveLocalNotebooks(list);
  await syncNotebookToFirestore(created);
  return created;
}

export async function saveNotebookWorkspace(nb: NotebookWorkspace): Promise<NotebookWorkspace> {
  const next: NotebookWorkspace = { ...nb, updatedAt: new Date().toISOString() };
  const list = readLocalNotebooks();
  const idx = list.findIndex((x) => x.id === next.id);
  if (idx !== -1) list[idx] = next;
  else list.unshift(next);
  saveLocalNotebooks(list);
  void syncNotebookToFirestore(next);

  try {
    const res = await fetch(notebookUrl(`/${next.id}`), {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(stripLargeAudioForFirestore(next)),
    });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && parsed.data.data) {
      return { ...next, updatedAt: parsed.data.data.updatedAt || next.updatedAt };
    }
  } catch {
    // keep local/Firestore copy on static hosting
  }
  return next;
}

export async function deleteNotebookWorkspace(notebookId: string): Promise<void> {
  const list = readLocalNotebooks();
  if (list.length <= 1) {
    throw new Error("At least one notebook workspace must remain.");
  }

  try {
    const res = await fetch(notebookUrl(`/${notebookId}`), { method: "DELETE" });
    const parsed = await safeParseJsonResponse(res);
    if (!isStaticFallbackError(res, parsed) && parsed.data && !parsed.data.success) {
      throw new Error(parsed.data.error || "Failed to delete notebook.");
    }
  } catch (err: any) {
    if (err?.message && !err.message.toLowerCase().includes("fetch") && !err.message.toLowerCase().includes("network")) {
      throw err;
    }
  }

  const next = list.filter((x) => x.id !== notebookId);
  saveLocalNotebooks(next);
  if (auth.currentUser) {
    try {
      await deleteDoc(doc(db, "notebooks", notebookId));
    } catch {
      // ignore Firestore delete failure
    }
  }
}

export async function askNotebook(payload: {
  question: string;
  sources: NotebookSource[];
  history: Array<{ role: string; content: string }>;
  staticContext: StaticPortalContext;
}): Promise<{ answer: string; citations: string[]; mode: "live" | "static" }> {
  try {
    const res = await fetch(notebookUrl("/ask"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        question: payload.question,
        sources: payload.sources,
        history: payload.history,
      }),
    });
    const parsed = await safeParseJsonResponse(res);
    if (!isStaticFallbackError(res, parsed)) {
      if (!res.ok || !parsed.data?.success) {
        const apiErr: any = new Error(parsed.data?.error || "Failed to get answer.");
        apiErr.isApiResponseError = true;
        throw apiErr;
      }
      return {
        answer: parsed.data.answer,
        citations: Array.isArray(parsed.data.citations) ? parsed.data.citations : [],
        mode: "live",
      };
    }
  } catch (err: any) {
    if (err?.isApiResponseError) {
      throw err;
    }
  }

  const local = answerFromLocalSources(payload.question, payload.sources, payload.staticContext);
  return { ...local, mode: "static" };
}

export async function generateNotebookStudio(payload: {
  mode: NotebookReportMode;
  sources: NotebookSource[];
  staticContext: StaticPortalContext;
}): Promise<{
  title: string;
  mode: NotebookReportMode;
  content: string;
  citations: string[];
  engineMode: "live" | "static";
}> {
  try {
    const res = await fetch(notebookUrl("/studio"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mode: payload.mode, sources: payload.sources }),
    });
    const parsed = await safeParseJsonResponse(res);
    if (!isStaticFallbackError(res, parsed)) {
      if (!res.ok || !parsed.data?.success) {
        const apiErr: any = new Error(parsed.data?.error || "Failed to generate Studio guide.");
        apiErr.isApiResponseError = true;
        throw apiErr;
      }
      return { ...parsed.data, engineMode: "live" };
    }
  } catch (err: any) {
    if (err?.isApiResponseError) {
      throw err;
    }
  }

  const local = generateStaticStudioArtifact(payload.mode, payload.sources, payload.staticContext);
  return { ...local, engineMode: "static" };
}

export async function generateNotebookAudioOverview(payload: {
  sources: NotebookSource[];
  staticContext: StaticPortalContext;
}): Promise<{
  title: string;
  script: string;
  audioBase64?: string;
  audioMimeType?: string;
  turns?: StaticAudioTurn[];
  engineMode: "live" | "static";
}> {
  try {
    const res = await fetch(notebookUrl("/audio-overview"), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sources: payload.sources }),
    });
    const parsed = await safeParseJsonResponse(res);
    if (!isStaticFallbackError(res, parsed)) {
      if (!res.ok || !parsed.data?.success) {
        const apiErr: any = new Error(parsed.data?.error || "Failed to generate Audio Overview.");
        apiErr.isApiResponseError = true;
        throw apiErr;
      }
      return { ...parsed.data, engineMode: "live" };
    }
  } catch (err: any) {
    if (err?.isApiResponseError) {
      throw err;
    }
  }

  const local = generateStaticAudioScript(payload.sources, payload.staticContext);
  return { ...local, engineMode: "static" };
}

export async function fetchAuditLogsForNotebook(
  headers: Record<string, string> = {}
): Promise<StockAuditLog[]> {
  const base = getNotebookApiBase();
  try {
    const res = await fetch(`${base}/api/admin/audit-logs?_t=${Date.now()}`, {
      cache: "no-store",
      headers,
    });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && Array.isArray(parsed.data.data)) {
      return parsed.data.data;
    }
  } catch {
    // ignore on static hosting
  }
  return [];
}

/**
 * Generates a complete Markdown source bundle with live portal data formatted
 * for direct upload or paste into Google NotebookLM.
 */
export function buildNotebookMarkdownBundle(
  notebook: NotebookWorkspace,
  items: AdItem[],
  branchRequests: BranchRequest[] = [],
  auditLogs: StockAuditLog[] = [],
  employees: EmployeeAccount[] = []
): string {
  const ctx: StaticPortalContext = { items, branchRequests, auditLogs, employees };
  const lines: string[] = [
    `# ${notebook.title}`,
    `Exported from GELV INC Advertising Portal on ${new Date().toISOString()}`,
    "",
  ];

  const enabled = notebook.sources.filter((s) => s.enabled);
  for (const src of enabled) {
    lines.push(`## Source: ${src.title}`);
    lines.push(resolveLiveSourceText(src, ctx));
    lines.push("");
  }

  if (notebook.notes.length > 0) {
    lines.push("## Saved Studio Notes");
    for (const note of notebook.notes) {
      lines.push(`### ${note.title}`);
      lines.push(note.content);
      lines.push("");
    }
  }

  return lines.join("\n");
}
