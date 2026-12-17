import React, { useState } from "react";
import { AdItem, AdCategory } from "../types";
import { useAuth } from "../context/AuthContext";
import { getItemStockCondition } from "../utils/stockThresholds";
import {
  Search,
  Filter,
  RefreshCw,
  Eye,
  Sliders,
  Sparkles,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Plus,
  Minus,
  Layers,
  ArrowUpDown,
  Ruler,
  Barcode,
} from "lucide-react";

interface CatalogViewProps {
  items: AdItem[];
  isLoading: boolean;
  searchQuery: string;
  setSearchQuery: (q: string) => void;
  selectedCategory: string;
  setSelectedCategory: (cat: string) => void;
  selectedCity: string;
  setSelectedCity: (city: string) => void;
  inStockOnly: boolean;
  setInStockOnly: (val: boolean) => void;
  onSelectItem: (item: AdItem) => void;
  onQuickStockChange: (itemId: string, newStock: number) => void;
  onRefresh: () => void;
  autoRefresh: boolean;
  setAutoRefresh: (val: boolean) => void;
}

const CATEGORIES: (AdCategory | "All")[] = [
  "All",
  "Tarpaulin",
  "Panaflex",
  "Stickers",
  "Photopapers",
  "Paperstocks",
  "Inks",
  "Films",
  "Tape",
  "Miscellaneous",
];

