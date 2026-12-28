import { collection, doc, getDocs, limit, onSnapshot, query, setDoc, where } from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import {
  GoogleUser,
  PrintQueuePriority,
  PrintQueueRequest,
  PrintQueueStatus,
} from "../types";
import { handleFirestoreError, OperationType, safeParseJsonResponse } from "./employeeStore";

const PRINT_QUEUE_STORAGE_KEY = "gelv_print_queue_db";
const PRINT_QUEUE_COLLECTION = "print_queue";
export const PRINT_QUEUE_UPDATED_EVENT = "gelv:print-queue-updated";
const PRINT_QUEUE_BROADCAST_CHANNEL = "gelv_print_queue_sync";

export const GELV_MAIN_BRANCH_CODE = "GELV-01";
export const GELV_MAIN_BRANCH_NAME = "GELV INC Advertising";
export const PRINT_QUEUE_UI_MAX_AGE_DAYS = 6;
export const PRINT_QUEUE_UI_MAX_AGE_MS = PRINT_QUEUE_UI_MAX_AGE_DAYS * 24 * 60 * 60 * 1000;

let expressPrintQueueAvailable: boolean | null = null;
let cachedExpressJobs: PrintQueueRequest[] | null = null;
let cachedFirestoreJobs: PrintQueueRequest[] | null = null;
let lastFirestoreFetchAt = 0;
let firestoreSnapshotActive = false;
const FIRESTORE_CACHE_TTL_MS = 60_000;

export function isGelvMainBranch(branchCode?: string | null, branchName?: string | null): boolean {
  const code = (branchCode || "").trim().toUpperCase();
  const name = (branchName || "").trim().toLowerCase();
  return code === GELV_MAIN_BRANCH_CODE || name.includes("gelv inc");
}

export function getPrintQueueActor(user: GoogleUser | null, isAdmin: boolean): {
  isSignedIn: boolean;
  isGelvEmployee: boolean;
  email: string;
  name: string;
  branchCode: string;
  branchName: string;
  role: string;
} {
  if (user) {
    const branchCode = user.branchCode || "";
    const branchName = user.branchName || "";
    return {
      isSignedIn: true,
      isGelvEmployee: isGelvMainBranch(branchCode, branchName),
      email: user.email,
      name: user.name || user.email,
      branchCode,
      branchName,
      role: user.role || "Employee",
    };
  }
  if (isAdmin) {
    return {
      isSignedIn: true,
      isGelvEmployee: true,
      email: "jade.gelv8@gmail.com",
      name: "HQ Admin",
      branchCode: GELV_MAIN_BRANCH_CODE,
      branchName: GELV_MAIN_BRANCH_NAME,
      role: "Admin",
    };
  }
  return {
    isSignedIn: false,
    isGelvEmployee: false,
    email: "",
    name: "",
    branchCode: "",
    branchName: "",
    role: "",
  };
}

function buildPrintQueueHeaders(user: GoogleUser | null, isAdmin: boolean): Record<string, string> {
  const headers: Record<string, string> = {};
  if (user?.email) headers["x-user-email"] = user.email;
  if (user?.name) headers["x-user-name"] = user.name;
  if (user?.branchCode) headers["x-user-branch-code"] = user.branchCode;
  if (user?.branchName) headers["x-user-branch-name"] = user.branchName;
  if (user?.role) headers["x-user-role"] = user.role;
  if (isAdmin) headers["x-admin-session"] = "true";
  return headers;
}

function stripUndefinedDeep(obj: any): any {
  if (Array.isArray(obj)) {
    return obj.map(stripUndefinedDeep);
  }
  if (obj && typeof obj === "object") {
    const out: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined) {
        out[k] = stripUndefinedDeep(v);
      }
    }
    return out;
  }
  return obj;
}

