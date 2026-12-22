import { onAuthStateChanged } from "firebase/auth";
import { collection, deleteDoc, doc, getDocs, limit, onSnapshot, query, setDoc } from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import { INITIAL_INVENTORY } from "../data/initialInventory";
import { AdCategory, AdItem } from "../types";
import { ParsedCsvStockRow } from "./csvStockParser";
import { safeParseJsonResponse } from "./employeeStore";
import {
  computeItemStatusFromStock,
  getCriticalStockThreshold,
  getItemStockCondition,
  getLowStockThreshold,
  getStockConditionEnum,
} from "./stockThresholds";

const INVENTORY_STORAGE_KEY = "gelv_inventory_db";
const INVENTORY_PENDING_UPSERTS_KEY = "gelv_inventory_pending_upserts";
const INVENTORY_PENDING_DELETES_KEY = "gelv_inventory_pending_deletes";
export const INVENTORY_UPDATED_EVENT = "gelv:inventory-updated";
const INVENTORY_BROADCAST_CHANNEL = "gelv_inventory_sync";

let expressApiAvailable: boolean | null = null;
let cachedExpressItems: AdItem[] | null = null;
let cachedFirestoreItems: AdItem[] | null = null;
let lastFirestoreFetchAt = 0;
let firestoreSnapshotActive = false;
let inFlightFirestoreFetch: Promise<AdItem[] | null> | null = null;
const recentlyDeletedIds = new Set<string>();
const FIRESTORE_CACHE_TTL_MS = 60_000;
let authFlushListenerBound = false;

enum InventoryOperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

interface FirestoreErrorInfo {
  error: string;
  operationType: InventoryOperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

function logFirestoreError(
  error: unknown,
  operationType: InventoryOperationType,
  path: string | null
): void {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
}

function emitInventoryUpdated(items: AdItem[]): void {
  if (typeof window === "undefined") return;
  try {
    window.dispatchEvent(
      new CustomEvent(INVENTORY_UPDATED_EVENT, { detail: { items } })
    );
  } catch {
    // ignore event dispatch errors
  }
  try {
    if (typeof BroadcastChannel !== "undefined") {
      const channel = new BroadcastChannel(INVENTORY_BROADCAST_CHANNEL);
      channel.postMessage({ type: "inventory_updated", items, ts: Date.now() });
      channel.close();
    }
  } catch {
    // ignore BroadcastChannel errors
  }
}

export function sortInventoryNewestFirst(items: AdItem[]): AdItem[] {
  return items
    .map((item, idx) => {
      const parsedTime = item.lastUpdated ? new Date(item.lastUpdated).getTime() : NaN;
      return { item, idx, time: Number.isFinite(parsedTime) ? parsedTime : 0 };
    })
    .sort((a, b) => {
      if (a.time !== b.time) return b.time - a.time;
      return a.idx - b.idx;
    })
    .map((entry) => entry.item);
}

export function prependOrReplaceInventoryItem(list: AdItem[], item: AdItem): AdItem[] {
  const withoutSameId = list.filter((existing) => existing.id !== item.id);
  const { cleaned } = deduplicateInventoryBySku([item, ...withoutSameId]);
  return cleaned;
}

function getItemTimestampMs(item: AdItem): number {
  const parsed = item.lastUpdated ? new Date(item.lastUpdated).getTime() : NaN;
  return Number.isFinite(parsed) ? parsed : 0;
}

function pickNewerItem(a: AdItem, b: AdItem): AdItem {
  return getItemTimestampMs(b) > getItemTimestampMs(a) ? b : a;
}

function mergeInventorySources(
  expressItems: AdItem[] | null,
  firestoreItems: AdItem[] | null,
  localItems: AdItem[]
): AdItem[] {
  const pendingUpserts = readPendingSet(INVENTORY_PENDING_UPSERTS_KEY);
  const pendingDeletes = readPendingSet(INVENTORY_PENDING_DELETES_KEY);
  const byId = new Map<string, AdItem>();

  const considerItem = (item: AdItem) => {
    if (!item || !item.id) return;
    if (pendingDeletes.has(item.id) || recentlyDeletedIds.has(item.id)) return;
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, item);
    } else {
      byId.set(item.id, pickNewerItem(existing, item));
    }
  };

  if (Array.isArray(firestoreItems)) {
    for (const item of firestoreItems) considerItem(item);
  }
  if (Array.isArray(expressItems)) {
    for (const item of expressItems) considerItem(item);
  }

  for (const localItem of localItems) {
    if (localItem?.id && pendingUpserts.has(localItem.id)) {
      if (!pendingDeletes.has(localItem.id) && !recentlyDeletedIds.has(localItem.id)) {
        const existing = byId.get(localItem.id);
        byId.set(localItem.id, existing ? pickNewerItem(existing, localItem) : localItem);
      }
    }
  }

  // Fallback to local snapshot only when neither remote source has yielded any items
  if (byId.size === 0 && !firestoreItems?.length && !expressItems?.length && localItems.length > 0) {
    for (const localItem of localItems) considerItem(localItem);
  }

  const { cleaned } = deduplicateInventoryBySku(sortInventoryNewestFirst(Array.from(byId.values())));
  return cleaned;
}

