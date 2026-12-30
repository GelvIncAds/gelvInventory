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
  MapPin,
  Camera,
  Upload,
  RotateCcw,
  MessageSquare,
  AlertCircle,
  X,
  SlidersHorizontal,
  ImagePlus,
  Lock
} from "lucide-react";
import { OFFICIAL_BRANCHES } from "../data/branches";
import { LANDING_BACKGROUND_URL } from "../config/branding";
import {
  BLUR_PRESETS,
  DEFAULT_BLUR_LEVEL,
  clearLegacySharedBackgroundKeys,
  compressLandingImage,
  deletePrivateLandingPref,
  fetchPrivateLandingPref,
  getLandingUserScopeKey,
  persistScopedLandingPref,
  readScopedBlurLevel,
  readScopedCustomBg,
  removeScopedLandingPref,
  savePrivateLandingPref,
} from "../utils/landingBackground";
import {
  MAX_NICKNAME_LENGTH,
  compressAvatarFile,
  getDefaultAvatarUrl,
  isValidAvatarUrl,
  sanitizeNickname,
} from "../utils/avatar";

interface UserProfileViewProps {
  onNavigate: (tab: "catalog" | "requests" | "admin" | "profile" | "settings") => void;
}

export const UserProfileView: React.FC<UserProfileViewProps> = ({ onNavigate }) => {
  const { user, firebaseUser, isAdmin, logout, updateUserProfile } = useAuth();

  const [provisioningJson, setProvisioningJson] = useState<{ fileName: string; data: any } | null>(null);
  const [isLoadingJson, setIsLoadingJson] = useState<boolean>(false);
  const [copiedJson, setCopiedJson] = useState<boolean>(false);
  const [userRequests, setUserRequests] = useState<BranchRequest[]>([]);
  const [isLoadingRequests, setIsLoadingRequests] = useState<boolean>(false);

  // Custom Chat Nickname & Profile Picture editor state
  const [nicknameDraft, setNicknameDraft] = useState<string>(user?.nickname || "");
  const [pictureDraft, setPictureDraft] = useState<string>(user?.picture || "");
  const [pictureUrlInput, setPictureUrlInput] = useState<string>("");
  const [isCompressingAvatar, setIsCompressingAvatar] = useState<boolean>(false);
  const [isSavingIdentity, setIsSavingIdentity] = useState<boolean>(false);
  const [identitySaved, setIdentitySaved] = useState<boolean>(false);
  const [identityError, setIdentityError] = useState<string | null>(null);
  const [showIdentityModal, setShowIdentityModal] = useState<boolean>(false);
  const fileInputRef = React.useRef<HTMLInputElement>(null);

  // Private landing background editor state
  const userScopeKey = React.useMemo(
    () => getLandingUserScopeKey(firebaseUser?.uid, user?.id, user?.email),
    [firebaseUser?.uid, user?.id, user?.email]
  );
  const [showBgModal, setShowBgModal] = useState<boolean>(false);
  const [customBgUrl, setCustomBgUrl] = useState<string | null>(() => readScopedCustomBg(null));
  const [blurLevel, setBlurLevel] = useState<number>(() => readScopedBlurLevel(null));
  const [bgError, setBgError] = useState<string | null>(null);
  const [isUploadingBg, setIsUploadingBg] = useState<boolean>(false);
  const [bgSavedNote, setBgSavedNote] = useState<string | null>(null);
  const bgFileInputRef = React.useRef<HTMLInputElement>(null);
  const blurSaveTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const isHydratingBgRef = React.useRef<boolean>(false);

  const activeBgUrl = customBgUrl || LANDING_BACKGROUND_URL;
  const activeBlur = BLUR_PRESETS[blurLevel] || BLUR_PRESETS[DEFAULT_BLUR_LEVEL];
  const isBgCustomOrModified = Boolean(customBgUrl) || blurLevel !== DEFAULT_BLUR_LEVEL;

  useEffect(() => {
    clearLegacySharedBackgroundKeys();
  }, []);

  useEffect(() => {
    let cancelled = false;
    isHydratingBgRef.current = true;
    setBgError(null);

    if (blurSaveTimerRef.current) {
      clearTimeout(blurSaveTimerRef.current);
      blurSaveTimerRef.current = null;
    }

    if (!userScopeKey) {
      setCustomBgUrl(null);
      setBlurLevel(DEFAULT_BLUR_LEVEL);
      isHydratingBgRef.current = false;
      return;
    }

    setCustomBgUrl(readScopedCustomBg(userScopeKey));
    setBlurLevel(readScopedBlurLevel(userScopeKey));

    const uid = firebaseUser?.uid;
    if (!uid) {
      isHydratingBgRef.current = false;
      return;
    }

    fetchPrivateLandingPref(uid)
      .then((remote) => {
        if (cancelled || !remote) return;
        setCustomBgUrl(remote.customBgUrl);
        setBlurLevel(remote.blurLevel);
        persistScopedLandingPref(userScopeKey, remote.blurLevel, remote.customBgUrl);
      })
      .finally(() => {
        if (!cancelled) {
          isHydratingBgRef.current = false;
        }
      });

    return () => {
      cancelled = true;
    };
  }, [userScopeKey, firebaseUser?.uid]);

  useEffect(() => {
    return () => {
      if (blurSaveTimerRef.current) {
        clearTimeout(blurSaveTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    if (!user) return;
    setNicknameDraft(user.nickname || "");
    setPictureDraft(user.picture || "");
  }, [user?.email, user?.nickname, user?.picture]);

  useEffect(() => {
    if (!showIdentityModal && !showBgModal) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setShowIdentityModal(false);
        setShowBgModal(false);
      }
    };
    window.addEventListener("keydown", handleKey);
    return () => window.removeEventListener("keydown", handleKey);
  }, [showIdentityModal, showBgModal]);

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

  const handleAvatarFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setIdentityError(null);
    setIdentitySaved(false);
    setIsCompressingAvatar(true);
    try {
      const compressed = await compressAvatarFile(file, 192);
      setPictureDraft(compressed);
      setPictureUrlInput("");
    } catch (err: any) {
      setIdentityError(err?.message || "Could not process selected image.");
    } finally {
      setIsCompressingAvatar(false);
    }
  };

  const handleApplyPictureUrl = () => {
    const trimmed = pictureUrlInput.trim();
    if (!trimmed) return;
    if (!/^https?:\/\//i.test(trimmed)) {
      setIdentityError("Image URL must start with http:// or https://");
      return;
    }
    setIdentityError(null);
    setIdentitySaved(false);
    setPictureDraft(trimmed);
  };

  const handleResetAvatar = () => {
    setIdentityError(null);
    setIdentitySaved(false);
    setPictureDraft(getDefaultAvatarUrl(user.name || user.email));
    setPictureUrlInput("");
  };

  const handleSaveIdentity = async (e: React.FormEvent) => {
    e.preventDefault();
    setIdentityError(null);
    setIdentitySaved(false);

    const cleanedNick = sanitizeNickname(nicknameDraft);
    const trimmedPic = pictureDraft.trim();
    if (trimmedPic && !isValidAvatarUrl(trimmedPic)) {
      setIdentityError("Please upload a valid image or enter a valid http(s) image URL.");
      return;
    }

    setIsSavingIdentity(true);
    try {
      await updateUserProfile({
        nickname: cleanedNick,
        picture: trimmedPic || getDefaultAvatarUrl(user.name || user.email),
      });
      setNicknameDraft(cleanedNick);
      setPictureUrlInput("");
      setIdentitySaved(true);
      setShowIdentityModal(false);
      setTimeout(() => setIdentitySaved(false), 3000);
    } catch (err: any) {
      setIdentityError(err?.message || "Failed to save profile identity.");
    } finally {
      setIsSavingIdentity(false);
    }
  };

  const openIdentityModal = () => {
    setNicknameDraft(user.nickname || "");
    setPictureDraft(user.picture || "");
    setPictureUrlInput("");
    setIdentityError(null);
    setShowIdentityModal(true);
  };

  const openBgModal = () => {
    setBgError(null);
    setBgSavedNote(null);
    setShowBgModal(true);
  };

  const handleSelectBlur = (nextBlur: number) => {
    setBlurLevel(nextBlur);
    setBgError(null);
    setBgSavedNote(null);
    if (!userScopeKey) return;
    const { storageError } = persistScopedLandingPref(userScopeKey, nextBlur, customBgUrl);
    if (storageError) {
      setBgError(storageError);
    }
    const uid = firebaseUser?.uid;
    if (uid && !isHydratingBgRef.current) {
      if (blurSaveTimerRef.current) {
        clearTimeout(blurSaveTimerRef.current);
      }
      blurSaveTimerRef.current = setTimeout(() => {
        savePrivateLandingPref(uid, nextBlur, customBgUrl);
      }, 600);
    }
  };

  const handleBgFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file) return;
    setBgError(null);
    setBgSavedNote(null);
    setIsUploadingBg(true);
    try {
      const dataUrl = await compressLandingImage(file);
      if (userScopeKey) {
        const { storageError } = persistScopedLandingPref(userScopeKey, blurLevel, dataUrl);
        if (storageError) {
          setBgError(storageError);
        }
      }
      setCustomBgUrl(dataUrl);

      const uid = firebaseUser?.uid;
      if (uid) {
        if (blurSaveTimerRef.current) {
          clearTimeout(blurSaveTimerRef.current);
          blurSaveTimerRef.current = null;
        }
        if (dataUrl.length <= 680000) {
          await savePrivateLandingPref(uid, blurLevel, dataUrl);
          setBgSavedNote("Private background photo updated.");
        } else {
          setBgError("Saved on this device only — photo was too large to sync to your account.");
        }
      } else {
        setBgSavedNote("Private background photo updated on this device.");
      }
    } catch (err: any) {
      setBgError(err?.message || "Could not upload this photo.");
    } finally {
      setIsUploadingBg(false);
    }
  };

  const handleResetLandingBg = async () => {
    if (blurSaveTimerRef.current) {
      clearTimeout(blurSaveTimerRef.current);
      blurSaveTimerRef.current = null;
    }
    setBgError(null);
    setBgSavedNote(null);
    setCustomBgUrl(null);
    setBlurLevel(DEFAULT_BLUR_LEVEL);
    if (userScopeKey) {
      removeScopedLandingPref(userScopeKey);
    }
    const uid = firebaseUser?.uid;
    if (uid) {
      await deletePrivateLandingPref(uid);
    }
    setBgSavedNote("Background reset to default.");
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
                {user.nickname && (
                  <span className="text-xs font-mono text-sky-400">
                    &ldquo;{user.nickname}&rdquo;
                  </span>
                )}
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
          <div className="grid grid-cols-2 gap-1.5 w-full sm:w-auto shrink-0">
            <button
              type="button"
              onClick={openIdentityModal}
              className="px-3.5 py-1.5 rounded-sm bg-sky-600/15 hover:bg-sky-600/25 text-sky-300 text-[11px] font-semibold uppercase tracking-[0.04em] border border-sky-500/40 transition-colors flex items-center justify-center space-x-1.5 cursor-pointer whitespace-nowrap"
            >
              <Camera className="w-3.5 h-3.5 text-sky-400" />
              <span>Edit Profile</span>
            </button>
            <button
              type="button"
              onClick={() => onNavigate("settings")}
              className="px-3.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.04em] border border-slate-700 transition-colors flex items-center justify-center space-x-1.5 cursor-pointer whitespace-nowrap"
            >
              <Settings className="w-3.5 h-3.5 text-slate-400" />
              <span>Settings</span>
            </button>
            <button
              type="button"
              onClick={openBgModal}
              className="px-3.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.04em] border border-slate-700 transition-colors flex items-center justify-center space-x-1.5 cursor-pointer whitespace-nowrap"
            >
              <SlidersHorizontal className="w-3.5 h-3.5 text-slate-400" />
              <span>Wallpaper</span>
            </button>
            <button
              type="button"
              onClick={async () => {
                await logout();
                onNavigate("catalog");
              }}
              className="px-3.5 py-1.5 rounded-sm bg-rose-500/10 hover:bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[11px] font-semibold uppercase tracking-[0.04em] transition-colors flex items-center justify-center space-x-1.5 cursor-pointer whitespace-nowrap"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Log Out</span>
            </button>
          </div>
        </div>
        {identitySaved && (
          <div className="mt-3 pt-3 border-t border-slate-800 flex items-center gap-2 text-[11px] font-semibold text-emerald-400">
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>Profile nickname and picture saved and updated across Chat.</span>
          </div>
        )}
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

      {/* Chat Nickname & Profile Picture Popup Modal */}
      {showIdentityModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setShowIdentityModal(false)}
        >
          <form
            role="dialog"
            aria-modal="true"
            aria-label="Chat Nickname and Profile Picture"
            onSubmit={handleSaveIdentity}
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl bg-slate-900 border border-slate-700 rounded-sm shadow-2xl p-5 space-y-4 animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center space-x-2.5">
                <MessageSquare className="w-4 h-4 text-sky-400" />
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-[0.07em] text-white">
                    Chat Nickname &amp; Profile Picture
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    Customize how you appear across Chat and your profile
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowIdentityModal(false)}
                className="p-1 rounded-sm text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="Close popup"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {identityError && (
              <div className="p-2.5 rounded-sm bg-rose-500/10 border border-rose-500/35 text-rose-300 text-[11px] flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span>{identityError}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {/* Avatar Editor */}
              <div className="p-3.5 rounded-sm bg-slate-950 border border-slate-800 space-y-3">
                <div className="flex items-center gap-3">
                  <img
                    src={pictureDraft || getDefaultAvatarUrl(user.name || user.email)}
                    alt="Profile picture preview"
                    referrerPolicy="no-referrer"
                    className="w-14 h-14 rounded-sm object-cover border border-slate-700 bg-slate-800 shrink-0"
                  />
                  <div className="min-w-0 space-y-1.5">
                    <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                      Profile Picture
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="image/*"
                        onChange={handleAvatarFileChange}
                        className="hidden"
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        disabled={isCompressingAvatar}
                        className="px-2.5 py-1 rounded-sm bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-[10px] font-semibold uppercase tracking-wide flex items-center gap-1 transition-colors cursor-pointer"
                      >
                        {isCompressingAvatar ? (
                          <RefreshCcw className="w-3 h-3 animate-spin" />
                        ) : (
                          <Upload className="w-3 h-3" />
                        )}
                        <span>{isCompressingAvatar ? "Processing..." : "Upload"}</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleResetAvatar}
                        className="px-2.5 py-1 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-[10px] font-semibold uppercase tracking-wide flex items-center gap-1 transition-colors cursor-pointer"
                        title="Reset to initials avatar"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Reset</span>
                      </button>
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-1.5">
                  <input
                    type="url"
                    value={pictureUrlInput}
                    onChange={(e) => setPictureUrlInput(e.target.value)}
                    placeholder="Or paste image URL (https://...)"
                    className="flex-1 min-w-0 px-2.5 py-1.5 rounded-sm bg-slate-900 border border-slate-700/80 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleApplyPictureUrl}
                    disabled={!pictureUrlInput.trim()}
                    className="px-2.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 border border-slate-700 text-[10px] font-semibold uppercase tracking-wide transition-colors cursor-pointer shrink-0"
                  >
                    Use
                  </button>
                </div>
              </div>

              {/* Nickname Editor + Live Bubble Preview */}
              <div className="p-3.5 rounded-sm bg-slate-950 border border-slate-800 flex flex-col justify-between gap-3">
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label
                      htmlFor="profile-nickname-input"
                      className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400"
                    >
                      Custom Nickname
                    </label>
                    <span className="text-[10px] font-mono text-slate-500">
                      {nicknameDraft.length}/{MAX_NICKNAME_LENGTH}
                    </span>
                  </div>
                  <input
                    id="profile-nickname-input"
                    type="text"
                    value={nicknameDraft}
                    onChange={(e) => {
                      setIdentitySaved(false);
                      setNicknameDraft(e.target.value.slice(0, MAX_NICKNAME_LENGTH));
                    }}
                    maxLength={MAX_NICKNAME_LENGTH}
                    placeholder={user.givenName || user.name}
                    className="w-full px-2.5 py-1.5 rounded-sm bg-slate-900 border border-slate-700/80 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                  />
                  <p className="text-[10px] text-slate-500 mt-1">
                    Leave blank to display your full name. Clicking your avatar still reveals your real name and branch.
                  </p>
                </div>

                {/* Live chat bubble preview */}
                <div className="flex items-center gap-2 pt-2 border-t border-slate-800/80">
                  <img
                    src={pictureDraft || getDefaultAvatarUrl(user.name || user.email)}
                    alt="Chat preview"
                    referrerPolicy="no-referrer"
                    className="w-6 h-6 rounded-sm object-cover border border-slate-700 shrink-0"
                  />
                  <div className="min-w-0">
                    <div className="text-[10px] font-semibold text-slate-400 truncate">
                      {sanitizeNickname(nicknameDraft) || user.name} · now
                    </div>
                    <div className="inline-block px-2 py-0.5 mt-0.5 rounded-sm bg-sky-600 text-white text-[10px]">
                      Chat preview
                    </div>
                  </div>
                </div>
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-1 border-t border-slate-800">
              <button
                type="button"
                onClick={() => setShowIdentityModal(false)}
                className="px-4 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] font-semibold uppercase tracking-[0.04em] transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSavingIdentity || isCompressingAvatar}
                className="px-4 py-1.5 rounded-sm bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-[11px] font-semibold uppercase tracking-[0.04em] transition-colors flex items-center gap-1.5 cursor-pointer"
              >
                {isSavingIdentity ? (
                  <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Camera className="w-3.5 h-3.5" />
                )}
                <span>{isSavingIdentity ? "Saving..." : "Save Profile Identity"}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Private Landing Background Popup Modal */}
      {showBgModal && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 animate-in fade-in duration-150"
          onClick={() => setShowBgModal(false)}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Change Landing Page Background"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-sm shadow-2xl p-5 space-y-4 animate-in zoom-in-95 duration-150"
          >
            <div className="flex items-center justify-between pb-3 border-b border-slate-800">
              <div className="flex items-center space-x-2.5">
                <SlidersHorizontal className="w-4 h-4 text-sky-400" />
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-[0.07em] text-white">
                    Change Background
                  </h3>
                  <p className="text-[11px] text-slate-400 inline-flex items-center gap-1 mt-0.5">
                    <Lock className="w-3 h-3 text-emerald-400 shrink-0" />
                    <span>Private — only visible to you</span>
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowBgModal(false)}
                className="p-1 rounded-sm text-slate-400 hover:text-white hover:bg-slate-800 transition-colors cursor-pointer"
                aria-label="Close background settings"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <input
              ref={bgFileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={handleBgFileChange}
              className="hidden"
              aria-label="Upload landing page background photo"
            />

            <div className="relative h-36 w-full rounded-sm overflow-hidden border border-slate-700/80 bg-slate-950">
              <img
                src={activeBgUrl}
                alt="Landing background preview"
                className={`w-full h-full object-cover object-center transition-all duration-200 ${activeBlur.imgClass}`}
              />
              <div className="absolute inset-0 bg-gradient-to-b from-slate-950/35 to-slate-950/55" />
              <span className="absolute bottom-2 right-2 text-[10px] font-mono text-slate-100 bg-slate-950/75 px-1.5 py-0.5 rounded-sm border border-slate-700/70">
                {activeBlur.label} · {activeBlur.pxLabel}
              </span>
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between text-[11px]">
                <label
                  htmlFor="profile-landing-blur-slider"
                  className="font-semibold uppercase tracking-[0.05em] text-slate-300"
                >
                  Blur Level
                </label>
                <span className="font-mono text-sky-400">
                  {activeBlur.label} ({activeBlur.pxLabel})
                </span>
              </div>
              <input
                id="profile-landing-blur-slider"
                type="range"
                min={0}
                max={BLUR_PRESETS.length - 1}
                step={1}
                value={blurLevel}
                onChange={(e) => handleSelectBlur(Number(e.target.value))}
                className="w-full accent-sky-500 cursor-pointer"
              />
              <div className="grid grid-cols-6 gap-1">
                {BLUR_PRESETS.map((preset) => (
                  <button
                    key={preset.level}
                    type="button"
                    onClick={() => handleSelectBlur(preset.level)}
                    className={`py-1.5 rounded-sm text-[10px] font-medium border transition-colors cursor-pointer ${
                      blurLevel === preset.level
                        ? "bg-sky-600 border-sky-500 text-white"
                        : "bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-100 hover:border-slate-600"
                    }`}
                  >
                    {preset.shortLabel}
                  </button>
                ))}
              </div>
            </div>

            {bgError && (
              <div className="p-2.5 rounded-sm bg-rose-500/10 border border-rose-500/35 text-rose-300 text-[11px] flex items-center gap-2">
                <AlertCircle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                <span>{bgError}</span>
              </div>
            )}

            {bgSavedNote && !bgError && (
              <div className="p-2.5 rounded-sm bg-emerald-500/10 border border-emerald-500/35 text-emerald-300 text-[11px] flex items-center gap-2">
                <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{bgSavedNote}</span>
              </div>
            )}

            <div className="flex items-center justify-between gap-2 pt-2 border-t border-slate-800">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => bgFileInputRef.current?.click()}
                  disabled={isUploadingBg}
                  className="px-3 py-1.5 rounded-sm bg-sky-600 hover:bg-sky-500 disabled:opacity-60 text-white text-[11px] font-semibold uppercase tracking-[0.04em] inline-flex items-center gap-1.5 transition-colors cursor-pointer"
                >
                  {isUploadingBg ? (
                    <RefreshCcw className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <ImagePlus className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isUploadingBg
                      ? "Uploading..."
                      : customBgUrl
                      ? "Replace Photo"
                      : "Upload Photo"}
                  </span>
                </button>
                {isBgCustomOrModified && (
                  <button
                    type="button"
                    onClick={handleResetLandingBg}
                    className="px-2.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.04em] inline-flex items-center gap-1 transition-colors cursor-pointer"
                    title="Reset background photo and blur to default"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => setShowBgModal(false)}
                className="px-3.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.04em] transition-colors cursor-pointer"
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
