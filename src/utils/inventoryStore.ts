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

export function saveLocalInventorySnapshot(items: AdItem[]): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(INVENTORY_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // ignore quota errors
  }
}

async function syncItemToFirestore(item: AdItem): Promise<void> {
  if (!auth.currentUser) {
    markPendingUpsert(item.id);
    return;
  }
  try {
    await setDoc(doc(db, "inventory", item.id), stripUndefined(item), { merge: true });
    clearPendingUpsert(item.id);
  } catch (err) {
    markPendingUpsert(item.id);
    console.warn("Firestore inventory sync skipped:", err);
  }
}

async function deleteItemFromFirestore(itemId: string): Promise<void> {
  if (!auth.currentUser) {
    markPendingDelete(itemId);
    return;
  }
  try {
    await deleteDoc(doc(db, "inventory", itemId));
    clearPendingDelete(itemId);
  } catch (err) {
    markPendingDelete(itemId);
    console.warn("Firestore inventory delete skipped:", err);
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
      if (!filters?.search && (!filters?.category || filters.category === "All") && (!filters?.location || filters.location === "All") && !filters?.inStockOnly) {
        saveLocalInventorySnapshot(json.data);
      }
      return json.data;
    }
  } catch {
    // Express unreachable (static hosting fallback)
  }

  try {
    const snap = await getDocs(query(collection(db, "inventory"), limit(200)));
    const localItems = getLocalInventorySnapshot();
    const pendingUpserts = readPendingSet(INVENTORY_PENDING_UPSERTS_KEY);
    const pendingDeletes = readPendingSet(INVENTORY_PENDING_DELETES_KEY);

    if (!snap.empty) {
      const firestoreItems = snap.docs
        .map((d) => d.data() as AdItem)
        .filter((item) => !pendingDeletes.has(item.id));

      const byId = new Map<string, AdItem>();
      for (const item of firestoreItems) {
        byId.set(item.id, item);
      }

      for (const localItem of localItems) {
        if (pendingUpserts.has(localItem.id)) {
          byId.set(localItem.id, localItem);
          if (auth.currentUser) {
            void syncItemToFirestore(localItem);
          }
        }
      }

      if (auth.currentUser && pendingDeletes.size > 0) {
        for (const delId of pendingDeletes) {
          void deleteItemFromFirestore(delId);
        }
      }

      const merged = Array.from(byId.values());
      saveLocalInventorySnapshot(merged);
      return filterInventoryList(merged, filters);
    }
  } catch {
    // ignore Firestore read error and use localStorage snapshot
  }

  return filterInventoryList(getLocalInventorySnapshot(), filters);
}

export function subscribeToInventoryLive(options: {
  onUpdate: (allItems: AdItem[]) => void;
  onError?: (error: unknown) => void;
}): () => void {
  if (typeof window === "undefined") {
    return () => {};
  }

  try {
    const q = query(collection(db, "inventory"), limit(200));
    return onSnapshot(
      q,
      (snap) => {
        if (snap.empty) return;
        const localItems = getLocalInventorySnapshot();
        const pendingUpserts = readPendingSet(INVENTORY_PENDING_UPSERTS_KEY);
        const pendingDeletes = readPendingSet(INVENTORY_PENDING_DELETES_KEY);

        const byId = new Map<string, AdItem>();
        for (const d of snap.docs) {
          const item = d.data() as AdItem;
          if (item && item.id && !pendingDeletes.has(item.id)) {
            byId.set(item.id, item);
          }
        }

        for (const localItem of localItems) {
          if (pendingUpserts.has(localItem.id)) {
            byId.set(localItem.id, localItem);
          }
        }

        const merged = Array.from(byId.values());
        saveLocalInventorySnapshot(merged);
        options.onUpdate(merged);
      },
      (error) => {
        if (options.onError) {
          options.onError(error);
        }
      }
    );
  } catch (err) {
    if (options.onError) {
      options.onError(err);
    }
    return () => {};
  }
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
  try {
    const res = await fetch("/api/admin/inventory", {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(newItemData),
    });
    const parsed = await safeParseJsonResponse(res);
    if (!parsed.isJson) throw new Error("Static response fallback");
    const json = parsed.data;
    if (json?.success && json.data) {
      const list = getLocalInventorySnapshot();
      list.unshift(json.data);
      saveLocalInventorySnapshot(list);
      await syncItemToFirestore(json.data);
      return json.data;
    }
    if (json?.error) throw new Error(json.error);
  } catch (err: any) {
    if (err?.message && !err.message.toLowerCase().includes("static") && !err.message.toLowerCase().includes("fetch") && !err.message.toLowerCase().includes("html")) {
      throw err;
    }
  }

  const stock = typeof newItemData.stock === "number" ? newItemData.stock : 1;
  const lowThreshold = getLowStockThreshold({ lowStockThreshold: newItemData.lowStockThreshold });
  const criticalThreshold = getCriticalStockThreshold({
    lowStockThreshold: lowThreshold,
    criticalStockThreshold: newItemData.criticalStockThreshold,
  });

  const created: AdItem = {
    id: `ad-${Date.now()}`,
    sku: newItemData.sku ? String(newItemData.sku).trim().toUpperCase() : undefined,
    brand: newItemData.brand ? String(newItemData.brand).trim() : undefined,
    title: newItemData.title || "Untitled Material",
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

  const list = getLocalInventorySnapshot();
  const idx = list.findIndex((i) => i.id === itemId);
  if (idx === -1) throw new Error("Inventory item not found");

  const existing = list[idx];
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

  const next = getLocalInventorySnapshot().filter((i) => i.id !== itemId);
  saveLocalInventorySnapshot(next);
  await deleteItemFromFirestore(itemId);
}

export interface BulkCsvImportResult {
  updated: number;
  created: number;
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
        saveLocalInventorySnapshot(json.allItems);
      }
      if (Array.isArray(json.data)) {
        await Promise.all(json.data.map((item: AdItem) => syncItemToFirestore(item)));
      }
      return {
        updated: json.summary.updated || 0,
        created: json.summary.created || 0,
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
  let needsOrdering = 0;
  let critical = 0;
  const now = new Date().toISOString();

  for (let idx = 0; idx < payload.rows.length; idx++) {
    const row = payload.rows[idx];
    if (row.error) continue;

    const matchIndex = list.findIndex((item) => {
      if (row.matchedItemId && item.id === row.matchedItemId) return true;
      if (row.sku && item.sku && item.sku.trim().toLowerCase() === row.sku.trim().toLowerCase()) return true;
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
      const newItem: AdItem = {
        id: `ad-csv-${Date.now()}-${idx}`,
        sku: row.sku,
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

  saveLocalInventorySnapshot(list);
  await Promise.all(touched.map((item) => syncItemToFirestore(item)));

  return {
    updated,
    created,
    needsOrdering,
    critical,
    items: touched,
  };
}
