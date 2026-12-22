import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
} from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import { ChatSenderProfile, GoogleUser, TeamChatMessage } from "../types";
import {
  MAX_AVATAR_DATA_URL_LENGTH,
  MAX_NICKNAME_LENGTH,
  isValidAvatarUrl,
  sanitizeNickname,
} from "./avatar";
import { handleFirestoreError, OperationType, safeParseJsonResponse } from "./employeeStore";

const CHAT_STORAGE_KEY = "gelv_team_chat_db";
const CHAT_PROFILES_STORAGE_KEY = "gelv_team_chat_profiles";
const CHAT_HIDDEN_STORAGE_PREFIX = "gelv_chat_hidden_";
const CHAT_COLLECTION = "team_chat";
const CHAT_UPDATED_EVENT = "gelv:team-chat-updated";
const CHAT_BROADCAST_CHANNEL = "gelv_team_chat_sync";
const MAX_CHAT_MESSAGES = 200;
export const MAX_CHAT_TEXT_LENGTH = 500;
export const CHAT_EDIT_WINDOW_MS = 10 * 60 * 1000;

let expressChatAvailable: boolean | null = null;
let cachedExpressMessages: TeamChatMessage[] | null = null;
let cachedFirestoreMessages: TeamChatMessage[] | null = null;
let cachedProfiles: Record<string, ChatSenderProfile> = {};

function getTimestampMs(value?: string): number {
  const parsed = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

export function getMessageCreatedMs(msg: Pick<TeamChatMessage, "createdAt" | "createdAtMs">): number {
  if (typeof msg.createdAtMs === "number" && Number.isFinite(msg.createdAtMs) && msg.createdAtMs > 0) {
    return msg.createdAtMs;
  }
  return getTimestampMs(msg.createdAt);
}

export function getRemainingEditMs(msg: TeamChatMessage, nowMs: number = Date.now()): number {
  if (msg.deletedForEveryone) return 0;
  const createdMs = getMessageCreatedMs(msg);
  if (!createdMs) return 0;
  return Math.max(0, createdMs + CHAT_EDIT_WINDOW_MS - nowMs);
}

export function canEditChatMessage(
  msg: TeamChatMessage,
  user: GoogleUser | null,
  nowMs: number = Date.now()
): boolean {
  if (!user || msg.deletedForEveryone) return false;
  if (msg.senderEmail.toLowerCase() !== user.email.toLowerCase()) return false;
  return getRemainingEditMs(msg, nowMs) > 0;
}

export function getDeletedForEveryoneText(displayName: string): string {
  const clean = (displayName || "Employee").trim() || "Employee";
  return `${clean} has deleted a message`;
}

function sortByCreatedAsc(messages: TeamChatMessage[]): TeamChatMessage[] {
  return [...messages].sort((a, b) => {
    const diff = getMessageCreatedMs(a) - getMessageCreatedMs(b);
    if (diff !== 0) return diff;
    return a.id.localeCompare(b.id);
  });
}

function sanitizeId(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 128);
}

function stripUndefined<T extends Record<string, any>>(obj: T): Record<string, any> {
  const out: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) out[k] = v;
  }
  return out;
}

function pickNewerMessage(a: TeamChatMessage, b: TeamChatMessage): TeamChatMessage {
  if (a.deletedForEveryone && !b.deletedForEveryone) return a;
  if (b.deletedForEveryone && !a.deletedForEveryone) return b;
  const editA = getTimestampMs(a.editedAt);
  const editB = getTimestampMs(b.editedAt);
  if (editB > editA) return b;
  if (editA > editB) return a;
  return b;
}