function upsertInCache(cache: AdItem[] | null, item: AdItem): AdItem[] {
  const base = Array.isArray(cache) ? cache : [];
  return prependOrReplaceInventoryItem(base, item);
}

function removeFromCache(cache: AdItem[] | null, itemId: string): AdItem[] | null {
  if (!Array.isArray(cache)) return cache;
  return cache.filter((i) => i.id !== itemId);
}

export function clearInventoryCaches(): void {
  cachedExpressItems = [];
  cachedFirestoreItems = [];
  lastFirestoreFetchAt = 0;
  recentlyDeletedIds.clear();
  writePendingSet(INVENTORY_PENDING_UPSERTS_KEY, new Set());
  writePendingSet(INVENTORY_PENDING_DELETES_KEY, new Set());
  saveLocalInventorySnapshot([], true);
}

function ensureAuthFlushListener(): void {
  if (typeof window === "undefined" || authFlushListenerBound) return;
  authFlushListenerBound = true;
  try {
    onAuthStateChanged(auth, (fbUser) => {
      if (!fbUser) return;
      const pendingUpserts = readPendingSet(INVENTORY_PENDING_UPSERTS_KEY);
      const pendingDeletes = readPendingSet(INVENTORY_PENDING_DELETES_KEY);
      if (pendingUpserts.size > 0) {
        const localItems = getLocalInventorySnapshot();
        for (const item of localItems) {
          if (pendingUpserts.has(item.id)) {
            void syncItemToFirestore(item);
          }
        }
      }
      if (pendingDeletes.size > 0) {
        for (const delId of pendingDeletes) {
          void deleteItemFromFirestore(delId);
        }
      }
    });
  } catch {
    authFlushListenerBound = false;
  }
}

async function fetchFirestoreInventoryCached(force = false): Promise<AdItem[] | null> {
  const isFresh =
    cachedFirestoreItems !== null &&
    Date.now() - lastFirestoreFetchAt < FIRESTORE_CACHE_TTL_MS;

  if (!force && (isFresh || (firestoreSnapshotActive && cachedFirestoreItems !== null))) {
    return cachedFirestoreItems;
  }

  if (inFlightFirestoreFetch) {
    return inFlightFirestoreFetch;
  }

  inFlightFirestoreFetch = (async () => {
    try {
      const snap = await getDocs(query(collection(db, "inventory"), limit(200)));
      const pendingDeletes = readPendingSet(INVENTORY_PENDING_DELETES_KEY);
      const items = snap.docs
        .map((d) => d.data() as AdItem)
        .filter((item) => Boolean(item && item.id && !pendingDeletes.has(item.id) && !recentlyDeletedIds.has(item.id)));

      cachedFirestoreItems = items;
      lastFirestoreFetchAt = Date.now();

      if (auth.currentUser) {
        const pendingUpserts = readPendingSet(INVENTORY_PENDING_UPSERTS_KEY);
        if (pendingUpserts.size > 0) {
          const localItems = getLocalInventorySnapshot();
          for (const localItem of localItems) {
            if (pendingUpserts.has(localItem.id)) {
              void syncItemToFirestore(localItem);
            }
          }
        }
        if (pendingDeletes.size > 0) {
          for (const delId of pendingDeletes) {
            void deleteItemFromFirestore(delId);
          }
        }
      }

      return items;
    } catch (err) {
      logFirestoreError(err, InventoryOperationType.LIST, "inventory");
      return cachedFirestoreItems;
    } finally {
      inFlightFirestoreFetch = null;
    }
  })();

  return inFlightFirestoreFetch;
}

function readPendingSet(key: string): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = localStorage.getItem(key);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return new Set(parsed.map(String));
    }
  } catch {
    // ignore storage errors
  }
  return new Set();
}

function writePendingSet(key: string, set: Set<string>): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(key, JSON.stringify(Array.from(set)));
  } catch {
    // ignore storage errors
  }
}

function markPendingUpsert(itemId: string): void {
  const upserts = readPendingSet(INVENTORY_PENDING_UPSERTS_KEY);
  upserts.add(itemId);
  writePendingSet(INVENTORY_PENDING_UPSERTS_KEY, upserts);
  const deletes = readPendingSet(INVENTORY_PENDING_DELETES_KEY);
  if (deletes.delete(itemId)) writePendingSet(INVENTORY_PENDING_DELETES_KEY, deletes);
}

function clearPendingUpsert(itemId: string): void {
  const upserts = readPendingSet(INVENTORY_PENDING_UPSERTS_KEY);
  if (upserts.delete(itemId)) writePendingSet(INVENTORY_PENDING_UPSERTS_KEY, upserts);
}

function markPendingDelete(itemId: string): void {
  const deletes = readPendingSet(INVENTORY_PENDING_DELETES_KEY);
  deletes.add(itemId);
  writePendingSet(INVENTORY_PENDING_DELETES_KEY, deletes);
  clearPendingUpsert(itemId);
}