export const CatalogView: React.FC<CatalogViewProps> = ({
  items,
  isLoading,
  searchQuery,
  setSearchQuery,
  selectedCategory,
  setSelectedCategory,
  selectedCity,
  setSelectedCity,
  inStockOnly,
  setInStockOnly,
  onSelectItem,
  onQuickStockChange,
  onRefresh,
  autoRefresh,
  setAutoRefresh,
}) => {
  const { user, isAdmin, setShowAuthModal } = useAuth();
  const [sortBy, setSortBy] = useState<"relevance" | "stock-desc" | "title-asc">("relevance");

  // Sorted list
  const sortedItems = [...items].sort((a, b) => {
    if (sortBy === "stock-desc") return b.stock - a.stock;
    if (sortBy === "title-asc") return a.title.localeCompare(b.title);
    return 0;
  });

  const totalStock = items.reduce((sum, item) => sum + item.stock, 0);
  const lowStockCount = items.filter((i) => getItemStockCondition(i).needsOrdering && i.stock > 0).length;

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Filter and Control Toolbar with Integrated Search */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-5 sm:p-6 shadow-sm space-y-4">
        {/* Search Bar on the Filter */}
        <div className="relative flex items-center">
          <Search className="w-5 h-5 text-slate-400 absolute left-4 pointer-events-none" />
          <input
            type="text"
            id="catalog-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search inventory by material, dimensions, category, or specifications..."
            className="w-full pl-12 pr-28 py-3.5 bg-slate-50 text-slate-900 placeholder-slate-400 text-sm sm:text-base rounded-2xl border border-slate-200 focus:bg-white focus:ring-2 focus:ring-blue-500 focus:border-blue-500 outline-none transition-all"
          />
          <div className="absolute right-3 flex items-center space-x-1.5">
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="text-xs text-slate-500 hover:text-slate-800 px-2.5 py-1 rounded-lg bg-slate-200/70 hover:bg-slate-200 font-medium transition-colors"
              >
                Clear
              </button>
            )}
            <span className="hidden sm:inline-block text-[11px] font-semibold text-slate-400 bg-slate-100 px-2.5 py-1 rounded-lg border border-slate-200/60 font-mono">
              Live Search
            </span>
          </div>
        </div>

        {/* Category Pills */}
        <div>
          <div className="flex items-center justify-between mb-2">
            <label className="text-xs font-bold uppercase tracking-wider text-slate-500 flex items-center space-x-1.5">
              <Layers className="w-3.5 h-3.5 text-blue-600" />
              <span>Media Category Filter</span>
            </label>
            <span className="text-xs font-semibold text-slate-500">{sortedItems.length} items found</span>
          </div>

          <div className="flex items-center space-x-2 overflow-x-auto pb-1 scrollbar-none">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`whitespace-nowrap px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all ${
                  selectedCategory === cat
                    ? "bg-blue-600 text-white shadow-sm shadow-blue-500/30"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* In-Stock, Sort, and Sync controls */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-100 text-xs">
          
          <div className="flex flex-wrap items-center gap-3">
            {/* In-Stock Only Toggle */}
            <label className="flex items-center space-x-2 bg-slate-50 border border-slate-200 rounded-xl px-3 py-1.5 cursor-pointer hover:bg-slate-100 transition-colors">
              <input
                type="checkbox"
                checked={inStockOnly}
                onChange={(e) => setInStockOnly(e.target.checked)}
                className="w-3.5 h-3.5 text-blue-600 rounded border-slate-300 focus:ring-blue-500"
              />
              <span className="font-semibold text-slate-700">In-Stock Only</span>
            </label>

            {/* Sort By Dropdown */}
            <div className="flex items-center space-x-1.5 bg-slate-50 border border-slate-200 rounded-xl px-2.5 py-1.5">
              <ArrowUpDown className="w-3.5 h-3.5 text-slate-500" />
              <span className="text-slate-500 font-medium">Sort:</span>
              <select
                value={sortBy}
                onChange={(e: any) => setSortBy(e.target.value)}
                className="bg-transparent font-semibold text-slate-800 outline-none cursor-pointer"
              >
                <option value="relevance">Default Order</option>
                <option value="stock-desc">Stock Available</option>
                <option value="title-asc">Alphabetical (A-Z)</option>
              </select>
            </div>
          </div>

          {/* Sync Controls */}
          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={() => setAutoRefresh(!autoRefresh)}
              className={`flex items-center space-x-1 px-2.5 py-1.5 rounded-xl border transition-all ${
                autoRefresh
                  ? "bg-emerald-50 text-emerald-700 border-emerald-200"
                  : "bg-slate-50 text-slate-600 border-slate-200 hover:bg-slate-100"
              }`}
            >
              <span className={`w-2 h-2 rounded-full ${autoRefresh ? "bg-emerald-500 animate-pulse" : "bg-slate-400"}`}></span>
              <span className="font-semibold">{autoRefresh ? "Auto Sync On (5s)" : "Auto Sync Off"}</span>
            </button>

            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-colors"
              title="Manual Sync Database"
            >
              <RefreshCw className={`w-4 h-4 ${isLoading ? "animate-spin text-blue-600" : ""}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Inventory Item Grid */}
      {isLoading && items.length === 0 ? (
        <div className="py-20 text-center space-y-3">
          <RefreshCw className="w-8 h-8 text-blue-600 animate-spin mx-auto" />
          <p className="text-sm font-semibold text-slate-600">Querying live inventory database...</p>
        </div>
      ) : sortedItems.length === 0 ? (
        <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center space-y-4">
          <div className="w-16 h-16 bg-slate-100 rounded-full flex items-center justify-center mx-auto text-slate-400">
            <Filter className="w-8 h-8" />
          </div>
          <h3 className="text-lg font-bold text-slate-800">No matching inventory items found</h3>
          <p className="text-sm text-slate-500 max-w-md mx-auto">
            Try loosening your search terms or unchecking 'In-Stock Only'.
          </p>
          <button
            onClick={() => {
              setSearchQuery("");
              setSelectedCategory("All");
              setSelectedCity("All");
              setInStockOnly(false);
            }}
            className="px-4 py-2 bg-slate-900 text-white font-semibold text-xs rounded-xl hover:bg-slate-800 transition-colors"
          >
            Reset All Filters
          </button>
        </div>
      ) : (
        <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/90 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="py-3.5 px-4">Brand</th>
                  <th className="py-3.5 px-4">Material &amp; SKU</th>
                  <th className="py-3.5 px-4">Category</th>
                  <th className="py-3.5 px-4">Size &amp; Thickness</th>
                  <th className="py-3.5 px-4">Stock &amp; Condition</th>
                  <th className="py-3.5 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {sortedItems.map((item) => {
                  const cond = getItemStockCondition(item);
                  const isSoldOut = item.stock === 0;
                  const isCritical = cond.isCritical && !isSoldOut;
                  const isNeedsOrdering = cond.needsOrdering && !cond.isCritical;

                  return (
                    <tr
                      key={item.id}
                      onClick={() => onSelectItem(item)}
                      className={`group cursor-pointer transition-colors hover:bg-slate-50/90 ${
                        isSoldOut || isCritical
                          ? "bg-rose-50/30"
                          : isNeedsOrdering
                          ? "bg-amber-50/30"
                          : ""
                      }`}
                    >
                      {/* Brand Name */}
                      <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                        {item.brand ? (
                          <span className="inline-block bg-slate-100 text-slate-800 text-[11px] font-extrabold px-2.5 py-1 rounded-lg border border-slate-200">
                            {item.brand}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-400 font-medium">&mdash;</span>
                        )}
                      </td>

                      {/* Material Title, SKU & Short Description */}
                      <td className="py-3.5 px-4 align-middle min-w-[240px]">
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-bold text-slate-900 group-hover:text-blue-600 transition-colors">
                              {item.title}
                            </span>
                            {item.sku && (
                              <span className="bg-amber-100 text-amber-900 text-[10px] font-mono font-bold px-2 py-0.5 rounded-md border border-amber-200 inline-flex items-center space-x-1">
                                <Barcode className="w-3 h-3 text-amber-700" />
                                <span>{item.sku}</span>
                              </span>
                            )}
                          </div>
                          {item.description && (
                            <p className="text-[11px] text-slate-500 line-clamp-1 max-w-md">
                              {item.description}
                            </p>
                          )}
                        </div>
                      </td>

                      {/* Category */}
                      <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                        <span className="inline-block bg-slate-900 text-white text-[11px] font-semibold px-2.5 py-1 rounded-lg">
                          {item.category}
                        </span>
                      </td>

                      {/* Size & Thickness */}
                      <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                        {item.dimensions || item.thickness ? (
                          <div className="space-y-1">
                            {item.dimensions && (
                              <div className="inline-flex items-center space-x-1.5 text-blue-900 font-bold text-xs">
                                <Ruler className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                                <span>{item.dimensions}</span>
                              </div>
                            )}
                            {item.thickness && (
                              <div className="flex items-center space-x-1.5 text-indigo-800 font-semibold text-[11px]">
                                <Layers className="w-3.5 h-3.5 text-indigo-500 shrink-0" />
                                <span>{item.thickness}</span>
                              </div>
                            )}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400 font-medium">&mdash;</span>
                        )}
                      </td>

                      {/* Stock & Threshold Status */}
                      <td className="py-3.5 px-4 align-middle whitespace-nowrap">
                        <div className="space-y-1">
                          <div className="flex items-center space-x-2">
                            <span
                              className={`text-sm font-black font-mono ${
                                isSoldOut || isCritical
                                  ? "text-rose-600"
                                  : isNeedsOrdering
                                  ? "text-amber-600"
                                  : "text-emerald-700"
                              }`}
                            >
                              {item.stock} {item.unit || (item.stock === 1 ? "Unit" : "Units")}
                            </span>

                            {isSoldOut ? (
                              <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] font-bold border border-rose-200">
                                <XCircle className="w-3 h-3" />
                                <span>Sold Out</span>
                              </span>
                            ) : isCritical ? (
                              <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-rose-100 text-rose-900 text-[10px] font-extrabold border border-rose-200">
                                <AlertTriangle className="w-3 h-3 text-rose-600" />
                                <span>Critical</span>
                              </span>
                            ) : isNeedsOrdering ? (
                              <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[10px] font-extrabold border border-amber-200">
                                <AlertTriangle className="w-3 h-3 text-amber-600" />
                                <span>Needs Ordering</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-emerald-100 text-emerald-800 text-[10px] font-bold border border-emerald-200">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                <span>Available</span>
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            Min Threshold: &gt; {cond.lowThreshold}
                          </div>
                        </div>
                      </td>

                      {/* Actions & Admin Quick Adjust */}
                      <td
                        className="py-3.5 px-4 align-middle text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end space-x-1.5">
                          {isAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => onQuickStockChange(item.id, Math.max(0, item.stock - 1))}
                                disabled={item.stock === 0}
                                title="Decrease stock by 1"
                                className="px-2 py-1.5 bg-amber-50 border border-amber-300 rounded-lg text-amber-900 font-bold text-xs hover:bg-amber-100 transition-colors disabled:opacity-40 inline-flex items-center"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onQuickStockChange(item.id, item.stock + 1)}
                                title="Increase stock by 1"
                                className="px-2 py-1.5 bg-amber-500 text-slate-950 rounded-lg font-bold text-xs hover:bg-amber-400 transition-colors inline-flex items-center shadow-xs"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => onSelectItem(item)}
                            className="py-1.5 px-3 bg-slate-900 hover:bg-slate-800 text-white font-semibold text-xs rounded-xl transition-colors inline-flex items-center space-x-1.5 shadow-xs"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Specs</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

    </div>
  );
};