function readLocalMessages(): TeamChatMessage[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(CHAT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

function readLocalProfiles(): Record<string, ChatSenderProfile> {
  if (typeof window === "undefined") return {};
  try {
    const raw = localStorage.getItem(CHAT_PROFILES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === "object") return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return {};
}

function getHiddenStorageKey(email: string): string {
  return `${CHAT_HIDDEN_STORAGE_PREFIX}${email.trim().toLowerCase()}`;
}

export function readLocalHiddenIds(email?: string | null): string[] {
  if (typeof window === "undefined" || !email) return [];
  try {
    const raw = localStorage.getItem(getHiddenStorageKey(email));
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed.filter((x) => typeof x === "string");
    }
  } catch {
    // ignore storage errors
  }
  return [];
}

function writeLocalHiddenIds(email: string, ids: string[]): void {
  if (typeof window === "undefined" || !email) return;
  try {
    const unique = Array.from(new Set(ids)).slice(-500);
    localStorage.setItem(getHiddenStorageKey(email), JSON.stringify(unique));
  } catch {
    // ignore storage quota errors
  }
}

function saveLocalChatState(
  messages: TeamChatMessage[],
  profiles: Record<string, ChatSenderProfile>,
  emitChange = true
): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(messages.slice(-MAX_CHAT_MESSAGES)));
    localStorage.setItem(CHAT_PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // ignore storage quota errors
  }
  if (emitChange) {
    try {
      window.dispatchEvent(
        new CustomEvent(CHAT_UPDATED_EVENT, { detail: { messages, profiles } })
      );
    } catch {
      // ignore event errors
    }
    try {
      if (typeof BroadcastChannel !== "undefined") {
        const ch = new BroadcastChannel(CHAT_BROADCAST_CHANNEL);
        ch.postMessage({ type: "chat_updated", messages, profiles, ts: Date.now() });
        ch.close();
      }
    } catch {
      // ignore BroadcastChannel errors
    }
  }
}

function mergeMessages(
  expressMessages: TeamChatMessage[] | null,
  firestoreMessages: TeamChatMessage[] | null,
  localMessages: TeamChatMessage[]
): TeamChatMessage[] {
  const byId = new Map<string, TeamChatMessage>();
  const add = (m: TeamChatMessage) => {
    if (!m || !m.id || !m.text) return;
    const prev = byId.get(m.id);
    byId.set(m.id, prev ? pickNewerMessage(prev, m) : m);
  };
  if (Array.isArray(localMessages)) {
    for (const m of localMessages) add(m);
  }
  if (Array.isArray(firestoreMessages)) {
    for (const m of firestoreMessages) add(m);
  }
  if (Array.isArray(expressMessages)) {
    for (const m of expressMessages) add(m);
  }
  return sortByCreatedAsc(Array.from(byId.values())).slice(-MAX_CHAT_MESSAGES);
}

function upsertMessageInList(list: TeamChatMessage[] | null, updated: TeamChatMessage): TeamChatMessage[] {
  const base = Array.isArray(list) ? list : [];
  const exists = base.some((m) => m.id === updated.id);
  const next = exists
    ? base.map((m) => (m.id === updated.id ? pickNewerMessage(m, updated) : m))
    : [...base, updated];
  return sortByCreatedAsc(next).slice(-MAX_CHAT_MESSAGES);
}

function mergeProfiles(
  base: Record<string, ChatSenderProfile>,
  incoming?: Record<string, ChatSenderProfile> | null
): Record<string, ChatSenderProfile> {
  if (!incoming) return { ...base };
  const merged: Record<string, ChatSenderProfile> = { ...base };
  for (const [key, val] of Object.entries(incoming)) {
    if (!val || !val.email) continue;
    const norm = key.toLowerCase();
    const prev = merged[norm];
    if (!prev || getTimestampMs(val.updatedAt) >= getTimestampMs(prev.updatedAt)) {
      merged[norm] = { ...prev, ...val };
    }
  }
  return merged;
}

export function broadcastLocalProfileUpdate(profile: ChatSenderProfile): void {
  const norm = profile.email.trim().toLowerCase();
  if (!norm) return;
  cachedProfiles = mergeProfiles(cachedProfiles, {
    [norm]: { ...profile, email: norm, updatedAt: profile.updatedAt || new Date().toISOString() },
  });
  const localMsgs = mergeMessages(cachedExpressMessages, cachedFirestoreMessages, readLocalMessages());
  saveLocalChatState(localMsgs, cachedProfiles, true);
}

