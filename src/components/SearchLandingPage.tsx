import React, { useEffect, useMemo, useRef, useState } from "react";
import { Package, Search, X, ArrowRight } from "lucide-react";
import type { AdItem } from "../types";
import { getItemStockCondition } from "../utils/stockThresholds";

interface SearchLandingPageProps {
  items: AdItem[];
  onSelectItem: (item: AdItem) => void;
  onOpenCatalog: (query?: string) => void;
}

const MAX_VISIBLE_RESULTS = 8;

function scoreMatch(item: AdItem, rawQuery: string, tokens: string[]): number {
  const title = (item.title || "").toLowerCase();
  const sku = (item.sku || "").toLowerCase();
  const brand = (item.brand || "").toLowerCase();
  const category = (item.category || "").toLowerCase();
  const location = `${item.location || ""} ${item.city || ""}`.toLowerCase();
  const specs = `${item.dimensions || ""} ${item.thickness || ""} ${item.description || ""}`.toLowerCase();
  const haystack = `${title} ${sku} ${brand} ${category} ${location} ${specs}`;

  for (const token of tokens) {
    if (!haystack.includes(token)) {
      return -1;
    }
  }

  let score = 0;
  if (sku === rawQuery) score += 100;
  else if (sku.startsWith(rawQuery)) score += 60;
  else if (sku.includes(rawQuery)) score += 35;

  if (title === rawQuery) score += 90;
  else if (title.startsWith(rawQuery)) score += 50;
  else if (title.includes(rawQuery)) score += 30;

  if (brand.includes(rawQuery) || category.includes(rawQuery)) score += 15;
  return score;
}

function getStockStatusColor(level: ReturnType<typeof getItemStockCondition>["level"]): string {
  switch (level) {
    case "sold-out":
    case "critical":
      return "text-rose-400";
    case "needs-ordering":
      return "text-amber-400";
    default:
      return "text-emerald-400";
  }
}