function getLocalPrintQueue(): PrintQueueRequest[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(PRINT_QUEUE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

function emitPrintQueueUpdated(items: PrintQueueRequest[]): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(new CustomEvent(PRINT_QUEUE_UPDATED_EVENT, { detail: { items } }));
  } catch {
    // ignore event errors
  }
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(PRINT_QUEUE_BROADCAST_CHANNEL);
      channel.postMessage({ type: "print_queue_updated", items, ts: Date.now() });
      channel.close();
    }
  } catch {
    // ignore BroadcastChannel errors
  }
}

function saveLocalPrintQueue(items: PrintQueueRequest[], emitChange = true): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(PRINT_QUEUE_STORAGE_KEY, JSON.stringify(items.slice(0, 150)));
  } catch {
    // ignore quota errors
  }
  if (emitChange) {
    emitPrintQueueUpdated(items);
  }
}

function getTimestampMs(value?: string): number {
  const parsed = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

function sortByCreatedDesc(list: PrintQueueRequest[]): PrintQueueRequest[] {
  return [...list].sort((a, b) => getTimestampMs(b.createdAt) - getTimestampMs(a.createdAt));
}

function pickNewerJob(a: PrintQueueRequest, b: PrintQueueRequest): PrintQueueRequest {
  const ta = getTimestampMs(a.updatedAt || a.createdAt);
  const tb = getTimestampMs(b.updatedAt || b.createdAt);
  return tb > ta ? b : a;
}

export function filterJobsForUiWindow(
  jobs: PrintQueueRequest[],
  maxAgeDays: number = PRINT_QUEUE_UI_MAX_AGE_DAYS
): PrintQueueRequest[] {
  const cutoffMs = Date.now() - maxAgeDays * 24 * 60 * 60 * 1000;
  return jobs.filter((job) => {
    const createdMs = getTimestampMs(job.createdAt);
    return createdMs === 0 ? true : createdMs >= cutoffMs;
  });
}

function filterVisibleJobsForActor(
  jobs: PrintQueueRequest[],
  user: GoogleUser | null,
  isAdmin: boolean,
  applyUiWindow = true
): PrintQueueRequest[] {
  const actor = getPrintQueueActor(user, isAdmin);
  if (!actor.isSignedIn) return [];
  const base = applyUiWindow ? filterJobsForUiWindow(jobs) : jobs;
  if (actor.isGelvEmployee) return base;
  return base.filter((job) => {
    const codeMatch =
      Boolean(actor.branchCode) &&
      job.branchCode?.toLowerCase() === actor.branchCode.toLowerCase();
    const nameMatch =
      Boolean(actor.branchName) &&
      job.branchName?.toLowerCase() === actor.branchName.toLowerCase();
    return codeMatch || nameMatch;
  });
}

function mergePrintQueueSources(
  expressJobs: PrintQueueRequest[] | null,
  firestoreJobs: PrintQueueRequest[] | null,
  localJobs: PrintQueueRequest[]
): PrintQueueRequest[] {
  const byId = new Map<string, PrintQueueRequest>();
  const add = (job: PrintQueueRequest) => {
    if (!job || !job.id) return;
    const existing = byId.get(job.id);
    byId.set(job.id, existing ? pickNewerJob(existing, job) : job);
  };

  if (Array.isArray(firestoreJobs)) {
    for (const j of firestoreJobs) add(j);
  }
  if (Array.isArray(expressJobs)) {
    for (const j of expressJobs) add(j);
  }
  if (byId.size === 0 && localJobs.length > 0) {
    for (const j of localJobs) add(j);
  } else {
    // Also retain any locally created jobs not yet mirrored remotely
    for (const j of localJobs) {
      if (!byId.has(j.id)) add(j);
    }
  }

  return sortByCreatedDesc(Array.from(byId.values()));
}

async function fetchFirestorePrintQueueCached(
  user: GoogleUser | null,
  isAdmin: boolean,
  force = false
): Promise<PrintQueueRequest[] | null> {
  if (!auth.currentUser) return cachedFirestoreJobs;

  const isFresh =
    cachedFirestoreJobs !== null &&
    Date.now() - lastFirestoreFetchAt < FIRESTORE_CACHE_TTL_MS;
  if (!force && (isFresh || (firestoreSnapshotActive && cachedFirestoreJobs !== null))) {
    return cachedFirestoreJobs;
  }

  const actor = getPrintQueueActor(user, isAdmin);
  try {
    const colRef = collection(db, PRINT_QUEUE_COLLECTION);
    const q =
      !actor.isGelvEmployee && actor.branchCode
        ? query(colRef, where("branchCode", "==", actor.branchCode), limit(150))
        : query(colRef, limit(150));
    const snap = await getDocs(q);
    const jobs: PrintQueueRequest[] = [];
    snap.forEach((docSnap) => {
      const data = docSnap.data() as PrintQueueRequest;
      if (data && data.id) jobs.push(data);
    });
    cachedFirestoreJobs = jobs;
    lastFirestoreFetchAt = Date.now();
    return jobs;
  } catch (err: any) {
    try {
      handleFirestoreError(err, OperationType.LIST, PRINT_QUEUE_COLLECTION);
    } catch (logged) {
      console.warn("Print queue Firestore read warning:", logged);
    }
    return cachedFirestoreJobs;
  }
}

export async function fetchPrintQueueWithFallback(
  user: GoogleUser | null,
  isAdmin: boolean
): Promise<PrintQueueRequest[]> {
  const actor = getPrintQueueActor(user, isAdmin);
  if (!actor.isSignedIn) return [];

  let expressJobs: PrintQueueRequest[] | null = null;
  try {
    const res = await fetch(`/api/print-queue?_t=${Date.now()}`, {
      cache: "no-store",
      headers: buildPrintQueueHeaders(user, isAdmin),
    });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && Array.isArray(parsed.data.data)) {
      expressPrintQueueAvailable = true;
      expressJobs = parsed.data.data;
      cachedExpressJobs = expressJobs;
    } else {
      expressPrintQueueAvailable = false;
    }
  } catch {
    expressPrintQueueAvailable = false;
  }

  const firestoreJobs = await fetchFirestorePrintQueueCached(
    user,
    isAdmin,
    cachedFirestoreJobs === null || (expressJobs !== null && expressJobs.length === 0 && !firestoreSnapshotActive)
  );
  const merged = mergePrintQueueSources(
    expressJobs ?? cachedExpressJobs,
    firestoreJobs,
    getLocalPrintQueue()
  );
  saveLocalPrintQueue(merged, false);
  return filterVisibleJobsForActor(merged, user, isAdmin, true);
}