export async function fetchTeamChatWithFallback(userEmail?: string | null): Promise<{
  messages: TeamChatMessage[];
  profiles: Record<string, ChatSenderProfile>;
  hiddenIds: string[];
}> {
  let expressMsgs: TeamChatMessage[] | null = null;
  let expressProfiles: Record<string, ChatSenderProfile> | null = null;
  let hiddenIds: string[] = readLocalHiddenIds(userEmail);

  try {
    const headers: Record<string, string> = {};
    if (userEmail) headers["x-user-email"] = userEmail.trim().toLowerCase();
    const res = await fetch(`/api/chat/messages?_t=${Date.now()}`, {
      cache: "no-store",
      headers,
    });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && Array.isArray(parsed.data.data)) {
      expressChatAvailable = true;
      expressMsgs = parsed.data.data;
      cachedExpressMessages = expressMsgs;
      if (parsed.data.profiles && typeof parsed.data.profiles === "object") {
        expressProfiles = parsed.data.profiles;
      }
      if (userEmail && Array.isArray(parsed.data.hiddenIds)) {
        hiddenIds = Array.from(new Set([...hiddenIds, ...parsed.data.hiddenIds]));
        writeLocalHiddenIds(userEmail, hiddenIds);
      }
    } else {
      expressChatAvailable = false;
    }
  } catch {
    expressChatAvailable = false;
  }

  let fsMsgs: TeamChatMessage[] | null = cachedFirestoreMessages;
  if (auth.currentUser) {
    try {
      const q = query(collection(db, CHAT_COLLECTION), limit(MAX_CHAT_MESSAGES));
      const snap = await getDocs(q);
      const list: TeamChatMessage[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data() as TeamChatMessage;
        if (data && data.id && data.text) list.push(data);
      });
      fsMsgs = list;
      cachedFirestoreMessages = list;
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.LIST, CHAT_COLLECTION);
      } catch (logged) {
        console.warn("Chat Firestore read warning:", logged);
      }
    }

    // Also load per-user hidden chat IDs from Firestore subcollection
    if (userEmail) {
      try {
        const hiddenPath = `users/${auth.currentUser.uid}/hidden_chat`;
        const hiddenSnap = await getDocs(query(collection(db, hiddenPath), limit(500)));
        const fsHidden: string[] = [];
        hiddenSnap.forEach((d) => fsHidden.push(d.id));
        if (fsHidden.length > 0) {
          hiddenIds = Array.from(new Set([...hiddenIds, ...fsHidden]));
          writeLocalHiddenIds(userEmail, hiddenIds);
        }
      } catch {
        // ignore if unavailable
      }
    }
  }

  const messages = mergeMessages(expressMsgs ?? cachedExpressMessages, fsMsgs, readLocalMessages());
  cachedProfiles = mergeProfiles(readLocalProfiles(), cachedProfiles);
  if (expressProfiles) {
    cachedProfiles = mergeProfiles(cachedProfiles, expressProfiles);
  }
  saveLocalChatState(messages, cachedProfiles, false);
  return { messages, profiles: cachedProfiles, hiddenIds };
}

