import React, { useState } from "react";
import { useAuth } from "../context/AuthContext";
import { 
  X, 
  Mail, 
  UserCheck, 
  Store, 
  Loader2, 
  AlertCircle, 
  Lock, 
  Eye, 
  EyeOff, 
  UserPlus, 
  LogIn, 
  Sparkles,
  Briefcase,
  Globe,
  Copy,
  Check,
  ExternalLink,
  Info
} from "lucide-react";
import { OFFICIAL_BRANCHES, COMPANY_ROLES } from "../data/branches";

export const GoogleAuthModal: React.FC = () => {
  const { 
    showAuthModal, 
    setShowAuthModal, 
    authModalTab,
    setAuthModalTab,
    signInWithActualGoogle, 
    signUpWithEmail,
    signInWithEmail,
    isAuthLoading,
    authError,
    setAuthError
  } = useAuth();

  // Sign Up Form State
  const [signUpName, setSignUpName] = useState("");
  const [signUpEmail, setSignUpEmail] = useState("");
  const [signUpPassword, setSignUpPassword] = useState("");
  const [signUpBranch, setSignUpBranch] = useState(OFFICIAL_BRANCHES[1].name);
  const [signUpRole, setSignUpRole] = useState("Graphic Artist");
  const [showSignUpPassword, setShowSignUpPassword] = useState(false);

  // Sign In Form State
  const [signInEmail, setSignInEmail] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [showSignInPassword, setShowSignInPassword] = useState(false);

  // Domain help toggle & copy state
  const [copiedDomain, setCopiedDomain] = useState(false);
  const [showDomainGuide, setShowDomainGuide] = useState(false);

  // Google Branch choice
  const [selectedBranchForGoogle, setSelectedBranchForGoogle] = useState(OFFICIAL_BRANCHES[1].name);

  if (!showAuthModal) return null;

  const currentDomain =
    typeof window !== "undefined" && window.location.hostname
      ? window.location.hostname
      : "gelvincads.github.io";
  const currentOrigin =
    typeof window !== "undefined" && window.location.origin
      ? window.location.origin
      : `https://${currentDomain}`;

  const handleCopyDomain = () => {
    navigator.clipboard.writeText(currentDomain);
    setCopiedDomain(true);
    setTimeout(() => setCopiedDomain(false), 2000);
  };

  const isUnauthorizedDomain = authError && (
    authError.includes("unauthorized-domain") ||
    authError.includes("Authorized domains") ||
    authError.includes("internal-error")
  );

  const handleActualGoogleLogin = async () => {
    const branchObj = OFFICIAL_BRANCHES.find(b => b.name === selectedBranchForGoogle) || OFFICIAL_BRANCHES[1];
    await signInWithActualGoogle(
      authModalTab === "signup"
        ? { preferredBranchName: branchObj.name }
        : undefined
    );
  };

  const handleSignUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signUpEmail || !signUpPassword || !signUpName) {
      setAuthError("Please fill out your name, email, and password.");
      return;
    }
    if (signUpPassword.length < 6) {
      setAuthError("Password must be at least 6 characters long.");
      return;
    }

    await signUpWithEmail({
      name: signUpName.trim(),
      email: signUpEmail.trim(),
      password: signUpPassword,
      branchName: signUpBranch,
      role: signUpRole
    });
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signInEmail || !signInPassword) {
      setAuthError("Please enter both email and password.");
      return;
    }

    await signInWithEmail({
      email: signInEmail.trim(),
      password: signInPassword
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 animate-in fade-in duration-150">
      <div className="relative w-full max-w-md bg-slate-900 rounded-sm shadow-2xl border border-slate-700/80 overflow-hidden max-h-[94vh] flex flex-col">
        {/* Header */}
        <div className="bg-slate-950 border-b border-slate-800 text-slate-100 px-5 py-4 relative shrink-0">
          <button
            onClick={() => {
              setAuthError(null);
              setShowAuthModal(false);
            }}
            className="absolute top-3.5 right-3.5 text-slate-400 hover:text-white p-1 rounded-sm hover:bg-slate-800 transition-colors"
            aria-label="Close authentication modal"
          >
            <X className="w-4 h-4" />
          </button>

          <div className="flex items-center space-x-3 mb-3.5 pr-8">
            <div className="w-8 h-8 rounded-sm bg-slate-900 border border-slate-700 flex items-center justify-center p-1.5 shrink-0">
              <svg className="w-full h-full" viewBox="0 0 24 24">
                <path
                  fill="#4285F4"
                  d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
                />
                <path
                  fill="#34A853"
                  d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
                />
                <path
                  fill="#FBBC05"
                  d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
                />
                <path
                  fill="#EA4335"
                  d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
                />
              </svg>
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h3 className="text-sm font-bold uppercase tracking-[0.06em] text-white">
                  GELV INC Network
                </h3>
                <span className="text-slate-600">·</span>
                <span className="text-[10px] font-mono uppercase tracking-[0.06em] text-sky-400">
                  Firebase Auth
                </span>
              </div>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Materials requisition &amp; live inventory portal
              </p>
            </div>
          </div>

          {/* Segmented Tab Switcher */}
          <div className="grid grid-cols-2 p-0.5 bg-slate-900 rounded-sm border border-slate-800">
            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setAuthModalTab("signup");
              }}
              className={`py-1.5 px-3 rounded-sm text-[11px] font-semibold uppercase tracking-[0.05em] transition-colors flex items-center justify-center space-x-1.5 ${
                authModalTab === "signup"
                  ? "bg-sky-600 text-white"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/70"
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Create Account</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthError(null);
                setAuthModalTab("signin");
              }}
              className={`py-1.5 px-3 rounded-sm text-[11px] font-semibold uppercase tracking-[0.05em] transition-colors flex items-center justify-center space-x-1.5 ${
                authModalTab === "signin"
                  ? "bg-sky-600 text-white"
                  : "text-slate-400 hover:text-slate-200 hover:bg-slate-800/70"
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Sign In</span>
            </button>
          </div>
        </div>

        {/* Body Container */}
        <div className="p-5 space-y-4 overflow-y-auto">
          {/* Error Notice */}
          {authError && (
            <div className={`rounded-sm p-3.5 flex flex-col space-y-2.5 text-xs border animate-in fade-in ${
              isUnauthorizedDomain
                ? "bg-amber-500/10 border-amber-500/40 text-amber-200"
                : "bg-rose-500/10 border-rose-500/40 text-rose-200"
            }`}>
              <div className="flex items-start space-x-2.5">
                <AlertCircle className={`w-4 h-4 flex-shrink-0 mt-0.5 ${isUnauthorizedDomain ? "text-amber-400" : "text-rose-400"}`} />
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-xs uppercase tracking-[0.04em]">
                    {isUnauthorizedDomain ? "Domain Authorization Required" : "Authentication Notice"}
                  </p>
                  <p className="mt-1 leading-relaxed text-[11px]">{authError}</p>
                </div>
              </div>

              {isUnauthorizedDomain && (
                <div className="bg-slate-950 rounded-sm p-3 border border-amber-500/30 space-y-2 text-slate-300">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-[10px] uppercase tracking-[0.06em] text-slate-400">Authorized Domain Value</span>
                    <button
                      type="button"
                      onClick={handleCopyDomain}
                      className="px-2 py-1 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 rounded-sm text-[10px] font-semibold uppercase tracking-[0.05em] transition-colors flex items-center space-x-1"
                    >
                      {copiedDomain ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedDomain ? "Copied" : "Copy Domain"}</span>
                    </button>
                  </div>

                  <div className="bg-slate-900 border border-slate-800 text-amber-300 px-2.5 py-1.5 rounded-sm font-mono text-[11px] font-semibold select-all flex items-center justify-between gap-2">
                    <span className="truncate">{currentDomain}</span>
                    <span className="text-[10px] text-slate-500 font-sans font-normal shrink-0">(No https:// or path)</span>
                  </div>

                  <div className="text-[11px] text-slate-400 space-y-1 pt-0.5">
                    <div className="font-semibold text-slate-200">How to authorize:</div>
                    <ol className="list-decimal pl-4 space-y-1">
                      <li>Open <a href="https://console.firebase.google.com/project/gen-lang-client-0842081261/authentication/settings" target="_blank" rel="noopener noreferrer" className="text-sky-400 hover:text-sky-300 underline font-semibold inline-flex items-center gap-0.5">Firebase Console Settings <ExternalLink className="w-2.5 h-2.5" /></a></li>
                      <li>Go to <strong className="text-slate-200">Authorized domains</strong> &rarr; Click <strong className="text-slate-200">Add domain</strong> &rarr; Save <code className="bg-slate-800 px-1 py-0.5 rounded-sm font-mono text-amber-300">{currentDomain}</code>.</li>
                      <li>In <a href="https://console.cloud.google.com/apis/credentials?project=gen-lang-client-0842081261" target="_blank" rel="noopener noreferrer" className="text-sky-400 hover:text-sky-300 underline font-semibold inline-flex items-center gap-0.5">Google Cloud Credentials <ExternalLink className="w-2.5 h-2.5" /></a>, add <code className="bg-slate-800 px-1 py-0.5 rounded-sm font-mono text-sky-300">{currentOrigin}</code> to Authorized JavaScript origins.</li>
                      <li>In <a href="https://console.cloud.google.com/apis/credentials/consent?project=gen-lang-client-0842081261" target="_blank" rel="noopener noreferrer" className="text-sky-400 hover:text-sky-300 underline font-semibold inline-flex items-center gap-0.5">OAuth Consent Screen <ExternalLink className="w-2.5 h-2.5" /></a>, publish the app or add user emails under Test users.</li>
                    </ol>
                  </div>

                  <div className="p-2 bg-emerald-500/10 rounded-sm border border-emerald-500/30 text-[11px] text-emerald-300">
                    <strong>Alternative:</strong> Sign up or sign in using <strong>Email &amp; Password</strong> below immediately.
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Quick Domain Setup Toggle */}
          {!isUnauthorizedDomain && (
            <div className="text-right">
              <button
                type="button"
                onClick={() => setShowDomainGuide(!showDomainGuide)}
                className="text-[10px] font-mono uppercase tracking-[0.04em] text-slate-500 hover:text-sky-400 inline-flex items-center gap-1 transition-colors"
              >
                <Globe className="w-3 h-3" />
                <span>{showDomainGuide ? "Hide Domain Guide" : "External Domain Setup Guide"}</span>
              </button>

              {showDomainGuide && (
                <div className="mt-2 text-left bg-slate-950 border border-slate-800 rounded-sm p-3 text-[11px] text-slate-300 space-y-2 animate-in fade-in">
                  <div className="flex items-center justify-between gap-2 font-semibold text-slate-100">
                    <span className="flex items-center gap-1.5">
                      <Globe className="w-3.5 h-3.5 text-sky-400" />
                      External Domain Config
                    </span>
                    <button
                      type="button"
                      onClick={handleCopyDomain}
                      className="px-2 py-0.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-sky-300 rounded-sm text-[10px] font-semibold transition-colors flex items-center space-x-1"
                    >
                      {copiedDomain ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                      <span>{copiedDomain ? "Copied" : "Copy Domain"}</span>
                    </button>
                  </div>
                  <p className="text-slate-400 leading-relaxed">
                    In <a href="https://console.firebase.google.com/project/gen-lang-client-0842081261/authentication/settings" target="_blank" rel="noopener noreferrer" className="text-sky-400 underline font-semibold">Firebase Console &rarr; Auth Settings</a>, whitelist <code className="bg-slate-900 border border-slate-800 px-1 rounded-sm font-mono text-amber-300">{currentDomain}</code> (omit <code className="text-rose-400">https://</code> and subpaths). Also add <code className="bg-slate-900 border border-slate-800 px-1 rounded-sm font-mono text-sky-300">{currentOrigin}</code> to Google Cloud OAuth Authorized JavaScript origins.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* TAB 1: SIGN UP */}
          {authModalTab === "signup" && (
            <div className="space-y-4 animate-in fade-in duration-150">
              {/* Option A: Fast 1-Click Google Sign-Up */}
              <div className="p-3.5 rounded-sm bg-slate-950 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-200 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                    Google Sign Up
                  </span>
                  <span className="text-[10px] font-mono uppercase tracking-[0.06em] text-emerald-400">
                    Live OAuth
                  </span>
                </div>

                <div className="space-y-1">
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                    Assigned Branch
                  </label>
                  <select
                    value={selectedBranchForGoogle}
                    onChange={(e) => setSelectedBranchForGoogle(e.target.value)}
                    className="w-full px-2.5 py-2 text-xs border border-slate-700/80 rounded-sm bg-slate-900 text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                  >
                    {OFFICIAL_BRANCHES.map((b) => (
                      <option key={b.code} value={b.name}>
                        {b.name} ({b.code}) — {b.location}
                      </option>
                    ))}
                  </select>
                </div>

                <button
                  type="button"
                  disabled={isAuthLoading}
                  onClick={handleActualGoogleLogin}
                  className="w-full py-2.5 px-3 bg-slate-800 hover:bg-slate-700 border border-slate-600/80 hover:border-sky-500/70 text-slate-100 font-semibold text-xs rounded-sm transition-colors flex items-center justify-center space-x-2 disabled:opacity-50"
                >
                  {isAuthLoading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                      <span>Connecting with Google...</span>
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                      </svg>
                      <span>Sign Up with Google</span>
                    </>
                  )}
                </button>
              </div>

              {/* Divider */}
              <div className="relative flex items-center my-1">
                <div className="flex-grow border-t border-slate-800"></div>
                <span className="flex-shrink mx-3 text-[10px] font-mono uppercase tracking-[0.08em] text-slate-500">
                  Or Email &amp; Password
                </span>
                <div className="flex-grow border-t border-slate-800"></div>
              </div>

              {/* Option B: Direct Email & Password Sign Up Form */}
              <form onSubmit={handleSignUpSubmit} className="space-y-3">
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">
                    Full Name
                  </label>
                  <div className="relative">
                    <UserCheck className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                    <input
                      type="text"
                      required
                      value={signUpName}
                      onChange={(e) => setSignUpName(e.target.value)}
                      placeholder="e.g. Maria Santos"
                      className="w-full pl-8 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 bg-slate-950 border border-slate-700/80 rounded-sm focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">
                    Email Address
                  </label>
                  <div className="relative">
                    <Mail className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                    <input
                      type="email"
                      required
                      value={signUpEmail}
                      onChange={(e) => setSignUpEmail(e.target.value)}
                      placeholder="your.email@company.com"
                      className="w-full pl-8 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 bg-slate-950 border border-slate-700/80 rounded-sm focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                    <input
                      type={showSignUpPassword ? "text" : "password"}
                      required
                      value={signUpPassword}
                      onChange={(e) => setSignUpPassword(e.target.value)}
                      placeholder="At least 6 characters"
                      className="w-full pl-8 pr-9 py-2 text-xs text-slate-100 placeholder:text-slate-600 bg-slate-950 border border-slate-700/80 rounded-sm focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSignUpPassword(!showSignUpPassword)}
                      className="absolute right-2.5 top-2 text-slate-500 hover:text-slate-300"
                    >
                      {showSignUpPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">
                      Assigned Branch
                    </label>
                    <div className="relative">
                      <Store className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5 pointer-events-none" />
                      <select
                        value={signUpBranch}
                        onChange={(e) => setSignUpBranch(e.target.value)}
                        className="w-full pl-8 pr-2 py-2 text-xs border border-slate-700/80 rounded-sm bg-slate-950 text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none truncate"
                      >
                        {OFFICIAL_BRANCHES.map((b) => (
                          <option key={b.code} value={b.name}>
                            {b.name} ({b.code})
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">
                      Work Role
                    </label>
                    <div className="relative">
                      <Briefcase className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5 pointer-events-none" />
                      <select
                        value={signUpRole}
                        onChange={(e) => setSignUpRole(e.target.value)}
                        className="w-full pl-8 pr-2 py-2 text-xs border border-slate-700/80 rounded-sm bg-slate-950 text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                      >
                        {COMPANY_ROLES.map((r) => (
                          <option key={r} value={r}>
                            {r}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isAuthLoading}
                  className="w-full py-2.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold uppercase tracking-[0.06em] text-xs rounded-sm transition-colors flex items-center justify-center space-x-2"
                >
                  {isAuthLoading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                      <span>Creating Account...</span>
                    </>
                  ) : (
                    <>
                      <UserPlus className="w-3.5 h-3.5" />
                      <span>Create Account</span>
                    </>
                  )}
                </button>
              </form>

              <div className="text-center pt-1 text-[11px] text-slate-400">
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setAuthModalTab("signin");
                  }}
                  className="font-semibold text-sky-400 hover:text-sky-300 underline"
                >
                  Sign In
                </button>
              </div>
            </div>
          )}

          {/* TAB 2: SIGN IN */}
          {authModalTab === "signin" && (
            <div className="space-y-4 animate-in fade-in duration-150">
              {/* Option A: Real Google Sign-In */}
              <div className="p-3.5 rounded-sm bg-slate-950 border border-slate-800 space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold uppercase tracking-[0.06em] text-slate-200 flex items-center gap-1.5">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                    Google Account Sign-In
                  </span>
                  <span className="text-[10px] font-mono uppercase tracking-[0.06em] text-emerald-400">
                    Live OAuth
                  </span>
                </div>

                <p className="text-[11px] text-slate-400">
                  Sign in using your personal or company Google account.
                </p>

                <button
                  type="button"
                  disabled={isAuthLoading}
                  onClick={handleActualGoogleLogin}
                  className="w-full py-2.5 px-3 bg-slate-800 hover:bg-slate-700 border border-slate-600/80 hover:border-sky-500/70 text-slate-100 font-semibold text-xs rounded-sm transition-colors flex items-center justify-center space-x-2 disabled:opacity-50"
                >
                  {isAuthLoading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-400" />
                      <span>Signing in...</span>
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24">
                        <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" />
                        <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
                        <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z" />
                        <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z" />
                      </svg>
                      <span>Sign In with Google</span>
                    </>
                  )}
                </button>
              </div>

              {/* Divider */}
              <div className="relative flex items-center my-1">
                <div className="flex-grow border-t border-slate-800"></div>
                <span className="flex-shrink mx-3 text-[10px] font-mono uppercase tracking-[0.08em] text-slate-500">
                  Or Email &amp; Password
                </span>
                <div className="flex-grow border-t border-slate-800"></div>
              </div>

              {/* Option B: Email & Password Sign In Form */}
              <form onSubmit={handleSignInSubmit} className="space-y-3">
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">
                    Email Address
                  </label>
                  <div className="relative">
                    <Mail className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                    <input
                      type="email"
                      required
                      value={signInEmail}
                      onChange={(e) => setSignInEmail(e.target.value)}
                      placeholder="your.email@company.com"
                      className="w-full pl-8 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-600 bg-slate-950 border border-slate-700/80 rounded-sm focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none transition-colors"
                    />
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">
                    Password
                  </label>
                  <div className="relative">
                    <Lock className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                    <input
                      type={showSignInPassword ? "text" : "password"}
                      required
                      value={signInPassword}
                      onChange={(e) => setSignInPassword(e.target.value)}
                      placeholder="••••••••"
                      className="w-full pl-8 pr-9 py-2 text-xs text-slate-100 placeholder:text-slate-600 bg-slate-950 border border-slate-700/80 rounded-sm focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none transition-colors"
                    />
                    <button
                      type="button"
                      onClick={() => setShowSignInPassword(!showSignInPassword)}
                      className="absolute right-2.5 top-2 text-slate-500 hover:text-slate-300"
                    >
                      {showSignInPassword ? <EyeOff className="w-3.5 h-3.5" /> : <Eye className="w-3.5 h-3.5" />}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={isAuthLoading}
                  className="w-full py-2.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold uppercase tracking-[0.06em] text-xs rounded-sm transition-colors flex items-center justify-center space-x-2"
                >
                  {isAuthLoading ? (
                    <>
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                      <span>Authenticating...</span>
                    </>
                  ) : (
                    <>
                      <LogIn className="w-3.5 h-3.5" />
                      <span>Sign In</span>
                    </>
                  )}
                </button>
              </form>

              <div className="text-center pt-1 text-[11px] text-slate-400">
                Don&apos;t have an account?{" "}
                <button
                  type="button"
                  onClick={() => {
                    setAuthError(null);
                    setAuthModalTab("signup");
                  }}
                  className="font-semibold text-sky-400 hover:text-sky-300 underline"
                >
                  Create Account
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
