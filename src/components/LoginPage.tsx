import React, { useState } from "react";
import {
  Mail,
  Lock,
  Eye,
  EyeOff,
  Loader2,
  AlertCircle,
  LogIn,
  UserPlus,
  UserCheck,
  Store,
  Briefcase,
  Copy,
  Check,
  ExternalLink,
  CheckCircle2,
  X,
} from "lucide-react";
import { useAuth } from "../context/AuthContext";
import { OFFICIAL_BRANCHES, COMPANY_ROLES } from "../data/branches";
import {
  LANDING_BACKGROUND_URL,
  SITE_LOGO_ALT,
  SITE_LOGO_URL,
} from "../config/branding";

export const LoginPage: React.FC = () => {
  const {
    signInWithActualGoogle,
    signInWithEmail,
    signUpWithEmail,
    isAuthLoading,
    authError,
    setAuthError,
    authSuccessMessage,
    setAuthSuccessMessage,
  } = useAuth();

  const [mode, setMode] = useState<"signin" | "signup">("signin");

  // Sign In state
  const [signInEmail, setSignInEmail] = useState("");
  const [signInPassword, setSignInPassword] = useState("");
  const [showSignInPassword, setShowSignInPassword] = useState(false);

  // Sign Up state
  const [signUpName, setSignUpName] = useState("");
  const [signUpEmail, setSignUpEmail] = useState("");
  const [signUpPassword, setSignUpPassword] = useState("");
  const [signUpBranch, setSignUpBranch] = useState(OFFICIAL_BRANCHES[1].name);
  const [signUpRole, setSignUpRole] = useState("Graphic Artist");
  const [showSignUpPassword, setShowSignUpPassword] = useState(false);

  // Google Sign Up branch selection
  const [selectedBranchForGoogle, setSelectedBranchForGoogle] = useState(
    OFFICIAL_BRANCHES[1].name
  );

  // Unauthorized domain helper state
  const [copiedDomain, setCopiedDomain] = useState(false);

  const currentDomain =
    typeof window !== "undefined" && window.location.hostname
      ? window.location.hostname
      : "gelvincads.github.io";
  const currentOrigin =
    typeof window !== "undefined" && window.location.origin
      ? window.location.origin
      : `https://${currentDomain}`;

  const isUnauthorizedDomain = Boolean(
    authError &&
      (authError.includes("unauthorized-domain") ||
        authError.includes("Authorized domains") ||
        authError.includes("internal-error"))
  );

  const handleCopyDomain = () => {
    navigator.clipboard.writeText(currentDomain);
    setCopiedDomain(true);
    setTimeout(() => setCopiedDomain(false), 2000);
  };

  const switchMode = (nextMode: "signin" | "signup") => {
    setAuthError(null);
    setMode(nextMode);
  };

  const handleGoogleLogin = async () => {
    const branchObj =
      OFFICIAL_BRANCHES.find((b) => b.name === selectedBranchForGoogle) ||
      OFFICIAL_BRANCHES[1];
    await signInWithActualGoogle(
      mode === "signup" ? { preferredBranchName: branchObj.name } : undefined
    );
  };

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signInEmail.trim() || !signInPassword) {
      setAuthError("Please enter both your email address and password.");
      return;
    }
    await signInWithEmail({
      email: signInEmail.trim(),
      password: signInPassword,
    });
  };

  const handleSignUpSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!signUpName.trim() || !signUpEmail.trim() || !signUpPassword) {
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
      role: signUpRole,
    });
  };

  return (
    <div className="relative min-h-screen w-full bg-slate-950 text-slate-100 flex flex-col items-center justify-center px-4 sm:px-6 py-10 overflow-x-hidden selection:bg-sky-600 selection:text-white">
      {/* Default company backdrop (blurred; never exposes any user's private wallpaper) */}
      <div
        className="pointer-events-none absolute inset-0 overflow-hidden"
        aria-hidden="true"
      >
        <img
          src={LANDING_BACKGROUND_URL}
          alt=""
          className="w-full h-full object-cover object-center blur-md scale-[1.06]"
        />
        <div className="absolute inset-0 bg-gradient-to-b from-slate-950/78 via-slate-950/58 to-slate-950/78" />
      </div>

      {/* Transient toast (e.g. after sign up before state settles) */}
      {authSuccessMessage && (
        <div className="fixed top-4 right-4 z-50 max-w-sm bg-slate-900 text-emerald-300 px-3.5 py-2.5 rounded-sm border border-emerald-500/50 flex items-center justify-between gap-3 shadow-xl">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-400" />
            <span className="text-xs font-medium">{authSuccessMessage}</span>
          </div>
          <button
            type="button"
            onClick={() => setAuthSuccessMessage(null)}
            className="text-slate-400 hover:text-white p-0.5 rounded-sm cursor-pointer"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Centered Login Card */}
      <div className="relative z-10 w-full max-w-md space-y-5">
        {/* Brand Header */}
        <div className="flex flex-col items-center text-center gap-2.5">
          <img
            src={SITE_LOGO_URL}
            alt={SITE_LOGO_ALT}
            referrerPolicy="no-referrer"
            className="h-14 w-auto object-contain"
          />
          <div className="leading-tight">
            <h1 className="text-xl font-bold uppercase tracking-[0.08em] text-slate-100">
              GELV INC <span className="text-sky-400">Advertising</span>
            </h1>
            <p className="text-[11px] font-medium uppercase tracking-[0.08em] text-slate-300 mt-1">
              Sign in to continue
            </p>
          </div>
        </div>

        {/* Auth Panel */}
        <div className="bg-slate-900/95 backdrop-blur-md border border-slate-700/90 rounded-sm shadow-2xl overflow-hidden">
          {/* Segmented Mode Tabs */}
          <div className="grid grid-cols-2 p-1 bg-slate-950 border-b border-slate-800 gap-1">
            <button
              type="button"
              onClick={() => switchMode("signin")}
              className={`py-2 px-3 rounded-sm text-[11px] font-semibold uppercase tracking-[0.06em] transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                mode === "signin"
                  ? "bg-sky-600 text-white"
                  : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
              }`}
            >
              <LogIn className="w-3.5 h-3.5" />
              <span>Sign In</span>
            </button>
            <button
              type="button"
              onClick={() => switchMode("signup")}
              className={`py-2 px-3 rounded-sm text-[11px] font-semibold uppercase tracking-[0.06em] transition-colors flex items-center justify-center gap-1.5 cursor-pointer ${
                mode === "signup"
                  ? "bg-sky-600 text-white"
                  : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/70"
              }`}
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Create Account</span>
            </button>
          </div>

          <div className="p-5 space-y-4">
            {/* Error Banner */}
            {authError && (
              <div
                className={`rounded-sm p-3 flex flex-col gap-2 text-xs border ${
                  isUnauthorizedDomain
                    ? "bg-amber-500/10 border-amber-500/40 text-amber-200"
                    : "bg-rose-500/10 border-rose-500/40 text-rose-200"
                }`}
              >
                <div className="flex items-start gap-2">
                  <AlertCircle
                    className={`w-4 h-4 shrink-0 mt-0.5 ${
                      isUnauthorizedDomain ? "text-amber-400" : "text-rose-400"
                    }`}
                  />
                  <div className="flex-1 min-w-0">
                    <p className="font-bold text-[11px] uppercase tracking-[0.04em]">
                      {isUnauthorizedDomain
                        ? "Domain Authorization Required"
                        : "Sign-In Failed"}
                    </p>
                    <p className="mt-1 leading-relaxed text-[11px]">
                      {authError}
                    </p>
                  </div>
                </div>

                {isUnauthorizedDomain && (
                  <div className="bg-slate-950 rounded-sm p-2.5 border border-amber-500/30 space-y-2 text-[11px] text-slate-300">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-amber-300 truncate">
                        {currentDomain}
                      </span>
                      <button
                        type="button"
                        onClick={handleCopyDomain}
                        className="px-2 py-0.5 bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 rounded-sm text-[10px] font-semibold uppercase tracking-[0.05em] inline-flex items-center gap-1 shrink-0 cursor-pointer"
                      >
                        {copiedDomain ? (
                          <Check className="w-3 h-3 text-emerald-400" />
                        ) : (
                          <Copy className="w-3 h-3" />
                        )}
                        <span>{copiedDomain ? "Copied" : "Copy"}</span>
                      </button>
                    </div>
                    <p className="text-slate-400 leading-relaxed">
                      Add <code className="font-mono text-amber-300">{currentDomain}</code> in{" "}
                      <a
                        href="https://console.firebase.google.com/project/gen-lang-client-0842081261/authentication/settings"
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-sky-400 underline font-semibold inline-flex items-center gap-0.5"
                      >
                        Firebase Auth Settings <ExternalLink className="w-2.5 h-2.5" />
                      </a>{" "}
                      and <code className="font-mono text-sky-300">{currentOrigin}</code> in Google Cloud OAuth origins, or sign in with email below.
                    </p>
                  </div>
                )}
              </div>
            )}

            {/* Sign In Mode */}
            {mode === "signin" && (
              <div className="space-y-4">
                <button
                  type="button"
                  disabled={isAuthLoading}
                  onClick={handleGoogleLogin}
                  className="w-full py-2.5 px-3 bg-white text-slate-900 hover:bg-slate-100 border border-slate-300 font-semibold text-xs rounded-sm transition-colors flex items-center justify-center gap-2.5 disabled:opacity-50 cursor-pointer shadow-sm"
                >
                  {isAuthLoading ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
                      <span>Signing in...</span>
                    </>
                  ) : (
                    <>
                      <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
                      <span>Continue with Google</span>
                    </>
                  )}
                </button>

                <div className="relative flex items-center">
                  <div className="flex-grow border-t border-slate-800" />
                  <span className="shrink-0 mx-3 text-[10px] font-mono uppercase tracking-[0.08em] text-slate-500">
                    Or email
                  </span>
                  <div className="flex-grow border-t border-slate-800" />
                </div>

                <form onSubmit={handleSignInSubmit} className="space-y-3">
                  <div>
                    <label
                      htmlFor="login-email"
                      className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1"
                    >
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                      <input
                        id="login-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={signInEmail}
                        onChange={(e) => setSignInEmail(e.target.value)}
                        placeholder="your.email@company.com"
                        className="w-full pl-8 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 bg-slate-950 border border-slate-700/80 rounded-sm focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none transition-colors"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="login-password"
                      className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                      <input
                        id="login-password"
                        type={showSignInPassword ? "text" : "password"}
                        required
                        autoComplete="current-password"
                        value={signInPassword}
                        onChange={(e) => setSignInPassword(e.target.value)}
                        placeholder="Enter your password"
                        className="w-full pl-8 pr-9 py-2 text-xs text-slate-100 placeholder:text-slate-500 bg-slate-950 border border-slate-700/80 rounded-sm focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSignInPassword((prev) => !prev)}
                        aria-label={showSignInPassword ? "Hide password" : "Show password"}
                        className="absolute right-2.5 top-2 text-slate-500 hover:text-slate-300 cursor-pointer"
                      >
                        {showSignInPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={isAuthLoading}
                    className="w-full py-2.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold uppercase tracking-[0.06em] text-xs rounded-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {isAuthLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                        <span>Signing in...</span>
                      </>
                    ) : (
                      <>
                        <LogIn className="w-3.5 h-3.5" />
                        <span>Sign In</span>
                      </>
                    )}
                  </button>
                </form>

                <p className="text-center text-[11px] text-slate-400">
                  New to the portal?{" "}
                  <button
                    type="button"
                    onClick={() => switchMode("signup")}
                    className="font-semibold text-sky-400 hover:text-sky-300 underline cursor-pointer"
                  >
                    Create Account
                  </button>
                </p>
              </div>
            )}

            {/* Create Account Mode */}
            {mode === "signup" && (
              <div className="space-y-4">
                <div className="p-3 rounded-sm bg-slate-950 border border-slate-800 space-y-2.5">
                  <div className="space-y-1">
                    <label
                      htmlFor="signup-google-branch"
                      className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400"
                    >
                      Assigned Branch
                    </label>
                    <select
                      id="signup-google-branch"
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
                    onClick={handleGoogleLogin}
                    className="w-full py-2.5 px-3 bg-white text-slate-900 hover:bg-slate-100 border border-slate-300 font-semibold text-xs rounded-sm transition-colors flex items-center justify-center gap-2.5 disabled:opacity-50 cursor-pointer shadow-sm"
                  >
                    {isAuthLoading ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-sky-600" />
                        <span>Connecting...</span>
                      </>
                    ) : (
                      <>
                        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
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
                        <span>Sign up with Google</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="relative flex items-center">
                  <div className="flex-grow border-t border-slate-800" />
                  <span className="shrink-0 mx-3 text-[10px] font-mono uppercase tracking-[0.08em] text-slate-500">
                    Or email
                  </span>
                  <div className="flex-grow border-t border-slate-800" />
                </div>

                <form onSubmit={handleSignUpSubmit} className="space-y-3">
                  <div>
                    <label
                      htmlFor="signup-name"
                      className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1"
                    >
                      Full Name
                    </label>
                    <div className="relative">
                      <UserCheck className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                      <input
                        id="signup-name"
                        type="text"
                        required
                        autoComplete="name"
                        value={signUpName}
                        onChange={(e) => setSignUpName(e.target.value)}
                        placeholder="e.g. Maria Santos"
                        className="w-full pl-8 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 bg-slate-950 border border-slate-700/80 rounded-sm focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none transition-colors"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="signup-email"
                      className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1"
                    >
                      Email Address
                    </label>
                    <div className="relative">
                      <Mail className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                      <input
                        id="signup-email"
                        type="email"
                        required
                        autoComplete="email"
                        value={signUpEmail}
                        onChange={(e) => setSignUpEmail(e.target.value)}
                        placeholder="your.email@company.com"
                        className="w-full pl-8 pr-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 bg-slate-950 border border-slate-700/80 rounded-sm focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none transition-colors"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="signup-password"
                      className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1"
                    >
                      Password
                    </label>
                    <div className="relative">
                      <Lock className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                      <input
                        id="signup-password"
                        type={showSignUpPassword ? "text" : "password"}
                        required
                        autoComplete="new-password"
                        value={signUpPassword}
                        onChange={(e) => setSignUpPassword(e.target.value)}
                        placeholder="At least 6 characters"
                        className="w-full pl-8 pr-9 py-2 text-xs text-slate-100 placeholder:text-slate-500 bg-slate-950 border border-slate-700/80 rounded-sm focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowSignUpPassword((prev) => !prev)}
                        aria-label={showSignUpPassword ? "Hide password" : "Show password"}
                        className="absolute right-2.5 top-2 text-slate-500 hover:text-slate-300 cursor-pointer"
                      >
                        {showSignUpPassword ? (
                          <EyeOff className="w-3.5 h-3.5" />
                        ) : (
                          <Eye className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <div>
                      <label
                        htmlFor="signup-branch"
                        className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1"
                      >
                        Branch
                      </label>
                      <div className="relative">
                        <Store className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5 pointer-events-none" />
                        <select
                          id="signup-branch"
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
                      <label
                        htmlFor="signup-role"
                        className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1"
                      >
                        Role
                      </label>
                      <div className="relative">
                        <Briefcase className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-2.5 pointer-events-none" />
                        <select
                          id="signup-role"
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
                    className="w-full py-2.5 bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold uppercase tracking-[0.06em] text-xs rounded-sm transition-colors flex items-center justify-center gap-2 cursor-pointer"
                  >
                    {isAuthLoading ? (
                      <>
                        <Loader2 className="w-3.5 h-3.5 animate-spin text-white" />
                        <span>Creating account...</span>
                      </>
                    ) : (
                      <>
                        <UserPlus className="w-3.5 h-3.5" />
                        <span>Create Account</span>
                      </>
                    )}
                  </button>
                </form>

                <p className="text-center text-[11px] text-slate-400">
                  Already have an account?{" "}
                  <button
                    type="button"
                    onClick={() => switchMode("signin")}
                    className="font-semibold text-sky-400 hover:text-sky-300 underline cursor-pointer"
                  >
                    Sign In
                  </button>
                </p>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