function clearPendingDelete(itemId: string): void {
  const deletes = readPendingSet(INVENTORY_PENDING_DELETES_KEY);
  if (deletes.delete(itemId)) writePendingSet(INVENTORY_PENDING_DELETES_KEY, deletes);
}

function stripUndefined<T extends Record<string, any>>(obj: T): Record<string, any> {
  const cleaned: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

export function getLocalInventorySnapshot(): AdItem[] {
  if (typeof window === "undefined") return [...INITIAL_INVENTORY];
  try {
    const raw = localStorage.getItem(INVENTORY_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    }
  } catch {
    // ignore storage errors
  }
  return [...INITIAL_INVENTORY];
}

export function saveLocalInventorySnapshot(items: AdItem[], emitChange = true): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(INVENTORY_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
  if (emitChange) {
    emitInventoryUpdated(items);
  }
}

async function syncItemToFirestore(item: AdItem): Promise<void> {
  recentlyDeletedIds.delete(item.id);
  cachedFirestoreItems = upsertInCache(cachedFirestoreItems, item);
  if (!auth.currentUser) {
    markPendingUpsert(item.id);
    return;
  }
  const path = `inventory/${item.id}`;
  try {
    await setDoc(doc(db, "inventory", item.id), stripUndefined(item), { merge: true });
    clearPendingUpsert(item.id);
  } catch (err) {
    markPendingUpsert(item.id);
    logFirestoreError(err, InventoryOperationType.WRITE, path);
  }
}

async function deleteItemFromFirestore(itemId: string): Promise<void> {
  recentlyDeletedIds.add(itemId);
  cachedFirestoreItems = removeFromCache(cachedFirestoreItems, itemId);
  if (!auth.currentUser) {
    markPendingDelete(itemId);
    return;
  }
  const path = `inventory/${itemId}`;
  try {
    await deleteDoc(doc(db, "inventory", itemId));
    clearPendingDelete(itemId);
  } catch (err) {
    markPendingDelete(itemId);
    logFirestoreError(err, InventoryOperationType.DELETE, path);
  }
}

export function filterInventoryList(
  list: AdItem[],
  filters?: { search?: string; category?: string; location?: string; inStockOnly?: boolean }
): AdItem[] {
  let filtered = [...list];
  if (filters?.search) {
    const q = filters.search.toLowerCase().trim();
    filtered = filtered.filter(
      (i) =>
        i.title?.toLowerCase().includes(q) ||
        i.sku?.toLowerCase().includes(q) ||
        i.brand?.toLowerCase().includes(q) ||
        i.category?.toLowerCase().includes(q) ||
        i.description?.toLowerCase().includes(q)
    );
  }
  if (filters?.category && filters.category !== "All") {
    filtered = filtered.filter((i) => i.category === filters.category);
  }
  if (filters?.location && filters.location !== "All") {
    const loc = filters.location.toLowerCase().trim();
    filtered = filtered.filter(
      (i) =>
        (i.location && i.location.toLowerCase().includes(loc)) ||
        (i.city && i.city.toLowerCase().includes(loc))
    );
  }
  if (filters?.inStockOnly) {
    filtered = filtered.filter((i) => i.stock > 0);
  }
  return filtered;
}

export async function fetchInventoryCatalog(filters?: {
  search?: string;
  category?: string;
  location?: string;
  inStockOnly?: boolean;
}): Promise<AdItem[]> {
  ensureAuthFlushListener();

  const hasFilters = Boolean(
    filters?.search?.trim() ||
      (filters?.category && filters.category !== "All") ||
      (filters?.location && filters.location !== "All") ||
      filters?.inStockOnly
  );

  let expressResult: AdItem[] | null = null;

  try {
    const params = new URLSearchParams();
    if (filters?.search) params.append("search", filters.search);
    if (filters?.category && filters.category !== "All") params.append("category", filters.category);
    if (filters?.location && filters.location !== "All") params.append("location", filters.location);
    if (filters?.inStockOnly) params.append("inStockOnly", "true");
    params.append("_t", String(Date.now()));

    const res = await fetch(`/api/inventory?${params.toString()}`, {
      cache: "no-store",
      headers: {
        "Cache-Control": "no-cache, no-store, must-revalidate",
        Pragma: "no-cache",
      },
    });
    const parsed = await safeParseJsonResponse(res);
    const json = parsed.isJson ? parsed.data : null;
    if (json?.success && Array.isArray(json.data)) {
      expressApiAvailable = true;
      expressResult = json.data;
      if (!hasFilters) {
        cachedExpressItems = json.data;
      }
    } else {
      expressApiAvailable = false;
    }
  } catch {
    // Express unreachable (static hosting fallback)
    expressApiAvailable = false;
  }

  // Always consult Firestore cache (or fetch once when empty/stale) so non-admins see
  // cloud-persisted inventory even when Express returns [] or runs on a separate container.
  const shouldForceFirestore =
    cachedFirestoreItems === null || (expressResult !== null && expressResult.length === 0 && !firestoreSnapshotActive);
  const firestoreItems = await fetchFirestoreInventoryCached(shouldForceFirestore);
  const localItems = getLocalInventorySnapshot();

  if (!hasFilters) {
    const merged = mergeInventorySources(expressResult ?? cachedExpressItems, firestoreItems, localItems);
    saveLocalInventorySnapshot(merged, false);
    return merged;
  }

  const filteredFirestore = firestoreItems ? filterInventoryList(firestoreItems, filters) : null;
  const filteredLocal = filterInventoryList(localItems, filters);
  return mergeInventorySources(expressResult, filteredFirestore, filteredLocal);
}

export function normalizeSku(sku?: string | null): string {
  return typeof sku === "string" ? sku.trim().toUpperCase() : "";
}

export function findItemByNormalizedSku(
  items: AdItem[],
  sku?: string | null,
  excludeId?: string
): AdItem | undefined {
  const norm = normalizeSku(sku);
  if (!norm) return undefined;
  return items.find((item) => item.id !== excludeId && normalizeSku(item.sku) === norm);
}

export function deduplicateInventoryBySku(items: AdItem[]): {
  cleaned: AdItem[];
  removed: AdItem[];
} {
  const indexed = items.map((item, idx) => {
    const parsedTime = item.lastUpdated ? new Date(item.lastUpdated).getTime() : NaN;
    return { item, idx, time: Number.isFinite(parsedTime) ? parsedTime : 0 };
  });

  // Oldest-first so existing entries are kept and newer duplicate-SKU entries are dropped
  indexed.sort((a, b) => {
    if (a.time !== b.time) return a.time - b.time;
    return b.idx - a.idx;
  });

  const seenSkus = new Set<string>();
  const keptIds = new Set<string>();
  const removed: AdItem[] = [];

  for (const entry of indexed) {
    const norm = normalizeSku(entry.item.sku);
    if (norm) {
      if (seenSkus.has(norm)) {
        removed.push(entry.item);
        continue;
      }
      seenSkus.add(norm);
    }
    keptIds.add(entry.item.id);
  }

  return {
    cleaned: items.filter((item) => keptIds.has(item.id)),
    removed,
  };
}

export function subscribeToInventoryLive(options: {
  onUpdate: (allItems: AdItem[]) => void;
  onError?: (error: unknown) => void;
  enableRemoteSync?: boolean;
}): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  const enableRemoteSync = options.enableRemoteSync !== false;
  const cleanups: Array<() => void> = [];

  // 1. Same-tab instant updates whenever inventory mutates locally
  const handleLocalEvent = (event: Event) => {
    const customEvent = event as CustomEvent<{ items?: AdItem[] }>;
    const nextItems = Array.isArray(customEvent.detail?.items)
      ? customEvent.detail.items
      : getLocalInventorySnapshot();
    options.onUpdate(nextItems);
  };
  window.addEventListener(INVENTORY_UPDATED_EVENT, handleLocalEvent);
  cleanups.push(() => window.removeEventListener(INVENTORY_UPDATED_EVENT, handleLocalEvent));

  if (enableRemoteSync) {
    // 2. Cross-tab updates via localStorage 'storage' event
    const handleStorage = (event: StorageEvent) => {
      if (event.key !== INVENTORY_STORAGE_KEY || !event.newValue) return;
      try {
        const parsed = JSON.parse(event.newValue);
        if (Array.isArray(parsed)) {
          options.onUpdate(parsed);
        }
      } catch {
        // ignore malformed storage payload
      }
    };
    window.addEventListener("storage", handleStorage);
    cleanups.push(() => window.removeEventListener("storage", handleStorage));

    // 3. Cross-tab updates via BroadcastChannel
    if (typeof BroadcastChannel !== "undefined") {
      try {
        const channel = new BroadcastChannel(INVENTORY_BROADCAST_CHANNEL);
        const handleMessage = (msg: MessageEvent) => {
          if (msg.data?.type === "inventory_updated" && Array.isArray(msg.data.items)) {
            saveLocalInventorySnapshot(msg.data.items, false);
            options.onUpdate(msg.data.items);
          }
        };
        channel.addEventListener("message", handleMessage);
        cleanups.push(() => {
          channel.removeEventListener("message", handleMessage);
          channel.close();
        });
      } catch {
        // ignore BroadcastChannel errors
      }
    }

    // 4. Cross-client Express Server-Sent Events (no polling)
    if (expressApiAvailable !== false && typeof EventSource !== "undefined") {
      try {
        const eventSource = new EventSource("/api/inventory/events");
        let hasConnected = false;
        let sseClosed = false;

        const handleConnected = () => {
          hasConnected = true;
          expressApiAvailable = true;
        };

        const handleRemoteInventoryEvent = async () => {
          try {
            const latest = await fetchInventoryCatalog({});
            if (!sseClosed) {
              options.onUpdate(latest);
            }
          } catch {
            // ignore transient fetch errors
          }
        };

        const handleSseError = () => {
          if (!hasConnected) {
            sseClosed = true;
            eventSource.close();
          }
        };

        eventSource.addEventListener("connected", handleConnected);
        eventSource.addEventListener("inventory_updated", handleRemoteInventoryEvent);
        eventSource.addEventListener("error", handleSseError);

        cleanups.push(() => {
          sseClosed = true;
          eventSource.removeEventListener("connected", handleConnected);
          eventSource.removeEventListener("inventory_updated", handleRemoteInventoryEvent);
          eventSource.removeEventListener("error", handleSseError);
          eventSource.close();
        });
      } catch {
        // ignore EventSource errors in static environments
      }
    }

    // 5. Real-time Firestore live snapshot (cross-device sync)
    try {
      const q = query(collection(db, "inventory"), limit(200));
      const unsubscribeFirestore = onSnapshot(
        q,
        (snap) => {
          firestoreSnapshotActive = true;
          const pendingDeletes = readPendingSet(INVENTORY_PENDING_DELETES_KEY);
          const firestoreItems = snap.docs
            .map((d) => d.data() as AdItem)
            .filter((item) => Boolean(item && item.id && !pendingDeletes.has(item.id) && !recentlyDeletedIds.has(item.id)));

          cachedFirestoreItems = firestoreItems;
          lastFirestoreFetchAt = Date.now();

          const merged = mergeInventorySources(
            cachedExpressItems,
            firestoreItems,
            getLocalInventorySnapshot()
          );
          if (merged.length === 0 && snap.empty) return;
          saveLocalInventorySnapshot(merged, false);
          options.onUpdate(merged);
        },
        (error) => {
          firestoreSnapshotActive = false;
          logFirestoreError(error, InventoryOperationType.LIST, "inventory");
          if (options.onError) {
            options.onError(error);
          }
        }
      );
      cleanups.push(() => {
        firestoreSnapshotActive = false;
        unsubscribeFirestore();
      });
    } catch (err) {
      firestoreSnapshotActive = false;
      logFirestoreError(err, InventoryOperationType.LIST, "inventory");
      if (options.onError) {
        options.onError(err);
      }
    }
  }

  return () => {
    for (const cleanup of cleanups) {
      try {
        cleanup();
      } catch {
        // ignore cleanup errors
      }
    }
  };
}

