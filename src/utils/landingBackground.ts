import { deleteDoc, doc, getDoc, setDoc } from "firebase/firestore";
import { db } from "../lib/firebase";
import { handleFirestoreError, OperationType } from "./employeeStore";

export const LEGACY_BG_IMAGE_KEY = "gelv_landing_bg_image";
export const LEGACY_BG_BLUR_KEY = "gelv_landing_bg_blur_level";
export const BG_IMAGE_PREFIX = "gelv_landing_bg_image__";
export const BG_BLUR_PREFIX = "gelv_landing_bg_blur_level__";
export const DEFAULT_BLUR_LEVEL = 3; // Medium (12px)
export const MAX_FIRESTORE_DATA_URL_LEN = 600000;
export const LANDING_BG_UPDATED_EVENT = "gelv-landing-bg-updated";

export interface BlurPreset {
  level: number;
  label: string;
  shortLabel: string;
  pxLabel: string;
  imgClass: string;
}

export const BLUR_PRESETS: BlurPreset[] = [
  { level: 0, label: "None", shortLabel: "None", pxLabel: "0px", imgClass: "blur-none scale-100" },
  { level: 1, label: "Soft", shortLabel: "Soft", pxLabel: "4px", imgClass: "blur-xs scale-[1.02]" },
  { level: 2, label: "Light", shortLabel: "Light", pxLabel: "8px", imgClass: "blur-sm scale-[1.04]" },
  { level: 3, label: "Medium", shortLabel: "Med", pxLabel: "12px", imgClass: "blur-md scale-[1.06]" },
  { level: 4, label: "Smooth", shortLabel: "Smth", pxLabel: "16px", imgClass: "blur-lg scale-[1.08]" },
  { level: 5, label: "Heavy", shortLabel: "Heavy", pxLabel: "24px", imgClass: "blur-xl scale-[1.12]" },
];

export interface LandingBackgroundPreference {
  customBgUrl: string | null;
  blurLevel: number;
}

export function getLandingUserScopeKey(
  firebaseUid?: string | null,
  userId?: string | null,
  userEmail?: string | null
): string | null {
  if (firebaseUid) return `uid_${firebaseUid}`;
  if (userId) return `id_${userId.replace(/[^a-zA-Z0-9._-]/g, "_")}`;
  if (userEmail) {
    return `email_${userEmail.trim().toLowerCase().replace(/[^a-zA-Z0-9._@-]/g, "_")}`;
  }
  return null;
}

export function getScopedLandingKeys(scopeKey: string) {
  return {
    imageKey: `${BG_IMAGE_PREFIX}${scopeKey}`,
    blurKey: `${BG_BLUR_PREFIX}${scopeKey}`,
  };
}

export function clearLegacySharedBackgroundKeys(): void {
  try {
    localStorage.removeItem(LEGACY_BG_IMAGE_KEY);
    localStorage.removeItem(LEGACY_BG_BLUR_KEY);
  } catch {
    // ignore storage errors
  }
}

export function readScopedBlurLevel(scopeKey: string | null): number {
  if (!scopeKey) return DEFAULT_BLUR_LEVEL;
  try {
    const raw = localStorage.getItem(getScopedLandingKeys(scopeKey).blurKey);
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

export function readScopedCustomBg(scopeKey: string | null): string | null {
  if (!scopeKey) return null;
  try {
    const raw = localStorage.getItem(getScopedLandingKeys(scopeKey).imageKey);
    if (raw && raw.startsWith("data:image/")) {
      return raw;
    }
  } catch {
    // ignore storage read issues
  }
  return null;
}

export function persistScopedLandingPref(
  scopeKey: string,
  blurLevel: number,
  customBgUrl: string | null
): { storageError?: string } {
  const { imageKey, blurKey } = getScopedLandingKeys(scopeKey);
  try {
    localStorage.setItem(blurKey, String(blurLevel));
    if (customBgUrl) {
      localStorage.setItem(imageKey, customBgUrl);
    } else {
      localStorage.removeItem(imageKey);
    }
    dispatchLandingBgUpdated();
    return {};
  } catch {
    return customBgUrl
      ? { storageError: "Image is too large for browser storage. Try a smaller photo." }
      : {};
  }
}

export function removeScopedLandingPref(scopeKey: string): void {
  const { imageKey, blurKey } = getScopedLandingKeys(scopeKey);
  try {
    localStorage.removeItem(imageKey);
    localStorage.removeItem(blurKey);
  } catch {
    // ignore storage removal issues
  }
  dispatchLandingBgUpdated();
}

export function dispatchLandingBgUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(LANDING_BG_UPDATED_EVENT));
  }
}

export async function fetchPrivateLandingPref(
  uid: string
): Promise<LandingBackgroundPreference | null> {
  const prefPath = `users/${uid}/preferences/landing`;
  try {
    const snap = await getDoc(doc(db, "users", uid, "preferences", "landing"));
    if (!snap.exists()) return null;
    const data = snap.data();
    const customBgUrl =
      typeof data.backgroundDataUrl === "string" &&
      data.backgroundDataUrl.startsWith("data:image/")
        ? data.backgroundDataUrl
        : null;
    const blurLevel =
      typeof data.blurLevel === "number" &&
      Number.isInteger(data.blurLevel) &&
      data.blurLevel >= 0 &&
      data.blurLevel < BLUR_PRESETS.length
        ? data.blurLevel
        : DEFAULT_BLUR_LEVEL;
    return { customBgUrl, blurLevel };
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.GET, prefPath);
    } catch (logged) {
      console.warn("Could not load private landing preference:", logged);
    }
    return null;
  }
}

export async function savePrivateLandingPref(
  uid: string,
  blurLevel: number,
  customBgUrl: string | null
): Promise<void> {
  const prefPath = `users/${uid}/preferences/landing`;
  const payload: Record<string, any> = {
    ownerUid: uid,
    blurLevel,
    updatedAt: new Date().toISOString(),
  };
  if (customBgUrl && customBgUrl.length <= 680000) {
    payload.backgroundDataUrl = customBgUrl;
  }
  try {
    await setDoc(doc(db, "users", uid, "preferences", "landing"), payload, { merge: true });
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.WRITE, prefPath);
    } catch (logged) {
      console.warn("Could not save private landing preference:", logged);
    }
  }
}

export async function deletePrivateLandingPref(uid: string): Promise<void> {
  const prefPath = `users/${uid}/preferences/landing`;
  try {
    await deleteDoc(doc(db, "users", uid, "preferences", "landing"));
  } catch (err) {
    try {
      handleFirestoreError(err, OperationType.DELETE, prefPath);
    } catch (logged) {
      console.warn("Could not delete private landing preference:", logged);
    }
  }
}

export function compressLandingImage(file: File): Promise<string> {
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
