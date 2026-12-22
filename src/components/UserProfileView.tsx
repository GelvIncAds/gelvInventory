import React, { useState, useEffect } from "react";
import { BranchRequest } from "../types";
import { useAuth } from "../context/AuthContext";
import { hasAdminDbAccess, hasActiveTemporaryClearance } from "../utils/roleAccess";
import {
  User,
  Mail,
  Building2,
  Briefcase,
  ShieldCheck,
  Calendar,
  Clock,
  FileJson,
  Download,
  Copy,
  Check,
  LogOut,
  Settings,
  Package,
  Layers,
  ArrowRight,
  Sparkles,
  ExternalLink,
  Shield,
  KeyRound,
  FileText,
  RefreshCcw,
  Store,
  MapPin
} from "lucide-react";
import { OFFICIAL_BRANCHES } from "../data/branches";

interface UserProfileViewProps {
  onNavigate: (tab: "catalog" | "requests" | "admin" | "profile" | "settings") => void;
}

export const UserProfileView: React.FC<UserProfileViewProps> = ({ onNavigate }) => {
  const { user, isAdmin, logout } = useAuth();

  const [provisioningJson, setProvisioningJson] = useState<{ fileName: string; data: any } | null>(null);
  const [isLoadingJson, setIsLoadingJson] = useState<boolean>(false);
  const [copiedJson, setCopiedJson] = useState<boolean>(false);
  const [userRequests, setUserRequests] = useState<BranchRequest[]>([]);
  const [isLoadingRequests, setIsLoadingRequests] = useState<boolean>(false);

  // Fetch individual user provisioning JSON and their recent branch requests
  useEffect(() => {
    if (!user) return;

    // Fetch Provisioning JSON record
    const fetchJson = async () => {
      setIsLoadingJson(true);
      try {
        const lookupKey = user.email || user.id;
        const res = await fetch(`/api/admin/provisioned-users/by-id/${encodeURIComponent(lookupKey)}`);
        const json = await res.json();
        if (json.success && json.data) {
          setProvisioningJson({ fileName: json.fileName, data: json.data });
        } else {
          // Fallback JSON payload
          setProvisioningJson({
            fileName: `${user.id || "EMP"}_${user.email.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`,
            data: {
              employeeId: user.id || "EMP-LOCAL",
              name: user.name,
              email: user.email,
              branchName: user.branchName || "GELV INC Advertising",
              branchCode: user.branchCode || "GELV-01",
              role: user.role || "Branch Staff",
              authProvider: user.authProvider || (user.picture.includes("google") ? "google" : "password"),
              createdAt: user.createdAt || new Date().toISOString(),
              lastLogin: user.lastLogin || new Date().toISOString(),
            }
          });
        }
      } catch (err) {
        console.warn("Could not load user provisioning JSON:", err);
      } finally {
        setIsLoadingJson(false);
      }
    };

    // Fetch user recent requisitions
    const fetchRequests = async () => {
      setIsLoadingRequests(true);
      try {
        const headers: Record<string, string> = {};
        if (user.email) headers["x-user-email"] = user.email;
        if (user.role) headers["x-user-role"] = user.role;
        if (user.branchCode) headers["x-user-branch-code"] = user.branchCode;
        if (user.branchName) headers["x-user-branch-name"] = user.branchName;
        if (isAdmin) headers["x-admin-session"] = "true";

        const res = await fetch("/api/branch-requests", { headers });
        const json = await res.json();
        if (json.success && Array.isArray(json.data)) {
          const canViewAll = hasAdminDbAccess(user.role, user.temporaryAdminClearance);
          const matching = canViewAll
            ? json.data
            : json.data.filter(
                (r: BranchRequest) =>
                  (user.branchCode && r.branchCode && r.branchCode.toLowerCase() === user.branchCode.toLowerCase()) ||
                  (user.branchName && r.branchName && r.branchName.toLowerCase() === user.branchName.toLowerCase())
              );
          setUserRequests(matching.slice(0, 5));
        }
      } catch (err) {
        console.warn("Could not load user branch requests:", err);
      } finally {
        setIsLoadingRequests(false);
      }
    };

    fetchJson();
    fetchRequests();
  }, [user]);

  if (!user) {
    return (
      <div className="max-w-lg mx-auto py-16 text-center animate-in fade-in">
        <div className="w-12 h-12 rounded-sm bg-slate-900 border border-slate-800 text-slate-500 flex items-center justify-center mx-auto mb-4">
          <User className="w-6 h-6" />
        </div>
        <h2 className="text-sm font-bold uppercase tracking-[0.06em] text-white mb-1.5">No Active User Session</h2>
        <p className="text-xs text-slate-400 mb-5">
          Sign in with your Google account or corporate credentials to view your profile.
        </p>
        <button
          onClick={() => onNavigate("catalog")}
          className="px-4 py-2 bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold uppercase tracking-[0.05em] rounded-sm transition-colors"
        >
          Return to Inventory Catalog
        </button>
      </div>
    );
  }

  const branchInfo = OFFICIAL_BRANCHES.find(
    (b) => b.name === user.branchName || b.code === user.branchCode
  ) || OFFICIAL_BRANCHES[0];

  const handleCopyJson = () => {
    if (!provisioningJson?.data) return;
    navigator.clipboard.writeText(JSON.stringify(provisioningJson.data, null, 2));
    setCopiedJson(true);
    setTimeout(() => setCopiedJson(false), 2000);
  };

  const handleDownloadJson = () => {
    if (!provisioningJson) return;
    const jsonString = `data:text/json;charset=utf-8,${encodeURIComponent(
      JSON.stringify(provisioningJson.data, null, 2)
    )}`;
    const downloadAnchor = document.createElement("a");
    downloadAnchor.setAttribute("href", jsonString);
    downloadAnchor.setAttribute("download", provisioningJson.fileName || "employee_profile.json");
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  return (
    <div className="max-w-5xl mx-auto space-y-5 animate-in fade-in duration-200 pb-10">
      {/* Profile Header Card */}
      <div className="rounded-sm bg-slate-900 border border-slate-800 p-5">
        <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="flex items-center space-x-4">
            <div className="relative shrink-0">
              <img
                src={user.picture}
                alt={user.name}
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-sm object-cover border border-slate-700 bg-slate-800"
              />
              <div className="absolute -bottom-1 -right-1 bg-emerald-500 text-slate-950 p-0.5 rounded-sm" title="Account Active & Verified">
                <ShieldCheck className="w-3.5 h-3.5" />
              </div>
            </div>

            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <h1 className="text-lg font-bold text-white tracking-tight">
                  {user.name}
                </h1>
                <span className="text-slate-700">·</span>
                {hasAdminDbAccess(user.role, user.temporaryAdminClearance) && isAdmin ? (
                  hasActiveTemporaryClearance(user.temporaryAdminClearance) && !hasAdminDbAccess(user.role) ? (
                    <span className="text-[10px] font-mono uppercase tracking-[0.05em] text-amber-400">
                      Temp Admin (Until {new Date(user.temporaryAdminClearance!.expiresAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })})
                    </span>
                  ) : (
                    <span className="text-[10px] font-mono uppercase tracking-[0.05em] text-amber-400">
                      Admin DB Authorized
                    </span>
                  )
                ) : (
                  <span className="text-[10px] font-mono uppercase tracking-[0.05em] text-slate-400">
                    Branch Access
                  </span>
                )}
                <span className="text-slate-700">·</span>
                <span className="text-[10px] font-mono uppercase tracking-[0.05em] text-emerald-400 inline-flex items-center gap-1">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                  Active
                </span>
              </div>

              <p className="text-xs text-slate-400 font-mono mt-1 flex items-center gap-1.5">
                <Mail className="w-3.5 h-3.5 text-slate-500" />
                <span>{user.email}</span>
              </p>

              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-2 text-[11px] text-slate-300">
                <span className="inline-flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-sky-400" />
                  <span>{user.branchName || "GELV INC HQ"} <span className="font-mono text-slate-500">({user.branchCode || "GELV-01"})</span></span>
                </span>
                <span className="text-slate-700">·</span>
                <span className="inline-flex items-center gap-1.5 text-sky-300">
                  <Briefcase className="w-3.5 h-3.5 text-sky-400" />
                  <span>{user.role || "Branch Manager"}</span>
                </span>
              </div>
            </div>
          </div>

          {/* Header Action Buttons */}
          <div className="flex flex-wrap sm:flex-col gap-1.5 w-full sm:w-auto shrink-0">
            <button
              onClick={() => onNavigate("settings")}
              className="flex-1 sm:flex-initial px-3.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.04em] border border-slate-700 transition-colors flex items-center justify-center space-x-1.5"
            >
              <Settings className="w-3.5 h-3.5 text-slate-400" />
              <span>Settings</span>
            </button>
            <button
              onClick={async () => {
                await logout();
                onNavigate("catalog");
              }}
              className="flex-1 sm:flex-initial px-3.5 py-1.5 rounded-sm bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[11px] font-semibold uppercase tracking-[0.04em] transition-colors flex items-center justify-center space-x-1.5"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Log Out</span>
            </button>
          </div>
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        <div className="lg:col-span-2 space-y-5">
          {/* Credentials Card */}
          <div className="bg-slate-900 border border-slate-800 rounded-sm p-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-4">
              <div className="flex items-center space-x-2.5">
                <Shield className="w-4 h-4 text-sky-400" />
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-[0.07em] text-white">Employment &amp; Branch Credentials</h3>
                  <p className="text-[11px] text-slate-500">Official company record and authorized role</p>
                </div>
              </div>
              <span className="text-[10px] font-mono text-sky-400">
                {user.branchCode || "GELV-01"}
              </span>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-sm bg-slate-950 border border-slate-800">
                <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-[0.06em] block mb-1">
                  Official Role
                </span>
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Briefcase className="w-3.5 h-3.5 text-sky-400" />
                  {user.role || "Branch Personnel"}
                </span>
              </div>

              <div className="p-3 rounded-sm bg-slate-950 border border-slate-800">
                <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-[0.06em] block mb-1">
                  Assigned Branch
                </span>
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Building2 className="w-3.5 h-3.5 text-amber-400" />
                  {user.branchName || "GELV INC Advertising"}
                </span>
                {branchInfo?.location && (
                  <p className="text-[10px] text-slate-500 mt-1 flex items-center gap-1 truncate">
                    <MapPin className="w-3 h-3 shrink-0" />
                    <span className="truncate">{branchInfo.location}</span>
                  </p>
                )}
              </div>

              <div className="p-3 rounded-sm bg-slate-950 border border-slate-800">
                <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-[0.06em] block mb-1">
                  Authentication
                </span>
                <span className="text-xs font-bold text-white flex items-center gap-1.5">
                  <KeyRound className="w-3.5 h-3.5 text-emerald-400" />
                  {user.picture.includes("google") ? "Google SSO" : "Email & Password"}
                </span>
              </div>

              <div className="p-3 rounded-sm bg-slate-950 border border-slate-800">
                <span className="text-[10px] font-semibold text-slate-500 uppercase tracking-[0.06em] block mb-1">
                  System User ID
                </span>
                <span className="text-[11px] font-mono text-slate-300 truncate block">
                  {user.id || "ID-AUTO-RESOLVED"}
                </span>
              </div>
            </div>

            <div className="mt-4 pt-4 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                onClick={() => onNavigate("requests")}
                className="p-2.5 rounded-sm bg-sky-600/15 hover:bg-sky-600/25 border border-sky-500/40 text-sky-300 text-xs font-semibold transition-colors flex items-center justify-between"
              >
                <div className="flex items-center space-x-2">
                  <Building2 className="w-3.5 h-3.5 text-sky-400" />
                  <span>Submit Branch Requisition</span>
                </div>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>

              <button
                onClick={() => onNavigate("catalog")}
                className="p-2.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition-colors flex items-center justify-between"
              >
                <div className="flex items-center space-x-2">
                  <Package className="w-3.5 h-3.5 text-amber-400" />
                  <span>Explore Inventory Catalog</span>
                </div>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Recent Branch Requisitions */}
          <div className="bg-slate-900 border border-slate-800 rounded-sm p-5">
            <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-3.5">
              <div className="flex items-center space-x-2.5">
                <FileText className="w-4 h-4 text-amber-400" />
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-[0.07em] text-white">Recent Branch Requisitions</h3>
                  <p className="text-[11px] text-slate-500">Submitted from your profile &amp; branch</p>
                </div>
              </div>
              <button
                onClick={() => onNavigate("requests")}
                className="text-[11px] font-semibold uppercase tracking-[0.04em] text-sky-400 hover:text-sky-300 transition-colors flex items-center gap-1"
              >
                <span>View All</span>
                <ArrowRight className="w-3 h-3" />
              </button>
            </div>

            {isLoadingRequests ? (
              <div className="py-6 text-center text-slate-400 text-xs flex items-center justify-center space-x-2">
                <RefreshCcw className="w-3.5 h-3.5 animate-spin text-sky-400" />
                <span>Loading activity history...</span>
              </div>
            ) : userRequests.length === 0 ? (
              <div className="py-6 text-center text-slate-500 text-xs">
                No branch requisitions recorded yet.
              </div>
            ) : (
              <div className="divide-y divide-slate-800 border border-slate-800 rounded-sm bg-slate-950">
                {userRequests.map((req) => (
                  <div
                    key={req.id}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-mono font-bold text-white">{req.id}</span>
                        <span className="text-slate-700">·</span>
                        <span
                          className={`font-mono text-[10px] uppercase ${
                            req.status === "Approved & Dispatched" || req.status === "Completed"
                              ? "text-emerald-400"
                              : req.status === "Declined"
                              ? "text-rose-400"
                              : "text-amber-400"
                          }`}
                        >
                          {req.status}
                        </span>
                        <span className="text-slate-700">·</span>
                        <span className="text-slate-500 tabular-nums">{req.items?.length || 0} items</span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5 truncate">
                        {req.purpose || "Branch Operations"}
                      </p>
                    </div>

                    <div className="text-slate-500 font-mono text-[10px] shrink-0">
                      {new Date(req.createdAt).toLocaleDateString()}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Right Column: Provisioning JSON Record */}
        <div className="space-y-4">
          <div className="bg-slate-900 border border-slate-800 rounded-sm p-5 flex flex-col">
            <div className="flex items-center space-x-2.5 pb-3 border-b border-slate-800 mb-3">
              <FileJson className="w-4 h-4 text-sky-400" />
              <div>
                <h3 className="text-xs font-bold uppercase tracking-[0.07em] text-white">Provisioning JSON</h3>
                <p className="text-[10px] text-slate-500">Account provisioning record</p>
              </div>
            </div>

            <div className="text-[11px] text-slate-400 mb-2.5 space-y-1">
              <div className="flex items-center justify-between gap-2">
                <span>File:</span>
                <span className="font-mono text-sky-300 truncate max-w-[170px]">
                  {provisioningJson?.fileName || "employee.json"}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span>Path:</span>
                <span className="font-mono text-slate-500 text-[10px]">.data/provisioned_users/</span>
              </div>
            </div>

            <div className="p-3 rounded-sm bg-slate-950 border border-slate-800 font-mono text-[10px] text-sky-200/90 max-h-72 overflow-y-auto mb-3 select-all">
              {isLoadingJson ? (
                <div className="py-6 text-center text-slate-500">Loading JSON payload...</div>
              ) : (
                <pre className="whitespace-pre-wrap">
                  {provisioningJson?.data ? JSON.stringify(provisioningJson.data, null, 2) : "No JSON generated"}
                </pre>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 mt-auto">
              <button
                type="button"
                onClick={handleCopyJson}
                className="py-1.5 px-3 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold border border-slate-700 transition-colors flex items-center justify-center space-x-1.5"
              >
                {copiedJson ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                <span>{copiedJson ? "Copied" : "Copy"}</span>
              </button>

              <button
                type="button"
                onClick={handleDownloadJson}
                className="py-1.5 px-3 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold transition-colors flex items-center justify-center space-x-1.5"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download</span>
              </button>
            </div>
          </div>

          <div className="bg-slate-900 border border-slate-800 rounded-sm p-4 text-[11px] text-slate-400 space-y-1.5">
            <div className="flex items-center space-x-2 text-slate-200 font-semibold uppercase tracking-[0.05em]">
              <Sparkles className="w-3.5 h-3.5 text-sky-400" />
              <span>GELV INC Network</span>
            </div>
            <p className="leading-relaxed">
              Contact HQ Operations Administrator to update your assigned branch or designation.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
