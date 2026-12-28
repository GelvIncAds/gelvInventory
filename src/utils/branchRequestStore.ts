import { collection, deleteDoc, doc, getDocs, limit, query, setDoc, where } from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import { BranchRequest, BranchRequestItem } from "../types";
import { handleFirestoreError, OperationType, safeParseJsonResponse } from "./employeeStore";
import { getRequisitionTargetEmails } from "./gmailSender";

const BRANCH_REQUESTS_STORAGE_KEY = "gelv_branch_requests_db";
const COLLECTION_PATH = "branch_requests";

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

function getLocalBranchRequests(): BranchRequest[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(BRANCH_REQUESTS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

function saveLocalBranchRequests(list: BranchRequest[]): void {
  if (typeof window === "undefined") return;
  try {
    // Strip large pdfDataUrl strings from persistent list cache to protect storage quota
    const compact = list.slice(0, 100).map(({ pdfDataUrl: _omit, ...rest }) => rest);
    localStorage.setItem(BRANCH_REQUESTS_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // ignore quota errors
  }
}

function sortByCreatedDesc(list: BranchRequest[]): BranchRequest[] {
  return [...list].sort((a, b) => {
    const ta = new Date(a.createdAt || 0).getTime();
    const tb = new Date(b.createdAt || 0).getTime();
    return tb - ta;
  });
}

export async function fetchBranchRequestsWithFallback(params: {
  canViewAllRequisitions: boolean;
  userEmail?: string;
  userRole?: string;
  userBranchCode?: string;
  userBranchName?: string;
  isAdmin?: boolean;
}): Promise<BranchRequest[]> {
  const {
    canViewAllRequisitions,
    userEmail,
    userRole,
    userBranchCode,
    userBranchName,
    isAdmin,
  } = params;

  let queryParam = "";
  if (!canViewAllRequisitions && userBranchCode) {
    queryParam = `?branchCode=${encodeURIComponent(userBranchCode)}`;
  } else if (!canViewAllRequisitions && userBranchName) {
    queryParam = `?branchName=${encodeURIComponent(userBranchName)}`;
  }

  const headers: Record<string, string> = {};
  if (userEmail) headers["x-user-email"] = userEmail;
  if (userRole) headers["x-user-role"] = userRole;
  if (userBranchCode) headers["x-user-branch-code"] = userBranchCode;
  if (userBranchName) headers["x-user-branch-name"] = userBranchName;
  if (isAdmin) headers["x-admin-session"] = "true";

  // 1. Try Express backend first
  try {
    const res = await fetch(`/api/branch-requests${queryParam}`, { headers });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && Array.isArray(parsed.data.data)) {
      const serverList: BranchRequest[] = parsed.data.data;
      if (canViewAllRequisitions) {
        saveLocalBranchRequests(serverList);
      }
      return serverList;
    }
  } catch {
    // Express unavailable (static GitHub Pages fallback)
  }

  // 2. Fallback to Firestore + localStorage
  const byId = new Map<string, BranchRequest>();
  for (const localItem of getLocalBranchRequests()) {
    byId.set(localItem.id, localItem);
  }

  if (auth.currentUser) {
    try {
      const baseRef = collection(db, COLLECTION_PATH);
      const q = !canViewAllRequisitions && userBranchCode
        ? query(baseRef, where("branchCode", "==", userBranchCode), limit(100))
        : query(baseRef, limit(100));
      const snap = await getDocs(q);
      snap.forEach((docSnap) => {
        const data = docSnap.data() as BranchRequest;
        if (data && data.id) {
          byId.set(data.id, data);
        }
      });
    } catch (err: any) {
      const msg = String(err?.message || "");
      if (msg.toLowerCase().includes("permission") || msg.toLowerCase().includes("insufficient")) {
        try {
          handleFirestoreError(err, OperationType.LIST, COLLECTION_PATH);
        } catch (loggedErr) {
          console.warn("Branch requests Firestore read denied:", loggedErr);
        }
      }
    }
  }

  let merged = sortByCreatedDesc(Array.from(byId.values()));
  if (!canViewAllRequisitions) {
    merged = merged.filter((r) => {
      const codeMatch = Boolean(userBranchCode) && r.branchCode?.toLowerCase() === userBranchCode!.toLowerCase();
      const nameMatch = Boolean(userBranchName) && r.branchName?.toLowerCase() === userBranchName!.toLowerCase();
      return codeMatch || nameMatch;
    });
  }

  return merged;
}

export async function createBranchRequestWithFallback(payload: {
  branchName: string;
  branchCode: string;
  requesterName: string;
  requesterEmail: string;
  activeAccountEmail?: string;
  requesterRole: string;
  requiredByDate: string;
  priority: "Normal" | "High Priority" | "Emergency Restock";
  purpose: string;
  items: BranchRequestItem[];
}): Promise<BranchRequest> {
  // 1. Try Express backend first
  try {
    const res = await fetch("/api/branch-requests", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && parsed.data.data) {
      const created: BranchRequest = parsed.data.data;
      const list = [created, ...getLocalBranchRequests().filter((r) => r.id !== created.id)];
      saveLocalBranchRequests(list);
      // Mirror compact metadata to Firestore if signed in
      if (auth.currentUser) {
        try {
          const { pdfDataUrl: _omit, ...compactDoc } = created;
          await setDoc(doc(db, COLLECTION_PATH, created.id), stripUndefinedDeep(compactDoc), { merge: true });
        } catch {
          // ignore secondary mirror warning
        }
      }
      return created;
    }
    if (parsed.isJson && parsed.data?.error) {
      throw new Error(parsed.data.error);
    }
  } catch (err: any) {
    const msg = String(err?.message || "").toLowerCase();
    // Re-throw validation errors from Express; fall back only for network/static HTML responses
    if (msg && !msg.includes("fetch") && !msg.includes("network") && !msg.includes("html") && !msg.includes("json")) {
      throw err;
    }
  }

  const resolvedTargets = getRequisitionTargetEmails(
    payload.requesterEmail,
    payload.activeAccountEmail || auth.currentUser?.email
  );

  // 2. Static / Firestore fallback creation
  const now = new Date().toISOString();
  const created: BranchRequest = {
    id: `BR-${Date.now().toString().slice(-6)}`,
    branchName: payload.branchName,
    branchCode: payload.branchCode || "BR-GEN",
    requesterName: payload.requesterName,
    requesterEmail: payload.requesterEmail,
    requesterRole: payload.requesterRole || "Branch Staff",
    requiredByDate: payload.requiredByDate || new Date(Date.now() + 7 * 86400000).toISOString().split("T")[0],
    priority: payload.priority || "Normal",
    purpose: payload.purpose || "Branch inventory replenishment",
    items: payload.items,
    status: "Pending HQ Review",
    createdAt: now,
    updatedAt: now,
    dispatchedToEmail: resolvedTargets.join(", "),
    sentToEmails: [...resolvedTargets],
  };

  const list = [created, ...getLocalBranchRequests().filter((r) => r.id !== created.id)];
  saveLocalBranchRequests(list);

  if (auth.currentUser) {
    try {
      await setDoc(doc(db, COLLECTION_PATH, created.id), stripUndefinedDeep(created), { merge: true });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, `${COLLECTION_PATH}/${created.id}`);
      } catch (loggedErr) {
        console.warn("Firestore branch_requests write failed (saved locally):", loggedErr);
      }
    }
  }

  return created;
}