/**
 * Fetches the COMPLETE unfiltered history of print requests (including jobs older than 6 days).
 * Restricted strictly to GELV INC employees for Google Sheets archiving.
 */
export async function fetchAllPrintQueueHistoryForSheet(
  user: GoogleUser | null,
  isAdmin: boolean
): Promise<PrintQueueRequest[]> {
  const actor = getPrintQueueActor(user, isAdmin);
  if (!actor.isSignedIn || !actor.isGelvEmployee) {
    throw new Error("Only GELV INC employees can access the complete print queue history.");
  }

  let expressAll: PrintQueueRequest[] | null = null;
  try {
    const res = await fetch(`/api/print-queue?includeAll=true&_t=${Date.now()}`, {
      cache: "no-store",
      headers: buildPrintQueueHeaders(user, isAdmin),
    });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && Array.isArray(parsed.data.data)) {
      expressAll = parsed.data.data;
    }
  } catch {
    // fallback to Firestore + local cache
  }

  let firestoreAll: PrintQueueRequest[] | null = cachedFirestoreJobs;
  if (auth.currentUser) {
    try {
      const colRef = collection(db, PRINT_QUEUE_COLLECTION);
      const snap = await getDocs(query(colRef, limit(1000)));
      const jobs: PrintQueueRequest[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data() as PrintQueueRequest;
        if (data && data.id) jobs.push(data);
      });
      firestoreAll = jobs;
      cachedFirestoreJobs = jobs;
      lastFirestoreFetchAt = Date.now();
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.LIST, PRINT_QUEUE_COLLECTION);
      } catch (logged) {
        console.warn("Print queue full history Firestore read warning:", logged);
      }
    }
  }

  return mergePrintQueueSources(expressAll, firestoreAll, getLocalPrintQueue());
}

