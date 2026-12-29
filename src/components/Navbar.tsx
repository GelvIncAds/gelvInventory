import React, { useState, useRef, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { hasAdminDbAccess } from "../utils/roleAccess";
import { SITE_LOGO_ALT, SITE_LOGO_URL } from "../config/branding";
import {
  Search,
  Database,
  ShieldAlert,
  LogOut,
  Building2,
  UserPlus,
  LogIn,
  ChevronDown,
  User,
  Settings,
  BookOpen,
  Printer,
  Menu,
  Home
} from "lucide-react";

interface NavbarProps {
  activeTab: "landing" | "catalog" | "requests" | "print-queue" | "notebook" | "admin" | "profile" | "settings";
  setActiveTab: (tab: "landing" | "catalog" | "requests" | "print-queue" | "notebook" | "admin" | "profile" | "settings") => void;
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
  const [navMenuOpen, setNavMenuOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const navMenuRef = useRef<HTMLDivElement>(null);

  const isRoleEligibleForAdmin = !user || hasAdminDbAccess(user.role, user.temporaryAdminClearance);
  const canUseAdminDb = Boolean(isAdmin && isRoleEligibleForAdmin);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      const target = event.target as Node;
      if (dropdownRef.current && !dropdownRef.current.contains(target)) {
        setDropdownOpen(false);
      }
      if (navMenuRef.current && !navMenuRef.current.contains(target)) {
        setNavMenuOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setDropdownOpen(false);
        setNavMenuOpen(false);
      }
    };
    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  const currentPageLabel = (() => {
    switch (activeTab) {
      case "landing":
        return "Home";
      case "catalog":
        return "Inventory Catalog";
      case "requests":
        return "Branch Requests";
      case "print-queue":
        return "Print Queue";
      case "notebook":
        return "NotebookLM";
      case "admin":
        return "Admin DB";
      case "profile":
        return "Profile";
      case "settings":
        return "Settings";
      default:
        return "Menu";
    }
  })();

  const handleSelectPage = (tab: NavbarProps["activeTab"]) => {
    setNavMenuOpen(false);
    if (tab === "landing" && onGoHome) {
      onGoHome();
      return;
    }
    setActiveTab(tab);
  };

  return (
    <header className="sticky top-0 z-40 bg-slate-900/95 backdrop-blur-sm text-white border-b border-slate-800">
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        <div className="flex items-center justify-between gap-4 h-12">
          
          {/* Logo & Live Stock Readout */}
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => (onGoHome ? onGoHome() : setActiveTab("landing"))}
              className="flex items-center gap-2 text-left whitespace-nowrap shrink-0 focus:outline-none focus-visible:ring-1 focus-visible:ring-sky-500 rounded-sm group cursor-pointer"
              title="Return to landing page"
            >
              <div className="w-7 h-7 rounded-sm bg-slate-800 border border-slate-600/80 flex items-center justify-center overflow-hidden group-hover:border-sky-500/80 transition-colors shrink-0">
                <img
                  src={SITE_LOGO_URL}
                  alt={SITE_LOGO_ALT}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover"
                />
              </div>
              <div className="leading-none">
                <span className="text-xs font-bold uppercase tracking-[0.08em] text-slate-100">
                  GELV INC{" "}
                  <span className="hidden sm:inline text-sky-400 font-semibold tracking-[0.06em]">
                    Advertising
                  </span>
                </span>
              </div>
            </button>

            {/* Live Database Stock Readout */}
            <div className="hidden md:flex items-center gap-1.5 border-l border-slate-800 pl-3 text-[11px] uppercase tracking-wider text-slate-400 whitespace-nowrap shrink-0">
              <span className={`w-1.5 h-1.5 rounded-full ${isSyncing ? "bg-amber-400 animate-ping" : "bg-emerald-400"}`}></span>
              <span>
                Stock: <strong className="text-emerald-400 font-semibold tabular-nums">{totalAvailableStock}</strong> units
              </span>
            </div>
          </div>

          {/* User & Admin controls */}
          <div className="flex items-center gap-2 shrink-0">
            
            {/* Logged-out Admin Passcode Entry (when signed in, moved into Profile dropdown) */}
            {!user && (
              canUseAdminDb ? (
                <div className="hidden sm:flex items-center gap-1.5 bg-amber-500/10 border border-amber-500/35 rounded-sm px-1.5 py-0.5 text-[11px] whitespace-nowrap">
                  <span className="text-amber-400 font-semibold uppercase tracking-wide flex items-center gap-1">
                    <ShieldAlert className="w-3 h-3" />
                    <span>HQ Admin</span>
                  </span>
                  <button
                    type="button"
                    onClick={toggleAdminMode}
                    className="px-1.5 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-sm text-[10px] font-semibold uppercase tracking-wide border border-slate-700 transition-colors cursor-pointer"
                    title="Switch to User View"
                  >
                    Exit
                  </button>
                </div>
              ) : (
                isRoleEligibleForAdmin && (
                  <button
                    type="button"
                    onClick={toggleAdminMode}
                    className="hidden sm:flex items-center gap-1.5 px-2.5 py-1 bg-slate-800 hover:bg-slate-700/80 text-slate-300 hover:text-white border border-slate-700/80 rounded-sm text-[11px] font-semibold uppercase tracking-wide whitespace-nowrap transition-colors cursor-pointer"
                    title="Authenticate as Administrator"
                  >
                    <ShieldAlert className="w-3 h-3 text-slate-400" />
                    <span>Admin</span>
                  </button>
                )
              )
            )}

            {/* Unified Pages Dropdown Menu */}
            <div ref={navMenuRef} className="relative">
              <button
                type="button"
                onClick={() => {
                  setDropdownOpen(false);
                  setNavMenuOpen((prev) => !prev);
                }}
                aria-expanded={navMenuOpen}
                aria-haspopup="menu"
                className={`flex items-center gap-2 h-8 px-2.5 rounded-sm border text-xs font-medium tracking-wide whitespace-nowrap transition-colors cursor-pointer ${
                  navMenuOpen
                    ? "bg-slate-800 text-sky-300 border-sky-500/60"
                    : "bg-slate-800/70 hover:bg-slate-800 text-slate-200 border-slate-700/80"
                }`}
              >
                <Menu className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <span className="max-w-[115px] sm:max-w-none truncate">{currentPageLabel}</span>
                <ChevronDown
                  className={`w-3.5 h-3.5 text-slate-400 transition-transform shrink-0 ${
                    navMenuOpen ? "rotate-180" : ""
                  }`}
                />
              </button>

              {navMenuOpen && (
                <div
                  role="menu"
                  className="absolute right-0 mt-1.5 w-56 rounded-sm bg-slate-900 border border-slate-700 shadow-2xl py-1 z-50 animate-in fade-in zoom-in-95 duration-150"
                >
                  <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-500">
                    Navigation
                  </div>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleSelectPage("landing")}
                    className={`w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer ${
                      activeTab === "landing"
                        ? "bg-slate-800 text-sky-300"
                        : "text-slate-200 hover:bg-slate-800/80"
                    }`}
                  >
                    <Home className="w-3.5 h-3.5 text-slate-400" />
                    <span>Home / Search</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleSelectPage("catalog")}
                    className={`w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer ${
                      activeTab === "catalog"
                        ? "bg-slate-800 text-sky-300"
                        : "text-slate-200 hover:bg-slate-800/80"
                    }`}
                  >
                    <Search className="w-3.5 h-3.5 text-sky-400" />
                    <span>Inventory Catalog</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleSelectPage("requests")}
                    className={`w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer ${
                      activeTab === "requests"
                        ? "bg-slate-800 text-sky-300"
                        : "text-slate-200 hover:bg-slate-800/80"
                    }`}
                  >
                    <Building2 className="w-3.5 h-3.5 text-amber-400" />
                    <span>Branch Requests</span>
                  </button>

                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleSelectPage("print-queue")}
                    className={`w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer ${
                      activeTab === "print-queue"
                        ? "bg-slate-800 text-cyan-300"
                        : "text-slate-200 hover:bg-slate-800/80"
                    }`}
                  >
                    <Printer className="w-3.5 h-3.5 text-cyan-400" />
                    <span>Print Queue</span>
                  </button>

                  {canUseAdminDb && (
                    <>
                      <div className="my-1 border-t border-slate-800" />
                      <div className="px-3 py-1 text-[10px] font-semibold uppercase tracking-[0.08em] text-amber-500/80">
                        HQ Admin
                      </div>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => handleSelectPage("notebook")}
                        className={`w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer ${
                          activeTab === "notebook"
                            ? "bg-sky-500/15 text-sky-300"
                            : "text-slate-200 hover:bg-slate-800/80"
                        }`}
                      >
                        <BookOpen className="w-3.5 h-3.5 text-sky-400" />
                        <span>NotebookLM</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => handleSelectPage("admin")}
                        className={`w-full px-3 py-2 text-left text-xs font-medium flex items-center gap-2.5 transition-colors cursor-pointer ${
                          activeTab === "admin"
                            ? "bg-amber-500/20 text-amber-300"
                            : "text-amber-300 hover:bg-amber-500/10"
                        }`}
                      >
                        <Database className="w-3.5 h-3.5 text-amber-400" />
                        <span>Admin DB</span>
                      </button>
                    </>
                  )}
                </div>
              )}
            </div>

            {/* Authenticated User Dropdown (Profile / Settings / Logout) or Sign In / Sign Up */}
            {user ? (
              <div ref={dropdownRef} className="relative border-l border-slate-800 pl-2">
                <button
                  type="button"
                  onClick={() => {
                    setNavMenuOpen(false);
                    setDropdownOpen((prev) => !prev);
                  }}
                  className="flex items-center gap-2 bg-slate-800/80 hover:bg-slate-800 border border-slate-700/80 rounded-sm px-2 py-1 transition-colors text-left group cursor-pointer"
                  title="Account menu"
                >
                  <img
                    src={user.picture}
                    alt={user.name}
                    className="w-6 h-6 rounded-sm object-cover border border-slate-600/80 group-hover:border-sky-400/70 transition-colors"
                  />
                  <div className="hidden sm:block text-left leading-tight">
                    <div className="text-[11px] font-semibold text-slate-100 flex items-center gap-1 whitespace-nowrap">
                      <span>{user.nickname || user.givenName || user.name}</span>
                      <ChevronDown className={`w-3 h-3 text-slate-400 group-hover:text-white transition-transform ${dropdownOpen ? "rotate-180" : ""}`} />
                    </div>
                    <div className="text-[10px] text-slate-400 truncate max-w-[130px]">
                      {user.branchCode ? `${user.branchCode} · ` : ""}{user.role || user.email}
                    </div>
                  </div>
                  <ChevronDown className={`w-3 h-3 text-slate-400 sm:hidden transition-transform ${dropdownOpen ? "rotate-180" : ""}`} />
                </button>

                {dropdownOpen && (
                  <div className="absolute right-0 mt-1.5 w-56 rounded-sm bg-slate-900 border border-slate-700 shadow-2xl py-1 z-50 animate-in fade-in zoom-in-95 duration-150">
                    <div className="px-3 py-2 border-b border-slate-800">
                      <p className="text-xs font-semibold text-white truncate">
                        {user.name}
                        {user.nickname ? (
                          <span className="ml-1.5 text-[10px] font-mono text-sky-400">
                            ({user.nickname})
                          </span>
                        ) : null}
                      </p>
                      <p className="text-[11px] text-slate-400 truncate">{user.email}</p>
                      <p className="mt-1 text-[10px] uppercase tracking-wider font-semibold text-sky-400">
                        {user.role || "Branch Staff"}
                      </p>
                    </div>

                    {/* Admin Mode Status / Switch Control (eligible roles only) */}
                    {canUseAdminDb ? (
                      <div className="px-3 py-2 border-b border-slate-800 flex items-center justify-between gap-2 bg-amber-500/5">
                        <span className="text-amber-400 font-semibold uppercase tracking-wide text-[11px] flex items-center gap-1.5">
                          <ShieldAlert className="w-3.5 h-3.5" />
                          <span>HQ Admin</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setDropdownOpen(false);
                            toggleAdminMode();
                          }}
                          className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white rounded-sm text-[10px] font-semibold uppercase tracking-wide border border-slate-700 transition-colors cursor-pointer"
                          title="Switch to User View"
                        >
                          Exit
                        </button>
                      </div>
                    ) : (
                      isRoleEligibleForAdmin && (
                        <div className="px-3 py-2 border-b border-slate-800">
                          <button
                            type="button"
                            onClick={() => {
                              setDropdownOpen(false);
                              toggleAdminMode();
                            }}
                            className="w-full flex items-center justify-center gap-1.5 px-2.5 py-1 bg-slate-800 hover:bg-slate-700/80 text-slate-300 hover:text-white border border-slate-700/80 rounded-sm text-[11px] font-semibold uppercase tracking-wide transition-colors cursor-pointer"
                            title="Authenticate as Administrator"
                          >
                            <ShieldAlert className="w-3 h-3 text-slate-400" />
                            <span>Admin Mode</span>
                          </button>
                        </div>
                      )
                    )}

                    <div className="py-1">
                      <button
                        type="button"
                        onClick={() => {
                          setDropdownOpen(false);
                          setActiveTab("profile");
                        }}
                        className={`w-full px-3 py-1.5 text-left text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                          activeTab === "profile"
                            ? "bg-slate-800 text-sky-300"
                            : "text-slate-200 hover:bg-slate-800/80"
                        }`}
                      >
                        <User className="w-3.5 h-3.5 text-sky-400" />
                        <span>Profile</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setDropdownOpen(false);
                          setActiveTab("settings");
                        }}
                        className={`w-full px-3 py-1.5 text-left text-xs font-medium flex items-center gap-2 transition-colors cursor-pointer ${
                          activeTab === "settings"
                            ? "bg-slate-800 text-sky-300"
                            : "text-slate-200 hover:bg-slate-800/80"
                        }`}
                      >
                        <Settings className="w-3.5 h-3.5 text-slate-400" />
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
                        className="w-full px-3 py-1.5 text-left text-xs font-semibold text-rose-400 hover:bg-rose-500/10 flex items-center gap-2 transition-colors cursor-pointer"
                      >
                        <LogOut className="w-3.5 h-3.5" />
                        <span>Logout</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1.5 border-l border-slate-800 pl-2">
                <button
                  type="button"
                  onClick={openSignInModal}
                  className="flex items-center gap-1.5 text-slate-300 hover:text-white hover:bg-slate-800 px-2.5 py-1 rounded-sm border border-transparent hover:border-slate-700 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer"
                >
                  <LogIn className="w-3.5 h-3.5 text-slate-400" />
                  <span>Sign In</span>
                </button>

                <button
                  type="button"
                  onClick={openSignUpModal}
                  className="flex items-center gap-1.5 bg-sky-600 hover:bg-sky-500 text-white font-semibold px-2.5 py-1 rounded-sm border border-sky-500/70 text-xs whitespace-nowrap transition-colors cursor-pointer"
                >
                  <UserPlus className="w-3.5 h-3.5" />
                  <span>Sign Up</span>
                </button>
              </div>
            )}

          </div>
        </div>
      </div>
    </header>
  );
};
