import React, { useEffect, useMemo, useRef, useState } from "react";
import { Package, Search, X, ArrowRight, ImagePlus, SlidersHorizontal, RotateCcw, Lock } from "lucide-react";
import { deleteDoc, doc, getDoc, setDoc } from "firebase/firestore";
import type { AdItem } from "../types";
import { useAuth } from "../context/AuthContext";
import { db } from "../lib/firebase";
import { handleFirestoreError, OperationType } from "../utils/employeeStore";
import { getItemStockCondition } from "../utils/stockThresholds";
import { LANDING_BACKGROUND_URL, SITE_LOGO_ALT, SITE_LOGO_URL } from "../config/branding";

interface SearchLandingPageProps {
  items: AdItem[];
  onSelectItem: (item: AdItem) => void;
  onOpenCatalog: (query?: string) => void;
}

const MAX_VISIBLE_RESULTS = 8;
const LEGACY_BG_IMAGE_KEY = "gelv_landing_bg_image";
const LEGACY_BG_BLUR_KEY = "gelv_landing_bg_blur_level";
const BG_IMAGE_PREFIX = "gelv_landing_bg_image__";
const BG_BLUR_PREFIX = "gelv_landing_bg_blur_level__";
const DEFAULT_BLUR_LEVEL = 3; // Medium (12px)
const MAX_FIRESTORE_DATA_URL_LEN = 600000;

interface BlurPreset {
  level: number;
  label: string;
  pxLabel: string;
  imgClass: string;
}

const BLUR_PRESETS: BlurPreset[] = [
  { level: 0, label: "None", pxLabel: "0px", imgClass: "blur-none scale-100" },
  { level: 1, label: "Soft", pxLabel: "4px", imgClass: "blur-xs scale-[1.02]" },
  { level: 2, label: "Light", pxLabel: "8px", imgClass: "blur-sm scale-[1.04]" },
  { level: 3, label: "Medium", pxLabel: "12px", imgClass: "blur-md scale-[1.06]" },
  { level: 4, label: "Smooth", pxLabel: "16px", imgClass: "blur-lg scale-[1.08]" },
  { level: 5, label: "Heavy", pxLabel: "24px", imgClass: "blur-xl scale-[1.12]" },
];

function getScopedKeys(scopeKey: string) {
  return {
    imageKey: `${BG_IMAGE_PREFIX}${scopeKey}`,
    blurKey: `${BG_BLUR_PREFIX}${scopeKey}`,
  };
}

function readScopedBlurLevel(scopeKey: string | null): number {
  if (!scopeKey) return DEFAULT_BLUR_LEVEL;
  try {
    const raw = localStorage.getItem(getScopedKeys(scopeKey).blurKey);
    if (raw === null) return DEFAULT_BLUR_LEVEL;
    const parsed = Number(raw);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed < BLUR_PRESETS.length) {
      return parsed;
    }
  } catch {
    // ignore storage read issues
  }
  return DEFAULT_BLUR_LEVEL;
}

function readScopedCustomBg(scopeKey: string | null): string | null {
  if (!scopeKey) return null;
  try {
    const raw = localStorage.getItem(getScopedKeys(scopeKey).imageKey);
    if (raw && raw.startsWith("data:image/")) {
      return raw;
    }
  } catch {
    // ignore storage read issues
  }
  return null;
}

function clearLegacySharedBackgroundKeys(): void {
  try {
    localStorage.removeItem(LEGACY_BG_IMAGE_KEY);
    localStorage.removeItem(LEGACY_BG_BLUR_KEY);
  } catch {
    // ignore storage errors
  }
}