export async function createPrintQueueRequestWithFallback(
  payload: {
    jobTitle: string;
    materialType: string;
    dimensions: string;
    quantity: number;
    unit: string;
    machineReason: string;
    priority: PrintQueuePriority;
    dueDate: string;
    fileLink?: string;
    notes?: string;
  },
  user: GoogleUser | null,
  isAdmin: boolean
): Promise<PrintQueueRequest> {
  const actor = getPrintQueueActor(user, isAdmin);
  if (!actor.isSignedIn) {
    throw new Error("Please sign in with your branch employee account to submit a print request.");
  }
  if (actor.isGelvEmployee) {
    throw new Error("GELV INC (main branch) fulfills print requests and cannot submit print jobs to the queue.");
  }

  const cleanFileLink =
    payload.fileLink && /^https?:\/\//i.test(payload.fileLink.trim())
      ? payload.fileLink.trim()
      : undefined;

  // 1. Try Express backend first
  try {
    const res = await fetch("/api/print-queue", {
      method: "POST",
      headers: {
        ...buildPrintQueueHeaders(user, isAdmin),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        ...payload,
        fileLink: cleanFileLink,
      }),
    });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && parsed.data.data) {
      const created: PrintQueueRequest = parsed.data.data;
      cachedExpressJobs = [
        created,
        ...(cachedExpressJobs || []).filter((j) => j.id !== created.id),
      ];
      const nextLocal = [created, ...getLocalPrintQueue().filter((j) => j.id !== created.id)];
      saveLocalPrintQueue(nextLocal, true);
      if (auth.currentUser) {
        try {
          await setDoc(doc(db, PRINT_QUEUE_COLLECTION, created.id), stripUndefinedDeep(created), { merge: true });
        } catch (err) {
          console.warn("Print queue Firestore mirror skipped:", err);
        }
      }
      return created;
    }
    if (parsed.isJson && parsed.data?.error) {
      throw new Error(parsed.data.error);
    }
  } catch (err: any) {
    const msg = String(err?.message || "").toLowerCase();
    if (msg && !msg.includes("fetch") && !msg.includes("network") && !msg.includes("html") && !msg.includes("json")) {
      throw err;
    }
  }

  // 2. Static / Firestore fallback
  const now = new Date().toISOString();
  const created: PrintQueueRequest = {
    id: `PQ-${Date.now().toString().slice(-6)}`,
    jobTitle: payload.jobTitle.trim(),
    branchName: actor.branchName || actor.branchCode,
    branchCode: actor.branchCode || "BR-GEN",
    requesterName: actor.name,
    requesterEmail: actor.email,
    requesterRole: actor.role,
    materialType: payload.materialType.trim(),
    dimensions: payload.dimensions.trim(),
    quantity: Math.max(1, Math.floor(Number(payload.quantity) || 1)),
    unit: payload.unit.trim() || "pcs",
    machineReason: payload.machineReason.trim() || "Exceeds branch unit print capacity",
    priority: payload.priority || "Normal",
    dueDate:
      payload.dueDate || new Date(Date.now() + 2 * 86400000).toISOString().split("T")[0],
    ...(cleanFileLink ? { fileLink: cleanFileLink } : {}),
    ...(payload.notes?.trim() ? { notes: payload.notes.trim() } : {}),
    status: "Pending Completion",
    statusHistory: [
      {
        status: "Pending Completion",
        updatedBy: actor.name,
        updatedByEmail: actor.email,
        updatedByBranch: actor.branchName || actor.branchCode,
        updatedByBranchCode: actor.branchCode || "BR-GEN",
        timestamp: now,
        note: "Print job submitted to GELV INC main branch queue.",
      },
    ],
    createdAt: now,
    updatedAt: now,
  };

  cachedFirestoreJobs = [
    created,
    ...(cachedFirestoreJobs || []).filter((j) => j.id !== created.id),
  ];
  const nextLocal = [created, ...getLocalPrintQueue().filter((j) => j.id !== created.id)];
  saveLocalPrintQueue(nextLocal, true);

  if (auth.currentUser) {
    try {
      await setDoc(doc(db, PRINT_QUEUE_COLLECTION, created.id), stripUndefinedDeep(created), { merge: true });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `${PRINT_QUEUE_COLLECTION}/${created.id}`);
      } catch (logged) {
        console.warn("Print queue Firestore write warning:", logged);
      }
    }
  }

  return created;
}

