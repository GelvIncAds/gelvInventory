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
  ArrowLeft,
  Sun,
  Moon
} from "lucide-react";
import { applyTheme, getStoredTheme, ThemeMode } from "../utils/theme";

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
  const [themeMode, setThemeMode] = useState<ThemeMode>(() => getStoredTheme());

  const [pdfAutoDownload, setPdfAutoDownload] = useState<boolean>(() => {
    return localStorage.getItem("gelv_pdf_autodownload") !== "false";
  });

  const [notificationSound, setNotificationSound] = useState<boolean>(() => {
    return localStorage.getItem("gelv_sound_alerts") === "true";
  });

  const [savedSuccess, setSavedSuccess] = useState<boolean>(false);

  const handleSelectTheme = (mode: ThemeMode) => {
    setThemeMode(mode);
    applyTheme(mode, true);
  };

  const handleSaveSettings = (e: React.FormEvent) => {
    e.preventDefault();
    localStorage.setItem("gelv_pdf_autodownload", String(pdfAutoDownload));
    localStorage.setItem("gelv_sound_alerts", String(notificationSound));
    applyTheme(themeMode, true);

    setSavedSuccess(true);
    setTimeout(() => setSavedSuccess(false), 3000);
  };

  const handleClearCache = () => {
    if (window.confirm("Clear locally cached filters and temporary session preferences?")) {
      localStorage.removeItem("gelv_pref_branch");
      localStorage.removeItem("gelv_pdf_autodownload");
      localStorage.removeItem("gelv_theme_mode");
      setThemeMode("light");
      applyTheme("light", true);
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
        {/* Appearance / Theme Shader (Light Mode default, Dark Mode optional) */}
        <div className="bg-slate-900 border border-slate-800 rounded-sm p-5 space-y-4">
          <div className="flex items-center space-x-2.5 pb-3 border-b border-slate-800">
            {themeMode === "light" ? (
              <Sun className="w-4 h-4 text-amber-400" />
            ) : (
              <Moon className="w-4 h-4 text-sky-400" />
            )}
            <div>
              <h3 className="text-xs font-bold uppercase tracking-[0.07em] text-white">Display Shader &amp; Theme</h3>
              <p className="text-[11px] text-slate-500">Switch between Light Mode (default) and Dark Mode across the portal</p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => handleSelectTheme("light")}
              className={`p-3.5 rounded-sm border text-left transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                themeMode === "light"
                  ? "bg-sky-500/10 border-sky-500/60"
                  : "bg-slate-950 border-slate-800 hover:border-slate-700"
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-sm bg-[#ffffff] border border-[#cbd5e1] flex items-center justify-center text-[#d97706] shrink-0">
                  <Sun className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-white">Light Mode</div>
                  <div className="text-[11px] text-slate-400">Default bright industrial layout</div>
                </div>
              </div>
              {themeMode === "light" && (
                <span className="px-1.5 py-0.5 rounded-sm bg-sky-600 text-white text-[10px] font-semibold uppercase tracking-wider shrink-0">
                  Active
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => handleSelectTheme("dark")}
              className={`p-3.5 rounded-sm border text-left transition-colors cursor-pointer flex items-center justify-between gap-3 ${
                themeMode === "dark"
                  ? "bg-sky-500/10 border-sky-500/60"
                  : "bg-slate-950 border-slate-800 hover:border-slate-700"
              }`}
            >
              <div className="flex items-center gap-3">
                <div className="w-8 h-8 rounded-sm bg-[#0f172a] border border-[#334155] flex items-center justify-center text-[#38bdf8] shrink-0">
                  <Moon className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-semibold text-white">Dark Mode</div>
                  <div className="text-[11px] text-slate-400">Low-glare dark industrial layout</div>
                </div>
              </div>
              {themeMode === "dark" && (
                <span className="px-1.5 py-0.5 rounded-sm bg-sky-600 text-white text-[10px] font-semibold uppercase tracking-wider shrink-0">
                  Active
                </span>
              )}
            </button>
          </div>
        </div>

        {/* Section 1: Real-Time Sync */}
        <div className="bg-slate-900 border border-slate-800 rounded-sm p-5 space-y-4">
          <div className="flex items-center space-x-2.5 pb-3 border-b border-slate-800">
            <RefreshCw className="w-4 h-4 text-sky-400" />
            <div>
              <h3 className="text-xs font-bold uppercase tracking-[0.07em] text-white">Live Synchronization &amp; Inventory</h3>
              <p className="text-[11px] text-slate-500">Real-time inventory synchronization</p>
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
