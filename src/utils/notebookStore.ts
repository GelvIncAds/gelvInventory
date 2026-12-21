import { collection, deleteDoc, doc, getDocs, limit, query, setDoc } from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import type { AdItem, NotebookSource, NotebookWorkspace } from "../types";
import { getItemStockCondition } from "./stockThresholds";
import { safeParseJsonResponse } from "./employeeStore";

const NOTEBOOKS_STORAGE_KEY = "gelv_notebooklm_workspaces";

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

function readLocalNotebooks(): NotebookWorkspace[] {
  if (typeof window === "undefined") return [createStarterNotebook()];
  try {
    const raw = localStorage.getItem(NOTEBOOKS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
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

export async function fetchNotebooks(): Promise<NotebookWorkspace[]> {
  try {
    const res = await fetch(`/api/notebooks?_t=${Date.now()}`, { cache: "no-store" });
    const parsed = await safeParseJsonResponse(res);
    if (parsed.isJson && parsed.data?.success && Array.isArray(parsed.data.data)) {
      saveLocalNotebooks(parsed.data.data);
      return parsed.data.data;
    }
  } catch {
    // fall through to Firestore / localStorage
  }

  if (auth.currentUser) {
    try {
      const snap = await getDocs(query(collection(db, "notebooks"), limit(50)));
      if (!snap.empty) {
        const list = snap.docs.map((d) => d.data() as NotebookWorkspace);
        saveLocalNotebooks(list);
        return list;
      }
    } catch {
      // ignore Firestore read error
    }
  }

  return readLocalNotebooks();
}

export async function createNotebookWorkspace(
  title: string,
  description?: string,
  createdBy?: string
): Promise<NotebookWorkspace> {
  try {
    const res = await fetch("/api/notebooks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title, description, createdBy }),
    });
    const parsed = await safeParseJsonResponse(res);
    if (parsed.isJson && parsed.data?.success && parsed.data.data) {
      const list = readLocalNotebooks();
      list.unshift(parsed.data.data);
      saveLocalNotebooks(list);
      await syncNotebookToFirestore(parsed.data.data);
      return parsed.data.data;
    }
    if (parsed.isJson && parsed.data?.error) throw new Error(parsed.data.error);
  } catch (err: any) {
    if (err?.message && !err.message.toLowerCase().includes("fetch")) {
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
    const res = await fetch(`/api/notebooks/${next.id}`, {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(stripLargeAudioForFirestore(next)),
    });
    const parsed = await safeParseJsonResponse(res);
    if (parsed.isJson && parsed.data?.success && parsed.data.data) {
      return { ...next, updatedAt: parsed.data.data.updatedAt || next.updatedAt };
    }
  } catch {
    // keep local/Firestore copy
  }
  return next;
}

export async function deleteNotebookWorkspace(notebookId: string): Promise<void> {
  const res = await fetch(`/api/notebooks/${notebookId}`, { method: "DELETE" });
  const parsed = await safeParseJsonResponse(res);
  if (parsed.isJson && !parsed.data?.success) {
    throw new Error(parsed.data?.error || "Failed to delete notebook.");
  }
  const next = readLocalNotebooks().filter((x) => x.id !== notebookId);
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
}): Promise<{ answer: string; citations: string[] }> {
  const res = await fetch("/api/notebooks/ask", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const parsed = await safeParseJsonResponse(res);
  if (!parsed.isJson) {
    throw new Error("NotebookLM backend endpoint is unavailable in static preview.");
  }
  if (!parsed.data?.success) {
    throw new Error(parsed.data?.error || "Failed to get answer.");
  }
  return {
    answer: parsed.data.answer,
    citations: Array.isArray(parsed.data.citations) ? parsed.data.citations : [],
  };
}

export async function generateNotebookStudio(payload: {
  mode: "briefing" | "faq" | "restock_plan";
  sources: NotebookSource[];
}): Promise<{ title: string; mode: "briefing" | "faq" | "restock_plan"; content: string; citations: string[] }> {
  const res = await fetch("/api/notebooks/studio", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const parsed = await safeParseJsonResponse(res);
  if (!parsed.isJson) {
    throw new Error("NotebookLM backend endpoint is unavailable in static preview.");
  }
  if (!parsed.data?.success) {
    throw new Error(parsed.data?.error || "Failed to generate Studio guide.");
  }
  return parsed.data;
}

export async function generateNotebookAudioOverview(payload: {
  sources: NotebookSource[];
}): Promise<{ title: string; script: string; audioBase64: string; audioMimeType: string }> {
  const res = await fetch("/api/notebooks/audio-overview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  const parsed = await safeParseJsonResponse(res);
  if (!parsed.isJson) {
    throw new Error("Audio Overview backend endpoint is unavailable in static preview.");
  }
  if (!parsed.data?.success) {
    throw new Error(parsed.data?.error || "Failed to generate Audio Overview.");
  }
  return parsed.data;
}

/**
 * Generates a Markdown source bundle formatted specifically for direct upload or paste into Google NotebookLM.
 */
export function buildNotebookMarkdownBundle(
  notebook: NotebookWorkspace,
  items: AdItem[]
): string {
  const lines: string[] = [
    `# ${notebook.title}`,
    `Exported from GELV INC Advertising Portal on ${new Date().toISOString()}`,
    "",
  ];

  const enabled = notebook.sources.filter((s) => s.enabled);
  for (const src of enabled) {
    lines.push(`## Source: ${src.title}`);
    if (src.type === "portal_inventory") {
      const totalStock = items.reduce((s, i) => s + Number(i.stock || 0), 0);
      lines.push(`Total Items: ${items.length} | Total Active Units: ${totalStock}`);
      lines.push("");
      for (const item of items) {
        const cond = getItemStockCondition(item);
        lines.push(
          `- **${item.title}** (\`${item.sku || "NO-SKU"}\`) — Category: ${item.category}, Brand: ${item.brand || "N/A"}, Stock: ${item.stock} ${item.unit || "units"} (Low ≤ ${cond.lowThreshold}, Crit ≤ ${cond.criticalThreshold}, Status: ${cond.label}), Location: ${item.location || "HQ"}`
        );
      }
    } else {
      lines.push(src.content);
    }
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
