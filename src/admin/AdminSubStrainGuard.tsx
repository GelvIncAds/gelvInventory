import React from "react";
import { ShieldAlert, ArrowLeft, Lock } from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { hasAdminDbAccess } from "../utils/roleAccess";

interface AdminSubStrainGuardProps {
  children: React.ReactNode;
  onExitToBranchPortal?: () => void;
}

export const AdminSubStrainGuard: React.FC<AdminSubStrainGuardProps> = ({
  children,
  onExitToBranchPortal,
}) => {
  const { user, isAdmin, openSignInModal } = useAuth();

  const isRoleBlocked = Boolean(user && !hasAdminDbAccess(user.role, user.temporaryAdminClearance));
  const isAuthorized = Boolean(isAdmin && !isRoleBlocked);

  if (!isAuthorized) {
    return (
      <div className="max-w-lg mx-auto py-12 text-center space-y-4 bg-slate-900 border border-rose-500/40 rounded-sm p-6 animate-in fade-in">
        <div className="w-11 h-11 rounded-sm bg-rose-500/10 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto">
          {isRoleBlocked ? <ShieldAlert className="w-5 h-5" /> : <Lock className="w-5 h-5" />}
        </div>

        <div className="space-y-1.5">
          <span className="inline-block text-[10px] font-mono uppercase tracking-[0.08em] text-rose-400">
            Admin Sub-Strain Boundary
          </span>
          <h2 className="text-base font-bold uppercase tracking-[0.05em] text-white">
            {isRoleBlocked ? "Administrative Access Restricted" : "Admin Clearance Required"}
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed max-w-md mx-auto">
            {isRoleBlocked ? (
              <>
                Your account role (<strong className="text-white">{user?.role || "Branch Staff"}</strong>) is scoped to branch access only. Admin access is restricted to{" "}
                <strong className="text-amber-300">Admin</strong>, <strong className="text-amber-300">Operations Manager</strong>, and <strong className="text-amber-300">CEO</strong> accounts.
              </>
            ) : (
              <>
                Sign in with an authorized Admin, Operations Manager, or CEO account—or unlock the HQ Admin session—to enter the admin console.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
          {!user && (
            <button
              type="button"
              onClick={openSignInModal}
              className="px-4 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold uppercase tracking-[0.05em] text-[11px] rounded-sm transition-colors"
            >
              Sign In as Admin
            </button>
          )}
          {onExitToBranchPortal && (
            <button
              type="button"
              onClick={onExitToBranchPortal}
              className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold uppercase tracking-[0.05em] text-[11px] rounded-sm border border-slate-700 transition-colors inline-flex items-center space-x-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Return to Portal</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return <>{children}</>;
};
