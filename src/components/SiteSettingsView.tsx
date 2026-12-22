import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import {
  Settings,
  ShieldCheck,
  RefreshCw,
  Bell,
  Monitor,
  Database,
  Building2,
  Lock,
  LogOut,
  Save,
  Check,
  Smartphone,
  Eye,
  Sliders,
  SlidersHorizontal,
  Info,
  Clock,
  Sparkles,
  Layers,
  ArrowLeft
} from "lucide-react";
import { OFFICIAL_BRANCHES } from "../data/branches";

interface SiteSettingsViewProps {
  onNavigate: (tab: "catalog" | "requests" | "admin" | "profile" | "settings") => void;
  autoRefresh: boolean;
  setAutoRefresh: (val: boolean) => void;
}

export const SiteSettingsView: React.FC<SiteSettingsViewProps> = ({
  onNavigate,
  autoRefresh,
  setAutoRefresh,
}) => {
  const { user, isAdmin, logout } = useAuth();

  // Settings states stored in local storage
  const [preferredBranch, setPreferredBranch] = useState<string>(() => {
    return localStorage.getItem("gelv_pref_branch") || user?.branchName || OFFICIAL_BRANCHES[1].name;
  });

  const [pdfAutoDownload, setPdfAutoDownload] = useState<boolean>(() => {
    return localStorage.getItem("gelv_pdf_autodownload") !== "false";
  });

  const [lowStockAlertThreshold, setLowStockAlertThreshold] = useState<number>(() => {
    const saved = localStorage.getItem("gelv_low_stock_thresh");
    return saved ? parseInt(saved, 10) : 5;
  });

  const [notificationSound, setNotificationSound] = useState<boolean>(() => {
    return localStorage.getItem("gelv_sound_alerts") === "true";
  });

  const [savedSuccess, setSavedSuccess] = useState<boolean>(false);

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem("gelv_pref_branch", preferredBranch);
    localStorage.setItem("gelv_pdf_autodownload", String(pdfAutoDownload));
    localStorage.setItem("gelv_low_stock_thresh", String(lowStockAlertThreshold));
    localStorage.setItem("gelv_sound_alerts", String(notificationSound));

    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 3000);
  };

  const handleClearCache = () => {
    if (window.confirm("Clear locally cached filters and temporary session preferences?")) {
      localStorage.removeItem("gelv_pref_branch");
      localStorage.removeItem("gelv_pdf_autodownload");
      localStorage.removeItem("gelv_low_stock_thresh");
      alert("Local preferences reset to system defaults.");
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-5 animate-in fade-in duration-200 pb-10">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-slate-800">
        <div className="flex items-center space-x-3">
          <div className="w-9 h-9 rounded-sm bg-slate-900 border border-sky-500/40 flex items-center justify-center text-sky-400 shrink-0">
            <SlidersHorizontal className="w-4 h-4" />
          </div>
          <div>
            <h1 className="text-sm sm:text-base font-bold uppercase tracking-[0.06em] text-white">
              Site &amp; Portal Settings
            </h1>
            <p className="text-[11px] text-slate-400">
              Supply chain preferences, auto-sync parameters, and device session
            </p>
          </div>
        </div>

        <button
          onClick={() => onNavigate("profile")}
          className="px-3 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.04em] rounded-sm border border-slate-700 transition-colors flex items-center space-x-1.5 self-start sm:self-auto"
        >
          <ArrowLeft className="w-3.5 h-3.5" />
          <span>My Profile</span>
        </button>
      </div>

      {savedSuccess && (
        <div className="p-3 rounded-sm bg-emerald-500/10 border border-emerald-500/40 text-emerald-300 text-xs font-semibold flex items-center space-x-2">
          <Check className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>Settings saved and applied to your device.</span>
        </div>
      )}

      <form onSubmit={handleSaveSettings} className="space-y-4">
        {/* Section 1: Real-Time Sync */}
        <div className="bg-slate-900 border border-slate-800 rounded-sm p-5 space-y-4">
          <div className="flex items-center space-x-2.5 pb-3 border-b border-slate-800">
            <RefreshCw className="w-4 h-4 text-sky-400" />
            <div>
              <h3 className="text-xs font-bold uppercase tracking-[0.07em] text-white">Live Synchronization &amp; Inventory</h3>
              <p className="text-[11px] text-slate-500">Real-time sync and low-stock alerting</p>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between p-3.5 rounded-sm bg-slate-950 border border-slate-800 gap-4">
              <div>
                <label className="text-xs font-semibold text-white block">Auto-Sync Live Inventory</label>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Keep stock levels synced automatically across reloads and tabs
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={autoRefresh}
                  onChange={(e) => setAutoRefresh(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-slate-800 border border-slate-700 peer-focus:outline-none rounded-sm peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-300 peer-checked:after:bg-white after:rounded-sm after:h-4 after:w-4 after:transition-all peer-checked:bg-sky-600 peer-checked:border-sky-500"></div>
              </label>
            </div>

            <div className="p-3.5 rounded-sm bg-slate-950 border border-slate-800">
              <label className="text-xs font-semibold text-white block mb-1">
                Default Branch Pre-Selection
              </label>
              <p className="text-[11px] text-slate-400 mb-2.5">
                Pre-fill this branch when starting material requisitions
              </p>
              <select
                value={preferredBranch}
                onChange={(e) => setPreferredBranch(e.target.value)}
                className="w-full p-2 rounded-sm bg-slate-900 border border-slate-700/80 text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
              >
                {OFFICIAL_BRANCHES.map((b) => (
                  <option key={b.name} value={b.name}>
                    {b.name} ({b.code}) — {b.location}
                  </option>
                ))}
              </select>
            </div>

            <div className="p-3.5 rounded-sm bg-slate-950 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <label className="text-xs font-semibold text-white block">
                  Low Stock Warning Threshold
                </label>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Flag inventory assets when available units fall below this count
                </p>
              </div>
              <div className="flex items-center space-x-2">
                <input
                  type="number"
                  min={1}
                  max={50}
                  value={lowStockAlertThreshold}
                  onChange={(e) => setLowStockAlertThreshold(Math.max(1, parseInt(e.target.value, 10) || 1))}
                  className="w-20 p-2 rounded-sm bg-slate-900 border border-slate-700/80 text-center text-xs font-mono font-bold text-white tabular-nums focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                />
                <span className="text-[11px] font-mono text-slate-400">units</span>
              </div>
            </div>
          </div>
        </div>

        {/* Section 2: Requisitions & PDF */}
        <div className="bg-slate-900 border border-slate-800 rounded-sm p-5 space-y-4">
          <div className="flex items-center space-x-2.5 pb-3 border-b border-slate-800">
            <Bell className="w-4 h-4 text-amber-400" />
            <div>
              <h3 className="text-xs font-bold uppercase tracking-[0.07em] text-white">Requisitions &amp; Document Output</h3>
              <p className="text-[11px] text-slate-500">PDF downloads and dispatch alerts</p>
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center justify-between p-3.5 rounded-sm bg-slate-950 border border-slate-800 gap-4">
              <div>
                <label className="text-xs font-semibold text-white block">Auto-Download Requisition Slip (PDF)</label>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Trigger browser PDF download immediately upon submission
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={pdfAutoDownload}
                  onChange={(e) => setPdfAutoDownload(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-slate-800 border border-slate-700 peer-focus:outline-none rounded-sm peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-300 peer-checked:after:bg-white after:rounded-sm after:h-4 after:w-4 after:transition-all peer-checked:bg-sky-600 peer-checked:border-sky-500"></div>
              </label>
            </div>

            <div className="flex items-center justify-between p-3.5 rounded-sm bg-slate-950 border border-slate-800 gap-4">
              <div>
                <label className="text-xs font-semibold text-white block">Audio Feedback on Dispatch</label>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Play confirmation chime when requests are approved
                </p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer shrink-0">
                <input
                  type="checkbox"
                  checked={notificationSound}
                  onChange={(e) => setNotificationSound(e.target.checked)}
                  className="sr-only peer"
                />
                <div className="w-10 h-5 bg-slate-800 border border-slate-700 peer-focus:outline-none rounded-sm peer peer-checked:after:translate-x-5 after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-300 peer-checked:after:bg-white after:rounded-sm after:h-4 after:w-4 after:transition-all peer-checked:bg-sky-600 peer-checked:border-sky-500"></div>
              </label>
            </div>
          </div>
        </div>

        {/* Section 3: Device Security */}
        <div className="bg-slate-900 border border-slate-800 rounded-sm p-5 space-y-4">
          <div className="flex items-center space-x-2.5 pb-3 border-b border-slate-800">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <div>
              <h3 className="text-xs font-bold uppercase tracking-[0.07em] text-white">Device Security &amp; Session</h3>
              <p className="text-[11px] text-slate-500">Current connection and sign-out controls</p>
            </div>
          </div>

          <div className="p-3.5 rounded-sm bg-slate-950 border border-slate-800 space-y-2.5">
            <div className="flex items-center justify-between text-xs gap-2">
              <span className="text-slate-400 flex items-center gap-1.5">
                <Monitor className="w-3.5 h-3.5 text-sky-400" />
                <span>Environment</span>
              </span>
              <span className="text-slate-200 font-mono text-[11px]">Web Client (Secure Session)</span>
            </div>

            {user && (
              <>
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="text-slate-400 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-amber-400" />
                    <span>Signed In</span>
                  </span>
                  <span className="text-slate-100 font-medium text-[11px] truncate">{user.name} ({user.email})</span>
                </div>
                <div className="flex items-center justify-between text-xs gap-2">
                  <span className="text-slate-400 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-emerald-400" />
                    <span>Active Branch</span>
                  </span>
                  <span className="text-slate-100 font-medium text-[11px]">{user.branchName || "GELV INC Advertising"}</span>
                </div>
              </>
            )}

            <div className="pt-3 border-t border-slate-800 flex flex-wrap items-center justify-between gap-2.5">
              <button
                type="button"
                onClick={handleClearCache}
                className="text-[11px] font-semibold text-slate-400 hover:text-slate-200 transition-colors"
              >
                Clear Local Cache &amp; Reset
              </button>

              <button
                type="button"
                onClick={async () => {
                  await logout();
                  onNavigate("catalog");
                }}
                className="px-3 py-1.5 rounded-sm bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[11px] font-semibold uppercase tracking-[0.04em] transition-colors flex items-center space-x-1.5"
              >
                <LogOut className="w-3.5 h-3.5" />
                <span>Log Out</span>
              </button>
            </div>
          </div>
        </div>

        {/* Save Bar */}
        <div className="flex items-center justify-end space-x-2 pt-1">
          <button
            type="button"
            onClick={() => onNavigate("profile")}
            className="px-4 py-2 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-semibold uppercase tracking-[0.04em] transition-colors"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-5 py-2 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold uppercase tracking-[0.04em] transition-colors flex items-center space-x-1.5"
          >
            <Save className="w-3.5 h-3.5" />
            <span>Save Preferences</span>
          </button>
        </div>
      </form>
    </div>
  );
};
