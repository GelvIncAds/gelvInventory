const RELOAD_GUARD_KEY = "gelv_live_sync_reloaded_for";
const LAST_SYNC_KEY = "gelv_live_sync_build_id";

export function getCurrentBuildId(): string {
  try {
    return typeof __APP_BUILD_ID__ === "string" ? __APP_BUILD_ID__ : "dev";
  } catch {
    return "dev";
  }
}

export function getVersionEndpointUrls(): string[] {
  const base = import.meta.env.BASE_URL || "/";
  const normalizedBase = base.endsWith("/") ? base : `${base}/`;
  const ts = Date.now();
  return [
    `/api/version?t=${ts}`,
    `${normalizedBase}version.json?t=${ts}`,
  ];
}

async function clearRuntimeCaches(): Promise<void> {
  if (typeof window === "undefined") return;
  try {
    if ("caches" in window) {
      const keys = await window.caches.keys();
      await Promise.all(keys.map((k) => window.caches.delete(k)));
    }
  } catch {
    // ignore Cache Storage errors
  }
  try {
    if ("serviceWorker" in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((r) => r.update().catch(() => undefined)));
    }
  } catch {
    // ignore service worker errors
  }
}

export function performCacheBustedReload(reasonBuildId: string): void {
  if (typeof window === "undefined") return;
  try {
    const alreadyReloadedFor = sessionStorage.getItem(RELOAD_GUARD_KEY);
    if (alreadyReloadedFor === reasonBuildId) {
      return;
    }
    sessionStorage.setItem(RELOAD_GUARD_KEY, reasonBuildId);
  } catch {
    // proceed even if sessionStorage is restricted
  }

  const url = new URL(window.location.href);
  url.searchParams.set("_sync", String(Date.now()));
  window.location.replace(url.toString());
}

/**
 * Checks the server/deployed version manifest on every reload & focus
 * and refreshes the browser automatically if a newer build is live.
 */
export async function checkForUpdatedBuild(): Promise<{
  updated: boolean;
  remoteBuildId?: string;
}> {
  if (typeof window === "undefined" || import.meta.env.DEV) {
    return { updated: false };
  }

  const currentBuildId = getCurrentBuildId();
  const candidates = getVersionEndpointUrls();

  for (const endpoint of candidates) {
    try {
      const res = await fetch(endpoint, {
        cache: "no-store",
        headers: {
          "Cache-Control": "no-cache, no-store, must-revalidate",
          Pragma: "no-cache",
        },
      });
      if (!res.ok) continue;
      const contentType = res.headers.get("content-type") || "";
      if (!contentType.includes("application/json")) continue;

      const data = await res.json();
      const remoteBuildId = typeof data?.buildId === "string" ? data.buildId : "";
      if (!remoteBuildId || remoteBuildId === "dev") continue;

      try {
        localStorage.setItem(LAST_SYNC_KEY, remoteBuildId);
      } catch {
        // ignore storage errors
      }

      if (remoteBuildId !== currentBuildId) {
        await clearRuntimeCaches();
        performCacheBustedReload(remoteBuildId);
        return { updated: true, remoteBuildId };
      }

      return { updated: false, remoteBuildId };
    } catch {
      // try next candidate
    }
  }

  return { updated: false };
}