function compressLandingImage(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith("image/")) {
      reject(new Error("Please choose a valid image file (PNG, JPG, WebP, or GIF)."));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Could not read the selected image file."));
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      if (!dataUrl) {
        reject(new Error("Selected image file was empty."));
        return;
      }
      const img = new Image();
      img.onerror = () => reject(new Error("This image format could not be loaded."));
      img.onload = () => {
        const attempts = [
          { maxDim: 1600, quality: 0.8 },
          { maxDim: 1440, quality: 0.68 },
          { maxDim: 1280, quality: 0.56 },
          { maxDim: 1024, quality: 0.45 },
        ];
        const canvas = document.createElement("canvas");
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(dataUrl);
          return;
        }
        let best = dataUrl;
        for (const attempt of attempts) {
          let { width, height } = img;
          if (width > attempt.maxDim || height > attempt.maxDim) {
            const ratio = Math.min(attempt.maxDim / width, attempt.maxDim / height);
            width = Math.round(width * ratio);
            height = Math.round(height * ratio);
          }
          canvas.width = width;
          canvas.height = height;
          ctx.drawImage(img, 0, 0, width, height);
          const candidate = canvas.toDataURL("image/jpeg", attempt.quality);
          best = candidate;
          if (candidate.length <= MAX_FIRESTORE_DATA_URL_LEN) {
            resolve(candidate);
            return;
          }
        }
        resolve(best);
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);
  });
}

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
  const { user, firebaseUser, openSignInModal } = useAuth();
  const [query, setQuery] = useState("");
  const [activeIndex, setActiveIndex] = useState(-1);
  const inputRef = useRef<HTMLInputElement>(null);

  // Strict per-user scope key so no user ever sees another user's background on shared devices
  const userScopeKey = useMemo(() => {
    if (firebaseUser?.uid) return `uid_${firebaseUser.uid}`;
    if (user?.id) return `id_${user.id.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
    if (user?.email) {
      return `email_${user.email.trim().toLowerCase().replace(/[^a-zA-Z0-9._@-]/g, "_")}`;
    }
    return null;
  }, [firebaseUser?.uid, user?.id, user?.email]);

  const [customBgUrl, setCustomBgUrl] = useState<string | null>(() => readScopedCustomBg(null));
  const [blurLevel, setBlurLevel] = useState<number>(() => readScopedBlurLevel(null));
  const [isReskinOpen, setIsReskinOpen] = useState(false);
  const [reskinError, setReskinError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const reskinMenuRef = useRef<HTMLDivElement>(null);
  const blurSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const isHydratingRef = useRef<boolean>(false);

  const activeBgUrl = customBgUrl || LANDING_BACKGROUND_URL;
  const activeBlur = BLUR_PRESETS[blurLevel] || BLUR_PRESETS[DEFAULT_BLUR_LEVEL];
  const isCustomOrModified = Boolean(customBgUrl) || blurLevel !== DEFAULT_BLUR_LEVEL;

  // Purge legacy un-scoped shared keys so previous uploads never leak across accounts
  useEffect(() => {
    clearLegacySharedBackgroundKeys();
  }, []);

  // Re-load strictly this user's private background whenever the signed-in account changes
  useEffect(() => {
    let cancelled = false;
    isHydratingRef.current = true;

    if (blurSaveTimerRef.current) {
      clearTimeout(blurSaveTimerRef.current);
      blurSaveTimerRef.current = null;
    }

    setReskinError(null);

    if (!userScopeKey) {
      setCustomBgUrl(null);
      setBlurLevel(DEFAULT_BLUR_LEVEL);
      isHydratingRef.current = false;
      return;
    }

    // Immediate local restore scoped strictly to this user
    setCustomBgUrl(readScopedCustomBg(userScopeKey));
    setBlurLevel(readScopedBlurLevel(userScopeKey));

    // If signed in with Firebase Auth, hydrate from owner-only private Firestore preference doc
    const uid = firebaseUser?.uid;
    if (!uid) {
      isHydratingRef.current = false;
      return;
    }

    const prefPath = `users/${uid}/preferences/landing`;
    getDoc(doc(db, "users", uid, "preferences", "landing"))
      .then((snap) => {
        if (cancelled) return;
        const { imageKey, blurKey } = getScopedKeys(userScopeKey);
        if (snap.exists()) {
          const data = snap.data();
          const remoteBg =
            typeof data.backgroundDataUrl === "string" &&
            data.backgroundDataUrl.startsWith("data:image/")
              ? data.backgroundDataUrl
              : null;
          const remoteBlur =
            typeof data.blurLevel === "number" &&
            Number.isInteger(data.blurLevel) &&
            data.blurLevel >= 0 &&
            data.blurLevel < BLUR_PRESETS.length
              ? data.blurLevel
              : DEFAULT_BLUR_LEVEL;
          setCustomBgUrl(remoteBg);
          setBlurLevel(remoteBlur);
          try {
            if (remoteBg) {
              localStorage.setItem(imageKey, remoteBg);
            } else {
              localStorage.removeItem(imageKey);
            }
            localStorage.setItem(blurKey, String(remoteBlur));
          } catch {
            // ignore storage errors
          }
        }
      })
      .catch((err) => {
        if (cancelled) return;
        try {
          handleFirestoreError(err, OperationType.GET, prefPath);
        } catch (logged) {
          console.warn("Could not load private landing preference:", logged);
        }
      })
      .finally(() => {
        if (!cancelled) {
          isHydratingRef.current = false;
        }
      });

    return () => {
      cancelled = true;
    };
  }, [userScopeKey, firebaseUser?.uid]);

  useEffect(() => {
    return () => {
      if (blurSaveTimerRef.current) {
        clearTimeout(blurSaveTimerRef.current);
      }
    };
  }, []);

  const persistPrivatePreference = (nextBlur: number, nextBg: string | null) => {
    if (!userScopeKey) return;
    const { imageKey, blurKey } = getScopedKeys(userScopeKey);
    try {
      localStorage.setItem(blurKey, String(nextBlur));
      if (nextBg) {
        localStorage.setItem(imageKey, nextBg);
      } else {
        localStorage.removeItem(imageKey);
      }
    } catch {
      if (nextBg) {
        setReskinError("Image is too large for browser storage. Try a smaller photo.");
      }
    }
  };

  const syncBlurToCloud = (nextBlur: number, currentBg: string | null) => {
    const uid = firebaseUser?.uid;
    if (!uid) return;
    if (blurSaveTimerRef.current) {
      clearTimeout(blurSaveTimerRef.current);
    }
    blurSaveTimerRef.current = setTimeout(() => {
      const prefPath = `users/${uid}/preferences/landing`;
      const payload: Record<string, any> = {
        ownerUid: uid,
        blurLevel: nextBlur,
        updatedAt: new Date().toISOString(),
      };
      if (currentBg && currentBg.length <= MAX_FIRESTORE_DATA_URL_LEN) {
        payload.backgroundDataUrl = currentBg;
      }
      setDoc(doc(db, "users", uid, "preferences", "landing"), payload, { merge: true }).catch((err) => {
        try {
          handleFirestoreError(err, OperationType.WRITE, prefPath);
        } catch (logged) {
          console.warn("Could not save private blur preference:", logged);
        }
      });
    }, 1000);
  };

  const handleSelectBlur = (nextBlur: number) => {
    setBlurLevel(nextBlur);
    if (!userScopeKey) return;
    persistPrivatePreference(nextBlur, customBgUrl);
    if (!isHydratingRef.current) {
      syncBlurToCloud(nextBlur, customBgUrl);
    }
  };

  useEffect(() => {
    if (!isReskinOpen) return;
    const handleOutsideClick = (event: MouseEvent) => {
      if (
        reskinMenuRef.current &&
        !reskinMenuRef.current.contains(event.target as Node)
      ) {
        setIsReskinOpen(false);
      }
    };
    const handleEsc = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsReskinOpen(false);
      }
    };
    document.addEventListener("mousedown", handleOutsideClick);
    document.addEventListener("keydown", handleEsc);
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
      document.removeEventListener("keydown", handleEsc);
    };
  }, [isReskinOpen]);

  const handleUploadClick = () => {
    setReskinError(null);
    fileInputRef.current?.click();
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setReskinError(null);
    try {
      const dataUrl = await compressLandingImage(file);
      if (userScopeKey) {
        persistPrivatePreference(blurLevel, dataUrl);
      }
      setCustomBgUrl(dataUrl);

      const uid = firebaseUser?.uid;
      if (uid) {
        if (blurSaveTimerRef.current) {
          clearTimeout(blurSaveTimerRef.current);
          blurSaveTimerRef.current = null;
        }
        if (dataUrl.length <= 680000) {
          const prefPath = `users/${uid}/preferences/landing`;
          setDoc(
            doc(db, "users", uid, "preferences", "landing"),
            {
              ownerUid: uid,
              blurLevel,
              backgroundDataUrl: dataUrl,
              updatedAt: new Date().toISOString(),
            },
            { merge: true }
          ).catch((err) => {
            try {
              handleFirestoreError(err, OperationType.WRITE, prefPath);
            } catch (logged) {
              console.warn("Could not sync private background photo:", logged);
            }
          });
        } else {
          setReskinError("Saved on this device only — photo was too large to sync to your account.");
        }
      }
    } catch (err: any) {
      setReskinError(err?.message || "Could not upload this photo.");
      setIsReskinOpen(true);
    }
  };

  const handleResetLanding = () => {
    if (blurSaveTimerRef.current) {
      clearTimeout(blurSaveTimerRef.current);
      blurSaveTimerRef.current = null;
    }
    setReskinError(null);
    setCustomBgUrl(null);
    setBlurLevel(DEFAULT_BLUR_LEVEL);
    if (userScopeKey) {
      const { imageKey, blurKey } = getScopedKeys(userScopeKey);
      try {
        localStorage.removeItem(imageKey);
        localStorage.removeItem(blurKey);
      } catch {
        // ignore storage removal issues
      }
    }
    const uid = firebaseUser?.uid;
    if (uid) {
      const prefPath = `users/${uid}/preferences/landing`;
      deleteDoc(doc(db, "users", uid, "preferences", "landing")).catch((err) => {
        try {
          handleFirestoreError(err, OperationType.DELETE, prefPath);
        } catch (logged) {
          console.warn("Could not delete private landing preference:", logged);
        }
      });
    }
  };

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

      {/* Right-hand landing page reskin & photo upload controls */}
      <div
        ref={reskinMenuRef}
        className="absolute top-4 right-4 z-20 flex flex-col items-end gap-2"
      >
        <input
          ref={fileInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Upload landing page background photo"
        />

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => setIsReskinOpen((prev) => !prev)}
            aria-expanded={isReskinOpen}
            aria-label="Customize landing page background and blur"
            className={`h-9 px-3 rounded-sm backdrop-blur-md border text-xs font-medium inline-flex items-center gap-1.5 shadow-lg shadow-black/20 transition-colors cursor-pointer ${
              isReskinOpen
                ? "bg-sky-600 border-sky-500 text-white"
                : "bg-slate-900/90 hover:bg-slate-800 border-slate-700/90 text-slate-100"
            }`}
            title="Customize landing page blur & background"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">Change Background</span>
          </button>
        </div>

        {isReskinOpen && (
          <div className="w-72 rounded-sm bg-slate-900/95 backdrop-blur-md border border-slate-700/90 shadow-2xl shadow-black/40 p-4 space-y-3.5 text-left">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs font-bold uppercase tracking-[0.06em] text-slate-100">
                  Landing Background
                </p>
                <p className="text-[11px] text-slate-400 inline-flex items-center gap-1 mt-0.5">
                  <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
                  <span>
                    {userScopeKey
                      ? "Private — only visible to you"
                      : "Preview only — sign in to save privately"}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={() => setIsReskinOpen(false)}
                aria-label="Close background settings"
                className="p-1 rounded-sm text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>

            {!userScopeKey && (
              <div className="rounded-sm bg-slate-950 border border-slate-800 p-2.5 flex items-center justify-between gap-2 text-[11px] text-slate-300">
                <span>Sign in to keep your background private across visits.</span>
                <button
                  type="button"
                  onClick={() => {
                    setIsReskinOpen(false);
                    openSignInModal();
                  }}
                  className="px-2 py-1 rounded-sm bg-sky-600 hover:bg-sky-500 text-white font-semibold shrink-0 cursor-pointer"
                >
                  Sign In
                </button>
              </div>
            )}

            <div className="relative h-24 w-full rounded-sm overflow-hidden border border-slate-700/80 bg-slate-950">
              <img
                src={activeBgUrl}
                alt="Landing background preview"
                className={`w-full h-full object-cover object-center transition-all duration-200 ${activeBlur.imgClass}`}
              />
              <div className="absolute inset-0 bg-gradient-to-b from-slate-950/35 to-slate-950/55" />
              <span className="absolute bottom-1.5 right-2 text-[10px] font-mono text-slate-100 bg-slate-950/75 px-1.5 py-0.5 rounded-sm border border-slate-700/70">
                {activeBlur.label} · {activeBlur.pxLabel}
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <label
                  htmlFor="landing-blur-slider"
                  className="font-semibold uppercase tracking-[0.05em] text-slate-300"
                >
                  Blur Level
                </label>
                <span className="font-mono text-sky-400">
                  {activeBlur.label} ({activeBlur.pxLabel})
                </span>
              </div>
              <input
                id="landing-blur-slider"
                type="range"
                min={0}
                max={BLUR_PRESETS.length - 1}
                step={1}
                value={blurLevel}
                onChange={(e) => handleSelectBlur(Number(e.target.value))}
                className="w-full accent-sky-500 cursor-pointer"
              />
              <div className="grid grid-cols-6 gap-1">
                {BLUR_PRESETS.map((preset) => (
                  <button
                    key={preset.level}
                    type="button"
                    onClick={() => handleSelectBlur(preset.level)}
                    className={`py-1 rounded-sm text-[10px] font-medium border transition-colors cursor-pointer ${
                      blurLevel === preset.level
                        ? "bg-sky-600 border-sky-500 text-white"
                        : "bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-600"
                    }`}
                  >
                    {preset.label === "Medium" ? "Med" : preset.label === "Smooth" ? "Smth" : preset.label}
                  </button>
                ))}
              </div>
            </div>

            {reskinError && (
              <p className="text-[11px] text-rose-400 leading-snug">
                {reskinError}
              </p>
            )}

            <div className="flex items-center gap-2 pt-1">
              <button
                type="button"
                onClick={handleUploadClick}
                className="flex-1 h-8 px-3 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>{customBgUrl ? "Replace Photo" : "Upload Photo"}</span>
              </button>
              {isCustomOrModified && (
                <button
                  type="button"
                  onClick={handleResetLanding}
                  className="h-8 px-2.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-medium inline-flex items-center gap-1 transition-colors cursor-pointer"
                  title="Reset background photo and blur to default"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          </div>
        )}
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
