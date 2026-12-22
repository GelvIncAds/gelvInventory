import React, { useState, useMemo } from "react";
import { AdItem, AdCategory } from "../types";
import { OFFICIAL_BRANCHES } from "../data/branches";
import { useAuth } from "../context/AuthContext";
import { buildAdminSubStrainHeaders } from "../admin/adminApiClient";
import { updateCatalogItemWithFallback } from "../utils/inventoryStore";
import { computeItemStatusFromStock, getCriticalStockThreshold, getItemStockCondition, getLowStockThreshold } from "../utils/stockThresholds";
import {
  Layers,
  Search,
  Filter,
  Plus,
  Edit3,
  Trash2,
  Sliders,
  CheckCircle2,
  AlertTriangle,
  PackageCheck,
  Building2,
  DollarSign,
  Tag,
  ExternalLink,
  ChevronDown,
  Sparkles,
  RefreshCcw,
  Eye,
  Barcode
} from "lucide-react";

interface AdminInventoryCatalogManagerProps {
  items: AdItem[];
  onAddItem: (newItemData: Partial<AdItem>) => Promise<void>;
  onUpdateStock: (
    itemId: string,
    newStock: number,
    reason?: string,
    thresholds?: { lowStockThreshold?: number; criticalStockThreshold?: number }
  ) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
  onOpenCalibration: (item: AdItem) => void;
  onRefresh: () => void;
}

const CATEGORIES: (AdCategory | 'All')[] = [
  'All',
  'Tarpaulin',
  'Panaflex',
  'Stickers',
  'Photopapers',
  'Paperstocks',
  'Inks',
  'Films',
  'Tape',
  'Miscellaneous'
];