export async function sendTeamChatMessageWithFallback(
  text: string,
  user: GoogleUser
): Promise<TeamChatMessage> {
  const cleanedText = text.trim().slice(0, MAX_CHAT_TEXT_LENGTH);
  if (!cleanedText) {
    throw new Error("Please enter a message before sending.");
  }

  const messageId = sanitizeId(
    `MSG-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
  const nowMs = Date.now();
  const now = new Date(nowMs).toISOString();
  const safeNick = user.nickname ? sanitizeNickname(user.nickname).slice(0, MAX_NICKNAME_LENGTH) : "";
  const safePicture =
    user.picture && user.picture.length <= MAX_AVATAR_DATA_URL_LENGTH && isValidAvatarUrl(user.picture)
      ? user.picture
      : "";

  const message: TeamChatMessage = {
    id: messageId,
    senderUid: auth.currentUser?.uid || user.id || `user-${user.email}`,
    senderName: (user.name || user.email.split("@")[0] || "Employee").slice(0, 120),
    ...(safeNick ? { senderNickname: safeNick } : {}),
    senderEmail: user.email.trim().toLowerCase().slice(0, 160),
    ...(safePicture ? { senderPicture: safePicture } : {}),
    senderBranchName: (user.branchName || "GELV INC Advertising").slice(0, 120),
    senderBranchCode: (user.branchCode || "GELV-01").slice(0, 40),
    senderRole: (user.role || "Employee").slice(0, 80),
    text: cleanedText,
    createdAt: now,
    createdAtMs: nowMs,
  };

  cachedProfiles = mergeProfiles(cachedProfiles, {
    [message.senderEmail]: {
      email: message.senderEmail,
      name: message.senderName,
      nickname: safeNick || undefined,
      picture: safePicture || undefined,
      branchName: message.senderBranchName,
      branchCode: message.senderBranchCode,
      role: message.senderRole,
      updatedAt: now,
    },
  });

  const currentLocal = mergeMessages(cachedExpressMessages, cachedFirestoreMessages, readLocalMessages());
  saveLocalChatState([...currentLocal, message], cachedProfiles, true);

  let sentToRemote = false;

  try {
    const res = await fetch("/api/chat/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-user-email": user.email,
        "x-user-name": user.name || user.email,
        "x-user-branch-code": user.branchCode || "",
        "x-user-branch-name": user.branchName || "",
        "x-user-role": user.role || "",
      },
      body: JSON.stringify(message),
    });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && parsed.data.data) {
      expressChatAvailable = true;
      sentToRemote = true;
      const saved: TeamChatMessage = parsed.data.data;
      cachedExpressMessages = upsertMessageInList(cachedExpressMessages, saved);
    }
  } catch {
    expressChatAvailable = false;
  }

  if (auth.currentUser) {
    const fsPayload = stripUndefined({
      ...message,
      senderUid: auth.currentUser.uid,
    });
    try {
      await setDoc(doc(db, CHAT_COLLECTION, message.id), fsPayload);
      sentToRemote = true;
      cachedFirestoreMessages = upsertMessageInList(
        cachedFirestoreMessages,
        fsPayload as TeamChatMessage
      );
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, `${CHAT_COLLECTION}/${message.id}`);
      } catch (logged) {
        console.warn("Chat Firestore write warning:", logged);
      }
      if (!sentToRemote) {
        throw new Error("Could not deliver message right now. Please try again.");
      }
    }
  }

  return message;
}

export async function editTeamChatMessageWithFallback(
  msg: TeamChatMessage,
  newText: string,
  user: GoogleUser
): Promise<TeamChatMessage> {
  const cleanedText = newText.trim().slice(0, MAX_CHAT_TEXT_LENGTH);
  if (!cleanedText) {
    throw new Error("Message cannot be empty.");
  }
  if (msg.deletedForEveryone) {
    throw new Error("Deleted messages cannot be edited.");
  }
  if (msg.senderEmail.toLowerCase() !== user.email.toLowerCase()) {
    throw new Error("You can only edit your own messages.");
  }
  if (!canEditChatMessage(msg, user)) {
    throw new Error("Messages can only be edited within the first 10 minutes after sending.");
  }

  const editedAt = new Date().toISOString();
  const updated: TeamChatMessage = {
    ...msg,
    text: cleanedText,
    editedAt,
  };

  // Update via Express backend first
  let serverOk = false;
  try {
    const res = await fetch(`/api/chat/messages/${encodeURIComponent(msg.id)}`, {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        "x-user-email": user.email,
      },
      body: JSON.stringify({ text: cleanedText, senderEmail: user.email }),
    });
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && parsed.data.data) {
      serverOk = true;
      cachedExpressMessages = upsertMessageInList(cachedExpressMessages, parsed.data.data);
    } else if (parsed.isJson && parsed.data?.error && !res.ok) {
      throw new Error(parsed.data.error);
    }
  } catch (err: any) {
    const m = String(err?.message || "").toLowerCase();
    if (m.includes("10 minute") || m.includes("only edit") || m.includes("deleted")) {
      throw err;
    }
  }

  if (auth.currentUser) {
    try {
      await updateDoc(doc(db, CHAT_COLLECTION, msg.id), {
        text: cleanedText,
        editedAt,
      });
      cachedFirestoreMessages = upsertMessageInList(cachedFirestoreMessages, updated);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `${CHAT_COLLECTION}/${msg.id}`);
      } catch (logged) {
        console.warn("Chat Firestore edit warning:", logged);
      }
      if (!serverOk) {
        throw new Error("Could not edit message right now.");
      }
    }
  }

  const nextLocal = upsertMessageInList(
    mergeMessages(cachedExpressMessages, cachedFirestoreMessages, readLocalMessages()),
    updated
  );
  saveLocalChatState(nextLocal, cachedProfiles, true);
  return updated;
}

export async function deleteChatMessageForEveryoneWithFallback(
  msg: TeamChatMessage,
  user: GoogleUser
): Promise<TeamChatMessage> {
  if (msg.senderEmail.toLowerCase() !== user.email.toLowerCase()) {
    throw new Error("Only the sender can delete a message for everyone.");
  }

  const displayName = (user.nickname?.trim() || msg.senderNickname?.trim() || user.name || msg.senderName || "Employee").slice(0, 120);
  const deletedAt = new Date().toISOString();
  const replacementText = getDeletedForEveryoneText(displayName);

  const updated: TeamChatMessage = {
    ...msg,
    text: replacementText,
    deletedForEveryone: true,
    deletedAt,
    deletedByName: displayName,
  };

  let serverOk = false;
  try {
    const res = await fetch(
      `/api/chat/messages/${encodeURIComponent(msg.id)}/delete-for-everyone`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-email": user.email,
        },
        body: JSON.stringify({ senderEmail: user.email, deletedByName: displayName }),
      }
    );
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && parsed.data?.success && parsed.data.data) {
      serverOk = true;
      cachedExpressMessages = upsertMessageInList(cachedExpressMessages, parsed.data.data);
    } else if (parsed.isJson && parsed.data?.error && !res.ok) {
      throw new Error(parsed.data.error);
    }
  } catch (err: any) {
    const m = String(err?.message || "").toLowerCase();
    if (m.includes("only the sender")) throw err;
  }

  if (auth.currentUser) {
    try {
      await updateDoc(doc(db, CHAT_COLLECTION, msg.id), {
        text: replacementText,
        deletedForEveryone: true,
        deletedAt,
        deletedByName: displayName,
      });
      cachedFirestoreMessages = upsertMessageInList(cachedFirestoreMessages, updated);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `${CHAT_COLLECTION}/${msg.id}`);
      } catch (logged) {
        console.warn("Chat Firestore delete-for-everyone warning:", logged);
      }
      if (!serverOk) {
        throw new Error("Could not delete message for everyone.");
      }
    }
  }

  const nextLocal = upsertMessageInList(
    mergeMessages(cachedExpressMessages, cachedFirestoreMessages, readLocalMessages()),
    updated
  );
  saveLocalChatState(nextLocal, cachedProfiles, true);
  return updated;
}

export async function deleteChatMessageForMeWithFallback(
  messageId: string,
  user: GoogleUser
): Promise<string[]> {
  const email = user.email.trim().toLowerCase();
  const nextHidden = Array.from(new Set([...readLocalHiddenIds(email), messageId])).slice(-500);
  writeLocalHiddenIds(email, nextHidden);

  try {
    const res = await fetch(
      `/api/chat/messages/${encodeURIComponent(messageId)}/delete-for-me`,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-email": email,
        },
        body: JSON.stringify({ email }),
      }
    );
    const parsed = await safeParseJsonResponse(res);
    if (res.ok && parsed.isJson && Array.isArray(parsed.data?.hiddenIds)) {
      const merged = Array.from(new Set([...nextHidden, ...parsed.data.hiddenIds]));
      writeLocalHiddenIds(email, merged);
      return merged;
    }
  } catch {
    // fallback already saved in localStorage
  }

  if (auth.currentUser) {
    const safeId = sanitizeId(messageId);
    if (safeId) {
      try {
        await setDoc(doc(db, "users", auth.currentUser.uid, "hidden_chat", safeId), {
          messageId: safeId,
          hiddenAt: new Date().toISOString(),
        });
      } catch (err) {
        try {
          handleFirestoreError(
            err,
            OperationType.CREATE,
            `users/${auth.currentUser.uid}/hidden_chat/${safeId}`
          );
        } catch (logged) {
          console.warn("Chat hidden marker Firestore warning:", logged);
        }
      }
    }
  }

  return nextHidden;
}

export function subscribeToTeamChatLive(options: {
  onUpdate: (data: {
    messages: TeamChatMessage[];
    profiles: Record<string, ChatSenderProfile>;
  }) => void;
  onConnectionChange?: (connected: boolean) => void;
  isFirebaseAuthenticated: boolean;
}): () => void {
  if (typeof window === "undefined") return () => {};
  const { onUpdate, onConnectionChange, isFirebaseAuthenticated } = options;
  const cleanups: Array<() => void> = [];

  const emitCombined = () => {
    const messages = mergeMessages(
      cachedExpressMessages,
      cachedFirestoreMessages,
      readLocalMessages()
    );
    onUpdate({ messages, profiles: cachedProfiles });
  };

  // 1. Same-tab local events
  const handleLocalEvent = (event: Event) => {
    const custom = event as CustomEvent<{
      messages?: TeamChatMessage[];
      profiles?: Record<string, ChatSenderProfile>;
    }>;
    if (custom.detail?.profiles) {
      cachedProfiles = mergeProfiles(cachedProfiles, custom.detail.profiles);
    }
    const msgs = Array.isArray(custom.detail?.messages)
      ? sortByCreatedAsc(custom.detail.messages)
      : mergeMessages(cachedExpressMessages, cachedFirestoreMessages, readLocalMessages());
    onUpdate({ messages: msgs, profiles: cachedProfiles });
  };
  window.addEventListener(CHAT_UPDATED_EVENT, handleLocalEvent);
  cleanups.push(() => window.removeEventListener(CHAT_UPDATED_EVENT, handleLocalEvent));

  // 2. Cross-tab storage sync
  const handleStorage = (event: StorageEvent) => {
    if (event.key === CHAT_STORAGE_KEY || event.key === CHAT_PROFILES_STORAGE_KEY) {
      cachedProfiles = mergeProfiles(readLocalProfiles(), cachedProfiles);
      emitCombined();
    }
  };
  window.addEventListener("storage", handleStorage);
  cleanups.push(() => window.removeEventListener("storage", handleStorage));

  // 3. Cross-tab BroadcastChannel
  if (typeof BroadcastChannel !== "undefined") {
    try {
      const ch = new BroadcastChannel(CHAT_BROADCAST_CHANNEL);
      const handleMsg = (msg: MessageEvent) => {
        if (msg.data?.type === "chat_updated") {
          if (msg.data.profiles) {
            cachedProfiles = mergeProfiles(cachedProfiles, msg.data.profiles);
          }
          if (Array.isArray(msg.data.messages)) {
            saveLocalChatState(msg.data.messages, cachedProfiles, false);
          }
          emitCombined();
        }
      };
      ch.addEventListener("message", handleMsg);
      cleanups.push(() => {
        ch.removeEventListener("message", handleMsg);
        ch.close();
      });
    } catch {
      // ignore BroadcastChannel errors
    }
  }

  // 4. Express SSE real-time stream
  if (expressChatAvailable !== false && typeof EventSource !== "undefined") {
    try {
      const es = new EventSource("/api/chat/events");
      let connected = false;
      let closed = false;

      const onConnected = () => {
        connected = true;
        expressChatAvailable = true;
        onConnectionChange?.(true);
      };

      const onChatMessage = (evt: MessageEvent) => {
        try {
          const payload = JSON.parse(evt.data);
          if (payload?.message && payload.message.id) {
            const incomingMsg: TeamChatMessage = payload.message;
            cachedExpressMessages = upsertMessageInList(cachedExpressMessages, incomingMsg);
            const emailKey = incomingMsg.senderEmail?.toLowerCase();
            if (emailKey) {
              cachedProfiles = mergeProfiles(cachedProfiles, {
                [emailKey]: {
                  email: emailKey,
                  name: incomingMsg.senderName,
                  nickname: incomingMsg.senderNickname,
                  picture: incomingMsg.senderPicture,
                  branchName: incomingMsg.senderBranchName,
                  branchCode: incomingMsg.senderBranchCode,
                  role: incomingMsg.senderRole,
                  updatedAt: incomingMsg.createdAt,
                },
              });
            }
            const merged = mergeMessages(cachedExpressMessages, cachedFirestoreMessages, readLocalMessages());
            saveLocalChatState(merged, cachedProfiles, false);
            if (!closed) onUpdate({ messages: merged, profiles: cachedProfiles });
          }
        } catch {
          // ignore malformed SSE event
        }
      };

      const onChatMessageUpdated = (evt: MessageEvent) => {
        try {
          const payload = JSON.parse(evt.data);
          if (payload?.message && payload.message.id) {
            const updatedMsg: TeamChatMessage = payload.message;
            cachedExpressMessages = upsertMessageInList(cachedExpressMessages, updatedMsg);
            const merged = mergeMessages(cachedExpressMessages, cachedFirestoreMessages, readLocalMessages());
            saveLocalChatState(merged, cachedProfiles, false);
            if (!closed) onUpdate({ messages: merged, profiles: cachedProfiles });
          }
        } catch {
          // ignore malformed SSE event
        }
      };

      const onProfileUpdated = (evt: MessageEvent) => {
        try {
          const payload = JSON.parse(evt.data);
          if (payload?.profile && payload.profile.email) {
            const key = String(payload.profile.email).toLowerCase();
            cachedProfiles = mergeProfiles(cachedProfiles, { [key]: payload.profile });
            const merged = mergeMessages(cachedExpressMessages, cachedFirestoreMessages, readLocalMessages());
            saveLocalChatState(merged, cachedProfiles, false);
            if (!closed) onUpdate({ messages: merged, profiles: cachedProfiles });
          }
        } catch {
          // ignore malformed SSE event
        }
      };

      const onError = () => {
        if (!connected) {
          closed = true;
          es.close();
          if (!isFirebaseAuthenticated) onConnectionChange?.(false);
        }
      };

      es.addEventListener("connected", onConnected);
      es.addEventListener("chat_message", onChatMessage);
      es.addEventListener("chat_message_updated", onChatMessageUpdated);
      es.addEventListener("chat_profile_updated", onProfileUpdated);
      es.addEventListener("error", onError);

      cleanups.push(() => {
        closed = true;
        es.removeEventListener("connected", onConnected);
        es.removeEventListener("chat_message", onChatMessage);
        es.removeEventListener("chat_message_updated", onChatMessageUpdated);
        es.removeEventListener("chat_profile_updated", onProfileUpdated);
        es.removeEventListener("error", onError);
        es.close();
      });
    } catch {
      // ignore EventSource errors
    }
  }

  // 5. Real-time Firestore listener (only when authenticated via Firebase Auth)
  if (isFirebaseAuthenticated && auth.currentUser) {
    try {
      const q = query(collection(db, CHAT_COLLECTION), limit(MAX_CHAT_MESSAGES));
      const unsubscribe = onSnapshot(
        q,
        (snap) => {
          const fsList: TeamChatMessage[] = [];
          snap.forEach((docSnap) => {
            const data = docSnap.data() as TeamChatMessage;
            if (data && data.id && data.text) fsList.push(data);
          });
          cachedFirestoreMessages = fsList;
          onConnectionChange?.(true);
          const merged = mergeMessages(cachedExpressMessages, fsList, readLocalMessages());
          saveLocalChatState(merged, cachedProfiles, false);
          onUpdate({ messages: merged, profiles: cachedProfiles });
        },
        (error) => {
          try {
            handleFirestoreError(error, OperationType.LIST, CHAT_COLLECTION);
          } catch (logged) {
            console.warn("Chat Firestore listener warning:", logged);
          }
        }
      );
      cleanups.push(unsubscribe);
    } catch (err) {
      console.warn("Chat Firestore subscribe warning:", err);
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
