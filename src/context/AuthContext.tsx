import React, { createContext, useContext, useState, useEffect } from "react";
import { GoogleUser, TemporaryAdminClearance } from "../types";
import { 
  auth, 
  googleProvider, 
  signInWithPopup, 
  signOut, 
  onAuthStateChanged,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  db,
  getCachedGmailAccessToken,
  setCachedGmailAccessToken,
  requestGmailSendAccess,
  getCachedSheetsAccessToken,
  setCachedSheetsAccessToken,
  requestGoogleSheetsAccess,
  FirebaseUser 
} from "../lib/firebase";
import { doc, getDoc, setDoc } from "firebase/firestore";
import { OFFICIAL_BRANCHES, DEFAULT_NEW_USER_ROLE } from "../data/branches";
import { INITIAL_EMPLOYEES } from "../data/initialEmployees";
import { hasAdminDbAccess, hasActiveTemporaryClearance } from "../utils/roleAccess";
import {
  findEmployeeInCloudOrLocal,
  handleFirestoreError,
  OperationType,
  safeParseJsonResponse,
  syncSelfRegisteredEmployeeToCloud,
  testFirestoreConnection,
} from "../utils/employeeStore";
import { getDefaultAvatarUrl, isValidAvatarUrl, sanitizeNickname } from "../utils/avatar";
import { broadcastLocalProfileUpdate } from "../utils/chatStore";

interface AuthContextType {
  user: GoogleUser | null;
  firebaseUser: FirebaseUser | null;
  isAdmin: boolean;
  isAuthLoading: boolean;
  authModalTab: "signin" | "signup";
  setAuthModalTab: (tab: "signin" | "signup") => void;
  showAuthModal: boolean;
  setShowAuthModal: (show: boolean) => void;
  openSignInModal: () => void;
  openSignUpModal: () => void;
  signInWithActualGoogle: (options?: { preferredBranchName?: string; preferredRole?: string }) => Promise<void>;
  signUpWithEmail: (data: {
    name: string;
    email: string;
    password: string;
    branchName: string;
    role?: string;
  }) => Promise<boolean>;
  signInWithEmail: (data: {
    email: string;
    password: string;
  }) => Promise<boolean>;
  logout: () => Promise<void>;
  toggleAdminMode: () => void;
  verifyAndEnableAdmin: (passcode: string) => boolean;
  disableAdminMode: () => void;
  setUserBranch: (branchName: string, branchCode: string, role?: string) => Promise<void>;
  updateUserProfile: (updates: { nickname?: string; picture?: string }) => Promise<void>;
  showAdminPasscodeModal: boolean;
  setShowAdminPasscodeModal: (show: boolean) => void;
  authError: string | null;
  setAuthError: (err: string | null) => void;
  authSuccessMessage: string | null;
  setAuthSuccessMessage: (msg: string | null) => void;
  redirectToProfileTrigger: number;
  triggerProfileRedirect: () => void;
  hasGmailAccess: boolean;
  getGmailAccessToken: () => string | null;
  connectGmailForSending: (loginHint?: string) => Promise<string>;
  clearGmailToken: () => void;
  hasSheetsAccess: boolean;
  getSheetsAccessToken: () => string | null;
  connectGoogleSheets: (loginHint?: string) => Promise<string>;
  clearSheetsToken: () => void;
}

const ADMIN_EMAILS_LOWER = new Set([
  "jade.gelv8@gmail.com",
]);

function isAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  return ADMIN_EMAILS_LOWER.has(email.trim().toLowerCase());
}

function getDefaultAdminRoleForEmail(email: string): string {
  const normalized = email.trim().toLowerCase();
  if (normalized === "jade.gelv8@gmail.com") return "Admin Assistant";
  return "Admin";
}

function getAuthoritativeRole(email?: string | null, candidateRole?: string | null): string {
  const trimmed = candidateRole?.trim();
  if (isAdminEmail(email)) {
    if (trimmed && hasAdminDbAccess(trimmed)) {
      // Ensure jade.gelv8@gmail.com specifically uses Admin Assistant unless upgraded (e.g. Manager/CEO)
      if (email!.trim().toLowerCase() === "jade.gelv8@gmail.com" && trimmed === "Admin") {
        return "Admin Assistant";
      }
      return trimmed;
    }
    return getDefaultAdminRoleForEmail(email!);
  }
  return trimmed || DEFAULT_NEW_USER_ROLE;
}

