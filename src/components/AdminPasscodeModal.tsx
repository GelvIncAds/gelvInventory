import React, { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { hasAdminDbAccess } from "../utils/roleAccess";
import { ShieldCheck, Lock, X, KeyRound, AlertCircle, Eye, EyeOff, CheckCircle2 } from "lucide-react";

export const AdminPasscodeModal: React.FC = () => {
  const { user, showAdminPasscodeModal, setShowAdminPasscodeModal, verifyAndEnableAdmin } = useAuth();
  const [passcode, setPasscode] = useState<string>("");
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  if (!showAdminPasscodeModal) return null;

  const isRoleBlocked = Boolean(user && !hasAdminDbAccess(user.role, user.temporaryAdminClearance));

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isRoleBlocked) {
      setError(`Access denied for role "${user?.role}". Admin DB is restricted to Admin (Admin Assistant / Executive), Operations Manager, and CEO roles.`);
      return;
    }

    if (!passcode.trim()) {
      setError("Please enter the administrator security key.");
      return;
    }

    const success = verifyAndEnableAdmin(passcode);
    if (!success) {
      setError("Access denied. The security key provided is incorrect.");
    } else {
      setPasscode("");
      setError(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/85 backdrop-blur-sm animate-in fade-in duration-150">
      <div className="relative w-full max-w-md bg-slate-900 border border-slate-700 rounded-sm p-5 sm:p-6 shadow-2xl text-white space-y-5">
        {/* Close Button */}
        <button
          type="button"
          onClick={() => {
            setShowAdminPasscodeModal(false);
            setError(null);
            setPasscode("");
          }}
          className="absolute top-3 right-3 p-1.5 text-slate-400 hover:text-white bg-slate-950 border border-slate-800 hover:border-slate-600 rounded-sm transition-colors cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>

        {/* Header Icon */}
        <div className="flex items-center gap-3 pr-8">
          <div className="w-10 h-10 bg-amber-500/10 border border-amber-500/40 rounded-sm flex items-center justify-center text-amber-400 shrink-0">
            <ShieldCheck className="w-5 h-5" />
          </div>
          <div>
            <h3 className="text-sm font-bold uppercase tracking-[0.06em] text-white">
              Admin Verification
            </h3>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Clearance required for inventory &amp; branch controls
            </p>
          </div>
        </div>

        {isRoleBlocked ? (
          <div className="space-y-3">
            <div className="bg-rose-500/10 border border-rose-500/40 rounded-sm p-3.5 text-rose-200 text-xs space-y-1.5">
              <div className="flex items-center gap-1.5 font-semibold text-rose-300 uppercase tracking-wider text-[11px]">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 flex-shrink-0" />
                <span>Access Restricted by Role</span>
              </div>
              <p className="leading-relaxed text-rose-200/90">
                Role <strong className="text-white">{user?.role}</strong> has branch-only access. Admin DB requires <strong>Admin</strong>, <strong>Operations Manager</strong>, or <strong>CEO</strong> clearance.
              </p>
            </div>
            <button
              type="button"
              onClick={() => {
                setShowAdminPasscodeModal(false);
                setError(null);
                setPasscode("");
              }}
              className="w-full py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs uppercase tracking-wider rounded-sm transition-colors cursor-pointer"
            >
              Close
            </button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3.5">
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold text-slate-400 uppercase tracking-[0.07em] block">
                Admin Security Passcode
              </label>
              <div className="relative flex items-center">
                <KeyRound className="w-4 h-4 text-slate-500 absolute left-3 pointer-events-none" />
                <input
                  type={showPassword ? "text" : "password"}
                  value={passcode}
                  onChange={(e) => {
                    setPasscode(e.target.value);
                    if (error) setError(null);
                  }}
                  placeholder="Enter authorized admin key"
                  autoFocus
                  className="w-full pl-9 pr-9 py-2 bg-slate-950 text-white placeholder-slate-500 text-sm rounded-sm border border-slate-700 focus:ring-1 focus:ring-amber-500 focus:border-amber-500 outline-none transition-colors"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-2.5 text-slate-400 hover:text-slate-200 transition-colors p-1 cursor-pointer"
                  aria-label="Toggle password visibility"
                >
                  {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                </button>
              </div>
            </div>

            {error && (
              <div className="bg-rose-500/10 border border-rose-500/40 rounded-sm p-2.5 text-rose-300 text-xs flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 flex-shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="pt-1 flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowAdminPasscodeModal(false);
                  setError(null);
                  setPasscode("");
                }}
                className="flex-1 py-2 bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-300 font-semibold text-xs uppercase tracking-wider rounded-sm transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="flex-1 py-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs uppercase tracking-wider rounded-sm border border-amber-400 transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Lock className="w-3.5 h-3.5" />
                <span>Verify</span>
              </button>
            </div>
          </form>
        )}

        <div className="pt-3 border-t border-slate-800 text-[11px] text-slate-400 flex items-center gap-2">
          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>Authorized Admin, Operations Manager, and CEO accounts receive clearance upon sign-in.</span>
        </div>
      </div>
    </div>
  );
};
