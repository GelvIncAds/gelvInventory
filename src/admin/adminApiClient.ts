import { GoogleUser } from "../types";

export interface AdminAuthIdentity {
  user: GoogleUser | null;
  isAdmin: boolean;
}

export function buildAdminSubStrainHeaders(
  user: GoogleUser | null | undefined,
  isAdmin: boolean,
  extra: Record<string, string> = {}
): Record<string, string> {
  const headers: Record<string, string> = {
    "x-admin-substrain": "true",
    ...extra,
  };

  if (isAdmin) {
    headers["x-admin-session"] = "true";
  }
  if (user?.email) {
    headers["x-user-email"] = user.email;
  }
  if (user?.role) {
    headers["x-user-role"] = user.role;
  }
  if (user?.branchCode) {
    headers["x-user-branch-code"] = user.branchCode;
  }
  if (user?.branchName) {
    headers["x-user-branch-name"] = user.branchName;
  }

  return headers;
}

export async function adminFetch(
  input: string,
  options: RequestInit = {},
  identity?: AdminAuthIdentity
): Promise<Response> {
  const existingHeaders =
    options.headers instanceof Headers
      ? Object.fromEntries(options.headers.entries())
      : Array.isArray(options.headers)
      ? Object.fromEntries(options.headers)
      : (options.headers as Record<string, string>) || {};

  const mergedHeaders = buildAdminSubStrainHeaders(
    identity?.user ?? null,
    identity?.isAdmin ?? true,
    existingHeaders
  );

  return fetch(input, {
    ...options,
    headers: mergedHeaders,
  });
}

export interface AdminSubStrainStatusResponse {
  success: boolean;
  subStrainActive: boolean;
  role?: string;
  tierLabel?: string;
  clearanceRank?: number;
  permissions?: {
    viewAllRequisitions: boolean;
    manageEmployees: boolean;
    manageInventory: boolean;
    resetDatabase: boolean;
    recoverAccounts: boolean;
  };
}

export async function fetchAdminSubStrainStatus(
  user: GoogleUser | null,
  isAdmin: boolean
): Promise<AdminSubStrainStatusResponse | null> {
  try {
    const res = await adminFetch("/api/admin/substrain/status", {}, { user, isAdmin });
    if (!res.ok) return null;
    const json = await res.json();
    return json;
  } catch {
    return null;
  }
}