export interface BranchRequestActorContext {
  userEmail?: string;
  userName?: string;
  userRole?: string;
  userBranchCode?: string;
  userBranchName?: string;
  isAdmin?: boolean;
}

function buildActorHeaders(actor: BranchRequestActorContext): Record<string, string> {
  const headers: Record<string, string> = { "Content-Type": "application/json" };
  if (actor.userEmail) headers["x-user-email"] = actor.userEmail;
  if (actor.userName) headers["x-user-name"] = actor.userName;
  if (actor.userRole) headers["x-user-role"] = actor.userRole;
  if (actor.userBranchCode) headers["x-user-branch-code"] = actor.userBranchCode;
  if (actor.userBranchName) headers["x-user-branch-name"] = actor.userBranchName;
  if (actor.isAdmin) headers["x-admin-session"] = "true";
  return headers;
}

export async function cancelBranchRequestWithFallback(
  targetReq: BranchRequest,
  actor: BranchRequestActorContext,
  reason?: string
): Promise<BranchRequest> {
  const now = new Date().toISOString();
  const actorLabel = actor.userName || actor.userEmail || "Employee";
  const cleanedReason = (reason || "").trim().slice(0, 300);

  let updated: BranchRequest = {
    ...targetReq,
    status: "Cancelled",
    updatedAt: now,
    hqNotes: cleanedReason
      ? `Cancelled by ${actorLabel}: ${cleanedReason}`
      : `Cancelled by ${actorLabel} on ${new Date(now).toLocaleDateString()}.`,
  };

  let serverHandled = false;
  try {
    const res = await fetch(
      `/api/branch-requests/${encodeURIComponent(targetReq.id)}/cancel`,
      {
        method: "POST",
        headers: buildActorHeaders(actor),
        body: JSON.stringify({ actorName: actorLabel, reason: cleanedReason }),
      }
    );
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && parsed.data.data) {
      updated = parsed.data.data;
      serverHandled = true;
    } else if (parsed.isJson && !res.ok && (res.status === 403 || res.status === 400)) {
      throw new Error(parsed.data?.error || "Unable to cancel requisition.");
    }
  } catch (err: any) {
    const msg = String(err?.message || "").toLowerCase();
    if (msg.includes("permission") || msg.includes("cannot be cancelled")) {
      throw err;
    }
  }

  const nextLocal = getLocalBranchRequests().map((r) => (r.id === updated.id ? updated : r));
  if (!nextLocal.some((r) => r.id === updated.id)) {
    nextLocal.unshift(updated);
  }
  saveLocalBranchRequests(nextLocal);

  if (auth.currentUser) {
    try {
      const { pdfDataUrl: _omit, ...compactDoc } = updated;
      await setDoc(doc(db, COLLECTION_PATH, updated.id), stripUndefinedDeep(compactDoc), { merge: true });
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `${COLLECTION_PATH}/${updated.id}`);
      } catch (loggedErr) {
        console.warn("Firestore branch_requests cancel warning:", loggedErr);
      }
      if (!serverHandled) {
        throw new Error("Could not cancel this requisition right now.");
      }
    }
  }

  return updated;
}

