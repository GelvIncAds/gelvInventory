import React from "react";
import { ShieldCheck, GitBranch, ArrowLeft } from "lucide-react";
import { AdItem } from "../types";
import { AdminPortal } from "../components/AdminPortal";
import { AdminSubStrainProvider, useAdminSubStrain } from "./AdminSubStrainContext";
import { AdminSubStrainGuard } from "./AdminSubStrainGuard";
import { AdminSubStrainTab } from "./adminRoutes";

interface AdminSubStrainRootProps {
  items: AdItem[];
  onUpdateStock: (
    itemId: string,
    newStock: number,
    reason?: string,
    thresholds?: { lowStockThreshold?: number; criticalStockThreshold?: number }
  ) => Promise<void>;
  onAddItem: (newItemData: Partial<AdItem>) => Promise<void>;
  onDeleteItem: (itemId: string) => Promise<void>;
  onResetDatabase: () => Promise<void>;
  onRefresh: () => void;
  onExitSubStrain: () => void;
  initialSubTab?: AdminSubStrainTab;
}

const AdminSubStrainShell: React.FC<Omit<AdminSubStrainRootProps, "initialSubTab">> = ({
  items,
  onUpdateStock,
  onAddItem,
  onDeleteItem,
  onResetDatabase,
  onRefresh,
  onExitSubStrain,
}) => {
  const { activeSubTab, activePath, tierLabel, badgeText, navigateSubTab } = useAdminSubStrain();

  return (
    <div className="space-y-4">
      {/* Admin Sub-Strain Isolation Context Strip */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2 rounded-sm bg-slate-900 border border-amber-500/30 text-[11px]">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <span className="inline-flex items-center space-x-1.5 text-amber-400 font-semibold uppercase tracking-[0.06em]">
            <GitBranch className="w-3.5 h-3.5" />
            <span>Admin Console</span>
          </span>
          <span className="text-slate-700">·</span>
          <span className="font-mono text-[10px] text-slate-300">
            {activePath}
          </span>
          <span className="text-slate-700">·</span>
          <span className="inline-flex items-center space-x-1 text-emerald-400 font-mono text-[10px]">
            <ShieldCheck className="w-3 h-3" />
            <span>{badgeText}</span>
            <span className="text-slate-600">·</span>
            <span className="text-slate-400">{tierLabel}</span>
          </span>
        </div>

        <button
          type="button"
          onClick={onExitSubStrain}
          className="inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold uppercase tracking-[0.04em] text-[10px] border border-slate-700 transition-colors"
        >
          <ArrowLeft className="w-3 h-3" />
          <span>Main Catalog</span>
        </button>
      </div>

      <AdminPortal
        items={items}
        onUpdateStock={onUpdateStock}
        onAddItem={onAddItem}
        onDeleteItem={onDeleteItem}
        onResetDatabase={onResetDatabase}
        onRefresh={onRefresh}
        controlledSubTab={activeSubTab}
        onSubTabChange={navigateSubTab}
      />
    </div>
  );
};

export const AdminSubStrainRoot: React.FC<AdminSubStrainRootProps> = ({
  initialSubTab,
  onExitSubStrain,
  ...portalProps
}) => {
  return (
    <AdminSubStrainGuard onExitToBranchPortal={onExitSubStrain}>
      <AdminSubStrainProvider initialTab={initialSubTab}>
        <AdminSubStrainShell {...portalProps} onExitSubStrain={onExitSubStrain} />
      </AdminSubStrainProvider>
    </AdminSubStrainGuard>
  );
};

export default AdminSubStrainRoot;
