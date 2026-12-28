import {
  collection,
  doc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  updateDoc,
  where,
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
export const DIRECT_MESSAGES_COLLECTION = "direct_messages";
export const GENERAL_CONVERSATION_ID = "general";
const CHAT_UPDATED_EVENT = "gelv:team-chat-updated";
const CHAT_BROADCAST_CHANNEL = "gelv_team_chat_sync";
const MAX_GENERAL_MESSAGES = 200;
const MAX_DIRECT_MESSAGES = 400;
export const MAX_CHAT_TEXT_LENGTH = 500;
export const CHAT_EDIT_WINDOW_MS = 10 * 60 * 1000;

let expressChatAvailable: boolean | null = null;
let cachedExpressMessages: TeamChatMessage[] | null = null;
let cachedFirestoreGeneral: TeamChatMessage[] | null = null;
let cachedFirestoreDms: TeamChatMessage[] | null = null;
let cachedDmViewerEmail: string = "";
let cachedProfiles: Record<string, ChatSenderProfile> = {};

function getTimestampMs(value?: string): number {
  const parsed = value ? new Date(value).getTime() : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

export function isDirectMessage(msg: Pick<TeamChatMessage, "isDirect" | "conversationId">): boolean {
  if (msg.isDirect === true) return true;
  if (typeof msg.conversationId === "string" && msg.conversationId.startsWith("dm__")) return true;
  return false;
}

export function getDmConversationId(emailA: string, emailB: string): string {
  const normA = emailA.trim().toLowerCase().replace(/[^a-z0-9._@-]/g, "_");
  const normB = emailB.trim().toLowerCase().replace(/[^a-z0-9._@-]/g, "_");
  const [first, second] = [normA, normB].sort();
  return `dm__${first}__${second}`.slice(0, 180);
}

export function getMessageConversationId(
  msg: Pick<TeamChatMessage, "isDirect" | "conversationId" | "senderEmail" | "recipientEmail" | "participants">
): string {
  if (!isDirectMessage(msg)) return GENERAL_CONVERSATION_ID;
  if (typeof msg.conversationId === "string" && msg.conversationId.startsWith("dm__")) {
    return msg.conversationId;
  }
  if (Array.isArray(msg.participants) && msg.participants.length === 2) {
    return getDmConversationId(msg.participants[0], msg.participants[1]);
  }
  if (msg.senderEmail && msg.recipientEmail) {
    return getDmConversationId(msg.senderEmail, msg.recipientEmail);
  }
  return GENERAL_CONVERSATION_ID;
}

export function getDmPeerEmail(msg: TeamChatMessage, viewerEmail?: string | null): string | null {
  if (!isDirectMessage(msg)) return null;
  const viewer = (viewerEmail || "").trim().toLowerCase();
  if (Array.isArray(msg.participants) && msg.participants.length === 2) {
    const [a, b] = msg.participants.map((p) => String(p).toLowerCase());
    if (viewer && a === viewer) return b;
    if (viewer && b === viewer) return a;
    return a;
  }
  const sender = (msg.senderEmail || "").toLowerCase();
  const recipient = (msg.recipientEmail || "").toLowerCase();
  if (viewer && sender === viewer && recipient) return recipient;
  if (viewer && recipient === viewer && sender) return sender;
  return recipient || sender || null;
}

export function isMessageVisibleToViewer(msg: TeamChatMessage, viewerEmail?: string | null): boolean {
  if (!isDirectMessage(msg)) return true;
  const norm = (viewerEmail || "").trim().toLowerCase();
  if (!norm) return false;
  if (Array.isArray(msg.participants)) {
    return msg.participants.some((p) => String(p).toLowerCase() === norm);
  }
  return (
    (msg.senderEmail || "").toLowerCase() === norm ||
    (msg.recipientEmail || "").toLowerCase() === norm
  );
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

function pruneMessages(messages: TeamChatMessage[]): TeamChatMessage[] {
  const general = messages.filter((m) => !isDirectMessage(m)).slice(-MAX_GENERAL_MESSAGES);
  const direct = messages.filter((m) => isDirectMessage(m)).slice(-MAX_DIRECT_MESSAGES);
  return sortByCreatedAsc([...general, ...direct]);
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
      if (parsed && typeof parsed === "object") {
        const filtered: Record<string, ChatSenderProfile> = {};
        let removedAny = false;
        for (const [key, val] of Object.entries(parsed)) {
          if (key.trim().toLowerCase().endsWith("@gmail.com")) {
            filtered[key] = val as ChatSenderProfile;
          } else {
            removedAny = true;
          }
        }
        if (removedAny) {
          localStorage.setItem(CHAT_PROFILES_STORAGE_KEY, JSON.stringify(filtered));
        }
        return filtered;
      }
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
  const pruned = pruneMessages(messages);
  try {
    localStorage.setItem(CHAT_STORAGE_KEY, JSON.stringify(pruned));
    localStorage.setItem(CHAT_PROFILES_STORAGE_KEY, JSON.stringify(profiles));
  } catch {
    // ignore storage quota errors
  }
  if (emitChange) {
    try {
      window.dispatchEvent(
        new CustomEvent(CHAT_UPDATED_EVENT, { detail: { messages: pruned, profiles } })
      );
    } catch {
      // ignore event errors
    }
    try {
      if (typeof BroadcastChannel !== "undefined") {
        const ch = new BroadcastChannel(CHAT_BROADCAST_CHANNEL);
        ch.postMessage({ type: "chat_updated", messages: pruned, profiles, ts: Date.now() });
        ch.close();
      }
    } catch {
      // ignore BroadcastChannel errors
    }
  }
}

function mergeMessages(
  expressMessages: TeamChatMessage[] | null,
  firestoreGeneral: TeamChatMessage[] | null,
  firestoreDms: TeamChatMessage[] | null,
  localMessages: TeamChatMessage[],
  viewerEmail?: string | null
): TeamChatMessage[] {
  const byId = new Map<string, TeamChatMessage>();
  const add = (m: TeamChatMessage) => {
    if (!m || !m.id || !m.text) return;
    if (!isMessageVisibleToViewer(m, viewerEmail)) return;
    const prev = byId.get(m.id);
    byId.set(m.id, prev ? pickNewerMessage(prev, m) : m);
  };
  if (Array.isArray(localMessages)) {
    for (const m of localMessages) add(m);
  }
  if (Array.isArray(firestoreGeneral)) {
    for (const m of firestoreGeneral) add(m);
  }
  if (Array.isArray(firestoreDms)) {
    for (const m of firestoreDms) add(m);
  }
  if (Array.isArray(expressMessages)) {
    for (const m of expressMessages) add(m);
  }
  return pruneMessages(Array.from(byId.values()));
}

function mergeAllCachedForLocalSave(localMessages: TeamChatMessage[]): TeamChatMessage[] {
  const byId = new Map<string, TeamChatMessage>();
  const add = (m: TeamChatMessage) => {
    if (!m || !m.id || !m.text) return;
    const prev = byId.get(m.id);
    byId.set(m.id, prev ? pickNewerMessage(prev, m) : m);
  };
  for (const m of localMessages) add(m);
  if (Array.isArray(cachedFirestoreGeneral)) for (const m of cachedFirestoreGeneral) add(m);
  if (Array.isArray(cachedFirestoreDms)) for (const m of cachedFirestoreDms) add(m);
  if (Array.isArray(cachedExpressMessages)) for (const m of cachedExpressMessages) add(m);
  return pruneMessages(Array.from(byId.values()));
}

function upsertMessageInList(list: TeamChatMessage[] | null, updated: TeamChatMessage): TeamChatMessage[] {
  const base = Array.isArray(list) ? list : [];
  const exists = base.some((m) => m.id === updated.id);
  const next = exists
    ? base.map((m) => (m.id === updated.id ? pickNewerMessage(m, updated) : m))
    : [...base, updated];
  return pruneMessages(next);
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
  const localMsgs = mergeAllCachedForLocalSave(readLocalMessages());
  saveLocalChatState(localMsgs, cachedProfiles, true);
}

export async function fetchTeamChatWithFallback(userEmail?: string | null): Promise<{
  messages: TeamChatMessage[];
  profiles: Record<string, ChatSenderProfile>;
  hiddenIds: string[];
}> {
  const normEmail = (userEmail || "").trim().toLowerCase();
  if (normEmail !== cachedDmViewerEmail) {
    cachedFirestoreDms = null;
    cachedExpressMessages = cachedExpressMessages
      ? cachedExpressMessages.filter((m) => isMessageVisibleToViewer(m, normEmail))
      : null;
    cachedDmViewerEmail = normEmail;
  }

  let expressMsgs: TeamChatMessage[] | null = null;
  let expressProfiles: Record<string, ChatSenderProfile> | null = null;
  let hiddenIds: string[] = readLocalHiddenIds(normEmail);

  try {
    const headers: Record<string, string> = {};
    if (normEmail) headers["x-user-email"] = normEmail;
    const querySuffix = normEmail ? `&email=${encodeURIComponent(normEmail)}` : "";
    const res = await fetch(`/api/chat/messages?_t=${Date.now()}${querySuffix}`, {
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
      if (normEmail && Array.isArray(parsed.data.hiddenIds)) {
        hiddenIds = Array.from(new Set([...hiddenIds, ...parsed.data.hiddenIds]));
        writeLocalHiddenIds(normEmail, hiddenIds);
      }
    } else {
      expressChatAvailable = false;
    }
  } catch {
    expressChatAvailable = false;
  }

  let fsGeneral: TeamChatMessage[] | null = cachedFirestoreGeneral;
  let fsDms: TeamChatMessage[] | null = cachedFirestoreDms;

  if (auth.currentUser) {
    try {
      const q = query(collection(db, CHAT_COLLECTION), limit(MAX_GENERAL_MESSAGES));
      const snap = await getDocs(q);
      const list: TeamChatMessage[] = [];
      snap.forEach((docSnap) => {
        const data = docSnap.data() as TeamChatMessage;
        if (data && data.id && data.text) list.push(data);
      });
      fsGeneral = list;
      cachedFirestoreGeneral = list;
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.LIST, CHAT_COLLECTION);
      } catch (logged) {
        console.warn("Chat Firestore read warning:", logged);
      }
    }

    if (normEmail) {
      try {
        const dmQuery = query(
          collection(db, DIRECT_MESSAGES_COLLECTION),
          where("participants", "array-contains", normEmail),
          limit(MAX_DIRECT_MESSAGES)
        );
        const dmSnap = await getDocs(dmQuery);
        const dmList: TeamChatMessage[] = [];
        dmSnap.forEach((docSnap) => {
          const data = docSnap.data() as TeamChatMessage;
          if (data && data.id && data.text) dmList.push(data);
        });
        fsDms = dmList;
        cachedFirestoreDms = dmList;
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.LIST, DIRECT_MESSAGES_COLLECTION);
        } catch (logged) {
          console.warn("Direct messages Firestore read warning:", logged);
        }
      }

      try {
        const hiddenPath = `users/${auth.currentUser.uid}/hidden_chat`;
        const hiddenSnap = await getDocs(query(collection(db, hiddenPath), limit(500)));
        const fsHidden: string[] = [];
        hiddenSnap.forEach((d) => fsHidden.push(d.id));
        if (fsHidden.length > 0) {
          hiddenIds = Array.from(new Set([...hiddenIds, ...fsHidden]));
          writeLocalHiddenIds(normEmail, hiddenIds);
        }
      } catch {
        // ignore if unavailable
      }
    }
  }

  const messages = mergeMessages(
    expressMsgs ?? cachedExpressMessages,
    fsGeneral,
    fsDms,
    readLocalMessages(),
    normEmail
  );
  if (expressProfiles) {
    // Use the live server directory as the source of truth so stale test accounts in localStorage are cleared
    cachedProfiles = mergeProfiles({}, expressProfiles);
    for (const msg of messages) {
      const emailKey = (msg.senderEmail || "").trim().toLowerCase();
      if (emailKey && !cachedProfiles[emailKey]) {
        cachedProfiles[emailKey] = {
          email: emailKey,
          name: msg.senderName || emailKey.split("@")[0],
          ...(msg.senderNickname ? { nickname: msg.senderNickname } : {}),
          ...(msg.senderPicture ? { picture: msg.senderPicture } : {}),
          branchName: msg.senderBranchName,
          branchCode: msg.senderBranchCode,
          role: msg.senderRole,
          updatedAt: msg.createdAt,
        };
      }
    }
  } else {
    cachedProfiles = mergeProfiles(readLocalProfiles(), cachedProfiles);
  }
  saveLocalChatState(mergeAllCachedForLocalSave(readLocalMessages()), cachedProfiles, false);
  return { messages, profiles: cachedProfiles, hiddenIds };
}

