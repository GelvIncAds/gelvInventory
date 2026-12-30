import { collection, deleteDoc, doc, getDocFromServer, getDocs, limit, query, setDoc } from "firebase/firestore";
import { auth, db } from "../lib/firebase";
import { INITIAL_EMPLOYEES } from "../data/initialEmployees";
import { EmployeeAccount, TemporaryAdminClearance } from "../types";
import { hasActiveTemporaryClearance, hasAdminDbAccess } from "./roleAccess";

const EMPLOYEES_STORAGE_KEY = "gelv_employees_directory";

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error:", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export async function testFirestoreConnection(): Promise<void> {
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      console.error("Please check your Firebase configuration.");
    }
  }
}

function stripUndefined<T extends Record<string, any>>(obj: T): Record<string, any> {
  const cleaned: Record<string, any> = {};
  for (const [key, value] of Object.entries(obj)) {
    if (value !== undefined) {
      cleaned[key] = value;
    }
  }
  return cleaned;
}

export function getProvisionedFilename(emp: Pick<EmployeeAccount, "id" | "email">): string {
  const safeEmail = emp.email.replace(/[^a-zA-Z0-9_-]/g, "_");
  return `${emp.id}_${safeEmail}.json`;
}

export function buildProvisioningJsonPayload(emp: EmployeeAccount, provisionedBy: string) {
  const filename = getProvisionedFilename(emp);
  return {
    filename,
    payload: {
      provisionId: `PROV-${Date.now().toString().slice(-6)}`,
      employeeId: emp.id,
      uid: emp.uid || `uid-${emp.id}`,
      name: emp.name,
      email: emp.email,
      branchName: emp.branchName,
      branchCode: emp.branchCode,
      role: emp.role,
      adminDbAccess: hasAdminDbAccess(emp.role, emp.temporaryAdminClearance),
      temporaryAdminClearance: emp.temporaryAdminClearance || null,
      department: emp.department || "Operations",
      phone: emp.phone || "",
      status: emp.status,
      authProvider: emp.authProvider,
      tempPassword: emp.tempPassword || null,
      recoveryNote: emp.recoveryNote || "",
      createdAt: emp.createdAt || new Date().toISOString(),
      provisionedAt: new Date().toISOString(),
      provisionedBy,
      lastLogin: emp.lastLogin || null,
      lastPasswordReset: emp.lastPasswordReset || null,
      resetRecoveryToken: emp.resetRecoveryToken || null,
      fileName: filename,
      metadata: {
        organization: "GELV INC Advertising",
        system: "Enterprise Employee Provisioning Engine",
        version: "2026.1",
        exportTimestamp: new Date().toISOString(),
      },
    },
  };
}

export async function safeParseJsonResponse(res: Response): Promise<{
  isJson: boolean;
  data: any;
}> {
  const contentType = res.headers.get("content-type") || "";
  try {
    const text = await res.text();
    if (!text) return { isJson: contentType.includes("application/json"), data: null };
    const trimmed = text.trim();
    if (trimmed.startsWith("<")) {
      return { isJson: false, data: null };
    }
    const parsed = JSON.parse(trimmed);
    return { isJson: true, data: parsed };
  } catch {
    return { isJson: false, data: null };
  }
}

export function readLocalEmployees(): EmployeeAccount[] {
  try {
    const raw = localStorage.getItem(EMPLOYEES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) {
        return parsed.filter((emp: EmployeeAccount) => Boolean(emp?.email && String(emp.email).trim()));
      }
    }
  } catch {
    // ignore storage errors
  }
  return [...INITIAL_EMPLOYEES];
}

export function writeLocalEmployees(list: EmployeeAccount[]): void {
  try {
    localStorage.setItem(EMPLOYEES_STORAGE_KEY, JSON.stringify(list));
  } catch {
    // ignore storage quota errors
  }
}

