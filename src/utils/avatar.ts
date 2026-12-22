export const MAX_NICKNAME_LENGTH = 32;
export const MAX_AVATAR_DATA_URL_LENGTH = 75_000;

export function getInitials(name?: string | null): string {
  const clean = (name || "E").trim();
  if (!clean) return "E";
  const parts = clean.split(/\s+/).filter(Boolean);
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export function getAvatarColorHex(seed?: string | null): string {
  const palette = [
    "#0284c7",
    "#0891b2",
    "#059669",
    "#d97706",
    "#e11d48",
    "#4f46e5",
    "#7c3aed",
    "#0f766e",
  ];
  const str = (seed || "gelv").toLowerCase();
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) >>> 0;
  }
  return palette[hash % palette.length];
}

export function getDefaultAvatarUrl(nameOrEmail?: string | null): string {
  const seed = (nameOrEmail || "Employee").trim();
  return `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(seed)}`;
}

export function getDisplayName(user: {
  nickname?: string | null;
  name?: string | null;
  givenName?: string | null;
  email?: string | null;
}): string {
  const nick = user.nickname?.trim();
  if (nick) return nick;
  const full = user.name?.trim();
  if (full) return full;
  const given = user.givenName?.trim();
  if (given) return given;
  return user.email?.split("@")[0] || "Employee";
}

export function sanitizeNickname(raw: string): string {
  return raw.replace(/\s+/g, " ").trim().slice(0, MAX_NICKNAME_LENGTH);
}

export function isValidAvatarUrl(value?: string | null): boolean {
  if (!value) return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (trimmed.length > MAX_AVATAR_DATA_URL_LENGTH) return false;
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(trimmed)) return true;
  if (/^https?:\/\//i.test(trimmed)) return true;
  return false;
}

/**
 * Resizes and center-crops an uploaded image file to a lightweight square JPEG data URL
 * so custom profile pictures sync safely to Firestore, Express JSON storage, and localStorage.
 */
export async function compressAvatarFile(file: File, size = 192): Promise<string> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Please select a valid image file (PNG, JPG, WebP, or GIF).");
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error("Image file is too large. Please choose an image under 10 MB.");
  }

  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") resolve(reader.result);
      else reject(new Error("Could not read selected image file."));
    };
    reader.onerror = () => reject(new Error("Could not read selected image file."));
    reader.readAsDataURL(file);
  });

  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Selected image could not be decoded."));
    el.src = dataUrl;
  });

  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext("2d");
  if (!ctx) {
    throw new Error("Canvas image processing is unavailable in this browser.");
  }

  const srcMin = Math.min(img.naturalWidth || img.width, img.naturalHeight || img.height);
  const srcX = ((img.naturalWidth || img.width) - srcMin) / 2;
  const srcY = ((img.naturalHeight || img.height) - srcMin) / 2;

  ctx.fillStyle = "#0f172a";
  ctx.fillRect(0, 0, size, size);
  ctx.drawImage(img, srcX, srcY, srcMin, srcMin, 0, 0, size, size);

  let result = canvas.toDataURL("image/jpeg", 0.8);
  if (result.length > MAX_AVATAR_DATA_URL_LENGTH) {
    result = canvas.toDataURL("image/jpeg", 0.62);
  }
  if (result.length > MAX_AVATAR_DATA_URL_LENGTH) {
    canvas.width = 128;
    canvas.height = 128;
    ctx.drawImage(img, srcX, srcY, srcMin, srcMin, 0, 0, 128, 128);
    result = canvas.toDataURL("image/jpeg", 0.65);
  }
  return result;
}