export const AdminInventoryCatalogManager: React.FC<AdminInventoryCatalogManagerProps> = ({
  items,
  onAddItem,
  onUpdateStock,
  onDeleteItem,
  onOpenCalibration,
  onRefresh,
}) => {
  const { user, isAdmin } = useAuth();
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [selectedCategory, setSelectedCategory] = useState<string>("All");
  const [selectedBranch, setSelectedBranch] = useState<string>("All");
  const [stockStatus, setStockStatus] = useState<"All" | "Available" | "Low Stock" | "Critical" | "Sold Out">("All");

  // Edit / Quick Update Modal
  const [editingItem, setEditingItem] = useState<AdItem | null>(null);
  const [isUpdating, setIsUpdating] = useState<boolean>(false);
  const [editFormData, setEditFormData] = useState({
    title: "",
    category: "Tarpaulin" as AdCategory,
    location: "Sucat Door 11 (Main HQ)",
    dimensions: "",
    thickness: "",
    brand: "",
    unit: "rolls",
    dailyPrice: 0,
    monthlyPrice: 0,
    stock: 0,
    lowStockThreshold: 2,
    criticalStockThreshold: 1,
    dailyReach: 0,
    description: "",
    sku: "",
  });

  // Open Item editor
  const handleOpenEdit = (item: AdItem) => {
    setEditingItem(item);
    setEditFormData({
      title: item.title,
      category: item.category,
      location: item.location,
      dimensions: item.dimensions || "",
      thickness: item.thickness || "",
      brand: item.brand || "",
      unit: item.unit || "rolls",
      dailyPrice: item.dailyPrice,
      monthlyPrice: item.monthlyPrice || item.dailyPrice * 30,
      stock: item.stock,
      lowStockThreshold: getLowStockThreshold(item),
      criticalStockThreshold: getCriticalStockThreshold(item),
      dailyReach: item.dailyReach,
      description: item.description,
      sku: item.sku || "",
    });
  };

  // Submit Edit
  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    setIsUpdating(true);

    try {
      const lowThresh = Math.max(0, Math.floor(Number(editFormData.lowStockThreshold) || 0));
      const critThresh = Math.min(lowThresh, Math.max(0, Math.floor(Number(editFormData.criticalStockThreshold) || 0)));
      const calculatedStatus = computeItemStatusFromStock(editFormData.stock, lowThresh);

      const updatedPayload: Partial<AdItem> = {
        ...editFormData,
        lowStockThreshold: lowThresh,
        criticalStockThreshold: critThresh,
        status: calculatedStatus,
      };

      await updateCatalogItemWithFallback(
        editingItem.id,
        updatedPayload,
        buildAdminSubStrainHeaders(user, isAdmin)
      );

      setEditingItem(null);
      onRefresh();
    } catch (err: any) {
      alert("Error saving catalog item: " + err.message);
    } finally {
      setIsUpdating(false);
    }
  };

  // Filtered Items
  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      const matchesSearch = !searchQuery ||
        item.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
        (item.sku && item.sku.toLowerCase().includes(searchQuery.toLowerCase())) ||
        (item.brand && item.brand.toLowerCase().includes(searchQuery.toLowerCase())) ||
        item.description.toLowerCase().includes(searchQuery.toLowerCase());

      const matchesCat = selectedCategory === "All" || item.category === selectedCategory;
      const matchesBranch = selectedBranch === "All" || (item.location || "").toLowerCase().includes(selectedBranch.toLowerCase());
      const cond = getItemStockCondition(item);
      const matchesStatus =
        stockStatus === "All" ||
        (stockStatus === "Available" && cond.level === "available") ||
        (stockStatus === "Low Stock" && cond.needsOrdering && !cond.isCritical) ||
        (stockStatus === "Critical" && cond.isCritical) ||
        (stockStatus === "Sold Out" && item.stock === 0);

      return matchesSearch && matchesCat && matchesBranch && matchesStatus;
    });
  }, [items, searchQuery, selectedCategory, selectedBranch, stockStatus]);

  return (
    <div className="space-y-4">
      {/* HEADER BANNER */}
      <div className="bg-slate-900 border border-slate-800 rounded-sm p-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center space-x-1.5 text-amber-400 text-[10px] font-semibold uppercase tracking-[0.06em] mb-1">
              <Layers className="w-3.5 h-3.5" />
              <span>GELV INC Master Substrates &amp; Media</span>
            </div>
            <h2 className="text-base font-bold uppercase tracking-[0.03em] text-white">
              Maintain Inventory Catalogs
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 max-w-2xl">
              Configure product specifications, dimension sizes, pricing formulas, SKU barcodes, and branch warehouse allocations for all 9 advertising material lines.
            </p>
          </div>

          <div className="flex items-center space-x-2 shrink-0">
            <button
              onClick={onRefresh}
              className="h-8 px-3 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.05em] rounded-sm border border-slate-700/80 transition-colors flex items-center space-x-1.5 whitespace-nowrap"
            >
              <RefreshCcw className="w-3.5 h-3.5" />
              <span>Refresh Catalog</span>
            </button>
          </div>
        </div>

        {/* Quick Catalog Stats */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 mt-4 pt-4 border-t border-slate-800">
          <div className="bg-slate-950 p-3 rounded-sm border border-slate-800">
            <span className="text-[10px] font-semibold text-slate-400 block uppercase tracking-[0.06em]">Catalog SKUs</span>
            <span className="text-base font-bold font-mono tabular-nums text-white mt-0.5 block">{items.length} Products</span>
          </div>
          <div className="bg-slate-950 p-3 rounded-sm border border-slate-800">
            <span className="text-[10px] font-semibold text-amber-400 block uppercase tracking-[0.06em]">Total Quantity in DB</span>
            <span className="text-base font-bold font-mono tabular-nums text-amber-300 mt-0.5 block">
              {items.reduce((acc, i) => acc + (i.stock || 0), 0)} Units
            </span>
          </div>
          <div className="bg-slate-950 p-3 rounded-sm border border-slate-800">
            <span className="text-[10px] font-semibold text-emerald-400 block uppercase tracking-[0.06em]">Active Material Lines</span>
            <span className="text-base font-bold font-mono tabular-nums text-emerald-300 mt-0.5 block">9 Substrate Types</span>
          </div>
          <div className="bg-slate-950 p-3 rounded-sm border border-slate-800">
            <span className="text-[10px] font-semibold text-rose-400 block uppercase tracking-[0.06em]">Needs Ordering / Critical</span>
            <span className="text-base font-bold font-mono tabular-nums text-rose-300 mt-0.5 block">
              {items.filter(i => getItemStockCondition(i).needsOrdering).length} SKUs
            </span>
          </div>
        </div>
      </div>

      {/* FILTER & SEARCH */}
      <div className="bg-slate-900 border border-slate-800 rounded-sm p-3 flex flex-col md:flex-row gap-2.5 items-center justify-between">
        <div className="relative w-full md:w-80">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search SKU, substrate title, brand, dimensions..."
            className="w-full h-8 bg-slate-950 border border-slate-700/80 rounded-sm pl-8 pr-3 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-amber-500 transition-colors"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          {/* Category */}
          <div className="flex items-center space-x-1.5 h-8 bg-slate-950 px-2.5 rounded-sm border border-slate-700/80 text-xs">
            <Tag className="w-3.5 h-3.5 text-amber-400" />
            <select
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="bg-transparent text-slate-200 focus:outline-none text-[11px] font-semibold cursor-pointer"
            >
              {CATEGORIES.map(cat => (
                <option key={cat} value={cat} className="bg-slate-900">{cat}</option>
              ))}
            </select>
          </div>

          {/* Branch Allocation */}
          <div className="flex items-center space-x-1.5 h-8 bg-slate-950 px-2.5 rounded-sm border border-slate-700/80 text-xs">
            <Building2 className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={selectedBranch}
              onChange={(e) => setSelectedBranch(e.target.value)}
              className="bg-transparent text-slate-200 focus:outline-none text-[11px] font-semibold cursor-pointer"
            >
              <option value="All" className="bg-slate-900">All Warehouses / Branches</option>
              <option value="Door 11" className="bg-slate-900">Main HQ Door 11</option>
              <option value="Door 0" className="bg-slate-900">Great Print Door 0</option>
              <option value="BF Homes" className="bg-slate-900">VG Formera (BF Homes)</option>
              <option value="Kabihasnan" className="bg-slate-900">Kulay Studio</option>
              <option value="Taytay" className="bg-slate-900">Taytay Regional</option>
            </select>
          </div>

          {/* Stock Level */}
          <div className="flex items-center space-x-1.5 h-8 bg-slate-950 px-2.5 rounded-sm border border-slate-700/80 text-xs">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={stockStatus}
              onChange={(e) => setStockStatus(e.target.value as any)}
              className="bg-transparent text-slate-200 focus:outline-none text-[11px] font-semibold cursor-pointer"
            >
              <option value="All" className="bg-slate-900">All Stock Statuses</option>
              <option value="Available" className="bg-slate-900">In Stock (&gt; Threshold)</option>
              <option value="Low Stock" className="bg-slate-900">Needs Ordering (&le; Low Threshold)</option>
              <option value="Critical" className="bg-slate-900">Critical Condition / Sold Out</option>
              <option value="Sold Out" className="bg-slate-900">Sold Out (0)</option>
            </select>
          </div>
        </div>
      </div>

      {/* CATALOG GRID / LIST */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
        {filteredItems.length === 0 ? (
          <div className="col-span-full py-10 text-center bg-slate-900 border border-slate-800 rounded-sm text-slate-500">
            <Layers className="w-7 h-7 mx-auto mb-2 text-slate-600" />
            <p className="text-xs font-semibold">No catalog items match your search and filter criteria.</p>
          </div>
        ) : (
          filteredItems.map((item) => {
            const cond = getItemStockCondition(item);
            return (
              <div
                key={item.id}
                className="bg-slate-900 border border-slate-800 hover:border-slate-700 rounded-sm p-4 flex flex-col justify-between transition-colors group"
              >
                <div>
                  {/* Header info */}
                  <div className="flex items-start justify-between gap-2 mb-2">
                    <div className="flex flex-wrap items-center gap-x-1.5 text-[10px] font-semibold uppercase tracking-[0.04em]">
                      <span className="text-amber-400">{item.category}</span>
                      <span className="text-slate-700">·</span>
                      <span className="font-mono text-slate-400">{item.sku || item.id}</span>
                    </div>

                    <span
                      className={`text-[10px] font-semibold font-mono tabular-nums shrink-0 ${
                        cond.isCritical
                          ? "text-rose-400"
                          : cond.needsOrdering
                          ? "text-amber-400"
                          : "text-emerald-400"
                      }`}
                    >
                      {item.stock === 0 ? "Sold Out" : `${item.stock} · ${cond.label}`}
                    </span>
                  </div>

                  <h3 className="font-bold text-white text-sm leading-snug group-hover:text-amber-400 transition-colors">
                    {item.title}
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-1 line-clamp-2 leading-relaxed">
                    {item.description}
                  </p>

                  {/* Specs */}
                  <div className="mt-3 pt-3 border-t border-slate-800 space-y-1 text-[11px]">
                    <div className="flex items-center justify-between text-slate-400">
                      <span>Dimensions</span>
                      <span className="font-mono text-slate-200">{item.dimensions || "Standard Sheet"}</span>
                    </div>
                    {item.thickness && (
                      <div className="flex items-center justify-between text-slate-400">
                        <span>Thickness / Weight</span>
                        <span className="text-slate-200 font-medium">{item.thickness}</span>
                      </div>
                    )}
                    {item.brand && (
                      <div className="flex items-center justify-between text-slate-400">
                        <span>Brand / Origin</span>
                        <span className="text-slate-200 font-medium">{item.brand}</span>
                      </div>
                    )}
                    <div className="flex items-center justify-between text-slate-400">
                      <span>Location</span>
                      <span className="text-amber-300 font-medium">{item.location}</span>
                    </div>
                    <div className="flex items-center justify-between text-slate-400">
                      <span>Alert Thresholds</span>
                      <span className="font-mono tabular-nums text-amber-300">
                        Low &le; {getLowStockThreshold(item)} <span className="text-slate-700">·</span> Crit &le; {getCriticalStockThreshold(item)}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-400">
                      <span>Unit Rate</span>
                      <span className="text-emerald-400 font-bold text-xs font-mono tabular-nums">
                        ₱{item.dailyPrice.toLocaleString()} / {item.unit || "roll"}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="flex items-center justify-between mt-4 pt-3 border-t border-slate-800">
                  <button
                    onClick={() => onOpenCalibration(item)}
                    className="h-7 px-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700/80 rounded-sm text-[11px] font-semibold uppercase tracking-[0.04em] transition-colors flex items-center space-x-1.5"
                  >
                    <Sliders className="w-3 h-3 text-amber-400" />
                    <span>Adjust Stock</span>
                  </button>

                  <div className="flex items-center space-x-1.5">
                    <button
                      onClick={() => handleOpenEdit(item)}
                      title="Edit Catalog Specifications"
                      className="w-7 h-7 bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700/80 rounded-sm flex items-center justify-center transition-colors"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                    </button>

                    <button
                      onClick={() => {
                        if (confirm(`Delete '${item.title}' from catalog master database?`)) {
                          onDeleteItem(item.id);
                        }
                      }}
                      title="Delete Catalog Item"
                      className="w-7 h-7 bg-rose-500/10 hover:bg-rose-500/20 text-rose-400 rounded-sm flex items-center justify-center transition-colors border border-rose-500/30"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* EDIT CATALOG ITEM MODAL */}
      {editingItem && (
        <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-700/80 rounded-sm w-full max-w-2xl overflow-hidden my-8">
            <div className="flex items-center justify-between px-4 py-3 bg-slate-950 border-b border-slate-800">
              <div className="flex items-center space-x-2.5">
                <div className="w-8 h-8 rounded-sm bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center">
                  <Edit3 className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-white">Edit Catalog Specifications</h3>
                  <p className="text-[11px] font-mono text-slate-400">SKU: {editingItem.sku || editingItem.id}</p>
                </div>
              </div>
              <button
                onClick={() => setEditingItem(null)}
                className="w-8 h-8 text-slate-400 hover:text-white hover:bg-slate-800 rounded-sm flex items-center justify-center text-sm font-bold"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="p-4 space-y-3.5 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">Material / Substrate Title *</label>
                  <input
                    type="text"
                    required
                    value={editFormData.title}
                    onChange={(e) => setEditFormData({ ...editFormData, title: e.target.value })}
                    className="w-full h-9 bg-slate-950 border border-slate-700/80 rounded-sm px-3 text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">Category *</label>
                  <select
                    value={editFormData.category}
                    onChange={(e) => setEditFormData({ ...editFormData, category: e.target.value as AdCategory })}
                    className="w-full h-9 bg-slate-950 border border-slate-700/80 rounded-sm px-3 text-white focus:outline-none focus:border-amber-500 cursor-pointer"
                  >
                    {CATEGORIES.filter(c => c !== 'All').map(cat => (
                      <option key={cat} value={cat} className="bg-slate-900">{cat}</option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">SKU / Code</label>
                  <input
                    type="text"
                    value={editFormData.sku}
                    onChange={(e) => setEditFormData({ ...editFormData, sku: e.target.value })}
                    className="w-full h-9 bg-slate-950 border border-slate-700/80 rounded-sm px-3 font-mono text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">Dimensions</label>
                  <input
                    type="text"
                    value={editFormData.dimensions}
                    onChange={(e) => setEditFormData({ ...editFormData, dimensions: e.target.value })}
                    placeholder="e.g. 10ft x 164ft"
                    className="w-full h-9 bg-slate-950 border border-slate-700/80 rounded-sm px-3 text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">Thickness / Weight</label>
                  <input
                    type="text"
                    value={editFormData.thickness}
                    onChange={(e) => setEditFormData({ ...editFormData, thickness: e.target.value })}
                    placeholder="e.g. 13oz Frontlit"
                    className="w-full h-9 bg-slate-950 border border-slate-700/80 rounded-sm px-3 text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">Brand / Source</label>
                  <input
                    type="text"
                    value={editFormData.brand}
                    onChange={(e) => setEditFormData({ ...editFormData, brand: e.target.value })}
                    placeholder="e.g. Avery Dennison"
                    className="w-full h-9 bg-slate-950 border border-slate-700/80 rounded-sm px-3 text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">Warehouse Location</label>
                  <input
                    type="text"
                    value={editFormData.location}
                    onChange={(e) => setEditFormData({ ...editFormData, location: e.target.value })}
                    className="w-full h-9 bg-slate-950 border border-slate-700/80 rounded-sm px-3 text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">Unit Price (PHP)</label>
                  <input
                    type="number"
                    value={editFormData.dailyPrice}
                    onChange={(e) => setEditFormData({ ...editFormData, dailyPrice: Number(e.target.value) })}
                    className="w-full h-9 bg-slate-950 border border-slate-700/80 rounded-sm px-3 font-mono tabular-nums text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">Current Stock Available</label>
                  <input
                    type="number"
                    min="0"
                    value={editFormData.stock}
                    onChange={(e) => setEditFormData({ ...editFormData, stock: Math.max(0, Number(e.target.value) || 0) })}
                    className="w-full h-9 bg-slate-950 border border-slate-700/80 rounded-sm px-3 font-mono tabular-nums text-white focus:outline-none focus:border-amber-500"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-amber-400 mb-1">Low Stock Threshold (&le;)</label>
                  <input
                    type="number"
                    min="0"
                    value={editFormData.lowStockThreshold}
                    onChange={(e) =>
                      setEditFormData({
                        ...editFormData,
                        lowStockThreshold: Math.max(0, parseInt(e.target.value) || 0),
                      })
                    }
                    className="w-full h-9 bg-slate-950 border border-amber-500/40 rounded-sm px-3 font-mono tabular-nums text-white focus:outline-none focus:border-amber-400"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-rose-400 mb-1">Critical Threshold (&le;)</label>
                  <input
                    type="number"
                    min="0"
                    max={editFormData.lowStockThreshold}
                    value={editFormData.criticalStockThreshold}
                    onChange={(e) =>
                      setEditFormData({
                        ...editFormData,
                        criticalStockThreshold: Math.min(
                          editFormData.lowStockThreshold,
                          Math.max(0, parseInt(e.target.value) || 0)
                        ),
                      })
                    }
                    className="w-full h-9 bg-slate-950 border border-rose-500/40 rounded-sm px-3 font-mono tabular-nums text-white focus:outline-none focus:border-rose-400"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">Catalog Description</label>
                  <textarea
                    rows={3}
                    value={editFormData.description}
                    onChange={(e) => setEditFormData({ ...editFormData, description: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-700/80 rounded-sm p-3 text-white focus:outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end space-x-2 pt-3 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setEditingItem(null)}
                  className="h-8 px-3 rounded-sm border border-slate-700/80 bg-slate-800 text-slate-300 text-[11px] font-semibold uppercase tracking-[0.05em] hover:bg-slate-700 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isUpdating}
                  className="h-8 px-4 rounded-sm bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-bold uppercase tracking-[0.05em] transition-colors flex items-center space-x-1.5"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>{isUpdating ? "Updating Master DB..." : "Save Catalog Changes"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