export async function deleteBranchRequestWithFallback(
  reqId: string,
  actor: BranchRequestActorContext
): Promise<void> {
  const actorLabel = actor.userName || actor.userEmail || "Employee";
  let serverHandled = false;

  try {
    const res = await fetch(`/api/branch-requests/${encodeURIComponent(reqId)}`, {
      method: "DELETE",
      headers: buildActorHeaders(actor),
      body: JSON.stringify({ actorName: actorLabel }),
    });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success) {
      serverHandled = true;
    } else if (parsed.isJson && !res.ok && res.status === 403) {
      throw new Error(parsed.data?.error || "You do not have permission to delete this requisition.");
    }
  } catch (err: any) {
    const msg = String(err?.message || "").toLowerCase();
    if (msg.includes("permission")) {
      throw err;
    }
  }

  const nextLocal = getLocalBranchRequests().filter((r) => r.id !== reqId);
  saveLocalBranchRequests(nextLocal);

  if (auth.currentUser) {
    try {
      await deleteDoc(doc(db, COLLECTION_PATH, reqId));
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.DELETE, `${COLLECTION_PATH}/${reqId}`);
      } catch (loggedErr) {
        console.warn("Firestore branch_requests delete warning:", loggedErr);
      }
      if (!serverHandled) {
        throw new Error("Could not delete this requisition right now.");
      }
    }
  }
}

export async function markBranchRequestEmailedWithFallback(
  targetReq: BranchRequest,
  meta: {
    emailSentTo: string;
    emailMessageId: string;
    actorName?: string;
    userEmail?: string;
  }
): Promise<BranchRequest> {
  const sentAt = new Date().toISOString();
  let updated: BranchRequest = {
    ...targetReq,
    emailSentAt: sentAt,
    emailSentTo: meta.emailSentTo,
    emailMessageId: meta.emailMessageId,
    updatedAt: sentAt,
  };

  try {
    const headers: Record<string, string> = { "Content-Type": "application/json" };
    if (meta.userEmail) headers["x-user-email"] = meta.userEmail;
    if (meta.actorName) headers["x-user-name"] = meta.actorName;
    const res = await fetch(
      `/api/branch-requests/${encodeURIComponent(targetReq.id)}/mark-emailed`,
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          emailSentTo: meta.emailSentTo,
          emailMessageId: meta.emailMessageId,
          actorName: meta.actorName,
        }),
      }
    );
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && parsed.data.data) {
      updated = parsed.data.data;
    }
  } catch {
    // Express unavailable (static GitHub Pages fallback)
  }

  const nextLocal = getLocalBranchRequests().map((r) => (r.id === updated.id ? updated : r));
  if (!nextLocal.some((r) => r.id === updated.id)) {
    nextLocal.unshift(updated);
  }
  saveLocalBranchRequests(nextLocal);

  if (auth.currentUser) {
    try {
      const { pdfDataUrl: _omit, ...compactDoc } = updated;
      await setDoc(doc(db, COLLECTION_PATH, updated.id), stripUndefinedDeep(compactDoc), { merge: true });
    } catch {
      // ignore secondary mirror warning
    }
  }

  return updated;
}