export const SearchLandingPage: React.FC<SearchLandingPageProps> = ({
  items,
  onSelectItem,
  onOpenCatalog,
}) => {
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const inputRef = useRef<HTMLInputElement>(null);

  const trimmedQuery = query.trim();
  const hasQuery = trimmedQuery.length > 0;

  const matches = useMemo(() => {
    if (!hasQuery) return [];
    const normalized = trimmedQuery.toLowerCase();
    const tokens = normalized.split(/\s+/).filter(Boolean);

    const scored: Array<{ item: AdItem; score: number }> = [];
    for (const item of items) {
      const score = scoreMatch(item, normalized, tokens);
      if (score >= 0) {
        scored.push({ item, score });
      }
    }

    scored.sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      return a.item.title.localeCompare(b.item.title);
    });

    return scored.map((entry) => entry.item);
  }, [items, trimmedQuery, hasQuery]);

  const visibleMatches = useMemo(
    () => matches.slice(0, MAX_VISIBLE_RESULTS),
    [matches]
  );

  useEffect(() => {
    setActiveIndex(-1);
  }, [trimmedQuery]);

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      if (hasQuery) {
        setQuery("");
        setActiveIndex(-1);
      }
      return;
    }

    if (!hasQuery) return;

    if (e.key === "ArrowDown") {
      e.preventDefault();
      if (visibleMatches.length === 0) return;
      setActiveIndex((prev) => (prev + 1) % visibleMatches.length);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (visibleMatches.length === 0) return;
      setActiveIndex((prev) =>
        prev <= 0 ? visibleMatches.length - 1 : prev - 1
      );
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (activeIndex >= 0 && visibleMatches[activeIndex]) {
        onSelectItem(visibleMatches[activeIndex]);
      } else if (matches.length === 1) {
        onSelectItem(matches[0]);
      } else {
        onOpenCatalog(trimmedQuery);
      }
    }
  };

  const handleImageError = (id: string) => {
    setFailedImages((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  };

  return (
    <div className="relative flex-1 w-full bg-slate-950 text-slate-100 flex items-center justify-center px-4 sm:px-6 py-12 overflow-x-hidden">
      {/* Centered live search box */}
      <div className="relative w-full max-w-2xl -mt-10 sm:-mt-16">
        <div
          className={`flex items-center h-14 sm:h-16 px-4 sm:px-5 rounded-2xl bg-slate-900 border transition-all duration-150 ${
            hasQuery
              ? "border-blue-500/70 ring-2 ring-blue-500/20"
              : "border-slate-800 hover:border-slate-700 focus-within:border-blue-500/70 focus-within:ring-2 focus-within:ring-blue-500/20"
          }`}
        >
          <Search
            className="w-5 h-5 text-slate-400 shrink-0 mr-3.5"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search inventory..."
            aria-label="Search live inventory"
            aria-autocomplete="list"
            aria-expanded={hasQuery}
            aria-controls="landing-live-search-results"
            className="flex-1 min-w-0 bg-transparent text-base sm:text-lg text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          {hasQuery && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="ml-2 p-2 -mr-1.5 rounded-xl text-slate-400 hover:text-white hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Live results dropdown anchored beneath the centered search box */}
        {hasQuery && (
          <div
            id="landing-live-search-results"
            role="listbox"
            aria-label="Inventory search results"
            className="absolute left-0 right-0 top-full mt-2.5 z-30 rounded-2xl bg-slate-900 border border-slate-800 shadow-2xl shadow-black/50 overflow-hidden"
          >
            {visibleMatches.length === 0 ? (
              <div className="px-5 py-8 text-center">
                <p className="text-sm text-slate-300">
                  No inventory matches found for{" "}
                  <span className="font-semibold text-white">
                    &ldquo;{trimmedQuery}&rdquo;
                  </span>
                </p>
                <p className="mt-1 text-xs text-slate-500">
                  Try searching by SKU, material title, brand, category, or branch location.
                </p>
              </div>
            ) : (
              <>
                <ul className="max-h-[min(52vh,440px)] overflow-y-auto divide-y divide-slate-800/80">
                  {visibleMatches.map((item, idx) => {
                    const condition = getItemStockCondition(item);
                    const isHighlighted = idx === activeIndex;
                    const showFallback = !item.imageUrl || failedImages[item.id];
                    const metaParts = [
                      item.sku,
                      item.category,
                      item.brand,
                      item.location || item.city,
                      item.dimensions,
                    ].filter(Boolean);

                    return (
                      <li key={item.id} role="option" aria-selected={isHighlighted}>
                        <button
                          type="button"
                          onMouseEnter={() => setActiveIndex(idx)}
                          onClick={() => onSelectItem(item)}
                          className={`w-full px-4 sm:px-5 py-3.5 flex items-center gap-3.5 text-left transition-colors duration-100 focus-visible:outline-none ${
                            isHighlighted
                              ? "bg-slate-800"
                              : "hover:bg-slate-800/70"
                          }`}
                        >
                          <div className="w-11 h-11 rounded-lg bg-slate-800 overflow-hidden shrink-0 flex items-center justify-center">
                            {showFallback ? (
                              <Package className="w-5 h-5 text-slate-500" aria-hidden="true" />
                            ) : (
                              <img
                                src={item.imageUrl}
                                alt={item.title}
                                referrerPolicy="no-referrer"
                                onError={() => handleImageError(item.id)}
                                className="w-full h-full object-cover"
                              />
                            )}
                          </div>

                          <div className="min-w-0 flex-1">
                            <p className="text-sm font-semibold text-white truncate">
                              {item.title}
                            </p>
                            <p className="mt-0.5 text-xs text-slate-400 truncate">
                              {metaParts.join(" · ")}
                            </p>
                          </div>

                          <div className="shrink-0 text-right pl-2">
                            <p className="text-sm font-semibold text-slate-100 tabular-nums whitespace-nowrap">
                              {item.stock}{" "}
                              <span className="text-xs font-normal text-slate-400">
                                {item.unit || "units"}
                              </span>
                            </p>
                            <p
                              className={`text-xs font-medium whitespace-nowrap ${getStockStatusColor(
                                condition.level
                              )}`}
                            >
                              {condition.label}
                            </p>
                          </div>
                        </button>
                      </li>
                    );
                  })}
                </ul>

                <div className="px-4 sm:px-5 py-2.5 border-t border-slate-800 flex items-center justify-between gap-4 bg-slate-900">
                  <span className="text-xs text-slate-400 tabular-nums">
                    {matches.length} {matches.length === 1 ? "result" : "results"}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenCatalog(trimmedQuery)}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-400 hover:text-blue-300 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:underline"
                  >
                    <span>View in catalog</span>
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </button>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