export async function updateItemStockWithFallback(
  itemId: string,
  payload: {
    newStock: number;
    lowStockThreshold?: number;
    criticalStockThreshold?: number;
    updatedBy?: string;
    reason?: string;
  },
  headers: Record<string, string>
): Promise<AdItem> {
  try {
    const res = await fetch(`/api/admin/inventory/${itemId}/stock`, {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const parsed = await safeParseJsonResponse(res);
    if (!parsed.isJson) throw new Error("Static response fallback");
    const json = parsed.data;
    if (json?.success && json.data) {
      cachedExpressItems = upsertInCache(cachedExpressItems, json.data);
      const list = getLocalInventorySnapshot();
      const idx = list.findIndex((i) => i.id === itemId);
      if (idx !== -1) {
        list[idx] = json.data;
        saveLocalInventorySnapshot(list);
      }
      await syncItemToFirestore(json.data);
      return json.data;
    }
    if (json?.error) throw new Error(json.error);
  } catch (err: any) {
    if (err?.message && !err.message.toLowerCase().includes("static") && !err.message.toLowerCase().includes("fetch") && !err.message.toLowerCase().includes("html")) {
      throw err;
    }
  }

  // Static / Firestore fallback
  const list = getLocalInventorySnapshot();
  const idx = list.findIndex((i) => i.id === itemId);
  if (idx === -1) throw new Error("Inventory item not found");

  const existing = list[idx];
  const lowThreshold =
    payload.lowStockThreshold !== undefined
      ? Math.max(0, Math.floor(payload.lowStockThreshold))
      : getLowStockThreshold(existing);
  const criticalThreshold =
    payload.criticalStockThreshold !== undefined
      ? Math.min(lowThreshold, Math.max(0, Math.floor(payload.criticalStockThreshold)))
      : getCriticalStockThreshold({
          lowStockThreshold: lowThreshold,
          criticalStockThreshold: existing.criticalStockThreshold,
        });

  const nextItem: AdItem = {
    ...existing,
    stock: payload.newStock,
    lowStockThreshold: lowThreshold,
    criticalStockThreshold: criticalThreshold,
    status: computeItemStatusFromStock(payload.newStock, lowThreshold),
    lastUpdated: new Date().toISOString(),
  };
  nextItem.stockCondition = getStockConditionEnum(nextItem);
  list[idx] = nextItem;
  saveLocalInventorySnapshot(list);
  await syncItemToFirestore(nextItem);
  return nextItem;
}

export async function addItemWithFallback(
  newItemData: Partial<AdItem>,
  headers: Record<string, string>
): Promise<AdItem> {
  const normalizedIncomingSku = normalizeSku(newItemData.sku);
  const sanitizedPayload = {
    ...newItemData,
    sku: normalizedIncomingSku || undefined,
  };

  try {
    const res = await fetch("/api/admin/inventory", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(sanitizedPayload),
    });
    const parsed = await safeParseJsonResponse(res);
    if (!parsed.isJson) throw new Error("Static response fallback");
    const json = parsed.data;
    if (json?.success && json.data) {
      recentlyDeletedIds.delete(json.data.id);
      cachedExpressItems = upsertInCache(cachedExpressItems, json.data);
      const list = getLocalInventorySnapshot();
      list.unshift(json.data);
      const { cleaned } = deduplicateInventoryBySku(list);
      saveLocalInventorySnapshot(cleaned);
      await syncItemToFirestore(json.data);
      return json.data;
    }
    if (json?.duplicateSku) {
      const dupErr: any = new Error(
        json.error || `New entry deleted: SKU '${normalizedIncomingSku}' already exists.`
      );
      dupErr.duplicateSku = true;
      throw dupErr;
    }
    if (json?.error) throw new Error(json.error);
  } catch (err: any) {
    if (err?.duplicateSku) {
      throw err;
    }
    if (err?.message && !err.message.toLowerCase().includes("static") && !err.message.toLowerCase().includes("fetch") && !err.message.toLowerCase().includes("html")) {
      throw err;
    }
  }

  // Static / Firestore fallback: auto-delete new entry if SKU already exists
  const existingSnapshot = getLocalInventorySnapshot();
  const duplicateLocal = normalizedIncomingSku
    ? findItemByNormalizedSku(existingSnapshot, normalizedIncomingSku)
    : undefined;
  if (duplicateLocal && normalizedIncomingSku) {
    const dupErr: any = new Error(
      `New entry deleted: SKU '${normalizedIncomingSku}' already exists for '${duplicateLocal.title}'.`
    );
    dupErr.duplicateSku = true;
    throw dupErr;
  }

  const stock = typeof sanitizedPayload.stock === "number" ? sanitizedPayload.stock : 1;
  const lowThreshold = getLowStockThreshold({ lowStockThreshold: sanitizedPayload.lowStockThreshold });
  const criticalThreshold = getCriticalStockThreshold({
    lowStockThreshold: lowThreshold,
    criticalStockThreshold: sanitizedPayload.criticalStockThreshold,
  });

  const created: AdItem = {
    id: `ad-${Date.now()}`,
    sku: normalizedIncomingSku || undefined,
    brand: sanitizedPayload.brand ? String(sanitizedPayload.brand).trim() : undefined,
    title: sanitizedPayload.title || "Untitled Material",
    category: (newItemData.category as AdCategory) || "Miscellaneous",
    location: newItemData.location || "Sucat Door 11 (Main HQ)",
    city: newItemData.city,
    dimensions: newItemData.dimensions && String(newItemData.dimensions).trim() ? String(newItemData.dimensions).trim() : undefined,
    thickness: newItemData.thickness && String(newItemData.thickness).trim() ? String(newItemData.thickness).trim() : undefined,
    unit: newItemData.unit || "rolls",
    dailyImpressions: Number(newItemData.dailyImpressions) || 100000,
    dailyPrice: newItemData.dailyPrice !== undefined ? Number(newItemData.dailyPrice) : 0,
    monthlyPrice: newItemData.monthlyPrice,
    dailyReach: newItemData.dailyReach,
    totalCapacity: newItemData.totalCapacity,
    stock,
    lowStockThreshold: lowThreshold,
    criticalStockThreshold: criticalThreshold,
    status: computeItemStatusFromStock(stock, lowThreshold),
    imageUrl:
      newItemData.imageUrl ||
      "https://images.unsplash.com/photo-1506146332389-18140dc7b2fb?auto=format&fit=crop&w=1200&q=80",
    description:
      newItemData.description ||
      "Premium outdoor printing and advertising substrate with high-durability finish.",
    specs: newItemData.specs || { resolution: "Full HD", operatingHours: "24/7" },
    lastUpdated: new Date().toISOString(),
  };
  created.stockCondition = getStockConditionEnum(created);

  const list = getLocalInventorySnapshot();
  list.unshift(created);
  saveLocalInventorySnapshot(list);
  await syncItemToFirestore(created);
  return created;
}

export async function updateCatalogItemWithFallback(
  itemId: string,
  payload: Partial<AdItem>,
  headers: Record<string, string>
): Promise<AdItem> {
  try {
    const res = await fetch(`/api/admin/inventory/${itemId}`, {
      method: "PUT",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const parsed = await safeParseJsonResponse(res);
    if (!parsed.isJson) throw new Error("Static response fallback");
    const json = parsed.data;
    if (json?.success && json.data) {
      cachedExpressItems = upsertInCache(cachedExpressItems, json.data);
      const list = getLocalInventorySnapshot();
      const idx = list.findIndex((i) => i.id === itemId);
      if (idx !== -1) {
        list[idx] = json.data;
        saveLocalInventorySnapshot(list);
      }
      await syncItemToFirestore(json.data);
      return json.data;
    }
    if (json?.duplicateSku) {
      const dupErr: any = new Error(json.error || "Cannot assign a SKU that already exists.");
      dupErr.duplicateSku = true;
      throw dupErr;
    }
    if (json?.error) throw new Error(json.error);
  } catch (err: any) {
    if (err?.duplicateSku) {
      throw err;
    }
    if (err?.message && !err.message.toLowerCase().includes("static") && !err.message.toLowerCase().includes("fetch") && !err.message.toLowerCase().includes("html")) {
      throw err;
    }
  }

  const list = getLocalInventorySnapshot();
  const idx = list.findIndex((i) => i.id === itemId);
  if (idx === -1) throw new Error("Inventory item not found");

  const existing = list[idx];
  if (payload.sku !== undefined) {
    const nextNormSku = normalizeSku(payload.sku);
    const conflict = nextNormSku ? findItemByNormalizedSku(list, nextNormSku, existing.id) : undefined;
    if (conflict && nextNormSku) {
      const dupErr: any = new Error(
        `Cannot assign SKU '${nextNormSku}' — it already exists for '${conflict.title}'.`
      );
      dupErr.duplicateSku = true;
      throw dupErr;
    }
    payload = { ...payload, sku: nextNormSku || undefined };
  }
  const updatedStock = payload.stock !== undefined ? Number(payload.stock) : existing.stock;
  const lowThreshold =
    payload.lowStockThreshold !== undefined
      ? Math.max(0, Math.floor(Number(payload.lowStockThreshold)))
      : getLowStockThreshold(existing);
  const criticalThreshold =
    payload.criticalStockThreshold !== undefined
      ? Math.min(lowThreshold, Math.max(0, Math.floor(Number(payload.criticalStockThreshold))))
      : getCriticalStockThreshold({
          lowStockThreshold: lowThreshold,
          criticalStockThreshold: existing.criticalStockThreshold,
        });

  const updated: AdItem = {
    ...existing,
    ...payload,
    stock: updatedStock,
    lowStockThreshold: lowThreshold,
    criticalStockThreshold: criticalThreshold,
    status: computeItemStatusFromStock(updatedStock, lowThreshold),
    lastUpdated: new Date().toISOString(),
  };
  updated.stockCondition = getStockConditionEnum(updated);

  list[idx] = updated;
  saveLocalInventorySnapshot(list);
  await syncItemToFirestore(updated);
  return updated;
}

export async function deleteItemWithFallback(
  itemId: string,
  headers: Record<string, string>
): Promise<void> {
  try {
    const res = await fetch(`/api/admin/inventory/${itemId}`, {
      method: "DELETE",
      headers,
    });
    const parsed = await safeParseJsonResponse(res);
    if (!parsed.isJson) throw new Error("Static response fallback");
    const json = parsed.data;
    if (json?.success) {
      recentlyDeletedIds.add(itemId);
      cachedExpressItems = removeFromCache(cachedExpressItems, itemId);
      cachedFirestoreItems = removeFromCache(cachedFirestoreItems, itemId);
      const next = getLocalInventorySnapshot().filter((i) => i.id !== itemId);
      saveLocalInventorySnapshot(next);
      await deleteItemFromFirestore(itemId);
      return;
    }
    if (json?.error) throw new Error(json.error);
  } catch (err: any) {
    if (err?.message && !err.message.toLowerCase().includes("static") && !err.message.toLowerCase().includes("fetch") && !err.message.toLowerCase().includes("html")) {
      throw err;
    }
  }

  recentlyDeletedIds.add(itemId);
  cachedExpressItems = removeFromCache(cachedExpressItems, itemId);
  cachedFirestoreItems = removeFromCache(cachedFirestoreItems, itemId);
  const next = getLocalInventorySnapshot().filter((i) => i.id !== itemId);
  saveLocalInventorySnapshot(next);
  await deleteItemFromFirestore(itemId);
}

export interface BulkCsvImportResult {
  updated: number;
  created: number;
  duplicatesRemoved: number;
  removedDuplicateSkus: string[];
  needsOrdering: number;
  critical: number;
  items: AdItem[];
}

export async function bulkCsvImportWithFallback(
  payload: {
    rows: ParsedCsvStockRow[];
    createMissing: boolean;
    updatedBy: string;
    sourceFileName?: string;
  },
  headers: Record<string, string>
): Promise<BulkCsvImportResult> {
  try {
    const res = await fetch("/api/admin/inventory/bulk-csv", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const parsed = await safeParseJsonResponse(res);
    if (!parsed.isJson) throw new Error("Static response fallback");
    const json = parsed.data;
    if (json?.success && json.summary) {
      if (Array.isArray(json.allItems)) {
        const { cleaned } = deduplicateInventoryBySku(json.allItems);
        cachedExpressItems = cleaned;
        saveLocalInventorySnapshot(cleaned);
      }
      if (Array.isArray(json.data)) {
        await Promise.all(json.data.map((item: AdItem) => syncItemToFirestore(item)));
      }
      return {
        updated: json.summary.updated || 0,
        created: json.summary.created || 0,
        duplicatesRemoved: json.summary.duplicatesRemoved || 0,
        removedDuplicateSkus: Array.isArray(json.summary.removedDuplicateSkus)
          ? json.summary.removedDuplicateSkus
          : [],
        needsOrdering: json.summary.needsOrdering || 0,
        critical: json.summary.critical || 0,
        items: json.data || [],
      };
    }
    if (json?.error) throw new Error(json.error);
  } catch (err: any) {
    if (err?.message && !err.message.toLowerCase().includes("static") && !err.message.toLowerCase().includes("fetch") && !err.message.toLowerCase().includes("html")) {
      throw err;
    }
  }

  // Static / Firestore fallback
  const list = [...getLocalInventorySnapshot()];
  const touched: AdItem[] = [];
  let updated = 0;
  let created = 0;
  let duplicatesRemoved = 0;
  const removedDuplicateSkus: string[] = [];
  let needsOrdering = 0;
  let critical = 0;
  const now = new Date().toISOString();

  for (let idx = 0; idx < payload.rows.length; idx++) {
    const row = payload.rows[idx];
    if (row.error) continue;

    const normSku = normalizeSku(row.sku) || undefined;
    const dupBySku = normSku ? findItemByNormalizedSku(list, normSku) : undefined;
    if (row.isNewItem && normSku && dupBySku) {
      duplicatesRemoved++;
      removedDuplicateSkus.push(normSku);
      continue;
    }

    const matchIndex = list.findIndex((item) => {
      if (row.matchedItemId && item.id === row.matchedItemId) return true;
      if (normSku && normalizeSku(item.sku) === normSku) return true;
      return item.title.trim().toLowerCase() === row.productName.trim().toLowerCase();
    });

    const lowThreshold = Math.max(0, Math.floor(row.lowStockThreshold));
    const criticalThreshold =
      row.criticalStockThreshold !== undefined
        ? Math.min(lowThreshold, Math.max(0, Math.floor(row.criticalStockThreshold)))
        : getCriticalStockThreshold({ lowStockThreshold: lowThreshold });

    const condInfo = getItemStockCondition({
      stock: row.stock,
      lowStockThreshold: lowThreshold,
      criticalStockThreshold: criticalThreshold,
      stockCondition: row.stockCondition,
    });
    const resolvedCondition = getStockConditionEnum({
      stock: row.stock,
      lowStockThreshold: lowThreshold,
      criticalStockThreshold: criticalThreshold,
      stockCondition: row.stockCondition,
    });

    if (condInfo.isCritical) critical++;
    else if (condInfo.needsOrdering) needsOrdering++;

    if (matchIndex !== -1) {
      const existing = list[matchIndex];
      const nextItem: AdItem = {
        ...existing,
        stock: row.stock,
        lowStockThreshold: lowThreshold,
        criticalStockThreshold: criticalThreshold,
        stockCondition: resolvedCondition,
        status: computeItemStatusFromStock(row.stock, lowThreshold),
        sku: row.sku || existing.sku,
        brand: row.brand || existing.brand,
        location: row.location || existing.location,
        dimensions: row.dimensions || existing.dimensions,
        thickness: row.thickness || existing.thickness,
        unit: row.unit || existing.unit,
        description: row.description || existing.description,
        dailyPrice: row.dailyPrice !== undefined ? row.dailyPrice : existing.dailyPrice,
        lastUpdated: now,
      };
      list[matchIndex] = nextItem;
      touched.push(nextItem);
      updated++;
    } else if (payload.createMissing) {
      if (normSku && findItemByNormalizedSku(list, normSku)) {
        duplicatesRemoved++;
        removedDuplicateSkus.push(normSku);
        continue;
      }
      const newItem: AdItem = {
        id: `ad-csv-${Date.now()}-${idx}`,
        sku: normSku,
        brand: row.brand,
        title: row.productName,
        category: row.category || "Miscellaneous",
        location: row.location || "Sucat Door 11 (Main HQ)",
        dimensions: row.dimensions && String(row.dimensions).trim() ? String(row.dimensions).trim() : undefined,
        thickness: row.thickness && String(row.thickness).trim() ? String(row.thickness).trim() : undefined,
        unit: row.unit || "rolls",
        dailyImpressions: 100000,
        dailyPrice: row.dailyPrice ?? 0,
        stock: row.stock,
        lowStockThreshold: lowThreshold,
        criticalStockThreshold: criticalThreshold,
        stockCondition: resolvedCondition,
        status: computeItemStatusFromStock(row.stock, lowThreshold),
        imageUrl:
          "https://images.unsplash.com/photo-1506146332389-18140dc7b2fb?auto=format&fit=crop&w=1200&q=80",
        description:
          row.description ||
          `Imported via CSV Stocks Updater${payload.sourceFileName ? ` (${payload.sourceFileName})` : ""}.`,
        specs: { resolution: "Full HD", operatingHours: "24/7" },
        lastUpdated: now,
      };
      list.unshift(newItem);
      touched.push(newItem);
      created++;
    }
  }

  const dedup = deduplicateInventoryBySku(list);
  duplicatesRemoved += dedup.removed.length;
  for (const d of dedup.removed) {
    const s = normalizeSku(d.sku);
    if (s) removedDuplicateSkus.push(s);
  }
  saveLocalInventorySnapshot(dedup.cleaned);
  await Promise.all(touched.map((item) => syncItemToFirestore(item)));

  return {
    updated,
    created,
    duplicatesRemoved,
    removedDuplicateSkus,
    needsOrdering,
    critical,
    items: touched,
  };
}
