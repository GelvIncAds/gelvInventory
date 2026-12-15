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
      <div className="max-w-xl mx-auto py-16 text-center space-y-5 bg-slate-900 border border-rose-500/30 rounded-3xl p-8 shadow-2xl animate-in fade-in">
        <div className="w-16 h-16 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-400 flex items-center justify-center mx-auto">
          {isRoleBlocked ? <ShieldAlert className="w-8 h-8" /> : <Lock className="w-8 h-8" />}
        </div>

        <div className="space-y-2">
          <span className="inline-block text-[10px] font-bold uppercase tracking-widest px-3 py-1 rounded-full bg-rose-500/15 text-rose-300 border border-rose-500/30">
            Admin Sub-Strain Boundary
          </span>
          <h2 className="text-xl sm:text-2xl font-black text-white">
            {isRoleBlocked ? "Administrative Access Restricted" : "Admin Clearance Required"}
          </h2>
          <p className="text-xs sm:text-sm text-slate-400 leading-relaxed max-w-md mx-auto">
            {isRoleBlocked ? (
              <>
                Your account role (<strong className="text-white">{user?.role || "Branch Staff"}</strong>) is scoped to the standard branch workspace. The Admin sub-strain is strictly isolated to{" "}
                <strong className="text-amber-300">Admin</strong>, <strong className="text-amber-300">Manager</strong>, and <strong className="text-amber-300">CEO</strong> accounts.
              </>
            ) : (
              <>
                Please sign in with an authorized Admin, Manager, or CEO account—or unlock the HQ Admin session—to enter the administrative sub-strain.
              </>
            )}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-center gap-3 pt-2">
          {!user && (
            <button
              type="button"
              onClick={openSignInModal}
              className="px-5 py-2.5 bg-amber-500 hover:bg-amber-400 text-slate-950 font-extrabold text-xs rounded-xl shadow-lg shadow-amber-500/20 transition-colors"
            >
              Sign In as Admin / Manager / CEO
            </button>
          )}
          {onExitToBranchPortal && (
            <button
              type="button"
              onClick={onExitToBranchPortal}
              className="px-5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs rounded-xl border border-slate-700 transition-colors inline-flex items-center space-x-2"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Return to Branch Portal</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  return <>{children}</>;
};