async function syncEmployeeToFirestore(emp: EmployeeAccount): Promise<void> {
  if (!auth.currentUser) return;
  const path = `employees/${emp.id}`;
  try {
    const payload = stripUndefined({
      ...emp,
      email: emp.email.trim().toLowerCase(),
      adminDbAccess: hasAdminDbAccess(emp.role, emp.temporaryAdminClearance),
      temporaryAdminClearance: emp.temporaryAdminClearance ?? null,
    });
    await setDoc(doc(db, "employees", emp.id), payload, { merge: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes("permission") || msg.toLowerCase().includes("insufficient")) {
      handleFirestoreError(err, OperationType.WRITE, path);
    }
    console.warn("Firestore employee sync warning:", err);
  }
}

async function removeEmployeeFromFirestore(empId: string): Promise<void> {
  if (!auth.currentUser) return;
  const path = `employees/${empId}`;
  try {
    await deleteDoc(doc(db, "employees", empId));
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes("permission") || msg.toLowerCase().includes("insufficient")) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
    console.warn("Firestore employee delete warning:", err);
  }
}

export async function syncSelfRegisteredEmployeeToCloud(emp: {
  id?: string;
  uid?: string;
  name?: string;
  email: string;
  branchName?: string;
  branchCode?: string;
  role?: string;
  picture?: string;
  authProvider?: "google" | "password" | "admin-created";
  createdAt?: string;
  lastLogin?: string;
  nickname?: string;
  department?: string;
  recoveryNote?: string;
}): Promise<EmployeeAccount | null> {
  const normalizedEmail = emp.email.trim().toLowerCase();
  if (!normalizedEmail) return null;

  const safeUid = (emp.uid || auth.currentUser?.uid || "").replace(/[^a-zA-Z0-9_-]/g, "");
  const fallbackId = safeUid
    ? `EMP-U-${safeUid.slice(0, 12)}`
    : `EMP-${normalizedEmail.replace(/[^a-zA-Z0-9]/g, "").slice(0, 12).toUpperCase()}`;
  const docId = (emp.id || fallbackId).replace(/[^a-zA-Z0-9_-]/g, "") || fallbackId;
  const role = emp.role?.trim() || "Probationary Employee";
  const now = new Date().toISOString();

  const record: EmployeeAccount = {
    id: docId,
    uid: emp.uid || auth.currentUser?.uid || `uid-${docId}`,
    name: emp.name?.trim() || normalizedEmail.split("@")[0],
    email: normalizedEmail,
    branchName: emp.branchName?.trim() || "GELV INC Advertising",
    branchCode: emp.branchCode?.trim() || "GELV-01",
    role,
    adminDbAccess: hasAdminDbAccess(role),
    department: emp.department || (role.toLowerCase().includes("probationary") ? "Probationary" : "Branch Operations"),
    status: "Active",
    authProvider: emp.authProvider || "google",
    createdAt: emp.createdAt || now,
    lastLogin: emp.lastLogin || now,
    picture: emp.picture || undefined,
    nickname: emp.nickname || undefined,
    recoveryNote:
      emp.recoveryNote ||
      (role.toLowerCase().includes("probationary")
        ? "Auto-registered as Probationary Employee (no admin access)"
        : "Auto-registered via authenticated sign-in"),
  };

  // Update local cache immediately
  try {
    const localList = readLocalEmployees();
    const exists = localList.some((e) => e.email.trim().toLowerCase() === normalizedEmail);
    if (!exists) {
      writeLocalEmployees([record, ...localList]);
    } else {
      writeLocalEmployees(
        localList.map((e) =>
          e.email.trim().toLowerCase() === normalizedEmail
            ? { ...e, lastLogin: record.lastLogin, picture: e.picture || record.picture, uid: e.uid || record.uid }
            : e
        )
      );
    }
  } catch {
    // ignore local cache errors
  }

  // Persist directly to Firestore employees collection so the Employee Tracker sees it across all devices & environments
  await syncEmployeeToFirestore(record).catch((err) => {
    console.warn("Could not sync self-registered employee to Firestore:", err);
  });

  return record;
}

async function readFirestoreEmployees(): Promise<EmployeeAccount[]> {
  if (!auth.currentUser) return [];
  const path = "employees";
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => d.data() as EmployeeAccount);
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes("permission") || msg.toLowerCase().includes("insufficient")) {
      handleFirestoreError(err, OperationType.LIST, path);
    }
    console.warn("Firestore employee list warning:", err);
    return [];
  }
}

