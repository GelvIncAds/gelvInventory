export type ThemeMode = "light" | "dark";

export const THEME_STORAGE_KEY = "gelv_theme_mode";
export const THEME_CHANGED_EVENT = "gelv:theme-changed";

export function getStoredTheme(): ThemeMode {
  if (typeof window === "undefined") return "light";
  try {
    const saved = localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === "dark" || saved === "light") {
      return saved;
    }
  } catch {
    // ignore storage errors
  }
  return "light";
}

export function applyTheme(mode: ThemeMode, persist = true): void {
  if (typeof document === "undefined") return;
  const root = document.documentElement;
  root.dataset.theme = mode;
  root.classList.remove("light", "dark");
  root.classList.add(mode);
  root.style.colorScheme = mode;

  if (persist && typeof window !== "undefined") {
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch {
      // ignore storage errors
    }
    try {
      window.dispatchEvent(new CustomEvent(THEME_CHANGED_EVENT, { detail: { mode } }));
    } catch {
      // ignore event errors
    }
  }
}