export async function updatePrintQueueStatusWithFallback(
  jobId: string,
  nextStatus: PrintQueueStatus,
  note: string | undefined,
  user: GoogleUser | null,
  isAdmin: boolean
): Promise<PrintQueueRequest> {
  const actor = getPrintQueueActor(user, isAdmin);
  if (!actor.isSignedIn) {
    throw new Error("Please sign in with your employee account to update status.");
  }

  const cleanedNote = note && note.trim() ? note.trim() : undefined;

  // 1. Try Express backend first
  try {
    const res = await fetch(`/api/print-queue/${encodeURIComponent(jobId)}/status`, {
      method: "PATCH",
      headers: {
        ...buildPrintQueueHeaders(user, isAdmin),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ status: nextStatus, note: cleanedNote }),
    });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && parsed.data.data) {
      const updated: PrintQueueRequest = parsed.data.data;
      cachedExpressJobs = [
        updated,
        ...(cachedExpressJobs || []).filter((j) => j.id !== updated.id),
      ];
      const nextLocal = [updated, ...getLocalPrintQueue().filter((j) => j.id !== updated.id)];
      saveLocalPrintQueue(sortByCreatedDesc(nextLocal), true);
      if (auth.currentUser) {
        try {
          await setDoc(doc(db, PRINT_QUEUE_COLLECTION, updated.id), stripUndefinedDeep(updated), { merge: true });
        } catch (err) {
          console.warn("Print queue Firestore status mirror skipped:", err);
        }
      }
      return updated;
    }
    if (parsed.isJson && parsed.data?.error) {
      throw new Error(parsed.data.error);
    }
  } catch (err: any) {
    const msg = String(err?.message || "").toLowerCase();
    if (msg && !msg.includes("fetch") && !msg.includes("network") && !msg.includes("html") && !msg.includes("json")) {
      throw err;
    }
  }

  // 2. Static / Firestore fallback with strict local transition enforcement
  const currentList = mergePrintQueueSources(cachedExpressJobs, cachedFirestoreJobs, getLocalPrintQueue());
  const existing = currentList.find((j) => j.id === jobId);
  if (!existing) throw new Error("Print queue job not found.");

  if (existing.status === "Completed") {
    throw new Error("This print job is already Completed and cannot be modified further.");
  }
  // Non-GELV INC employees cannot change any request status until it reaches "Printed"
  if (!actor.isGelvEmployee && existing.status !== "Printed") {
    throw new Error("Employees outside GELV INC cannot change a request status until it reaches 'Printed' status.");
  }
  if (nextStatus === "Pending Completion") {
    throw new Error("Cannot revert a print job back to Pending Completion.");
  }
  if (nextStatus === "Processing") {
    if (!actor.isGelvEmployee) {
      throw new Error("Only GELV INC employees can change a print job to Processing.");
    }
    if (existing.status !== "Pending Completion") {
      throw new Error("Only Pending Completion jobs can be moved to Processing.");
    }
  } else if (nextStatus === "Printed") {
    if (!actor.isGelvEmployee) {
      throw new Error("Only GELV INC employees can change a print job to Printed.");
    }
    if (existing.status !== "Processing") {
      throw new Error("Only Processing jobs can be marked as Printed.");
    }
  } else if (nextStatus === "Completed") {
    if (actor.isGelvEmployee) {
      throw new Error("GELV INC employees cannot mark a print job as Completed. Only the receiving branch can confirm delivery.");
    }
    const sameBranch =
      (Boolean(actor.branchCode) && existing.branchCode.toLowerCase() === actor.branchCode.toLowerCase()) ||
      (Boolean(actor.branchName) && existing.branchName.toLowerCase() === actor.branchName.toLowerCase());
    if (!sameBranch) {
      throw new Error("Only employees from the requesting branch can mark this print job as Completed.");
    }
    if (existing.status !== "Printed") {
      throw new Error("Only Printed jobs can be marked as Completed upon delivery.");
    }
  }

  const now = new Date().toISOString();
  const updated: PrintQueueRequest = {
    ...existing,
    status: nextStatus,
    updatedAt: now,
    ...(nextStatus === "Processing"
      ? {
          processingAt: now,
          assignedOperator: actor.name,
          ...(cleanedNote ? { hqNotes: cleanedNote } : {}),
        }
      : {}),
    ...(nextStatus === "Printed"
      ? {
          printedAt: now,
          assignedOperator: existing.assignedOperator || actor.name,
          ...(cleanedNote ? { hqNotes: cleanedNote } : {}),
        }
      : {}),
    ...(nextStatus === "Completed" ? { completedAt: now } : {}),
    statusHistory: [
      ...(Array.isArray(existing.statusHistory) ? existing.statusHistory : []),
      {
        status: nextStatus,
        updatedBy: actor.name,
        updatedByEmail: actor.email,
        updatedByBranch: actor.branchName || actor.branchCode,
        updatedByBranchCode: actor.branchCode || "BR-GEN",
        timestamp: now,
        ...(cleanedNote ? { note: cleanedNote } : {}),
      },
    ],
  };

  cachedFirestoreJobs = [
    updated,
    ...(cachedFirestoreJobs || []).filter((j) => j.id !== updated.id),
  ];
  const nextLocal = sortByCreatedDesc([
    updated,
    ...getLocalPrintQueue().filter((j) => j.id !== updated.id),
  ]);
  saveLocalPrintQueue(nextLocal, true);

  if (auth.currentUser) {
    try {
      await setDoc(doc(db, PRINT_QUEUE_COLLECTION, updated.id), stripUndefinedDeep(updated), { merge: true });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `${PRINT_QUEUE_COLLECTION}/${updated.id}`);
      } catch (logged) {
        console.warn("Print queue Firestore status write warning:", logged);
      }
    }
  }

  return updated;
}

