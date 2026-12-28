import { initializeApp, getApps, getApp } from "firebase/app";
import { 
  getAuth, 
  GoogleAuthProvider, 
  signInWithPopup, 
  signOut, 
  onAuthStateChanged, 
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail,
  User as FirebaseUser 
} from "firebase/auth";
import { getFirestore } from "firebase/firestore";
import firebaseConfig from "../../firebase-applet-config.json";

// Initialize Firebase App instance safely
export const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

// Initialize Firebase Auth
export const auth = getAuth(app);

// Initialize Google Auth Provider with Gmail send + Google Sheets + Drive file export capability
export const GMAIL_SEND_SCOPE = "https://www.googleapis.com/auth/gmail.send";
export const SHEETS_SCOPE = "https://www.googleapis.com/auth/spreadsheets";
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";

export const googleProvider = new GoogleAuthProvider();
googleProvider.addScope(GMAIL_SEND_SCOPE);
googleProvider.addScope(SHEETS_SCOPE);
googleProvider.addScope(DRIVE_FILE_SCOPE);
googleProvider.setCustomParameters({
  prompt: "select_account",
});

// In-memory cache only for Workspace OAuth access token (never persist in localStorage/sessionStorage)
let cachedGmailAccessToken: string | null = null;
let cachedSheetsAccessToken: string | null = null;

export function getCachedGmailAccessToken(): string | null {
  return cachedGmailAccessToken;
}

export function setCachedGmailAccessToken(token: string | null): void {
  cachedGmailAccessToken = token;
}

export function getCachedSheetsAccessToken(): string | null {
  return cachedSheetsAccessToken;
}

export function setCachedSheetsAccessToken(token: string | null): void {
  cachedSheetsAccessToken = token;
}

export async function requestGmailSendAccess(loginHint?: string): Promise<string> {
  const provider = new GoogleAuthProvider();
  provider.addScope(GMAIL_SEND_SCOPE);
  provider.addScope(SHEETS_SCOPE);
  provider.addScope(DRIVE_FILE_SCOPE);
  const customParams: Record<string, string> = {
    prompt: "consent select_account",
    include_granted_scopes: "true",
  };
  if (loginHint && loginHint.trim()) {
    customParams.login_hint = loginHint.trim();
  }
  provider.setCustomParameters(customParams);

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error("Could not obtain Gmail permission token from Google sign-in.");
  }
  cachedGmailAccessToken = credential.accessToken;
  cachedSheetsAccessToken = credential.accessToken;
  return credential.accessToken;
}

export async function requestGoogleSheetsAccess(loginHint?: string): Promise<string> {
  const provider = new GoogleAuthProvider();
  provider.addScope(GMAIL_SEND_SCOPE);
  provider.addScope(SHEETS_SCOPE);
  provider.addScope(DRIVE_FILE_SCOPE);
  const customParams: Record<string, string> = {
    prompt: "consent select_account",
    include_granted_scopes: "true",
  };
  if (loginHint && loginHint.trim()) {
    customParams.login_hint = loginHint.trim();
  }
  provider.setCustomParameters(customParams);

  const result = await signInWithPopup(auth, provider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  if (!credential?.accessToken) {
    throw new Error("Could not obtain Google Sheets permission token from Google sign-in.");
  }
  cachedGmailAccessToken = credential.accessToken;
  cachedSheetsAccessToken = credential.accessToken;
  return credential.accessToken;
}

// Initialize Firestore
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);

export { 
  signInWithPopup, 
  signOut, 
  onAuthStateChanged, 
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  updateProfile,
  sendPasswordResetEmail 
};
export type { FirebaseUser };
