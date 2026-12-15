import { COMPANY_ROLES } from "../data/branches";
import { TemporaryAdminClearance } from "../types";

/**
 * Corporate Role Hierarchy Tiers
 * 5 - Executive (CEO) — Full Admin DB Access
 * 4 - Senior Management (Operations Manager) — Full Admin DB Access
 * 3 - Branch Management (Branch Manager) — Full Admin DB Access
 * 2 - Administration (Admin Executive, Admin Assistant) — Full Admin DB Access
 * 1 - Field & Sales Supervision (Field Supervisor, Sales Executive) — Standard Branch Access Only
 * 0 - Staff & Production (Sales Assistant, Graphic Artist, Logistics) — Standard Branch Access Only
 */
export const ROLE_HIERARCHY_RANK: Record<string, number> = {
  "CEO": 5,
  "Operations Manager": 4,
  "Branch Manager": 3,
  "Admin Executive": 2,
  "Admin": 2,
  "Admin Assistant": 2,
  "Field Supervisor": 1,
  "Sales Executive": 1,
  "Sales Assistant": 0,
  "Graphic Artist": 0,
  "Logistics": 0,
};

export const ADMIN_DB_MINIMUM_RANK = 2; // Admin / Admin Assistant / Admin Executive and above

export const ADMIN_DB_ELIGIBLE_ROLES: readonly string[] = [
  "Admin Assistant",
  "Admin",
  "Admin Executive",
  "Branch Manager",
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
 * Returns true if the given role is "Admin" (Admin Assistant / Admin Executive)
 * or higher ("Branch Manager", "Operations Manager", "CEO"),
 * OR if the user holds an active Temporary Trainee Admin Clearance.
 */
export function hasAdminDbAccess(
  role?: string | null,
  temporaryClearance?: TemporaryAdminClearance | null
): boolean {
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
  if (
    normalized.includes("ceo") ||
    normalized.includes("chief executive") ||
    normalized.includes("manager") ||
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
  if (lower.includes("ceo")) return 5;
  if (lower.includes("operations manager")) return 4;
  if (lower.includes("manager")) return 3;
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
  const hasAccess = roleHasAccess || tempActive;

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
  if (rank >= 3) {
    return {
      hasAccess: true,
      isTemporary: false,
      rank,
      tierLabel: "Management Tier",
      badgeText: "Admin DB Access (Manager+)",
      description: "Management clearance granting full access to Admin DB Portal and branch controls.",
    };
  }
  if (rank >= 2) {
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
  return {
    hasAccess: false,
    isTemporary: false,
    rank,
    tierLabel: rank === 1 ? "Supervisory / Sales Tier" : "Branch Staff Tier",
    badgeText: "No Admin DB Access",
    description: "Standard branch portal access only. Admin DB requires Admin, Manager, CEO role, or Temporary Trainee Clearance.",
  };
}