async function readFirestoreRegisteredUsers(): Promise<EmployeeAccount[]> {
  if (!auth.currentUser) return [];
  const path = "users";
  try {
    const q = query(collection(db, path), limit(100));
    const snap = await getDocs(q);
    const list: EmployeeAccount[] = [];
    for (const d of snap.docs) {
      const data = d.data() as Record<string, any>;
      const email = typeof data?.email === "string" ? data.email.trim().toLowerCase() : "";
      if (!email) continue;
      const role = typeof data.role === "string" && data.role.trim() ? data.role.trim() : "Probationary Employee";
      const safeId = d.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 12);
      const isGoogle =
        typeof data.picture === "string" &&
        (data.picture.includes("googleusercontent.com") || data.picture.includes("google"));
      list.push({
        id: `EMP-U-${safeId || "USER"}`,
        uid: typeof data.id === "string" && data.id ? data.id : d.id,
        name: typeof data.name === "string" && data.name.trim() ? data.name.trim() : email.split("@")[0],
        email,
        branchName: typeof data.branchName === "string" && data.branchName.trim() ? data.branchName.trim() : "GELV INC Advertising",
        branchCode: typeof data.branchCode === "string" && data.branchCode.trim() ? data.branchCode.trim() : "GELV-01",
        role,
        adminDbAccess: hasAdminDbAccess(role),
        department: role.toLowerCase().includes("probationary") ? "Probationary" : "Branch Operations",
        status: "Active",
        authProvider: isGoogle ? "google" : "password",
        createdAt: typeof data.createdAt === "string" ? data.createdAt : new Date().toISOString(),
        lastLogin: typeof data.lastLogin === "string" ? data.lastLogin : undefined,
        picture: typeof data.picture === "string" ? data.picture : undefined,
        nickname: typeof data.nickname === "string" && data.nickname.trim() ? data.nickname.trim() : undefined,
        recoveryNote: "Synced from registered Firebase user account",
      });
    }
    return list;
  } catch (err) {
    console.warn("Firestore registered users read warning:", err);
    return [];
  }
}

function mergeEmployeeLists(primary: EmployeeAccount[], secondary: EmployeeAccount[]): EmployeeAccount[] {
  const byEmail = new Map<string, EmployeeAccount>();
  for (const emp of secondary) {
    if (emp?.email) byEmail.set(emp.email.trim().toLowerCase(), emp);
  }
  for (const emp of primary) {
    if (emp?.email) byEmail.set(emp.email.trim().toLowerCase(), emp);
  }
  return Array.from(byEmail.values());
}

export async function fetchEmployeeDirectory(
  headers: Record<string, string>
): Promise<EmployeeAccount[]> {
  let serverList: EmployeeAccount[] | null = null;

  try {
    const res = await fetch("/api/admin/employees", { headers });
    const { isJson, data } = await safeParseJsonResponse(res);
    if (isJson && res.ok && data?.success && Array.isArray(data.data)) {
      serverList = data.data;
    } else if (isJson && !res.ok && res.status === 403) {
      throw new Error(data?.error || `Access denied (HTTP ${res.status})`);
    }
  } catch (err: any) {
    if (err?.message?.includes("Access denied")) {
      throw err;
    }
  }

  const [fsEmployees, fsUsers] = await Promise.all([
    readFirestoreEmployees().catch(() => [] as EmployeeAccount[]),
    readFirestoreRegisteredUsers().catch(() => [] as EmployeeAccount[]),
  ]);

  // Priority: server directory > Firestore employees > Firestore registered users (catches every self-signup)
  const cloudMerged = mergeEmployeeLists(fsEmployees, fsUsers);

  if (serverList !== null) {
    const merged = mergeEmployeeLists(serverList, cloudMerged);
    writeLocalEmployees(merged);
    return merged;
  }

  const localList = readLocalEmployees();
  const merged = cloudMerged.length > 0 ? mergeEmployeeLists(cloudMerged, localList) : localList;
  writeLocalEmployees(merged);
  return merged;
}

export interface CreateEmployeePayload {
  name: string;
  email: string;
  branchName: string;
  branchCode: string;
  role: string;
  department?: string;
  phone?: string;
  status?: "Active" | "Locked" | "Suspended" | "Pending Verification";
  tempPassword?: string;
  recoveryNote?: string;
  authProvider?: "google" | "password" | "admin-created";
  temporaryAdminClearance?: TemporaryAdminClearance;
}