function healCachedUserSession(parsed: GoogleUser | null): GoogleUser | null {
  if (!parsed || !parsed.email) return parsed;
  if (!isAdminEmail(parsed.email)) return parsed;

  const matchedSeed = INITIAL_EMPLOYEES.find(
    (e) => e.email.toLowerCase() === parsed.email.trim().toLowerCase()
  );
  const healedRole = getAuthoritativeRole(parsed.email, matchedSeed?.role || parsed.role);
  const healedBranch =
    parsed.branchName && parsed.branchName !== "Great Print & Sign"
      ? parsed.branchName
      : matchedSeed?.branchName || "GELV INC Advertising";
  const healedCode =
    parsed.branchCode && parsed.branchCode !== "GPS-02"
      ? parsed.branchCode
      : matchedSeed?.branchCode || "GELV-01";

  if (
    parsed.role !== healedRole ||
    parsed.branchName !== healedBranch ||
    parsed.branchCode !== healedCode
  ) {
    return {
      ...parsed,
      role: healedRole,
      branchName: healedBranch,
      branchCode: healedCode,
    };
  }
  return parsed;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [user, setUser] = useState<GoogleUser | null>(() => {
    const saved = localStorage.getItem("gelv_user_session");
    if (saved) {
      try {
        return healCachedUserSession(JSON.parse(saved));
      } catch (e) {
        return null;
      }
    }
    return null;
  });

  const [isAdmin, setIsAdmin] = useState<boolean>(() => {
    const savedAdmin = localStorage.getItem("gelv_admin_mode") === "true";
    const savedUser = localStorage.getItem("gelv_user_session");
    if (savedUser) {
      try {
        const healed = healCachedUserSession(JSON.parse(savedUser));
        if (healed && hasAdminDbAccess(healed.role, healed.temporaryAdminClearance)) {
          return true;
        }
      } catch {
        // ignore parse error
      }
    }
    return savedAdmin;
  });

  const [isAuthLoading, setIsAuthLoading] = useState<boolean>(true);
  const [authError, setAuthError] = useState<string | null>(null);
  const [authSuccessMessage, setAuthSuccessMessage] = useState<string | null>(null);
  const [showAuthModal, setShowAuthModal] = useState<boolean>(false);
  const [authModalTab, setAuthModalTab] = useState<"signin" | "signup">("signup");
  const [showAdminPasscodeModal, setShowAdminPasscodeModal] = useState<boolean>(false);
  const [redirectToProfileTrigger, setRedirectToProfileTrigger] = useState<number>(0);
  const [hasGmailAccess, setHasGmailAccess] = useState<boolean>(() => Boolean(getCachedGmailAccessToken()));
  const [hasSheetsAccess, setHasSheetsAccess] = useState<boolean>(() => Boolean(getCachedSheetsAccessToken()));

  const getGmailAccessToken = (): string | null => getCachedGmailAccessToken();

  const clearGmailToken = () => {
    setCachedGmailAccessToken(null);
    setHasGmailAccess(false);
  };

  const connectGmailForSending = async (loginHint?: string): Promise<string> => {
    const token = await requestGmailSendAccess(loginHint || user?.email);
    setHasGmailAccess(Boolean(token));
    return token;
  };

  const getSheetsAccessToken = (): string | null => getCachedSheetsAccessToken();

  const clearSheetsToken = () => {
    setCachedSheetsAccessToken(null);
    setHasSheetsAccess(false);
  };

  const connectGoogleSheets = async (loginHint?: string): Promise<string> => {
    const token = await requestGoogleSheetsAccess(loginHint || user?.email);
    setHasSheetsAccess(Boolean(token));
    return token;
  };

  const triggerProfileRedirect = () => {
    setRedirectToProfileTrigger((prev) => prev + 1);
  };

  // Sync state to local storage
  useEffect(() => {
    if (user) {
      localStorage.setItem("gelv_user_session", JSON.stringify(user));
    } else {
      localStorage.removeItem("gelv_user_session");
    }
  }, [user]);

  useEffect(() => {
    localStorage.setItem("gelv_admin_mode", String(isAdmin));
  }, [isAdmin]);

  // Enforce role-based / temporary Admin DB access whenever user session changes
  useEffect(() => {
    if (user && !hasAdminDbAccess(user.role, user.temporaryAdminClearance)) {
      if (isAdmin) {
        setIsAdmin(false);
      }
    }
  }, [user, isAdmin]);

  // Auto-expire trainee temporary admin clearance when expiresAt passes
  useEffect(() => {
    const clearance = user?.temporaryAdminClearance;
    if (!user || !clearance || !clearance.active || hasAdminDbAccess(user.role)) return;
    const msRemaining = new Date(clearance.expiresAt).getTime() - Date.now();
    if (msRemaining <= 0) {
      setIsAdmin(false);
      setUser((prev) =>
        prev && prev.temporaryAdminClearance
          ? { ...prev, temporaryAdminClearance: { ...prev.temporaryAdminClearance, active: false } }
          : prev
      );
      return;
    }
    const timer = setTimeout(() => {
      setIsAdmin(false);
      setUser((prev) =>
        prev && prev.temporaryAdminClearance
          ? { ...prev, temporaryAdminClearance: { ...prev.temporaryAdminClearance, active: false } }
          : prev
      );
    }, Math.min(msRemaining, 2147483647));
    return () => clearTimeout(timer);
  }, [user?.email, user?.role, user?.temporaryAdminClearance?.active, user?.temporaryAdminClearance?.expiresAt]);

  // Helper to resolve authoritative employee role, branch & temporary clearance from Employee Accounts Portal DB (with static fallback)
  const resolveEmployeeRecord = async (email: string): Promise<{
    role?: string;
    branchName?: string;
    branchCode?: string;
    name?: string;
    nickname?: string;
    picture?: string;
    status?: string;
    temporaryAdminClearance?: TemporaryAdminClearance | null;
  } | null> => {
    const normalized = email.trim().toLowerCase();
    try {
      const res = await fetch(`/api/auth/employee-role?email=${encodeURIComponent(normalized)}`);
      const { isJson, data: json } = await safeParseJsonResponse(res);
      if (res.ok && isJson && json?.success && json.found && json.data) {
        return {
          ...json.data,
          role: getAuthoritativeRole(normalized, json.data.role),
        };
      }
    } catch {
      // Static fallback / offline
    }

    const cloudOrLocal = await findEmployeeInCloudOrLocal(normalized).catch(() => null);
    if (cloudOrLocal) {
      return {
        role: getAuthoritativeRole(normalized, cloudOrLocal.role),
        branchName: cloudOrLocal.branchName,
        branchCode: cloudOrLocal.branchCode,
        name: cloudOrLocal.name,
        nickname: cloudOrLocal.nickname,
        picture: cloudOrLocal.picture,
        status: cloudOrLocal.status,
        temporaryAdminClearance: cloudOrLocal.temporaryAdminClearance ?? null,
      };
    }

    const seeded = INITIAL_EMPLOYEES.find((e) => e.email.toLowerCase() === normalized);
    if (seeded) {
      return {
        role: getAuthoritativeRole(normalized, seeded.role),
        branchName: seeded.branchName,
        branchCode: seeded.branchCode,
        name: seeded.name,
        status: seeded.status,
        temporaryAdminClearance: seeded.temporaryAdminClearance ?? null,
      };
    }

    if (isAdminEmail(normalized)) {
      return {
        role: getDefaultAdminRoleForEmail(normalized),
        branchName: "GELV INC Advertising",
        branchCode: "GELV-01",
        status: "Active",
        temporaryAdminClearance: null,
      };
    }

    return null;
  };

  // Sync currently logged-in user's role & temporary trainee clearance with Employee Accounts Portal on load
  useEffect(() => {
    if (!user?.email) return;
    let cancelled = false;
    resolveEmployeeRecord(user.email).then((emp) => {
      if (cancelled || !emp) return;
      const updatedRole = getAuthoritativeRole(user.email, emp.role || user.role);
      const updatedBranch = emp.branchName || user.branchName;
      const updatedCode = emp.branchCode || user.branchCode;
      const updatedTemp = emp.temporaryAdminClearance ?? null;
      const updatedNick = emp.nickname !== undefined ? emp.nickname : user.nickname;
      const updatedPic =
        emp.picture && isValidAvatarUrl(emp.picture) && !emp.picture.includes("api.dicebear.com")
          ? emp.picture
          : user.picture;
      const prevTempStr = JSON.stringify(user.temporaryAdminClearance ?? null);
      const nextTempStr = JSON.stringify(updatedTemp);
      if (
        updatedRole !== user.role ||
        updatedBranch !== user.branchName ||
        updatedCode !== user.branchCode ||
        (updatedNick || "") !== (user.nickname || "") ||
        updatedPic !== user.picture ||
        prevTempStr !== nextTempStr
      ) {
        setUser((prev) =>
          prev
            ? {
                ...prev,
                role: updatedRole,
                branchName: updatedBranch,
                branchCode: updatedCode,
                nickname: updatedNick || undefined,
                picture: updatedPic,
                temporaryAdminClearance: updatedTemp,
              }
            : null
        );
      }
      setIsAdmin(hasAdminDbAccess(updatedRole, updatedTemp));
    });
    return () => {
      cancelled = true;
    };
  }, [user?.email]);

  const openSignInModal = () => {
    // If user is already logged in, do not show login screen; forward straight to their profile
    if (user) {
      triggerProfileRedirect();
      return;
    }
    setAuthError(null);
    setAuthSuccessMessage(null);
    setAuthModalTab("signin");
    setShowAuthModal(true);
  };

  const openSignUpModal = () => {
    // If user is already logged in, forward to their profile
    if (user) {
      triggerProfileRedirect();
      return;
    }
    setAuthError(null);
    setAuthSuccessMessage(null);
    setAuthModalTab("signup");
    setShowAuthModal(true);
  };

  // Helper to format Firebase errors
  const formatAuthError = (code: string, fallback: string): string => {
    const currentHost =
      typeof window !== "undefined" && window.location.hostname
        ? window.location.hostname
        : "this domain";

    switch (code) {
      case "auth/email-already-in-use":
        return "This email is already registered. Please switch to Sign In.";
      case "auth/weak-password":
        return "Password is too weak. Please use at least 6 characters.";
      case "auth/invalid-email":
        return "Please enter a valid email address.";
      case "auth/user-not-found":
      case "auth/wrong-password":
      case "auth/invalid-credential":
        return "Invalid email or password. Please check your credentials or create a new account.";
      case "auth/popup-closed-by-user":
        return "Google sign-in popup was closed before completion. If it closed immediately, check that this domain is authorized in Firebase Console.";
      case "auth/cancelled-popup-request":
        return "Sign-in popup was cancelled because another sign-in request started. Please click the button once and wait for the popup.";
      case "auth/popup-blocked":
        return "The Google sign-in window was blocked by browser pop-up settings. Please allow pop-ups or use email sign-in.";
      case "auth/unauthorized-domain":
        return `Firebase OAuth Error (auth/unauthorized-domain): Domain '${currentHost}' is not authorized yet. Add '${currentHost}' (no https:// or subpath) in Firebase Console -> Authentication -> Settings -> Authorized domains, or sign in with Email & Password below.`;
      case "auth/operation-not-allowed":
        return "Google Sign-In is disabled in Firebase Console. Enable Google under Authentication -> Sign-in method -> Google.";
      case "auth/account-exists-with-different-credential":
        return "An account already exists with this email using a different sign-in method (such as Email & Password). Sign in with that method instead.";
      case "auth/web-storage-unsupported":
        return "Browser storage or cookies are blocked in this browser/webview. Enable cookies or open the site in Chrome/Safari to sign in with Google.";
      case "auth/invalid-api-key":
      case "auth/app-not-authorized":
      case "auth/configuration-not-found":
        return `Firebase Auth configuration error (${code}) for '${currentHost}'. Verify your API key HTTP referrer restrictions and Authorized domains in Google Cloud / Firebase Console.`;
      case "auth/internal-error":
        return `Google Sign-In encountered an internal error (auth/internal-error) on '${currentHost}'. Verify Authorized domains, OAuth Authorized JavaScript origins, and OAuth consent screen test users in Firebase / Google Cloud Console.`;
      case "auth/network-request-failed":
        return "Network connection error. Please check your internet connection.";
      default:
        if (code && fallback && !fallback.includes(code)) {
          return `${fallback} (${code})`;
        }
        return fallback || `Authentication failed${code ? ` (${code})` : ""}.`;
    }
  };

  // Listen to Firebase Auth state changes & verify Firestore connectivity
  useEffect(() => {
    testFirestoreConnection();
    const unsubscribe = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (fbUser && fbUser.email) {
        const userEmail = fbUser.email.toLowerCase();
        const isUserAdmin = isAdminEmail(userEmail);

        try {
          // Check if user has saved branch profile in Firestore
          const userDocRef = doc(db, "users", fbUser.uid);
          const userSnap = await getDoc(userDocRef);

          let branchName = isUserAdmin ? "GELV INC Advertising" : "Great Print & Sign";
          let branchCode = isUserAdmin ? "GELV-01" : "GPS-02";
          let role: string = isUserAdmin ? getDefaultAdminRoleForEmail(userEmail) : DEFAULT_NEW_USER_ROLE;

          const empRecord = await resolveEmployeeRecord(userEmail);
          if (empRecord) {
            if (empRecord.branchName) branchName = empRecord.branchName;
            if (empRecord.branchCode) branchCode = empRecord.branchCode;
            if (empRecord.role) role = getAuthoritativeRole(userEmail, empRecord.role);
          }

          let savedNickname: string | undefined = empRecord?.nickname || undefined;
          let savedPicture: string | undefined =
            empRecord?.picture && isValidAvatarUrl(empRecord.picture) ? empRecord.picture : undefined;

          if (userSnap.exists()) {
            const data = userSnap.data();
            if (!empRecord?.branchName && !isUserAdmin && data.branchName) branchName = data.branchName;
            if (!empRecord?.branchCode && !isUserAdmin && data.branchCode) branchCode = data.branchCode;
            if (!empRecord?.role && !isUserAdmin && data.role) role = data.role;
            if (typeof data.nickname === "string" && data.nickname.trim()) {
              savedNickname = sanitizeNickname(data.nickname);
            }
            if (typeof data.picture === "string" && isValidAvatarUrl(data.picture)) {
              savedPicture = data.picture;
            }
            role = getAuthoritativeRole(userEmail, role);
            if (data.role !== role || data.branchName !== branchName || data.branchCode !== branchCode) {
              await setDoc(userDocRef, {
                branchName,
                branchCode,
                role,
                lastLogin: new Date().toISOString()
              }, { merge: true });
            }
          } else {
            // Seed user profile
            const seededPicture = savedPicture || fbUser.photoURL || getDefaultAvatarUrl(fbUser.displayName || userEmail);
            const seededName = fbUser.displayName || userEmail.split("@")[0];
            const nowIso = new Date().toISOString();
            await setDoc(userDocRef, {
              id: fbUser.uid,
              name: seededName,
              email: userEmail,
              picture: seededPicture,
              branchName,
              branchCode,
              role,
              createdAt: nowIso,
              lastLogin: nowIso
            }, { merge: true });
            await syncSelfRegisteredEmployeeToCloud({
              uid: fbUser.uid,
              name: seededName,
              email: userEmail,
              branchName,
              branchCode,
              role,
              picture: seededPicture,
              authProvider: fbUser.providerData.some((p) => p.providerId === "google.com") ? "google" : "password",
              createdAt: nowIso,
              lastLogin: nowIso,
            }).catch(() => {});
          }

          const resolvedPicture =
            savedPicture || fbUser.photoURL || getDefaultAvatarUrl(fbUser.displayName || userEmail);
          const tempClearance = empRecord?.temporaryAdminClearance ?? null;
          const resolvedUser: GoogleUser = {
            id: fbUser.uid,
            name: empRecord?.name || fbUser.displayName || userEmail.split("@")[0],
            nickname: savedNickname,
            email: userEmail,
            picture: resolvedPicture,
            givenName: fbUser.displayName ? fbUser.displayName.split(" ")[0] : userEmail.split("@")[0],
            branchName,
            branchCode,
            role,
            temporaryAdminClearance: tempClearance,
          };

          setUser(resolvedUser);
          setIsAdmin(hasAdminDbAccess(role, tempClearance));
        } catch (err) {
          console.warn("Firestore user sync warning:", err);
          const empRecord = await resolveEmployeeRecord(userEmail);
          const fallbackRole = getAuthoritativeRole(userEmail, empRecord?.role);
          const tempClearance = empRecord?.temporaryAdminClearance ?? null;
          const resolvedUser: GoogleUser = {
            id: fbUser.uid,
            name: empRecord?.name || fbUser.displayName || userEmail.split("@")[0],
            email: userEmail,
            picture: fbUser.photoURL || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(fbUser.displayName || userEmail)}`,
            givenName: fbUser.displayName ? fbUser.displayName.split(" ")[0] : userEmail.split("@")[0],
            branchName: empRecord?.branchName || (isUserAdmin ? "GELV INC Advertising" : "Great Print & Sign"),
            branchCode: empRecord?.branchCode || (isUserAdmin ? "GELV-01" : "GPS-02"),
            role: fallbackRole,
            temporaryAdminClearance: tempClearance,
          };
          setUser(resolvedUser);
          setIsAdmin(hasAdminDbAccess(fallbackRole, tempClearance));
        }
      } else if (!fbUser) {
        setCachedGmailAccessToken(null);
        setCachedSheetsAccessToken(null);
        setHasGmailAccess(false);
        setHasSheetsAccess(false);
        // If not logged into Firebase, don't force mock session unless user had signed in
        const saved = localStorage.getItem("gelv_user_session");
        if (!saved) {
          setUser(null);
        }
      }
      setIsAuthLoading(false);
    });

    return () => unsubscribe();
  }, []);

  // Sign up with Email & Password
  const signUpWithEmail = async ({
    name,
    email,
    password,
    branchName,
    role
  }: {
    name: string;
    email: string;
    password: string;
    branchName: string;
    role?: string;
  }): Promise<boolean> => {
    setAuthError(null);
    setAuthSuccessMessage(null);
    setIsAuthLoading(true);

    try {
      const branchObj = OFFICIAL_BRANCHES.find(b => b.name === branchName) || OFFICIAL_BRANCHES[1];
      const branchCode = branchObj.code;
      const normalizedEmail = email.trim().toLowerCase();
      const isUserAdmin = isAdminEmail(normalizedEmail);
      // Newly self-registered accounts are always placed on Probationary Employee (no admin access)
      const userRole: string = isUserAdmin ? getDefaultAdminRoleForEmail(normalizedEmail) : DEFAULT_NEW_USER_ROLE;

      // Create Firebase Auth user
      const credential = await createUserWithEmailAndPassword(auth, normalizedEmail, password);
      const fbUser = credential.user;

      // Update profile with display name
      const photoURL = `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(name || normalizedEmail)}`;
      try {
        await updateProfile(fbUser, {
          displayName: name,
          photoURL
        });
      } catch (e) {
        console.warn("Could not update Firebase profile display name:", e);
      }

      const existingEmp = await resolveEmployeeRecord(normalizedEmail);
      const resolvedBranchName = existingEmp?.branchName || (isUserAdmin ? "GELV INC Advertising" : branchName);
      const resolvedBranchCode = existingEmp?.branchCode || (isUserAdmin ? "GELV-01" : branchCode);
      const resolvedRole = getAuthoritativeRole(normalizedEmail, existingEmp?.role || userRole);

      // Store in Firestore
      try {
        const userDocRef = doc(db, "users", fbUser.uid);
        await setDoc(userDocRef, {
          id: fbUser.uid,
          name,
          email: normalizedEmail,
          picture: photoURL,
          branchName: resolvedBranchName,
          branchCode: resolvedBranchCode,
          role: resolvedRole,
          createdAt: new Date().toISOString(),
          lastLogin: new Date().toISOString()
        }, { merge: true });
      } catch (err) {
        console.warn("Could not persist new user to Firestore:", err);
      }

      const signedUpUser: GoogleUser = {
        id: fbUser.uid,
        name,
        email: normalizedEmail,
        picture: photoURL,
        givenName: name.split(" ")[0] || normalizedEmail.split("@")[0],
        branchName: resolvedBranchName,
        branchCode: resolvedBranchCode,
        role: resolvedRole,
        temporaryAdminClearance: existingEmp?.temporaryAdminClearance ?? null,
      };

      // Sync to backend to generate persistent employee record and individual JSON provisioning file
      let syncedEmployeeRecord: any = null;
      try {
        const syncRes = await fetch("/api/admin/employees/sync-user", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name,
            email: normalizedEmail,
            branchName: signedUpUser.branchName,
            branchCode: signedUpUser.branchCode,
            role: signedUpUser.role,
            picture: photoURL,
            authProvider: "password"
          })
        });
        const { isJson, data: syncJson } = await safeParseJsonResponse(syncRes);
        if (syncRes.ok && isJson && syncJson?.success && syncJson.data) {
          syncedEmployeeRecord = syncJson.data;
        }
      } catch (syncErr) {
        console.warn("Backend user provisioning sync warning:", syncErr);
      }

      // Always mirror directly to Firestore employees collection so Employee Tracker sees every sign-up immediately
      await syncSelfRegisteredEmployeeToCloud(
        syncedEmployeeRecord || {
          uid: fbUser.uid,
          name,
          email: normalizedEmail,
          branchName: signedUpUser.branchName,
          branchCode: signedUpUser.branchCode,
          role: signedUpUser.role,
          picture: photoURL,
          authProvider: "password",
        }
      ).catch(() => {});

      setUser(signedUpUser);
      setIsAdmin(hasAdminDbAccess(signedUpUser.role, signedUpUser.temporaryAdminClearance));

      setAuthSuccessMessage(`Account created successfully! Welcome, ${name}.`);
      setShowAuthModal(false);
      return true;
    } catch (error: any) {
      console.error("Sign up error:", error);
      setAuthError(formatAuthError(error.code, error.message || "Failed to create account."));
      return false;
    } finally {
      setIsAuthLoading(false);
    }
  };

  // Sign in with Email & Password
  const signInWithEmail = async ({
    email,
    password
  }: {
    email: string;
    password: string;
  }): Promise<boolean> => {
    setAuthError(null);
    setAuthSuccessMessage(null);
    setIsAuthLoading(true);

    try {
      const normalizedEmail = email.trim().toLowerCase();
      let signedInUser: GoogleUser | null = null;
      let isUserAdmin = isAdminEmail(normalizedEmail);

      try {
        const credential = await signInWithEmailAndPassword(auth, normalizedEmail, password);
        const fbUser = credential.user;

        let branchName = isUserAdmin ? "GELV INC Advertising" : "Great Print & Sign";
        let branchCode = isUserAdmin ? "GELV-01" : "GPS-02";
        let role: string = isUserAdmin ? getDefaultAdminRoleForEmail(normalizedEmail) : DEFAULT_NEW_USER_ROLE;

        const empRecord = await resolveEmployeeRecord(normalizedEmail);
        if (empRecord) {
          if (empRecord.branchName) branchName = empRecord.branchName;
          if (empRecord.branchCode) branchCode = empRecord.branchCode;
          if (empRecord.role) role = getAuthoritativeRole(normalizedEmail, empRecord.role);
        }

        let savedNickname: string | undefined = empRecord?.nickname || undefined;
        let savedPicture: string | undefined =
          empRecord?.picture && isValidAvatarUrl(empRecord.picture) ? empRecord.picture : undefined;

        try {
          const userDocRef = doc(db, "users", fbUser.uid);
          const userSnap = await getDoc(userDocRef);
          if (userSnap.exists()) {
            const data = userSnap.data();
            if (!empRecord?.branchName && !isUserAdmin && data.branchName) branchName = data.branchName;
            if (!empRecord?.branchCode && !isUserAdmin && data.branchCode) branchCode = data.branchCode;
            if (!empRecord?.role && !isUserAdmin && data.role) role = data.role;
            if (typeof data.nickname === "string" && data.nickname.trim()) {
              savedNickname = sanitizeNickname(data.nickname);
            }
            if (typeof data.picture === "string" && isValidAvatarUrl(data.picture)) {
              savedPicture = data.picture;
            }
          }
          role = getAuthoritativeRole(normalizedEmail, role);
          await setDoc(userDocRef, {
            branchName,
            branchCode,
            role,
            lastLogin: new Date().toISOString()
          }, { merge: true });
        } catch (e) {
          console.warn("Could not retrieve Firestore user record:", e);
        }

        signedInUser = {
          id: fbUser.uid,
          name: empRecord?.name || fbUser.displayName || normalizedEmail.split("@")[0],
          nickname: savedNickname,
          email: normalizedEmail,
          picture: savedPicture || fbUser.photoURL || getDefaultAvatarUrl(fbUser.displayName || normalizedEmail),
          givenName: fbUser.displayName ? fbUser.displayName.split(" ")[0] : normalizedEmail.split("@")[0],
          branchName,
          branchCode,
          role,
          temporaryAdminClearance: empRecord?.temporaryAdminClearance ?? null,
        };
      } catch (firebaseErr: any) {
        // Fallback: Check backend database or cloud/local store for admin-provisioned corporate password
        let verifiedEmp: any = null;
        try {
          const verifyRes = await fetch("/api/admin/employees/verify-login", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: normalizedEmail, password }),
          });
          const { isJson, data: json } = await safeParseJsonResponse(verifyRes);
          if (verifyRes.ok && isJson && json?.success && json.data) {
            verifiedEmp = json.data;
          }
        } catch {
          // Static / offline fallback handled below
        }

        if (!verifiedEmp) {
          const localOrCloudEmp = await findEmployeeInCloudOrLocal(normalizedEmail).catch(() => null);
          if (
            localOrCloudEmp &&
            localOrCloudEmp.tempPassword &&
            localOrCloudEmp.tempPassword === password
          ) {
            if (localOrCloudEmp.status === "Locked" || localOrCloudEmp.status === "Suspended") {
              throw new Error(`Account is currently ${localOrCloudEmp.status}. Please contact HQ Administrator.`);
            }
            verifiedEmp = localOrCloudEmp;
          }
        }

        if (verifiedEmp) {
          const emp = verifiedEmp;
          const fallbackUid = emp.uid || `emp-${emp.id}`;
          const photoURL = emp.picture || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(emp.name || normalizedEmail)}`;

          const authoritativeRole = getAuthoritativeRole(normalizedEmail, emp.role);
          signedInUser = {
            id: fallbackUid,
            name: emp.name,
            email: emp.email,
            picture: photoURL,
            givenName: emp.name.split(" ")[0] || normalizedEmail.split("@")[0],
            branchName: emp.branchName,
            branchCode: emp.branchCode,
            role: authoritativeRole,
            temporaryAdminClearance: hasActiveTemporaryClearance(emp.temporaryAdminClearance)
              ? emp.temporaryAdminClearance
              : null,
          };

          // Also try creating Firebase Auth account in background so future logins succeed on Firebase too
          createUserWithEmailAndPassword(auth, normalizedEmail, password)
            .then(async (cred) => {
              try {
                await updateProfile(cred.user, { displayName: emp.name, photoURL });
                const userDocRef = doc(db, "users", cred.user.uid);
                await setDoc(userDocRef, {
                  id: cred.user.uid,
                  name: emp.name,
                  email: normalizedEmail,
                  picture: photoURL,
                  branchName: emp.branchName,
                  branchCode: emp.branchCode,
                  role: authoritativeRole,
                  createdAt: new Date().toISOString(),
                  lastLogin: new Date().toISOString()
                }, { merge: true });
              } catch (e) {
                console.warn("Background Firebase sync error:", e);
              }
            })
            .catch(() => {
              // Ignore background sync errors
            });
        }

        if (!signedInUser) {
          throw firebaseErr;
        }
      }

      setUser(signedInUser);
      setIsAdmin(hasAdminDbAccess(signedInUser.role, signedInUser.temporaryAdminClearance));

      setAuthSuccessMessage(`Welcome back, ${signedInUser.name}!`);
      setShowAuthModal(false);
      return true;
    } catch (error: any) {
      console.error("Sign in error:", error);
      setAuthError(formatAuthError(error.code, error.message || "Failed to sign in with email."));
      return false;
    } finally {
      setIsAuthLoading(false);
    }
  };

  // Sign in with Real Google Account via Firebase Popup
  const signInWithActualGoogle = async (options?: { preferredBranchName?: string; preferredRole?: string }) => {
    setAuthError(null);
    setAuthSuccessMessage(null);
    setIsAuthLoading(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const fbUser = result.user;
      const userEmail = fbUser.email?.toLowerCase() || "";
      const isUserAdmin = isAdminEmail(userEmail);

      const empRecord = await resolveEmployeeRecord(userEmail);
      let branchName = empRecord?.branchName || (isUserAdmin ? "GELV INC Advertising" : options?.preferredBranchName) || "Great Print & Sign";
      const branchObj = OFFICIAL_BRANCHES.find(b => b.name === branchName) || OFFICIAL_BRANCHES[1];
      let branchCode = empRecord?.branchCode || (isUserAdmin ? "GELV-01" : branchObj.code);
      let role = getAuthoritativeRole(
        userEmail,
        empRecord?.role || (isUserAdmin ? getDefaultAdminRoleForEmail(userEmail) : DEFAULT_NEW_USER_ROLE)
      );
      const photoURL = fbUser.photoURL || `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(fbUser.displayName || userEmail)}`;

      let savedNickname: string | undefined = empRecord?.nickname || undefined;
      let savedPicture: string | undefined =
        empRecord?.picture && isValidAvatarUrl(empRecord.picture) && !empRecord.picture.includes("api.dicebear.com")
          ? empRecord.picture
          : undefined;

      try {
        const userDocRef = doc(db, "users", fbUser.uid);
        const existingSnap = await getDoc(userDocRef);
        if (existingSnap.exists()) {
          const existingData = existingSnap.data();
          if (typeof existingData.nickname === "string" && existingData.nickname.trim()) {
            savedNickname = sanitizeNickname(existingData.nickname);
          }
          if (typeof existingData.picture === "string" && isValidAvatarUrl(existingData.picture) && !existingData.picture.includes("api.dicebear.com")) {
            savedPicture = existingData.picture;
          }
        }
        await setDoc(userDocRef, {
          id: fbUser.uid,
          name: empRecord?.name || fbUser.displayName || userEmail.split("@")[0],
          email: userEmail,
          ...(savedPicture ? { picture: savedPicture } : { picture: photoURL }),
          ...(savedNickname ? { nickname: savedNickname } : {}),
          branchName,
          branchCode,
          role,
          lastLogin: new Date().toISOString()
        }, { merge: true });
      } catch (err) {
        console.warn("Could not write user to Firestore:", err);
      }

      const effectivePhoto = savedPicture || photoURL;

      // Sync with backend Employee Directory (provisions new Google accounts and refreshes lastLogin/picture)
      let syncedGoogleEmp: any = null;
      try {
        const syncRes = await fetch("/api/admin/employees/sync-user", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            name: empRecord?.name || fbUser.displayName || userEmail.split("@")[0],
            email: userEmail,
            branchName,
            branchCode,
            role,
            picture: effectivePhoto,
            authProvider: "google",
          }),
        });
        const { isJson, data: syncJson } = await safeParseJsonResponse(syncRes);
        if (syncRes.ok && isJson && syncJson?.success && syncJson.data) {
          syncedGoogleEmp = syncJson.data;
          branchName = syncJson.data.branchName || branchName;
          branchCode = syncJson.data.branchCode || branchCode;
          role = getAuthoritativeRole(userEmail, syncJson.data.role || role);
          if (!savedNickname && syncJson.data.nickname) {
            savedNickname = sanitizeNickname(syncJson.data.nickname);
          }
        }
      } catch (syncErr) {
        console.warn("Google SSO backend sync warning:", syncErr);
      }

      // Always mirror directly to Firestore employees collection so Employee Tracker stays in sync across environments
      await syncSelfRegisteredEmployeeToCloud(
        syncedGoogleEmp || {
          uid: fbUser.uid,
          name: empRecord?.name || fbUser.displayName || userEmail.split("@")[0],
          nickname: savedNickname,
          email: userEmail,
          branchName,
          branchCode,
          role,
          picture: effectivePhoto,
          authProvider: "google",
        }
      ).catch(() => {});

      const tempClearance = empRecord?.temporaryAdminClearance ?? null;
      const signedInGoogleUser: GoogleUser = {
        id: fbUser.uid,
        name: empRecord?.name || fbUser.displayName || userEmail.split("@")[0],
        nickname: savedNickname,
        email: userEmail,
        picture: effectivePhoto,
        givenName: fbUser.displayName ? fbUser.displayName.split(" ")[0] : userEmail.split("@")[0],
        branchName,
        branchCode,
        role,
        temporaryAdminClearance: tempClearance,
      };

      setUser(signedInGoogleUser);
      setIsAdmin(hasAdminDbAccess(role, tempClearance));
      setAuthSuccessMessage(`Signed in as ${signedInGoogleUser.name}`);
      setShowAuthModal(false);
    } catch (error: any) {
      console.error("Google Sign-In Error:", error);
      setAuthError(formatAuthError(error.code, error.message || "Failed to authenticate with Google."));
    } finally {
      setIsAuthLoading(false);
    }
  };

  const setUserBranch = async (branchName: string, branchCode: string, role?: string) => {
    if (user) {
      const updated: GoogleUser = {
        ...user,
        branchName,
        branchCode,
        role: role || user.role,
      };
      setUser(updated);

      if (firebaseUser) {
        try {
          const userDocRef = doc(db, "users", firebaseUser.uid);
          await setDoc(userDocRef, {
            branchName,
            branchCode,
            role: role || user.role,
            updatedAt: new Date().toISOString()
          }, { merge: true });
        } catch (e) {
          console.warn("Could not update branch in Firestore:", e);
        }
      }
    }
  };

  const updateUserProfile = async (updates: { nickname?: string; picture?: string }) => {
    if (!user) return;

    const hasNickname = Object.prototype.hasOwnProperty.call(updates, "nickname");
    const hasPicture = Object.prototype.hasOwnProperty.call(updates, "picture");

    const nextNickname = hasNickname
      ? sanitizeNickname(updates.nickname || "")
      : user.nickname;

    let nextPicture = user.picture;
    if (hasPicture) {
      const raw = (updates.picture || "").trim();
      if (!raw) {
        nextPicture = getDefaultAvatarUrl(user.name || user.email);
      } else if (isValidAvatarUrl(raw)) {
        nextPicture = raw;
      } else {
        throw new Error("Please provide a valid image file or http(s) image URL.");
      }
    }

    const updatedUser: GoogleUser = {
      ...user,
      nickname: nextNickname || undefined,
      picture: nextPicture,
    };

    setUser(updatedUser);

    const now = new Date().toISOString();
    broadcastLocalProfileUpdate({
      email: updatedUser.email.toLowerCase(),
      name: updatedUser.name,
      nickname: updatedUser.nickname,
      picture: updatedUser.picture,
      branchName: updatedUser.branchName,
      branchCode: updatedUser.branchCode,
      role: updatedUser.role,
      updatedAt: now,
    });

    // Persist to Express backend (and broadcast live SSE profile update to team chat)
    try {
      const res = await fetch("/api/profile/update", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-user-email": updatedUser.email,
        },
        body: JSON.stringify({
          email: updatedUser.email,
          name: updatedUser.name,
          branchName: updatedUser.branchName,
          branchCode: updatedUser.branchCode,
          role: updatedUser.role,
          ...(hasNickname ? { nickname: nextNickname || "" } : {}),
          ...(hasPicture ? { picture: nextPicture } : {}),
        }),
      });
      const parsed = await safeParseJsonResponse(res);
      if (parsed.isJson && !res.ok && parsed.data?.error) {
        throw new Error(parsed.data.error);
      }
    } catch (err: any) {
      const msg = String(err?.message || "").toLowerCase();
      if (msg.includes("invalid") || msg.includes("large")) {
        throw err;
      }
      console.warn("Backend profile sync warning:", err);
    }

    // Persist to Firestore user doc when signed in via Firebase Auth
    if (firebaseUser) {
      const path = `users/${firebaseUser.uid}`;
      try {
        await setDoc(
          doc(db, "users", firebaseUser.uid),
          {
            nickname: nextNickname || "",
            picture: nextPicture,
            updatedAt: now,
          },
          { merge: true }
        );
      } catch (err) {
        try {
          handleFirestoreError(err, OperationType.WRITE, path);
        } catch (logged) {
          console.warn("Firestore profile update warning:", logged);
        }
      }
    }
  };

  const logout = async () => {
    try {
      await signOut(auth);
    } catch (e) {
      console.warn("Firebase signout warning:", e);
    }
    setUser(null);
    setFirebaseUser(null);
    setIsAdmin(false);
    setCachedGmailAccessToken(null);
    setCachedSheetsAccessToken(null);
    setHasGmailAccess(false);
    setHasSheetsAccess(false);
    localStorage.removeItem("gelv_user_session");
    localStorage.removeItem("gelv_admin_mode");
  };

  const toggleAdminMode = () => {
    if (user && !hasAdminDbAccess(user.role, user.temporaryAdminClearance)) {
      setIsAdmin(false);
      setShowAdminPasscodeModal(true);
      return;
    }
    if (isAdmin) {
      setIsAdmin(false);
    } else {
      setShowAdminPasscodeModal(true);
    }
  };

  const verifyAndEnableAdmin = (passcode: string): boolean => {
    if (user && !hasAdminDbAccess(user.role, user.temporaryAdminClearance)) {
      setIsAdmin(false);
      return false;
    }
    const cleaned = passcode.trim().toLowerCase();
    if (
      cleaned === "admin123" || 
      cleaned === "gelv2026" || 
      cleaned === "gelvadmin" || 
      cleaned === "admin" || 
      cleaned === "123456" ||
      cleaned === "hq-supply-admin"
    ) {
      setIsAdmin(true);
      setShowAdminPasscodeModal(false);
      return true;
    }
    return false;
  };

  const disableAdminMode = () => {
    setIsAdmin(false);
  };

  return (
    <AuthContext.Provider
      value={{
        user,
        firebaseUser,
        isAdmin,
        isAuthLoading,
        authModalTab,
        setAuthModalTab,
        showAuthModal,
        setShowAuthModal,
        openSignInModal,
        openSignUpModal,
        signInWithActualGoogle,
        signUpWithEmail,
        signInWithEmail,
        logout,
        toggleAdminMode,
        verifyAndEnableAdmin,
        disableAdminMode,
        setUserBranch,
        updateUserProfile,
        showAdminPasscodeModal,
        setShowAdminPasscodeModal,
        authError,
        setAuthError,
        authSuccessMessage,
        setAuthSuccessMessage,
        redirectToProfileTrigger,
        triggerProfileRedirect,
        hasGmailAccess,
        getGmailAccessToken,
        connectGmailForSending,
        clearGmailToken,
        hasSheetsAccess,
        getSheetsAccessToken,
        connectGoogleSheets,
        clearSheetsToken,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (!context) {
    throw new Error("useAuth must be used within an AuthProvider");
  }
  return context;
};