export function subscribeToPrintQueueLive(options: {
  user: GoogleUser | null;
  isAdmin: boolean;
  onUpdate: (jobs: PrintQueueRequest[]) => void;
  onError?: (err: unknown) => void;
}): () => void {
  if (typeof window === "undefined") return () => {};
  const { user, isAdmin, onUpdate, onError } = options;
  const actor = getPrintQueueActor(user, isAdmin);
  if (!actor.isSignedIn) return () => {};

  const cleanups: Array<() => void> = [];

  // 1. Same-tab mutation events
  const handleLocalEvent = (event: Event) => {
    const customEvent = event as CustomEvent<{ items?: PrintQueueRequest[] }>;
    const list = Array.isArray(customEvent.detail?.items)
      ? customEvent.detail.items
      : getLocalPrintQueue();
    onUpdate(filterVisibleJobsForActor(sortByCreatedDesc(list), user, isAdmin));
  };
  window.addEventListener(PRINT_QUEUE_UPDATED_EVENT, handleLocalEvent);
  cleanups.push(() => window.removeEventListener(PRINT_QUEUE_UPDATED_EVENT, handleLocalEvent));

  // 2. Cross-tab localStorage storage event
  const handleStorage = (event: StorageEvent) => {
    if (event.key !== PRINT_QUEUE_STORAGE_KEY || !event.newValue) return;
    try {
      const parsed = JSON.parse(event.newValue);
      if (Array.isArray(parsed)) {
        onUpdate(filterVisibleJobsForActor(sortByCreatedDesc(parsed), user, isAdmin));
      }
    } catch {
      // ignore malformed storage event
    }
  };
  window.addEventListener("storage", handleStorage);
  cleanups.push(() => window.removeEventListener("storage", handleStorage));

  // 3. Cross-tab BroadcastChannel
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const channel = new BroadcastChannel(PRINT_QUEUE_BROADCAST_CHANNEL);
      const handleMsg = (msg: MessageEvent) => {
        if (msg.data?.type === "print_queue_updated" && Array.isArray(msg.data.items)) {
          saveLocalPrintQueue(msg.data.items, false);
          onUpdate(filterVisibleJobsForActor(sortByCreatedDesc(msg.data.items), user, isAdmin));
        }
      };
      channel.addEventListener("message", handleMsg);
      cleanups.push(() => {
        channel.removeEventListener("message", handleMsg);
        channel.close();
      });
    } catch {
      // ignore BroadcastChannel errors
    }
  }

  // 4. Express SSE real-time stream
  if (expressPrintQueueAvailable !== false && typeof EventSource !== "undefined") {
    try {
      const es = new EventSource("/api/print-queue/events");
      let connected = false;
      let closed = false;

      const onConnected = () => {
        connected = true;
        expressPrintQueueAvailable = true;
      };
      const onRemoteUpdate = async () => {
        try {
          const latest = await fetchPrintQueueWithFallback(user, isAdmin);
          if (!closed) onUpdate(latest);
        } catch {
          // ignore transient fetch error
        }
      };
      const onSseError = () => {
        if (!connected) {
          closed = true;
          es.close();
        }
      };

      es.addEventListener("connected", onConnected);
      es.addEventListener("print_queue_updated", onRemoteUpdate);
      es.addEventListener("error", onSseError);

      cleanups.push(() => {
        closed = true;
        es.removeEventListener("connected", onConnected);
        es.removeEventListener("print_queue_updated", onRemoteUpdate);
        es.removeEventListener("error", onSseError);
        es.close();
      });
    } catch {
      // ignore EventSource errors
    }
  }

  // 5. Real-time Firestore live snapshot (only when authenticated via Firebase Auth)
  if (auth.currentUser) {
    try {
      const colRef = collection(db, PRINT_QUEUE_COLLECTION);
      const q =
        !actor.isGelvEmployee && actor.branchCode
          ? query(colRef, where("branchCode", "==", actor.branchCode), limit(150))
          : query(colRef, limit(150));

      const unsubscribeFirestore = onSnapshot(
        q,
        (snap) => {
          firestoreSnapshotActive = true;
          const fsJobs: PrintQueueRequest[] = [];
          snap.forEach((docSnap) => {
            const data = docSnap.data() as PrintQueueRequest;
            if (data && data.id) fsJobs.push(data);
          });
          cachedFirestoreJobs = fsJobs;
          lastFirestoreFetchAt = Date.now();
          const merged = mergePrintQueueSources(cachedExpressJobs, fsJobs, getLocalPrintQueue());
          saveLocalPrintQueue(merged, false);
          onUpdate(filterVisibleJobsForActor(merged, user, isAdmin));
        },
        (error) => {
          firestoreSnapshotActive = false;
          try {
            handleFirestoreError(error, OperationType.LIST, PRINT_QUEUE_COLLECTION);
          } catch (logged) {
            console.warn("Print queue Firestore listener warning:", logged);
          }
          if (onError) onError(error);
        }
      );

      cleanups.push(() => {
        firestoreSnapshotActive = false;
        unsubscribeFirestore();
      });
    } catch (err) {
      firestoreSnapshotActive = false;
      if (onError) onError(err);
    }
  }

  return () => {
    for (const cleanup of cleanups) {
      try {
        cleanup();
      } catch {
        // ignore cleanup error
      }
    }
  };
}