export async function provisionNewEmployee(
  payload: CreateEmployeePayload,
  headers: Record<string, string>
): Promise<{
  employee: EmployeeAccount;
  provisionedFile: string;
  message: string;
  source: "server" | "cloud-local";
}> {
  const normalizedEmail = payload.email.trim().toLowerCase();
  const cleanName = payload.name.trim();
  const cleanRole = payload.role?.trim() || "Graphic Artist";
  const cleanPassword =
    payload.tempPassword && payload.tempPassword.trim().length >= 6
      ? payload.tempPassword.trim()
      : "GelvInc@2026";

  const requestBody: CreateEmployeePayload = {
    ...payload,
    name: cleanName,
    email: normalizedEmail,
    role: cleanRole,
    tempPassword: cleanPassword,
  };

  try {
    const res = await fetch("/api/admin/employees", {
      method: "POST",
      headers,
      body: JSON.stringify(requestBody),
    });
    const { isJson, data } = await safeParseJsonResponse(res);

    if (isJson) {
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || `Failed to create employee (HTTP ${res.status})`);
      }
      const created: EmployeeAccount = data.data;
      const currentLocal = readLocalEmployees();
      const updated = mergeEmployeeLists([created], currentLocal);
      writeLocalEmployees(updated);
      await syncEmployeeToFirestore(created).catch(() => {});
      return {
        employee: created,
        provisionedFile: data.provisionedFile || getProvisionedFilename(created),
        message:
          data.message ||
          `Employee ${created.name} successfully provisioned! JSON file created: ${data.provisionedFile || getProvisionedFilename(created)}`,
        source: "server",
      };
    }
  } catch (err: any) {
    const msg = err?.message || "";
    const isNetworkOrHtmlError =
      msg.includes("Failed to fetch") ||
      msg.includes("NetworkError") ||
      msg.includes("Unexpected token") ||
      msg.includes("Load failed");
    if (!isNetworkOrHtmlError) {
      throw err;
    }
  }

  // Static / Cloud Firestore + localStorage fallback when Express API is unavailable (e.g. GitHub Pages)
  const localList = readLocalEmployees();
  const fsList = await readFirestoreEmployees().catch(() => []);
  const current = mergeEmployeeLists(fsList, localList);

  if (current.some((e) => e.email.trim().toLowerCase() === normalizedEmail)) {
    throw new Error(`An employee with email '${normalizedEmail}' already exists.`);
  }

  let uniqueId = `EMP-${Date.now().toString().slice(-6)}`;
  while (current.some((e) => e.id === uniqueId)) {
    uniqueId = `EMP-${Date.now().toString().slice(-6)}-${Math.floor(10 + Math.random() * 90)}`;
  }

  const normalizedTempClearance =
    payload.temporaryAdminClearance &&
    payload.temporaryAdminClearance.active &&
    payload.temporaryAdminClearance.expiresAt
      ? payload.temporaryAdminClearance
      : undefined;

  const newEmp: EmployeeAccount = {
    id: uniqueId,
    uid: `uid-emp-${Date.now()}`,
    name: cleanName,
    email: normalizedEmail,
    branchName: payload.branchName.trim(),
    branchCode: payload.branchCode || "GELV-01",
    role: cleanRole,
    adminDbAccess:
      hasAdminDbAccess(cleanRole) || hasActiveTemporaryClearance(normalizedTempClearance),
    temporaryAdminClearance: normalizedTempClearance,
    department: payload.department?.trim() || "Operations",
    phone: payload.phone?.trim() || "",
    status: payload.status || "Active",
    authProvider: payload.authProvider || "password",
    tempPassword: cleanPassword,
    createdAt: new Date().toISOString(),
    recoveryNote:
      payload.recoveryNote || `Account created by HQ Admin on ${new Date().toLocaleDateString()}`,
  };

  const nextList = [newEmp, ...current];
  writeLocalEmployees(nextList);
  await syncEmployeeToFirestore(newEmp);

  const { filename } = buildProvisioningJsonPayload(newEmp, "HQ Administrator Provisioning");
  return {
    employee: newEmp,
    provisionedFile: filename,
    message: `Employee ${newEmp.name} provisioned and synced! Record: ${filename}`,
    source: "cloud-local",
  };
}

