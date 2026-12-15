export type AdminSubStrainTab =
  | "employees"
  | "catalog-manager"
  | "recovery"
  | "stock"
  | "add"
  | "logs"
  | "inquiries"
  | "branch-requests"
  | "gas-migration";

export interface AdminRouteConfig {
  tab: AdminSubStrainTab;
  path: string;
  title: string;
  minRank: number;
}

export const ADMIN_SUBSTRAIN_BASE = "/admin";

export const ADMIN_SUBSTRAIN_ROUTES: AdminRouteConfig[] = [
  { tab: "employees", path: "/admin/employees", title: "Employee Accounts Portal", minRank: 2 },
  { tab: "catalog-manager", path: "/admin/catalog", title: "Inventory Catalogs", minRank: 2 },
  { tab: "recovery", path: "/admin/recovery", title: "Reset & Recovery Hub", minRank: 2 },
  { tab: "stock", path: "/admin/stock", title: "Stock Editor", minRank: 2 },
  { tab: "add", path: "/admin/add", title: "Add Substrate", minRank: 2 },
  { tab: "logs", path: "/admin/logs", title: "Audit Logs", minRank: 2 },
  { tab: "inquiries", path: "/admin/inquiries", title: "Inquiries", minRank: 2 },
  { tab: "branch-requests", path: "/admin/requests", title: "Branch Requisitions", minRank: 2 },
  { tab: "gas-migration", path: "/admin/gas-migration", title: "Apps Script Migration", minRank: 2 },
];

export function isAdminSubStrainPath(pathname: string): boolean {
  const normalized = pathname.toLowerCase().replace(/\/+$/, "");
  return normalized === ADMIN_SUBSTRAIN_BASE || normalized.startsWith(`${ADMIN_SUBSTRAIN_BASE}/`);
}

export function getAdminTabFromPath(pathname: string): AdminSubStrainTab {
  const normalized = pathname.toLowerCase().replace(/\/+$/, "");
  const matched = ADMIN_SUBSTRAIN_ROUTES.find((r) => r.path === normalized);
  return matched ? matched.tab : "employees";
}

export function getAdminPathForTab(tab: AdminSubStrainTab): string {
  const matched = ADMIN_SUBSTRAIN_ROUTES.find((r) => r.tab === tab);
  return matched ? matched.path : "/admin/employees";
}
