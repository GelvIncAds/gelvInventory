import React, { useEffect, useMemo, useRef, useState } from "react";
import { Package, Search, X, ArrowRight } from "lucide-react";
import type { AdItem } from "../types";
import { useAuth } from "../context/AuthContext";
import { getItemStockCondition } from "../utils/stockThresholds";
import { LANDING_BACKGROUND_URL, SITE_LOGO_ALT, SITE_LOGO_URL } from "../config/branding";
import {
  BLUR_PRESETS,
  DEFAULT_BLUR_LEVEL,
  LANDING_BG_UPDATED_EVENT,
  clearLegacySharedBackgroundKeys,
  fetchPrivateLandingPref,
  getLandingUserScopeKey,
  persistScopedLandingPref,
  readScopedBlurLevel,
  readScopedCustomBg,
} from "../utils/landingBackground";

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
  const { user, firebaseUser } = useAuth();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  // Strict per-user scope key so no user ever sees another user's background on shared devices
  const userScopeKey = useMemo(
    () => getLandingUserScopeKey(firebaseUser?.uid, user?.id, user?.email),
    [firebaseUser?.uid, user?.id, user?.email]
  );

  const [customBgUrl, setCustomBgUrl] = useState<string | null>(() => readScopedCustomBg(null));
  const [blurLevel, setBlurLevel] = useState<number>(() => readScopedBlurLevel(null));

  const activeBgUrl = customBgUrl || LANDING_BACKGROUND_URL;
  const activeBlur = BLUR_PRESETS[blurLevel] || BLUR_PRESETS[DEFAULT_BLUR_LEVEL];

  // Purge legacy un-scoped shared keys so previous uploads never leak across accounts
  useEffect(() => {
    clearLegacySharedBackgroundKeys();
  }, []);

  // Re-load strictly this user's private background whenever the signed-in account changes
  useEffect(() => {
    let cancelled = false;

    if (!userScopeKey) {
      setCustomBgUrl(null);
      setBlurLevel(DEFAULT_BLUR_LEVEL);
      return;
    }

    // Immediate local restore scoped strictly to this user
    setCustomBgUrl(readScopedCustomBg(userScopeKey));
    setBlurLevel(readScopedBlurLevel(userScopeKey));

    // If signed in with Firebase Auth, hydrate from owner-only private Firestore preference doc
    const uid = firebaseUser?.uid;
    if (!uid) return;

    fetchPrivateLandingPref(uid).then((remote) => {
      if (cancelled || !remote) return;
      setCustomBgUrl(remote.customBgUrl);
      setBlurLevel(remote.blurLevel);
      persistScopedLandingPref(userScopeKey, remote.blurLevel, remote.customBgUrl);
    });

    return () => {
      cancelled = true;
    };
  }, [userScopeKey, firebaseUser?.uid]);

  // Reflect changes made on the Profile page immediately
  useEffect(() => {
    const handleBackgroundUpdated = () => {
      if (!userScopeKey) {
        setCustomBgUrl(null);
        setBlurLevel(DEFAULT_BLUR_LEVEL);
        return;
      }
      setCustomBgUrl(readScopedCustomBg(userScopeKey));
      setBlurLevel(readScopedBlurLevel(userScopeKey));
    };
    window.addEventListener(LANDING_BG_UPDATED_EVENT, handleBackgroundUpdated);
    return () => window.removeEventListener(LANDING_BG_UPDATED_EVENT, handleBackgroundUpdated);
  }, [userScopeKey]);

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

  return (
    <div className="relative flex-1 w-full bg-slate-950 text-slate-100 flex items-center justify-center px-4 sm:px-6 py-10 overflow-x-hidden">
      {/* Full-bleed landing page photo */}
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden"
        aria-hidden="true"
      >
        <img
          src={activeBgUrl}
          alt=""
          className={`w-full h-full object-cover object-center transition-all duration-200 ${activeBlur.imgClass}`}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-slate-950/75 via-slate-950/42 to-slate-950/58" />
      </div>

      {/* Centered live search box */}
      <div className="relative z-10 w-full max-w-2xl -mt-10 sm:-mt-14">
        <div className="flex items-center justify-center gap-3 mb-5">
          <div className="h-16 flex items-center justify-center shrink-0">
            <img
              src={SITE_LOGO_URL}
              alt={SITE_LOGO_ALT}
              referrerPolicy="no-referrer"
              className="h-16 w-auto object-contain"
            />
          </div>
          <div className="leading-tight">
            <div className="text-lg sm:text-xl font-bold uppercase tracking-[0.08em] text-slate-100">
              GELV INC <span className="text-sky-400">Advertising</span>
            </div>
            <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-slate-300">
              Live Inventory Search
            </div>
          </div>
        </div>
        <div
          className={`flex items-center h-12 sm:h-13 px-3.5 sm:px-4 rounded-sm bg-slate-900/95 backdrop-blur-sm shadow-2xl shadow-black/25 border transition-colors duration-150 ${
            hasQuery
              ? "border-sky-500/70 ring-1 ring-sky-500/25"
              : "border-slate-700/90 hover:border-slate-600 focus-within:border-sky-500/70 focus-within:ring-1 focus-within:ring-sky-500/25"
          }`}
        >
          <Search
            className="w-4 h-4 text-sky-400 shrink-0 mr-3"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Search inventory by title, SKU, brand, category, or branch..."
            aria-label="Search live inventory"
            aria-autocomplete="list"
            aria-expanded={hasQuery}
            aria-controls="landing-live-search-results"
            className="flex-1 min-w-0 bg-transparent text-sm sm:text-base text-slate-100 placeholder:text-slate-500 focus:outline-none"
          />
          {hasQuery && (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
              className="ml-2 p-1.5 -mr-1 rounded-sm text-slate-400 hover:text-white hover:bg-slate-800 transition-colors focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-sky-500 shrink-0 cursor-pointer"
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
            className="absolute left-0 right-0 top-full mt-1.5 z-30 rounded-sm bg-slate-900 border border-slate-700/90 shadow-2xl shadow-black/60 overflow-hidden"
          >
            {visibleMatches.length === 0 ? (
              <div className="px-4 py-6 text-center">
                <p className="text-xs sm:text-sm text-slate-300">
                  No inventory matches found for{" "}
                  <span className="font-semibold text-white">
                    &ldquo;{trimmedQuery}&rdquo;
                  </span>
                </p>
                <p className="mt-1 text-[11px] text-slate-500">
                  Try searching by SKU, material title, brand, category, or branch location.
                </p>
              </div>
            ) : (
              <>
                <ul className="max-h-[min(52vh,420px)] overflow-y-auto divide-y divide-slate-800">
                  {visibleMatches.map((item, idx) => {
                    const condition = getItemStockCondition(item);
                    const isHighlighted = idx === activeIndex;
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
                          className={`w-full px-3.5 sm:px-4 py-2.5 flex items-center gap-3 text-left transition-colors duration-100 focus-visible:outline-none cursor-pointer ${
                            isHighlighted
                              ? "bg-slate-800"
                              : "hover:bg-slate-800/70"
                          }`}
                        >
                          <div className="w-9 h-9 rounded-sm bg-slate-800 border border-slate-700/80 overflow-hidden shrink-0 flex items-center justify-center">
                            <Package className="w-4 h-4 text-slate-500" aria-hidden="true" />
                          </div>

                          <div className="min-w-0 flex-1">
                            <p className="text-xs sm:text-sm font-semibold text-slate-100 truncate">
                              {item.title}
                            </p>
                            <p className="mt-0.5 text-[11px] text-slate-400 truncate">
                              {metaParts.join(" · ")}
                            </p>
                          </div>

                          <div className="shrink-0 text-right pl-2">
                            <p className="text-xs sm:text-sm font-semibold text-slate-100 font-mono tabular-nums whitespace-nowrap">
                              {item.stock}{" "}
                              <span className="text-[11px] font-sans font-normal text-slate-400">
                                {item.unit || "units"}
                              </span>
                            </p>
                            <p
                              className={`text-[11px] uppercase tracking-wider font-medium whitespace-nowrap ${getStockStatusColor(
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

                <div className="px-3.5 sm:px-4 py-2 border-t border-slate-800 flex items-center justify-between gap-4 bg-slate-950/60">
                  <span className="text-[11px] uppercase tracking-wider text-slate-400 tabular-nums">
                    {matches.length} {matches.length === 1 ? "result" : "results"}
                  </span>
                  <button
                    type="button"
                    onClick={() => onOpenCatalog(trimmedQuery)}
                    className="inline-flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-semibold text-sky-400 hover:text-sky-300 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:underline cursor-pointer"
                  >
                    <span>View in catalog</span>
                    <ArrowRight className="w-3 h-3" aria-hidden="true" />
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