export async function sendTeamChatMessageWithFallback(
  text: string,
  user: GoogleUser,
  options?: { recipientEmail?: string | null }
): Promise<TeamChatMessage> {
  const cleanedText = text.trim().slice(0, MAX_CHAT_TEXT_LENGTH);
  if (!cleanedText) {
    throw new Error("Please enter a message before sending.");
  }

  const senderEmail = user.email.trim().toLowerCase().slice(0, 160);
  const rawRecipient = (options?.recipientEmail || "").trim().toLowerCase().slice(0, 160);
  const isDirect = Boolean(rawRecipient);

  if (isDirect && rawRecipient === senderEmail) {
    throw new Error("Cannot send a direct message to yourself.");
  }

  const conversationId = isDirect
    ? getDmConversationId(senderEmail, rawRecipient)
    : GENERAL_CONVERSATION_ID;
  const participants = isDirect ? [senderEmail, rawRecipient].sort() : undefined;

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
    senderUid: auth.currentUser?.uid || user.id || `user-${senderEmail}`,
    senderName: (user.name || senderEmail.split("@")[0] || "Employee").slice(0, 120),
    ...(safeNick ? { senderNickname: safeNick } : {}),
    senderEmail,
    ...(safePicture ? { senderPicture: safePicture } : {}),
    senderBranchName: (user.branchName || "GELV INC Advertising").slice(0, 120),
    senderBranchCode: (user.branchCode || "GELV-01").slice(0, 40),
    senderRole: (user.role || "Employee").slice(0, 80),
    text: cleanedText,
    createdAt: now,
    createdAtMs: nowMs,
    conversationId,
    isDirect,
    ...(isDirect ? { recipientEmail: rawRecipient, participants } : {}),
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

  const currentAll = mergeAllCachedForLocalSave(readLocalMessages());
  saveLocalChatState([...currentAll, message], cachedProfiles, true);

  let sentToRemote = false;

  try {
    const res = await fetch("/api/chat/messages", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-user-email": senderEmail,
        "x-user-name": user.name || senderEmail,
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
    const targetCol = isDirect ? DIRECT_MESSAGES_COLLECTION : CHAT_COLLECTION;
    const fsPayload = stripUndefined({
      ...message,
      senderUid: auth.currentUser.uid,
    });
    try {
      await setDoc(doc(db, targetCol, message.id), fsPayload);
      sentToRemote = true;
      if (isDirect) {
        cachedFirestoreDms = upsertMessageInList(
          cachedFirestoreDms,
          fsPayload as TeamChatMessage
        );
      } else {
        cachedFirestoreGeneral = upsertMessageInList(
          cachedFirestoreGeneral,
          fsPayload as TeamChatMessage
        );
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.CREATE, `${targetCol}/${message.id}`);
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
    const direct = isDirectMessage(msg);
    const targetCol = direct ? DIRECT_MESSAGES_COLLECTION : CHAT_COLLECTION;
    try {
      await updateDoc(doc(db, targetCol, msg.id), {
        text: cleanedText,
        editedAt,
      });
      if (direct) {
        cachedFirestoreDms = upsertMessageInList(cachedFirestoreDms, updated);
      } else {
        cachedFirestoreGeneral = upsertMessageInList(cachedFirestoreGeneral, updated);
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `${targetCol}/${msg.id}`);
      } catch (logged) {
        console.warn("Chat Firestore edit warning:", logged);
      }
      if (!serverOk) {
        throw new Error("Could not edit message right now.");
      }
    }
  }

  const nextLocal = upsertMessageInList(mergeAllCachedForLocalSave(readLocalMessages()), updated);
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

  const displayName = (
    user.nickname?.trim() ||
    msg.senderNickname?.trim() ||
    user.name ||
    msg.senderName ||
    "Employee"
  ).slice(0, 120);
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
    const direct = isDirectMessage(msg);
    const targetCol = direct ? DIRECT_MESSAGES_COLLECTION : CHAT_COLLECTION;
    try {
      await updateDoc(doc(db, targetCol, msg.id), {
        text: replacementText,
        deletedForEveryone: true,
        deletedAt,
        deletedByName: displayName,
      });
      if (direct) {
        cachedFirestoreDms = upsertMessageInList(cachedFirestoreDms, updated);
      } else {
        cachedFirestoreGeneral = upsertMessageInList(cachedFirestoreGeneral, updated);
      }
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.UPDATE, `${targetCol}/${msg.id}`);
      } catch (logged) {
        console.warn("Chat Firestore delete-for-everyone warning:", logged);
      }
      if (!serverOk) {
        throw new Error("Could not delete message for everyone.");
      }
    }
  }

  const nextLocal = upsertMessageInList(mergeAllCachedForLocalSave(readLocalMessages()), updated);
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
  userEmail?: string | null;
}): () => void {
  if (typeof window === "undefined") return () => {};
  const { onUpdate, onConnectionChange, isFirebaseAuthenticated, userEmail } = options;
  const normEmail = (userEmail || "").trim().toLowerCase();
  const cleanups: Array<() => void> = [];

  const emitCombined = () => {
    const messages = mergeMessages(
      cachedExpressMessages,
      cachedFirestoreGeneral,
      cachedFirestoreDms,
      readLocalMessages(),
      normEmail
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
      ? pruneMessages(custom.detail.messages.filter((m) => isMessageVisibleToViewer(m, normEmail)))
      : mergeMessages(
          cachedExpressMessages,
          cachedFirestoreGeneral,
          cachedFirestoreDms,
          readLocalMessages(),
          normEmail
        );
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

  // 4. Express SSE real-time stream (scoped by viewer email for DM privacy)
  if (expressChatAvailable !== false && typeof EventSource !== "undefined") {
    try {
      const sseUrl = normEmail
        ? `/api/chat/events?email=${encodeURIComponent(normEmail)}`
        : "/api/chat/events";
      const es = new EventSource(sseUrl);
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
            if (!isMessageVisibleToViewer(incomingMsg, normEmail)) return;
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
            const merged = mergeMessages(
              cachedExpressMessages,
              cachedFirestoreGeneral,
              cachedFirestoreDms,
              readLocalMessages(),
              normEmail
            );
            saveLocalChatState(mergeAllCachedForLocalSave(readLocalMessages()), cachedProfiles, false);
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
            if (!isMessageVisibleToViewer(updatedMsg, normEmail)) return;
            cachedExpressMessages = upsertMessageInList(cachedExpressMessages, updatedMsg);
            const merged = mergeMessages(
              cachedExpressMessages,
              cachedFirestoreGeneral,
              cachedFirestoreDms,
              readLocalMessages(),
              normEmail
            );
            saveLocalChatState(mergeAllCachedForLocalSave(readLocalMessages()), cachedProfiles, false);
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
            const merged = mergeMessages(
              cachedExpressMessages,
              cachedFirestoreGeneral,
              cachedFirestoreDms,
              readLocalMessages(),
              normEmail
            );
            saveLocalChatState(mergeAllCachedForLocalSave(readLocalMessages()), cachedProfiles, false);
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

  // 5. Real-time Firestore listeners (only when authenticated via Firebase Auth)
  if (isFirebaseAuthenticated && auth.currentUser) {
    // 5a. General chat
    try {
      const q = query(collection(db, CHAT_COLLECTION), limit(MAX_GENERAL_MESSAGES));
      const unsubscribe = onSnapshot(
        q,
        (snap) => {
          const fsList: TeamChatMessage[] = [];
          snap.forEach((docSnap) => {
            const data = docSnap.data() as TeamChatMessage;
            if (data && data.id && data.text) fsList.push(data);
          });
          cachedFirestoreGeneral = fsList;
          onConnectionChange?.(true);
          const merged = mergeMessages(
            cachedExpressMessages,
            fsList,
            cachedFirestoreDms,
            readLocalMessages(),
            normEmail
          );
          saveLocalChatState(mergeAllCachedForLocalSave(readLocalMessages()), cachedProfiles, false);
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

    // 5b. Private 1-to-1 Direct Messages scoped strictly to the signed-in user
    if (normEmail) {
      try {
        const dmQuery = query(
          collection(db, DIRECT_MESSAGES_COLLECTION),
          where("participants", "array-contains", normEmail),
          limit(MAX_DIRECT_MESSAGES)
        );
        const unsubscribeDm = onSnapshot(
          dmQuery,
          (snap) => {
            const dmList: TeamChatMessage[] = [];
            snap.forEach((docSnap) => {
              const data = docSnap.data() as TeamChatMessage;
              if (data && data.id && data.text) dmList.push(data);
            });
            cachedFirestoreDms = dmList;
            onConnectionChange?.(true);
            const merged = mergeMessages(
              cachedExpressMessages,
              cachedFirestoreGeneral,
              dmList,
              readLocalMessages(),
              normEmail
            );
            saveLocalChatState(mergeAllCachedForLocalSave(readLocalMessages()), cachedProfiles, false);
            onUpdate({ messages: merged, profiles: cachedProfiles });
          },
          (error) => {
            try {
              handleFirestoreError(error, OperationType.LIST, DIRECT_MESSAGES_COLLECTION);
            } catch (logged) {
              console.warn("Direct messages Firestore listener warning:", logged);
            }
          }
        );
        cleanups.push(unsubscribeDm);
      } catch (err) {
        console.warn("Direct messages Firestore subscribe warning:", err);
      }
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
