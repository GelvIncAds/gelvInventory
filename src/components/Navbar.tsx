import React, { useState, useRef, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { hasAdminDbAccess } from "../utils/roleAccess";
import {
  Search,
  Database,
  ShieldAlert,
  LogOut,
  Radio,
  Building2,
  UserPlus,
  LogIn,
  ChevronDown,
  User,
  Settings,
  BookOpen
} from "lucide-react";

interface NavbarProps {
  activeTab: "landing" | "catalog" | "requests" | "notebook" | "admin" | "profile" | "settings";
  setActiveTab: (tab: "landing" | "catalog" | "requests" | "notebook" | "admin" | "profile" | "settings") => void;
  totalAvailableStock: number;
  isSyncing: boolean;
  onGoHome?: () => void;
}

export const Navbar: React.FC<NavbarProps> = ({
  activeTab,
  setActiveTab,
  totalAvailableStock,
  isSyncing,
  onGoHome,
}) => {
  const { 
    user, 
    isAdmin, 
    logout, 
    toggleAdminMode, 
    openSignInModal, 
    openSignUpModal 
  } = useAuth();

  const [dropdownOpen, setDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  const isRoleEligibleForAdmin = !user || hasAdminDbAccess(user.role, user.temporaryAdminClearance);
  const canUseAdminDb = Boolean(isAdmin && isRoleEligibleForAdmin);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target as Node)) {
        setDropdownOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  return (
    <header className="sticky top-0 z-40 bg-slate-900 text-white border-b border-slate-800 shadow-lg">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between h-16">
          
          {/* Logo & Agency Branding */}
          <div className="flex items-center space-x-3">
            <button
              type="button"
              onClick={() => (onGoHome ? onGoHome() : setActiveTab("landing"))}
              className="flex items-center gap-2 text-left whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-500 rounded-sm group cursor-pointer"
              title="Return to landing page"
            >
              <div className="w-8 h-8 rounded-sm bg-slate-800 border border-slate-600/80 flex items-center justify-center text-sky-400 group-hover:border-sky-500/80 group-hover:text-sky-300 transition-colors shrink-0">
                <Radio className="w-4 h-4" />
              </div>
              <div className="leading-none">
                <span className="text-sm font-bold uppercase tracking-[0.07em] text-slate-100">
                  GELV INC{" "}
                  <span className="text-sky-400 font-semibold tracking-[0.05em]">
                    Advertising
                  </span>
                </span>
              </div>
            </button>

            {/* Live Database Status Indicator */}
            <div className="hidden md:flex items-center space-x-2 bg-slate-800/80 border border-slate-700/60 rounded-full px-3 py-1 text-xs text-slate-300">
              <span className={`w-2 h-2 rounded-full ${isSyncing ? "bg-amber-400 animate-ping" : "bg-emerald-400"}`}></span>
              <span className="font-medium text-slate-200">
                DB Stock: <strong className="text-emerald-400">{totalAvailableStock}</strong> units active
              </span>
            </div>
          </div>

          {/* Navigation Links */}
          <nav className="hidden lg:flex items-center space-x-2">
            <button
              onClick={() => setActiveTab("catalog")}
              className={`flex items-center space-x-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium transition-all ${
                activeTab === "catalog"
                  ? "bg-blue-600 text-white shadow-md shadow-blue-600/30"
                  : "text-slate-300 hover:text-white hover:bg-slate-800"
              }`}
            >
              <Search className="w-4 h-4" />
              <span>Inventory Catalog</span>
            </button>

            <button
              onClick={() => setActiveTab("requests")}
              className={`flex items-center space-x-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium transition-all ${
                activeTab === "requests"
                  ? "bg-blue-600 text-white shadow-md shadow-blue-600/30"
                  : "text-slate-300 hover:text-white hover:bg-slate-800"
              }`}
            >
              <Building2 className="w-4 h-4 text-amber-400" />
              <span>Branch Request Portal</span>
            </button>

            {canUseAdminDb && (
              <button
                onClick={() => setActiveTab("notebook")}
                className={`flex items-center space-x-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium transition-all ${
                  activeTab === "notebook"
                    ? "bg-indigo-600 text-white shadow-md shadow-indigo-600/30"
                    : "text-slate-300 hover:text-white hover:bg-slate-800"
                }`}
              >
                <BookOpen className="w-4 h-4 text-indigo-400" />
                <span>NotebookLM</span>
              </button>
            )}

            {/* Admin DB Portal Tab - ONLY Visible for Authenticated Admin / Manager / CEO roles */}
            {canUseAdminDb && (
              <button
                onClick={() => setActiveTab("admin")}
                className={`flex items-center space-x-2 px-3.5 py-2 rounded-xl text-xs sm:text-sm font-medium transition-all ${
                  activeTab === "admin"
                    ? "bg-amber-500 text-slate-950 font-bold shadow-md shadow-amber-500/20"
                    : "text-amber-400 hover:text-amber-300 hover:bg-amber-500/10 border border-amber-500/30"
                }`}
              >
                <Database className="w-4 h-4" />
                <span>Admin DB Portal</span>
              </button>
            )}
          </nav>

          {/* User & Admin controls */}
          <div className="flex items-center space-x-2.5">
            
            {/* Admin Mode Status / Switch Button (Only shown for eligible Admin+ / Manager / CEO roles or logged out passcode access) */}
            {canUseAdminDb ? (
              <div className="hidden sm:flex items-center space-x-2 bg-amber-500/10 border border-amber-500/40 rounded-xl p-1 text-xs">
                <span className="text-amber-400 pl-2 font-bold flex items-center space-x-1">
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>HQ Admin Active</span>
                </span>
                <button
                  onClick={toggleAdminMode}
                  className="px-2 py-1 bg-slate-800 text-slate-300 hover:text-white rounded-lg text-[11px] font-semibold transition-colors"
                  title="Switch to User View"
                >
                  Exit Admin
                </button>
              </div>
            ) : (
              isRoleEligibleForAdmin && (
                <button
                  onClick={toggleAdminMode}
                  className="hidden sm:flex items-center space-x-1.5 px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700/80 text-slate-400 hover:text-slate-200 border border-slate-700/70 rounded-xl text-xs font-semibold transition-colors"
                  title="Authenticate as Administrator"
                >
                  <ShieldAlert className="w-3.5 h-3.5 text-slate-400" />
                  <span>Admin Passcode</span>
                </button>
              )
            )}

            {/* Authenticated User Dropdown (Profile / Settings / Logout) or Sign In / Sign Up */}
            {user ? (
              <div ref={dropdownRef} className="relative">
                <button
                  type="button"
                  onClick={() => setDropdownOpen((prev) => !prev)}
                  className="flex items-center space-x-2 bg-slate-800/90 hover:bg-slate-800 border border-slate-700 rounded-xl p-1.5 pl-2 pr-2.5 shadow-sm transition-colors text-left group"
                  title="Account menu"
                >
                  <img
                    src={user.picture}
                    alt={user.name}
                    className="w-7 h-7 rounded-full object-cover ring-2 ring-blue-500/40 group-hover:ring-blue-400 transition-all"
                  />
                  <div className="hidden sm:block text-left">
                    <div className="text-xs font-semibold text-white leading-none flex items-center gap-1">
                      <span>{user.givenName || user.name}</span>
                      <ChevronDown className={`w-3 h-3 text-slate-400 group-hover:text-white transition-transform ${dropdownOpen ? "rotate-180" : ""}`} />
                    </div>
                    <div className="text-[10px] text-slate-400 truncate max-w-[140px]">
                      {user.branchCode ? `${user.branchCode} • ` : ""}{user.role || user.email}
                    </div>
                  </div>
                  <ChevronDown className={`w-3.5 h-3.5 text-slate-400 sm:hidden transition-transform ${dropdownOpen ? "rotate-180" : ""}`} />
                </button>

                {dropdownOpen && (
                  <div className="absolute right-0 mt-2 w-56 rounded-2xl bg-slate-900 border border-slate-700/80 shadow-2xl py-1.5 z-50 animate-in fade-in zoom-in-95 duration-150">
                    <div className="px-3.5 py-2.5 border-b border-slate-800">
                      <p className="text-xs font-bold text-white truncate">{user.name}</p>
                      <p className="text-[11px] text-slate-400 truncate">{user.email}</p>
                      <span className="mt-1 inline-block text-[10px] font-semibold px-2 py-0.5 rounded-md bg-blue-500/15 text-blue-300 border border-blue-500/30">
                        {user.role || "Branch Staff"}
                      </span>
                    </div>

                    <div className="py-1">
                      <button
                        type="button"
                        onClick={() => {
                          setDropdownOpen(false);
                          setActiveTab("profile");
                        }}
                        className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center space-x-2.5 transition-colors ${
                          activeTab === "profile"
                            ? "bg-blue-600/20 text-blue-300"
                            : "text-slate-200 hover:bg-slate-800"
                        }`}
                      >
                        <User className="w-4 h-4 text-blue-400" />
                        <span>Profile</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setDropdownOpen(false);
                          setActiveTab("settings");
                        }}
                        className={`w-full px-3.5 py-2 text-left text-xs font-semibold flex items-center space-x-2.5 transition-colors ${
                          activeTab === "settings"
                            ? "bg-blue-600/20 text-blue-300"
                            : "text-slate-200 hover:bg-slate-800"
                        }`}
                      >
                        <Settings className="w-4 h-4 text-slate-400" />
                        <span>Settings</span>
                      </button>
                    </div>

                    <div className="pt-1 border-t border-slate-800">
                      <button
                        type="button"
                        onClick={async () => {
                          setDropdownOpen(false);
                          await logout();
                          setActiveTab("catalog");
                        }}
                        className="w-full px-3.5 py-2 text-left text-xs font-bold text-rose-400 hover:bg-rose-500/10 flex items-center space-x-2.5 transition-colors"
                      >
                        <LogOut className="w-4 h-4" />
                        <span>Logout</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center space-x-2">
                <button
                  onClick={openSignInModal}
                  className="flex items-center space-x-1.5 text-slate-300 hover:text-white px-3 py-1.5 rounded-xl text-xs sm:text-sm font-semibold transition-colors"
                >
                  <LogIn className="w-4 h-4 text-slate-400" />
                  <span>Sign In</span>
                </button>

                <button
                  onClick={openSignUpModal}
                  className="flex items-center space-x-1.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold px-3.5 py-1.5 rounded-xl text-xs sm:text-sm shadow-md shadow-blue-600/30 transition-all active:scale-95"
                >
                  <UserPlus className="w-4 h-4" />
                  <span>Sign Up</span>
                </button>
              </div>
            )}

          </div>
        </div>

        {/* Mobile Navigation Sub-bar */}
        <div className="flex lg:hidden items-center justify-around py-2 border-t border-slate-800 text-xs">
          <button
            onClick={() => setActiveTab("catalog")}
            className={`flex items-center space-x-1.5 py-1.5 px-3 rounded-lg ${
              activeTab === "catalog" ? "text-blue-400 font-bold bg-slate-800" : "text-slate-400"
            }`}
          >
            <Search className="w-4 h-4" />
            <span>Catalog</span>
          </button>

          <button
            onClick={() => setActiveTab("requests")}
            className={`flex items-center space-x-1.5 py-1.5 px-3 rounded-lg ${
              activeTab === "requests" ? "text-blue-400 font-bold bg-slate-800" : "text-slate-400"
            }`}
          >
            <Building2 className="w-4 h-4 text-amber-400" />
            <span>Request HQ</span>
          </button>

          {canUseAdminDb && (
            <button
              onClick={() => setActiveTab("notebook")}
              className={`flex items-center space-x-1.5 py-1.5 px-3 rounded-lg ${
                activeTab === "notebook" ? "text-indigo-300 font-bold bg-slate-800" : "text-slate-400"
              }`}
            >
              <BookOpen className="w-4 h-4 text-indigo-400" />
              <span>NotebookLM</span>
            </button>
          )}

          {canUseAdminDb && (
            <button
              onClick={() => setActiveTab("admin")}
              className={`flex items-center space-x-1.5 py-1.5 px-3 rounded-lg ${
                activeTab === "admin" ? "text-amber-400 font-bold bg-slate-800" : "text-slate-400"
              }`}
            >
              <Database className="w-4 h-4" />
              <span>Admin DB</span>
            </button>
          )}
        </div>

      </div>
    </header>
  );
};