export async function updateEmployeeProvision(
  id: string,
  updates: Partial<EmployeeAccount> & { newPassword?: string },
  headers: Record<string, string>
): Promise<EmployeeAccount> {
  try {
    const res = await fetch(`/api/admin/employees/${encodeURIComponent(id)}`, {
      method: "PUT",
      headers,
      body: JSON.stringify(updates),
    });
    const { isJson, data } = await safeParseJsonResponse(res);
    if (isJson) {
      if (res.ok && data?.success) {
        const updatedEmp: EmployeeAccount = data.data;
        const next = readLocalEmployees().map((e) => (e.id === updatedEmp.id ? updatedEmp : e));
        writeLocalEmployees(next);
        await syncEmployeeToFirestore(updatedEmp).catch(() => {});
        return updatedEmp;
      }
      if (res.status !== 404) {
        throw new Error(data?.error || "Failed to update employee");
      }
    }
  } catch (err: any) {
    const msg = err?.message || "";
    if (!msg.includes("Failed to fetch") && !msg.includes("NetworkError") && !msg.includes("Load failed")) {
      throw err;
    }
  }

  const [fsEmployees, fsUsers] = await Promise.all([
    readFirestoreEmployees().catch(() => [] as EmployeeAccount[]),
    readFirestoreRegisteredUsers().catch(() => [] as EmployeeAccount[]),
  ]);
  const list = mergeEmployeeLists(mergeEmployeeLists(fsEmployees, fsUsers), readLocalEmployees());
  const idx = list.findIndex((e) => e.id === id || e.email.toLowerCase() === id.toLowerCase());
  if (idx === -1) throw new Error("Employee profile not found.");

  const emp = list[idx];
  const passToSet = updates.newPassword || updates.tempPassword;
  const updatedEmp: EmployeeAccount = {
    ...emp,
    ...updates,
    email: (updates.email || emp.email).trim().toLowerCase(),
    name: (updates.name || emp.name).trim(),
    tempPassword: passToSet && passToSet.trim().length >= 6 ? passToSet.trim() : emp.tempPassword,
    lastPasswordReset:
      passToSet && passToSet.trim().length >= 6 ? new Date().toISOString() : emp.lastPasswordReset,
  };
  updatedEmp.adminDbAccess = hasAdminDbAccess(
    updatedEmp.role,
    updatedEmp.temporaryAdminClearance
  );

  list[idx] = updatedEmp;
  writeLocalEmployees(list);
  await syncEmployeeToFirestore(updatedEmp);
  return updatedEmp;
}

export async function deleteEmployeeProvision(
  id: string,
  headers: Record<string, string>
): Promise<void> {
  try {
    const res = await fetch(`/api/admin/employees/${encodeURIComponent(id)}`, {
      method: "DELETE",
      headers,
    });
    const { isJson, data } = await safeParseJsonResponse(res);
    if (isJson) {
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Failed to delete employee");
      }
      const next = readLocalEmployees().filter((e) => e.id !== id);
      writeLocalEmployees(next);
      await removeEmployeeFromFirestore(id).catch(() => {});
      return;
    }
  } catch (err: any) {
    const msg = err?.message || "";
    if (!msg.includes("Failed to fetch") && !msg.includes("NetworkError") && !msg.includes("Load failed")) {
      throw err;
    }
  }

  const next = readLocalEmployees().filter((e) => e.id !== id);
  writeLocalEmployees(next);
  await removeEmployeeFromFirestore(id);
}

