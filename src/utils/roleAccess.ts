import { COMPANY_ROLES } from "../data/branches";
import { TemporaryAdminClearance } from "../types";

/**
 * Corporate Role Hierarchy Tiers
 * 5 - Executive (CEO) — Full Admin DB Access
 * 4 - Senior Management (Operations Manager) — Full Admin DB Access
 * 2 - Administration (Admin Executive, Admin Assistant) — Full Admin DB Access
 * 1 - Branch Management & Field Supervision (Branch Manager, Field Supervisor, Sales Executive) — Branch Access Only
 * 0 - Staff, Production & Probationary (Sales Assistant, Graphic Artist, Logistics, Probationary Employee) — No Admin Access
 */
export const ROLE_HIERARCHY_RANK: Record<string, number> = {
  "CEO": 5,
  "Operations Manager": 4,
  "Admin Executive": 2,
  "Admin": 2,
  "Admin Assistant": 2,
  "Branch Manager": 1,
  "Field Supervisor": 1,
  "Sales Executive": 1,
  "Sales Assistant": 0,
  "Graphic Artist": 0,
  "Logistics": 0,
  "Probationary Employee": 0,
};

export const ADMIN_DB_MINIMUM_RANK = 2; // Admin / Admin Assistant / Admin Executive and above (excludes Branch Manager)

export const ADMIN_DB_ELIGIBLE_ROLES: readonly string[] = [
  "Admin Assistant",
  "Admin",
  "Admin Executive",
  "Operations Manager",
  "CEO",
];

/**
 * Roles ordered from highest rank (CEO) to lowest rank.
 */
export const ROLES_BY_HIERARCHY: string[] = [...COMPANY_ROLES].sort(
  (a, b) => (ROLE_HIERARCHY_RANK[b] ?? 0) - (ROLE_HIERARCHY_RANK[a] ?? 0)
);

/**
 * Returns true if a TemporaryAdminClearance object is currently active and unexpired.
 */
export function hasActiveTemporaryClearance(
  clearance?: TemporaryAdminClearance | null
): boolean {
  if (!clearance || !clearance.active || clearance.revokedAt) return false;
  const expiresMs = new Date(clearance.expiresAt).getTime();
  if (!Number.isFinite(expiresMs)) return false;
  return expiresMs > Date.now();
}

/**
 * Returns true if the given role is "Admin" (Admin Assistant / Admin Executive),
 * "Operations Manager", or "CEO",
 * OR if the user holds an active Temporary Trainee Admin Clearance.
 * Branch Managers have branch-only access.
 */
export function isProbationaryRole(role?: string | null): boolean {
  if (!role || typeof role !== "string") return false;
  return role.trim().toLowerCase().includes("probationary");
}

export function hasAdminDbAccess(
  role?: string | null,
  temporaryClearance?: TemporaryAdminClearance | null
): boolean {
  if (isProbationaryRole(role)) {
    return false;
  }

  if (hasActiveTemporaryClearance(temporaryClearance)) {
    return true;
  }

  if (!role || typeof role !== "string") return false;
  const trimmed = role.trim();
  if (!trimmed) return false;

  if (trimmed in ROLE_HIERARCHY_RANK) {
    return ROLE_HIERARCHY_RANK[trimmed] >= ADMIN_DB_MINIMUM_RANK;
  }

  const normalized = trimmed.toLowerCase();
  if (normalized.includes("branch manager")) {
    return false;
  }

  if (
    normalized.includes("ceo") ||
    normalized.includes("chief executive") ||
    normalized.includes("operations manager") ||
    normalized.includes("ops manager") ||
    normalized.includes("general manager") ||
    normalized.includes("admin")
  ) {
    return true;
  }

  return false;
}

export function getRoleTierRank(role?: string | null): number {
  if (!role) return 0;
  const trimmed = role.trim();
  if (trimmed in ROLE_HIERARCHY_RANK) return ROLE_HIERARCHY_RANK[trimmed];
  const lower = trimmed.toLowerCase();
  if (lower.includes("probationary")) return 0;
  if (lower.includes("ceo")) return 5;
  if (lower.includes("operations manager") || lower.includes("ops manager") || lower.includes("general manager")) return 4;
  if (lower.includes("branch manager")) return 1;
  if (lower.includes("admin")) return 2;
  if (lower.includes("supervisor") || lower.includes("sales executive")) return 1;
  return 0;
}

export function getRoleAccessMeta(
  role?: string | null,
  temporaryClearance?: TemporaryAdminClearance | null
): {
  hasAccess: boolean;
  isTemporary: boolean;
  rank: number;
  tierLabel: string;
  badgeText: string;
  description: string;
} {
  const rank = getRoleTierRank(role);
  const roleHasAccess = hasAdminDbAccess(role);
  const tempActive = hasActiveTemporaryClearance(temporaryClearance);
  const isBranchManager = String(role || "").toLowerCase().includes("branch manager");

  if (isProbationaryRole(role)) {
    return {
      hasAccess: false,
      isTemporary: false,
      rank: 0,
      tierLabel: "Probationary Tier",
      badgeText: "No Admin Access",
      description: "New probationary account with no admin access until assigned a permanent role by an administrator.",
    };
  }

  if (rank >= 5) {
    return {
      hasAccess: true,
      isTemporary: false,
      rank,
      tierLabel: "Executive Tier",
      badgeText: "Admin DB Access (CEO)",
      description: "Full corporate authority across all Admin DB consoles, personnel, and inventory.",
    };
  }
  if (rank >= 4) {
    return {
      hasAccess: true,
      isTemporary: false,
      rank,
      tierLabel: "Senior Management Tier",
      badgeText: "Admin DB Access (Operations Mgr)",
      description: "Senior management clearance granting full access to Admin DB Portal and HQ controls.",
    };
  }
  if (rank >= 2 && roleHasAccess) {
    return {
      hasAccess: true,
      isTemporary: false,
      rank,
      tierLabel: "Admin Tier",
      badgeText: "Admin DB Access (Admin)",
      description: "Administrative clearance granting access to Admin DB Portal and employee records.",
    };
  }
  if (tempActive && temporaryClearance) {
    return {
      hasAccess: true,
      isTemporary: true,
      rank: 2,
      tierLabel: "Trainee Admin (Temporary)",
      badgeText: "Temp Admin Clearance",
      description: `Temporary trainee admin clearance active until ${new Date(temporaryClearance.expiresAt).toLocaleString()}.`,
    };
  }
  if (isBranchManager) {
    return {
      hasAccess: false,
      isTemporary: false,
      rank,
      tierLabel: "Branch Management Tier",
      badgeText: "Branch Access Only",
      description: "Branch-level access only. Admin DB requires Admin, Operations Manager, CEO role, or Temporary Trainee Clearance.",
    };
  }
  return {
    hasAccess: false,
    isTemporary: false,
    rank,
    tierLabel: rank === 1 ? "Supervisory / Sales Tier" : "Branch Staff Tier",
    badgeText: "No Admin DB Access",
    description: "Standard branch portal access only. Admin DB requires Admin, Operations Manager, CEO role, or Temporary Trainee Clearance.",
  };
}
