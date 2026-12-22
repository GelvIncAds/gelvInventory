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
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* Filter and Control Toolbar with Integrated Search */}
      <div className="bg-slate-900 rounded-sm border border-slate-800 p-4 space-y-3">
        {/* Search Bar on the Filter */}
        <div className="relative flex items-center">
          <Search className="w-4 h-4 text-sky-400 absolute left-3 pointer-events-none" />
          <input
            type="text"
            id="catalog-search-input"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search inventory by material, SKU, dimensions, category, or specs..."
            className="w-full pl-9 pr-24 py-2 bg-slate-950 text-slate-100 placeholder-slate-500 text-xs sm:text-sm rounded-sm border border-slate-700/90 focus:border-sky-500 focus:ring-1 focus:ring-sky-500/30 outline-none transition-colors"
          />
          <div className="absolute right-2 flex items-center gap-1.5">
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery("")}
                className="text-[11px] uppercase tracking-wider text-slate-300 hover:text-white px-2 py-0.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 font-medium transition-colors cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
        </div>

        {/* Category Filter Tabs */}
        <div>
          <div className="flex items-center justify-between mb-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-400 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-sky-400" />
              <span>Category</span>
            </label>
            <span className="text-[11px] uppercase tracking-wider font-medium text-slate-400 tabular-nums">
              {sortedItems.length} {sortedItems.length === 1 ? "item" : "items"}
            </span>
          </div>

          <div className="flex items-center gap-1 overflow-x-auto pb-0.5">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`whitespace-nowrap shrink-0 px-2.5 py-1 rounded-sm text-xs font-medium border transition-colors cursor-pointer ${
                  selectedCategory === cat
                    ? "bg-slate-800 text-sky-300 border-sky-500/60"
                    : "bg-slate-950/60 text-slate-400 border-slate-800 hover:text-slate-100 hover:border-slate-700"
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {/* In-Stock, Sort, and Sync controls */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-slate-800 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-2 bg-slate-950 border border-slate-800 rounded-sm px-2.5 py-1 cursor-pointer hover:border-slate-700 transition-colors">
              <input
                type="checkbox"
                checked={inStockOnly}
                onChange={(e) => setInStockOnly(e.target.checked)}
                className="w-3.5 h-3.5 accent-sky-500 rounded-sm"
              />
              <span className="font-medium text-slate-300 text-[11px] uppercase tracking-wider">In-Stock Only</span>
            </label>

            <div className="flex items-center gap-1.5 bg-slate-950 border border-slate-800 rounded-sm px-2.5 py-1">
              <ArrowUpDown className="w-3 h-3 text-slate-500" />
              <span className="text-slate-500 text-[11px] uppercase tracking-wider">Sort:</span>
              <select
                value={sortBy}
                onChange={(e: any) => setSortBy(e.target.value)}
                className="bg-transparent font-medium text-slate-200 text-xs outline-none cursor-pointer"
              >
                <option value="relevance" className="bg-slate-900">Default Order</option>
                <option value="stock-desc" className="bg-slate-900">Stock Available</option>
                <option value="title-asc" className="bg-slate-900">Alphabetical (A-Z)</option>
              </select>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAutoRefresh(!autoRefresh)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-sm border text-[11px] uppercase tracking-wider font-medium transition-colors cursor-pointer ${
                autoRefresh
                  ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/40"
                  : "bg-slate-950 text-slate-400 border-slate-800 hover:text-slate-200"
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${autoRefresh ? "bg-emerald-400 animate-pulse" : "bg-slate-500"}`}></span>
              <span>{autoRefresh ? "Live Sync" : "Sync Off"}</span>
            </button>

            <button
              type="button"
              onClick={onRefresh}
              disabled={isLoading}
              className="p-1.5 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white transition-colors cursor-pointer"
              title="Manual Sync Database"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin text-sky-400" : ""}`} />
            </button>
          </div>
        </div>
      </div>

      {/* Inventory Table */}
      {isLoading && items.length === 0 ? (
        <div className="py-16 text-center space-y-2.5 bg-slate-900 border border-slate-800 rounded-sm">
          <RefreshCw className="w-6 h-6 text-sky-400 animate-spin mx-auto" />
          <p className="text-xs uppercase tracking-wider font-medium text-slate-400">Querying live inventory...</p>
        </div>
      ) : sortedItems.length === 0 ? (
        <div className="bg-slate-900 rounded-sm border border-slate-800 p-10 text-center space-y-3">
          <div className="w-10 h-10 bg-slate-800 border border-slate-700 rounded-sm flex items-center justify-center mx-auto text-slate-400">
            <Filter className="w-5 h-5" />
          </div>
          <h3 className="text-sm font-semibold text-slate-100">No matching inventory items found</h3>
          <p className="text-xs text-slate-400 max-w-md mx-auto">
            Try loosening your search terms or unchecking In-Stock Only.
          </p>
          <button
            type="button"
            onClick={() => {
              setSearchQuery("");
              setSelectedCategory("All");
              setSelectedCity("All");
              setInStockOnly(false);
            }}
            className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-500 text-white font-semibold text-xs uppercase tracking-wider rounded-sm border border-sky-500/70 transition-colors cursor-pointer"
          >
            Reset Filters
          </button>
        </div>
      ) : (
        <div className="bg-slate-900 rounded-sm border border-slate-800 overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-800 bg-slate-950/80 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">
                  <th className="py-2.5 px-3.5">Brand</th>
                  <th className="py-2.5 px-3.5">Material &amp; SKU</th>
                  <th className="py-2.5 px-3.5">Category</th>
                  <th className="py-2.5 px-3.5">Stock &amp; Condition</th>
                  <th className="py-2.5 px-3.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80">
                {sortedItems.map((item) => {
                  const cond = getItemStockCondition(item);
                  const isSoldOut = item.stock === 0;
                  const isCritical = cond.isCritical && !isSoldOut;
                  const isNeedsOrdering = cond.needsOrdering && !cond.isCritical;

                  return (
                    <tr
                      key={item.id}
                      onClick={() => onSelectItem(item)}
                      className={`group cursor-pointer transition-colors hover:bg-slate-800/70 ${
                        isSoldOut || isCritical
                          ? "bg-rose-500/[0.04]"
                          : isNeedsOrdering
                          ? "bg-amber-500/[0.04]"
                          : ""
                      }`}
                    >
                      {/* Brand Name */}
                      <td className="py-2.5 px-3.5 align-middle whitespace-nowrap">
                        {item.brand ? (
                          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-200">
                            {item.brand}
                          </span>
                        ) : (
                          <span className="text-xs text-slate-600">&mdash;</span>
                        )}
                      </td>

                      {/* Material Title, SKU & Short Description */}
                      <td className="py-2.5 px-3.5 align-middle min-w-[240px]">
                        <div className="space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-xs sm:text-sm font-semibold text-slate-100 group-hover:text-sky-300 transition-colors">
                              {item.title}
                            </span>
                            {item.sku && (
                              <span className="text-amber-400 text-[10px] font-mono font-semibold inline-flex items-center gap-1">
                                <Barcode className="w-3 h-3 text-amber-500/80" />
                                <span>{item.sku}</span>
                              </span>
                            )}
                          </div>
                          {item.description && (
                            <p className="text-[11px] text-slate-400 line-clamp-1 max-w-md">
                              {item.description}
                            </p>
                          )}
                        </div>
                      </td>

                      {/* Category */}
                      <td className="py-2.5 px-3.5 align-middle whitespace-nowrap">
                        <span className="text-[11px] font-medium uppercase tracking-wider text-slate-300">
                          {item.category}
                        </span>
                      </td>

                      {/* Stock & Threshold Status */}
                      <td className="py-2.5 px-3.5 align-middle whitespace-nowrap">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2">
                            <span
                              className={`text-sm font-bold font-mono tabular-nums ${
                                isSoldOut || isCritical
                                  ? "text-rose-400"
                                  : isNeedsOrdering
                                  ? "text-amber-400"
                                  : "text-emerald-400"
                              }`}
                            >
                              {item.stock}
                            </span>
                            <span className="text-slate-600">&middot;</span>
                            {isSoldOut ? (
                              <span className="inline-flex items-center gap-1 text-rose-400 text-[10px] uppercase tracking-wider font-semibold">
                                <XCircle className="w-3 h-3" />
                                <span>Sold Out</span>
                              </span>
                            ) : isCritical ? (
                              <span className="inline-flex items-center gap-1 text-rose-400 text-[10px] uppercase tracking-wider font-semibold">
                                <AlertTriangle className="w-3 h-3" />
                                <span>Critical</span>
                              </span>
                            ) : isNeedsOrdering ? (
                              <span className="inline-flex items-center gap-1 text-amber-400 text-[10px] uppercase tracking-wider font-semibold">
                                <AlertTriangle className="w-3 h-3" />
                                <span>Needs Ordering</span>
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-emerald-400 text-[10px] uppercase tracking-wider font-semibold">
                                <CheckCircle2 className="w-3 h-3" />
                                <span>Available</span>
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-500 font-mono tabular-nums">
                            Min &gt; {cond.lowThreshold}
                          </div>
                        </div>
                      </td>

                      {/* Actions & Admin Quick Adjust */}
                      <td
                        className="py-2.5 px-3.5 align-middle text-right whitespace-nowrap"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <div className="inline-flex items-center justify-end gap-1">
                          {isAdmin && (
                            <>
                              <button
                                type="button"
                                onClick={() => onQuickStockChange(item.id, Math.max(0, item.stock - 1))}
                                disabled={item.stock === 0}
                                title="Decrease stock by 1"
                                className="p-1.5 bg-slate-950 border border-amber-500/40 rounded-sm text-amber-400 hover:bg-amber-500/15 transition-colors disabled:opacity-40 inline-flex items-center cursor-pointer"
                              >
                                <Minus className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => onQuickStockChange(item.id, item.stock + 1)}
                                title="Increase stock by 1"
                                className="p-1.5 bg-amber-500 text-slate-950 rounded-sm font-bold hover:bg-amber-400 transition-colors inline-flex items-center cursor-pointer"
                              >
                                <Plus className="w-3 h-3" />
                              </button>
                            </>
                          )}
                          <button
                            type="button"
                            onClick={() => onSelectItem(item)}
                            className="py-1 px-2.5 bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700 font-medium text-[11px] uppercase tracking-wider rounded-sm transition-colors inline-flex items-center gap-1 cursor-pointer"
                          >
                            <Eye className="w-3 h-3 text-sky-400" />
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