export async function setEmployeePasswordProvision(
  id: string,
  body: { newPassword: string; adminReason?: string; clearRestrictions?: boolean },
  headers: Record<string, string>
): Promise<EmployeeAccount> {
  try {
    const res = await fetch(`/api/admin/employees/${encodeURIComponent(id)}/set-password`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
    });
    const { isJson, data } = await safeParseJsonResponse(res);
    if (isJson) {
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Failed to set password");
      }
      const updated: EmployeeAccount = data.data;
      const list = mergeEmployeeLists([updated], readLocalEmployees());
      writeLocalEmployees(list);
      await syncEmployeeToFirestore(updated).catch(() => {});
      return updated;
    }
  } catch (err: any) {
    const msg = err?.message || "";
    if (!msg.includes("Failed to fetch") && !msg.includes("NetworkError") && !msg.includes("Load failed")) {
      throw err;
    }
  }

  return updateEmployeeProvision(
    id,
    {
      tempPassword: body.newPassword.trim(),
      status: body.clearRestrictions !== false ? "Active" : undefined,
      lastPasswordReset: new Date().toISOString(),
    },
    headers
  );
}

export async function grantTempClearanceProvision(
  id: string,
  payload: Record<string, any>,
  headers: Record<string, string>
): Promise<{ employee: EmployeeAccount; message: string }> {
  try {
    const res = await fetch(`/api/admin/employees/${encodeURIComponent(id)}/temp-clearance`, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    const { isJson, data } = await safeParseJsonResponse(res);
    if (isJson) {
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Failed to activate temporary admin clearance.");
      }
      const updated: EmployeeAccount = data.data;
      writeLocalEmployees(mergeEmployeeLists([updated], readLocalEmployees()));
      await syncEmployeeToFirestore(updated).catch(() => {});
      return { employee: updated, message: data.message };
    }
  } catch (err: any) {
    const msg = err?.message || "";
    if (!msg.includes("Failed to fetch") && !msg.includes("NetworkError") && !msg.includes("Load failed")) {
      throw err;
    }
  }

  const expiresAt = payload.customExpiresAt
    ? new Date(payload.customExpiresAt).toISOString()
    : new Date(Date.now() + (Number(payload.durationHours) || 8) * 3600000).toISOString();

  const clearance: TemporaryAdminClearance = {
    active: true,
    grantedAt: new Date().toISOString(),
    expiresAt,
    grantedBy: payload.grantedBy || "HQ Administrator",
    reason: payload.reason || "Trainee Admin Onboarding & Supervised Operations",
  };

  const updated = await updateEmployeeProvision(
    id,
    { temporaryAdminClearance: clearance },
    headers
  );
  return {
    employee: updated,
    message: `Temporary Trainee Admin Clearance activated for ${updated.name}.`,
  };
}

export async function revokeTempClearanceProvision(
  id: string,
  headers: Record<string, string>
): Promise<{ employee: EmployeeAccount; message: string }> {
  try {
    const res = await fetch(`/api/admin/employees/${encodeURIComponent(id)}/temp-clearance`, {
      method: "DELETE",
      headers,
    });
    const { isJson, data } = await safeParseJsonResponse(res);
    if (isJson) {
      if (!res.ok || !data?.success) {
        throw new Error(data?.error || "Failed to revoke temporary admin clearance.");
      }
      const updated: EmployeeAccount = data.data;
      writeLocalEmployees(mergeEmployeeLists([updated], readLocalEmployees()));
      await syncEmployeeToFirestore(updated).catch(() => {});
      return { employee: updated, message: data.message };
    }
  } catch (err: any) {
    const msg = err?.message || "";
    if (!msg.includes("Failed to fetch") && !msg.includes("NetworkError") && !msg.includes("Load failed")) {
      throw err;
    }
  }

  const updated = await updateEmployeeProvision(
    id,
    { temporaryAdminClearance: null },
    headers
  );
  return {
    employee: updated,
    message: `Temporary Trainee Admin Clearance revoked for ${updated.name}.`,
  };
}

export async function findEmployeeInCloudOrLocal(
  email: string
): Promise<EmployeeAccount | null> {
  const normalized = email.trim().toLowerCase();
  const [fsEmployees, fsUsers] = await Promise.all([
    readFirestoreEmployees().catch(() => [] as EmployeeAccount[]),
    readFirestoreRegisteredUsers().catch(() => [] as EmployeeAccount[]),
  ]);
  const localList = readLocalEmployees();
  const merged = mergeEmployeeLists(mergeEmployeeLists(fsEmployees, fsUsers), localList);
  return merged.find((e) => e.email.trim().toLowerCase() === normalized) || null;
}
