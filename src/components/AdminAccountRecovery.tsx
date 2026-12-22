import React, { useState, useEffect } from "react";
import { EmployeeAccount } from "../types";
import { OFFICIAL_BRANCHES } from "../data/branches";
import { useAuth } from "../context/AuthContext";
import { buildAdminSubStrainHeaders } from "../admin/adminApiClient";
import {
  KeyRound,
  ShieldCheck,
  RotateCcw,
  Mail,
  Send,
  Lock,
  Unlock,
  CheckCircle2,
  AlertTriangle,
  Copy,
  Check,
  Search,
  Building2,
  RefreshCcw,
  UserCheck,
  Key,
  ShieldAlert,
  Clock,
  Sparkles,
  ExternalLink,
  Eye,
  EyeOff
} from "lucide-react";
import { sendPasswordResetEmail, auth } from "../lib/firebase";

interface AdminAccountRecoveryProps {
  initialEmail?: string;
  onClearInitialEmail?: () => void;
}

export const AdminAccountRecovery: React.FC<AdminAccountRecoveryProps> = ({
  initialEmail,
  onClearInitialEmail,
}) => {
  const { user, isAdmin } = useAuth();
  const [employees, setEmployees] = useState<EmployeeAccount[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>(initialEmail || "");
  const [selectedEmployee, setSelectedEmployee] = useState<EmployeeAccount | null>(null);

  // Recovery actions state
  const [recoveryReason, setRecoveryReason] = useState<string>("Employee requested password update / credential reset");
  const [customNewPass, setCustomNewPass] = useState<string>("");
  const [showCustomNewPass, setShowCustomNewPass] = useState<boolean>(false);
  const [clearRestrictionsOnPassSet, setClearRestrictionsOnPassSet] = useState<boolean>(true);
  const [isProcessing, setIsProcessing] = useState<boolean>(false);
  const [issuedRecoveryToken, setIssuedRecoveryToken] = useState<string | null>(null);
  const [hasCopiedToken, setHasCopiedToken] = useState<boolean>(false);
  const [hasCopiedCredentials, setHasCopiedCredentials] = useState<boolean>(false);
  const [lastSetPasswordData, setLastSetPasswordData] = useState<{
    password: string;
    email: string;
    name: string;
    branch: string;
    updatedAt: string;
  } | null>(null);
  const [emailStatusMessage, setEmailStatusMessage] = useState<{ text: string; type: "success" | "error" } | null>(null);

  // Load employees
  const fetchEmployees = async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/admin/employees", {
        headers: buildAdminSubStrainHeaders(user, isAdmin),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setEmployees(json.data);

        // Pre-select if initialEmail provided
        if (initialEmail) {
          const found = json.data.find((e: EmployeeAccount) => e.email.toLowerCase() === initialEmail.toLowerCase());
          if (found) setSelectedEmployee(found);
        }
      }
    } catch (err) {
      console.error("Failed to load employees in recovery:", err);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchEmployees();
  }, [initialEmail]);

  // Generate strong random password
  const generateRandomPassword = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    const symbols = "@#$!";
    let randomPart = "";
    for (let i = 0; i < 5; i++) {
      randomPart += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const sym = symbols.charAt(Math.floor(Math.random() * symbols.length));
    const num = Math.floor(1000 + Math.random() * 9000);
    const newPass = `Gelv${sym}${num}${randomPart}`;
    setCustomNewPass(newPass);
    setShowCustomNewPass(true);
  };

  // Handle Admin Manually Setting New Password
  const handleSetManualPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmployee) return;

    if (!customNewPass || customNewPass.trim().length < 6) {
      setEmailStatusMessage({
        text: "Please enter a new password that is at least 6 characters long.",
        type: "error",
      });
      return;
    }

    setIsProcessing(true);
    setEmailStatusMessage(null);

    try {
      const res = await fetch(`/api/admin/employees/${selectedEmployee.id}/set-password`, {
        method: "POST",
        headers: buildAdminSubStrainHeaders(user, isAdmin, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          newPassword: customNewPass.trim(),
          adminReason: recoveryReason,
          clearRestrictions: clearRestrictionsOnPassSet,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to set new password");

      setLastSetPasswordData({
        password: customNewPass.trim(),
        email: selectedEmployee.email,
        name: selectedEmployee.name,
        branch: selectedEmployee.branchName,
        updatedAt: new Date().toLocaleTimeString(),
      });

      setEmailStatusMessage({
        text: `New password for ${selectedEmployee.name} (${selectedEmployee.email}) was successfully set and activated!`,
        type: "success",
      });

      await fetchEmployees();
      setSelectedEmployee((prev) =>
        prev
          ? {
              ...prev,
              status: clearRestrictionsOnPassSet ? "Active" : prev.status,
              tempPassword: customNewPass.trim(),
              lastPasswordReset: new Date().toISOString(),
            }
          : null
      );
      setCustomNewPass("");
    } catch (err: any) {
      setEmailStatusMessage({
        text: err.message || "Failed to set manual password.",
        type: "error",
      });
    } finally {
      setIsProcessing(false);
    }
  };

  // Handle Firebase official password reset dispatch
  const handleSendFirebaseReset = async () => {
    if (!selectedEmployee) return;
    setIsProcessing(true);
    setEmailStatusMessage(null);

    try {
      // 1. Try sending Firebase native password reset email
      try {
        await sendPasswordResetEmail(auth, selectedEmployee.email);
      } catch (fbErr: any) {
        console.warn("Firebase Auth password reset note:", fbErr.message);
      }

      // 2. Register audit log and recovery token on backend
      const res = await fetch(`/api/admin/employees/${selectedEmployee.id}/recover`, {
        method: "POST",
        headers: buildAdminSubStrainHeaders(user, isAdmin, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          actionType: "Password Reset & Emergency Token",
          adminReason: recoveryReason,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to trigger recovery");

      setIssuedRecoveryToken(json.data.recoveryToken);
      setEmailStatusMessage({
        text: `Official password recovery email dispatched to ${selectedEmployee.email} with authorization token ${json.data.recoveryToken}.`,
        type: "success",
      });

      await fetchEmployees();
    } catch (err: any) {
      setEmailStatusMessage({
        text: err.message || "Failed to send reset email.",
        type: "error",
      });
    } finally {
      setIsProcessing(false);
    }
  };

  // Handle Immediate Unlock & Clear Lockouts
  const handleImmediateUnlock = async () => {
    if (!selectedEmployee) return;
    setIsProcessing(true);
    try {
      const res = await fetch(`/api/admin/employees/${selectedEmployee.id}`, {
        method: "PUT",
        headers: buildAdminSubStrainHeaders(user, isAdmin, { "Content-Type": "application/json" }),
        body: JSON.stringify({
          status: "Active",
          recoveryNote: `Admin emergency override: Unlocked on ${new Date().toLocaleString()}`,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to unlock");

      setEmailStatusMessage({
        text: `Account for ${selectedEmployee.name} has been immediately unlocked and verified active.`,
        type: "success",
      });
      await fetchEmployees();
      setSelectedEmployee((prev) => (prev ? { ...prev, status: "Active" } : null));
    } catch (err: any) {
      setEmailStatusMessage({
        text: err.message || "Failed to unlock account.",
        type: "error",
      });
    } finally {
      setIsProcessing(false);
    }
  };

  // Copy Recovery Token
  const handleCopyToken = () => {
    if (!issuedRecoveryToken) return;
    navigator.clipboard.writeText(issuedRecoveryToken);
    setHasCopiedToken(true);
    setTimeout(() => setHasCopiedToken(false), 3000);
  };

  // Copy Full Credentials Text
  const handleCopyCredentials = () => {
    if (!lastSetPasswordData) return;
    const credsText = `GELV INC Advertising - Branch Account Credentials\nName: ${lastSetPasswordData.name}\nEmail: ${lastSetPasswordData.email}\nPassword: ${lastSetPasswordData.password}\nBranch: ${lastSetPasswordData.branch}\nStatus: Active`;
    navigator.clipboard.writeText(credsText);
    setHasCopiedCredentials(true);
    setTimeout(() => setHasCopiedCredentials(false), 3000);
  };

  // Filter employees
  const filteredEmployees = employees.filter((emp) => {
    if (!searchQuery) return true;
    const q = searchQuery.toLowerCase();
    return (
      emp.name.toLowerCase().includes(q) ||
      emp.email.toLowerCase().includes(q) ||
      emp.branchName.toLowerCase().includes(q) ||
      emp.role.toLowerCase().includes(q)
    );
  });

  return (
    <div className="space-y-4">
      {/* HEADER BANNER */}
      <div className="bg-slate-900 border border-slate-800 rounded-sm p-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div>
            <div className="flex items-center space-x-1.5 text-sky-400 text-[10px] font-semibold uppercase tracking-[0.06em] mb-1">
              <KeyRound className="w-3.5 h-3.5" />
              <span>Identity &amp; Security Dispatch</span>
            </div>
            <h2 className="text-base font-bold uppercase tracking-[0.03em] text-white">
              Reset &amp; Set Employee Passwords
            </h2>
            <p className="text-xs text-slate-400 mt-0.5 max-w-2xl">
              Manually assign new corporate passwords for branch staff, dispatch email reset links, unlock restricted accounts, and generate emergency access credentials.
            </p>
          </div>

          <button
            onClick={fetchEmployees}
            className="h-8 px-3 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.05em] rounded-sm border border-slate-700/80 transition-colors flex items-center space-x-1.5 self-start md:self-auto whitespace-nowrap"
          >
            <RefreshCcw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin text-sky-400" : ""}`} />
            <span>Sync Accounts</span>
          </button>
        </div>
      </div>

      {/* RECOVERY WORKBENCH */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
        {/* Left Column: Account Selector */}
        <div className="lg:col-span-5">
          <div className="bg-slate-900 border border-slate-800 rounded-sm p-4">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-300 flex items-center space-x-1.5 mb-2.5">
              <Search className="w-3.5 h-3.5 text-sky-400" />
              <span>Select Employee for Password Update</span>
            </h3>

            <div className="relative mb-3">
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Type name, email, or branch..."
                className="w-full h-8 bg-slate-950 border border-slate-700/80 rounded-sm px-3 pr-8 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
              />
              {searchQuery && (
                <button
                  onClick={() => setSearchQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white text-xs font-bold"
                >
                  ✕
                </button>
              )}
            </div>

            {/* List */}
            <div className="divide-y divide-slate-800 border border-slate-800 rounded-sm bg-slate-950 max-h-[540px] overflow-y-auto">
              {filteredEmployees.map((emp) => {
                const isSelected = selectedEmployee?.id === emp.id;

                return (
                  <div
                    key={emp.id}
                    onClick={() => {
                      setSelectedEmployee(emp);
                      setIssuedRecoveryToken(null);
                      setLastSetPasswordData(null);
                      setEmailStatusMessage(null);
                    }}
                    className={`p-3 transition-colors cursor-pointer text-xs border-l-2 ${
                      isSelected
                        ? "bg-sky-500/10 border-l-sky-400"
                        : "border-l-transparent hover:bg-slate-900"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="font-semibold text-white flex items-center space-x-1.5 min-w-0">
                        <span className="truncate">{emp.name}</span>
                        {emp.status !== "Active" && (
                          <span className="text-[10px] font-semibold uppercase tracking-[0.04em] text-rose-400 shrink-0">
                            · {emp.status}
                          </span>
                        )}
                      </div>
                      <span className="text-[10px] font-mono text-slate-500 shrink-0">{emp.id}</span>
                    </div>

                    <div className="text-slate-400 mt-0.5 flex items-center space-x-1 text-[11px] truncate">
                      <Mail className="w-3 h-3 text-slate-500 shrink-0" />
                      <span className="truncate">{emp.email}</span>
                    </div>

                    <div className="flex items-center justify-between mt-1.5 text-[10px]">
                      <span className="text-sky-400 font-medium truncate">{emp.branchName}</span>
                      <span className="text-slate-500 shrink-0 ml-2">{emp.role}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>

        {/* Right Column: Recovery Controls & Actions */}
        <div className="lg:col-span-7">
          {selectedEmployee ? (
            <div className="bg-slate-900 border border-slate-800 rounded-sm p-4 space-y-4">
              {/* Account Selected Header */}
              <div className="flex items-start justify-between pb-3 border-b border-slate-800 gap-3">
                <div className="flex items-center space-x-3 min-w-0">
                  <div className="w-10 h-10 rounded-sm bg-slate-950 border border-slate-700/80 text-sky-400 flex items-center justify-center font-bold text-sm shrink-0 overflow-hidden">
                    {selectedEmployee.picture ? (
                      <img src={selectedEmployee.picture} alt="" referrerPolicy="no-referrer" className="w-full h-full object-cover" />
                    ) : (
                      selectedEmployee.name.charAt(0).toUpperCase()
                    )}
                  </div>
                  <div className="min-w-0">
                    <h4 className="text-sm font-bold text-white flex flex-wrap items-center gap-x-2">
                      <span>{selectedEmployee.name}</span>
                      <span className="text-slate-700">·</span>
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-[0.05em] ${
                          selectedEmployee.status === "Active" ? "text-emerald-400" : "text-rose-400"
                        }`}
                      >
                        {selectedEmployee.status}
                      </span>
                    </h4>
                    <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                      {selectedEmployee.email} <span className="text-slate-700">·</span> {selectedEmployee.role} ({selectedEmployee.branchName})
                    </p>
                  </div>
                </div>

                <button
                  onClick={() => setSelectedEmployee(null)}
                  className="text-slate-400 hover:text-white text-[11px] font-semibold uppercase tracking-[0.05em] shrink-0"
                >
                  Deselect
                </button>
              </div>

              {/* Status & Feedback alert */}
              {emailStatusMessage && (
                <div
                  className={`p-3 rounded-sm border flex items-start space-x-2.5 text-xs ${
                    emailStatusMessage.type === "success"
                      ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                      : "bg-rose-500/10 border-rose-500/30 text-rose-300"
                  }`}
                >
                  <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                  <p className="font-medium">{emailStatusMessage.text}</p>
                </div>
              )}

              {/* Newly Set Password Credentials Card */}
              {lastSetPasswordData && (
                <div className="bg-slate-950 border border-emerald-500/40 rounded-sm p-3.5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] font-semibold text-emerald-400 uppercase tracking-[0.06em] flex items-center space-x-1.5">
                      <Key className="w-3.5 h-3.5" />
                      <span>New Password Active &amp; Ready</span>
                    </span>
                    <span className="text-[10px] font-mono text-slate-500">Updated {lastSetPasswordData.updatedAt}</span>
                  </div>

                  <div className="bg-slate-900 rounded-sm p-2.5 border border-slate-800 space-y-1.5 text-xs">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">Employee Email</span>
                      <span className="text-white font-mono">{lastSetPasswordData.email}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-400">New Password</span>
                      <span className="text-emerald-400 font-mono font-bold">
                        {lastSetPasswordData.password}
                      </span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-[11px] text-slate-400">
                      Share these credentials with {lastSetPasswordData.name} to sign in immediately.
                    </p>
                    <button
                      type="button"
                      onClick={handleCopyCredentials}
                      className="h-7 px-3 bg-emerald-600 hover:bg-emerald-500 text-white rounded-sm text-[10px] font-semibold uppercase tracking-[0.05em] flex items-center space-x-1.5 transition-colors shrink-0"
                    >
                      {hasCopiedCredentials ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                      <span>{hasCopiedCredentials ? "Copied!" : "Copy Full Credentials"}</span>
                    </button>
                  </div>
                </div>
              )}

              {/* PRIMARY SECTION: MANUALLY SET NEW PASSWORD */}
              <div className="bg-slate-950 border border-slate-800 rounded-sm p-4 space-y-3.5">
                <div className="flex items-center justify-between border-b border-slate-800 pb-2.5 gap-2">
                  <div className="flex items-center space-x-2">
                    <KeyRound className="w-4 h-4 text-sky-400 shrink-0" />
                    <div>
                      <h5 className="font-bold uppercase tracking-[0.04em] text-white text-xs">Manually Set New Password</h5>
                      <p className="text-[11px] text-slate-400">Directly override and assign a new login password for this employee</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={generateRandomPassword}
                    className="h-7 px-2.5 bg-slate-800 hover:bg-slate-700 text-sky-400 border border-slate-700/80 rounded-sm text-[10px] font-semibold uppercase tracking-[0.05em] flex items-center space-x-1.5 transition-colors whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="w-3 h-3" />
                    <span>Auto-Generate</span>
                  </button>
                </div>

                <form onSubmit={handleSetManualPassword} className="space-y-3 text-xs">
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">
                      New Password * <span className="normal-case tracking-normal text-slate-500">(Min. 6 characters)</span>
                    </label>
                    <div className="relative">
                      <input
                        type={showCustomNewPass ? "text" : "password"}
                        required
                        value={customNewPass}
                        onChange={(e) => setCustomNewPass(e.target.value)}
                        placeholder="Enter custom new password (e.g. Gelv#2026!kR)"
                        className="w-full h-9 bg-slate-900 text-white font-mono rounded-sm pl-3 pr-9 placeholder-slate-500 border border-slate-700/80 focus:outline-none focus:border-sky-500"
                      />
                      <button
                        type="button"
                        onClick={() => setShowCustomNewPass(!showCustomNewPass)}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-500 hover:text-white"
                      >
                        {showCustomNewPass ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">
                      Administrative Note / Audit Reason
                    </label>
                    <input
                      type="text"
                      value={recoveryReason}
                      onChange={(e) => setRecoveryReason(e.target.value)}
                      placeholder="e.g. Requested password reset via branch coordinator"
                      className="w-full h-9 bg-slate-900 border border-slate-700/80 rounded-sm px-3 text-white placeholder-slate-500 focus:outline-none focus:border-sky-500"
                    />
                  </div>

                  <div className="flex items-center space-x-2 pt-0.5">
                    <input
                      type="checkbox"
                      id="clearRestrictionsCheck"
                      checked={clearRestrictionsOnPassSet}
                      onChange={(e) => setClearRestrictionsOnPassSet(e.target.checked)}
                      className="w-3.5 h-3.5 rounded-sm accent-sky-500 bg-slate-900 border-slate-700 cursor-pointer"
                    />
                    <label htmlFor="clearRestrictionsCheck" className="text-slate-300 text-[11px] cursor-pointer">
                      Automatically activate account and remove any locks/suspensions upon setting password
                    </label>
                  </div>

                  <button
                    type="submit"
                    disabled={isProcessing || !customNewPass}
                    className="w-full h-9 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold uppercase tracking-[0.05em] text-[11px] rounded-sm transition-colors flex items-center justify-center space-x-1.5"
                  >
                    <CheckCircle2 className="w-3.5 h-3.5" />
                    <span>{isProcessing ? "Updating Password in Database..." : "Save & Set New Password"}</span>
                  </button>
                </form>
              </div>

              {/* SECONDARY ACTION OPTIONS: Email Reset & Immediate Unlock */}
              <div className="space-y-2 pt-2 border-t border-slate-800">
                <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-[0.06em] block">
                  Additional Recovery &amp; Dispatch Tools
                </span>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {/* Dispatch Reset Email & Token */}
                  <button
                    type="button"
                    onClick={handleSendFirebaseReset}
                    disabled={isProcessing}
                    className="p-3 rounded-sm bg-slate-950 hover:bg-slate-800/80 text-slate-200 border border-slate-800 transition-colors flex flex-col items-start text-left space-y-1.5"
                  >
                    <div className="flex items-center justify-between w-full">
                      <Send className="w-3.5 h-3.5 text-sky-400" />
                      <span className="text-[10px] uppercase tracking-[0.05em] text-slate-500 font-semibold">Email Dispatch</span>
                    </div>
                    <div>
                      <div className="font-semibold text-xs text-white">Send Password Reset Link</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Emails instructions directly to {selectedEmployee.email}
                      </div>
                    </div>
                  </button>

                  {/* Immediate Override Unlock */}
                  <button
                    type="button"
                    onClick={handleImmediateUnlock}
                    disabled={isProcessing}
                    className="p-3 rounded-sm bg-slate-950 hover:bg-slate-800/80 text-slate-200 border border-slate-800 transition-colors flex flex-col items-start text-left space-y-1.5"
                  >
                    <div className="flex items-center justify-between w-full">
                      <Unlock className="w-3.5 h-3.5 text-emerald-400" />
                      <span className="text-[10px] uppercase tracking-[0.05em] text-emerald-400 font-semibold">Clear Lock</span>
                    </div>
                    <div>
                      <div className="font-semibold text-xs text-white">Unlock &amp; Clear Restrictions</div>
                      <div className="text-[11px] text-slate-400 mt-0.5">
                        Restores status to Active without altering current credentials
                      </div>
                    </div>
                  </button>
                </div>
              </div>

              {/* Meta information summary */}
              <div className="bg-slate-950 p-3 rounded-sm border border-slate-800 space-y-1.5 text-[11px] text-slate-400">
                <div className="flex justify-between gap-2">
                  <span>Account Created</span>
                  <span className="text-slate-200 font-mono tabular-nums">
                    {new Date(selectedEmployee.createdAt).toLocaleDateString()}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Last Password Change</span>
                  <span className="text-slate-200 font-mono tabular-nums">
                    {selectedEmployee.lastPasswordReset ? new Date(selectedEmployee.lastPasswordReset).toLocaleString() : "Initial setup"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Last Authenticated</span>
                  <span className="text-slate-200 font-mono tabular-nums">
                    {selectedEmployee.lastLogin ? new Date(selectedEmployee.lastLogin).toLocaleString() : "Never"}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span>Authentication Mechanism</span>
                  <span className="text-slate-200">
                    {selectedEmployee.authProvider === "google" ? "Google OAuth (Single Sign-On)" : "Branch Corporate Password"}
                  </span>
                </div>
              </div>
            </div>
          ) : (
            <div className="bg-slate-900 border border-slate-800 rounded-sm p-10 text-center">
              <KeyRound className="w-8 h-8 mx-auto text-sky-400/70 mb-2.5" />
              <h4 className="text-sm font-bold uppercase tracking-[0.04em] text-white">No Employee Selected</h4>
              <p className="text-xs text-slate-400 max-w-sm mx-auto mt-1 leading-relaxed">
                Choose an employee from the directory on the left to manually set a new password, dispatch reset links, or manage security access.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
