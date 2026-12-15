import React, { useState, useEffect } from "react";
import { EmployeeAccount } from "../types";
import { OFFICIAL_BRANCHES } from "../data/branches";
import { useAuth } from "../context/AuthContext";
import { hasAdminDbAccess, hasActiveTemporaryClearance, getRoleAccessMeta, ROLES_BY_HIERARCHY } from "../utils/roleAccess";
import { buildAdminSubStrainHeaders } from "../admin/adminApiClient";
import {
  Users,
  UserPlus,
  Edit3,
  Trash2,
  KeyRound,
  ShieldCheck,
  Building2,
  Mail,
  Phone,
  Search,
  Filter,
  RefreshCcw,
  CheckCircle2,
  AlertTriangle,
  Lock,
  Unlock,
  Copy,
  Check,
  UserX,
  ExternalLink,
  ShieldAlert,
  Send,
  Eye,
  EyeOff,
  FileJson,
  Download,
  FileCode,
  Clock,
  FolderArchive
} from "lucide-react";

interface AdminEmployeeManagerProps {
  onSwitchToRecovery?: (employeeEmail?: string) => void;
}

export const AdminEmployeeManager: React.FC<AdminEmployeeManagerProps> = ({ onSwitchToRecovery }) => {
  const { user, isAdmin } = useAuth();
  const [employees, setEmployees] = useState<EmployeeAccount[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>("");
  const [branchFilter, setBranchFilter] = useState<string>("All");
  const [statusFilter, setStatusFilter] = useState<string>("All");
  const [accessFilter, setAccessFilter] = useState<"All" | "AdminDB" | "TempClearance" | "Standard">("All");

  const getAdminHeaders = (extra: Record<string, string> = {}): Record<string, string> => {
    return buildAdminSubStrainHeaders(user, isAdmin, extra);
  };

  // Modal states
  const [showCreateModal, setShowCreateModal] = useState<boolean>(false);
  const [editingEmployee, setEditingEmployee] = useState<EmployeeAccount | null>(null);
  const [deletingEmployee, setDeletingEmployee] = useState<EmployeeAccount | null>(null);
  const [passwordModalEmployee, setPasswordModalEmployee] = useState<EmployeeAccount | null>(null);
  const [quickPassword, setQuickPassword] = useState<string>("");
  const [quickPasswordReason, setQuickPasswordReason] = useState<string>("Admin set new password");
  const [showQuickPassword, setShowQuickPassword] = useState<boolean>(false);
  const [copiedQuickCreds, setCopiedQuickCreds] = useState<boolean>(false);
  const [assignedCredsData, setAssignedCredsData] = useState<{ email: string; name: string; pass: string } | null>(null);

  // Temporary Trainee Admin Clearance Modal state
  const [tempClearanceEmployee, setTempClearanceEmployee] = useState<EmployeeAccount | null>(null);
  const [tempDurationHours, setTempDurationHours] = useState<number>(8);
  const [tempUseCustomExpiry, setTempUseCustomExpiry] = useState<boolean>(false);
  const [tempCustomExpiresAt, setTempCustomExpiresAt] = useState<string>("");
  const [tempClearanceReason, setTempClearanceReason] = useState<string>("Trainee Admin Onboarding & Supervised Operations");
  const [tempClearanceError, setTempClearanceError] = useState<string | null>(null);

  // Provisioning JSON Viewer states
  const [selectedUserJson, setSelectedUserJson] = useState<{ fileName: string; data: any } | null>(null);
  const [copiedJsonText, setCopiedJsonText] = useState<boolean>(false);
  const [showAllProvisionedFilesModal, setShowAllProvisionedFilesModal] = useState<boolean>(false);
  const [provisionedFilesList, setProvisionedFilesList] = useState<any[]>([]);
  const [isLoadingFiles, setIsLoadingFiles] = useState<boolean>(false);

  // Form states
  const [formData, setFormData] = useState({
    name: "",
    email: "",
    branchName: "GELV INC Advertising",
    branchCode: "GELV-01",
    role: "Graphic Artist",
    department: "Advertising & Production",
    phone: "",
    status: "Active" as 'Active' | 'Locked' | 'Suspended' | 'Pending Verification',
    tempPassword: "",
    recoveryNote: "",
    grantTempClearance: false,
    tempClearanceHours: 24,
  });
  const [showFormPassword, setShowFormPassword] = useState<boolean>(false);

  const [formError, setFormError] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [feedbackToast, setFeedbackToast] = useState<{ message: string; type: "success" | "error" } | null>(null);
  const [copiedToken, setCopiedToken] = useState<string | null>(null);

  // Fetch employees
  const fetchEmployees = async () => {
    setIsLoading(true);
    try {
      const res = await fetch("/api/admin/employees", {
        headers: getAdminHeaders(),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = await res.json();
      if (json.success && Array.isArray(json.data)) {
        setEmployees(json.data);
      }
    } catch (err: any) {
      console.error("Failed to load employees:", err);
      // Fallback
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    fetchEmployees();
  }, []);

  // Show Toast
  const showToast = (message: string, type: "success" | "error" = "success") => {
    setFeedbackToast({ message, type });
    setTimeout(() => {
      setFeedbackToast(null);
    }, 4500);
  };

  // Branch Selection helper
  const handleBranchChange = (branchName: string) => {
    const branch = OFFICIAL_BRANCHES.find(b => b.name === branchName);
    setFormData(prev => ({
      ...prev,
      branchName,
      branchCode: branch ? branch.code : "GELV-01"
    }));
  };

  // Generate strong random password helper
  const generatePassword = () => {
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789";
    const symbols = "@#$!";
    let randomPart = "";
    for (let i = 0; i < 4; i++) {
      randomPart += chars.charAt(Math.floor(Math.random() * chars.length));
    }
    const sym = symbols.charAt(Math.floor(Math.random() * symbols.length));
    const num = Math.floor(1000 + Math.random() * 9000);
    return `Gelv${sym}${num}${randomPart}`;
  };

  // Open Create Modal
  const handleOpenCreate = () => {
    const defaultPass = generatePassword();
    setFormData({
      name: "",
      email: "",
      branchName: OFFICIAL_BRANCHES[0].name,
      branchCode: OFFICIAL_BRANCHES[0].code,
      role: OFFICIAL_BRANCHES[0].managerRole || "Operations Manager",
      department: "Production & Signage",
      phone: "",
      status: "Active",
      tempPassword: defaultPass,
      recoveryNote: "Provisioned by HQ Administrator",
      grantTempClearance: false,
      tempClearanceHours: 24,
    });
    setShowFormPassword(true);
    setFormError(null);
    setShowCreateModal(true);
  };

  // Open Edit Modal
  const handleOpenEdit = (emp: EmployeeAccount) => {
    setEditingEmployee(emp);
    setFormData({
      name: emp.name,
      email: emp.email,
      branchName: emp.branchName,
      branchCode: emp.branchCode,
      role: emp.role,
      department: emp.department || "Operations",
      phone: emp.phone || "",
      status: emp.status,
      tempPassword: emp.tempPassword || "",
      recoveryNote: emp.recoveryNote || "",
      grantTempClearance: hasActiveTemporaryClearance(emp.temporaryAdminClearance),
      tempClearanceHours: 24,
    });
    setShowFormPassword(false);
    setFormError(null);
  };

  // Format Date for <input type="datetime-local" />
  const toLocalDateTimeInput = (date: Date) => {
    const pad = (n: number) => String(n).padStart(2, "0");
    return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  };

  // Open Temporary Trainee Admin Clearance Modal
  const handleOpenTempClearanceModal = (emp: EmployeeAccount) => {
    setTempClearanceEmployee(emp);
    setTempClearanceError(null);
    setTempUseCustomExpiry(false);
    setTempDurationHours(8);
    const defaultCustom = emp.temporaryAdminClearance?.expiresAt && hasActiveTemporaryClearance(emp.temporaryAdminClearance)
      ? new Date(emp.temporaryAdminClearance.expiresAt)
      : new Date(Date.now() + 24 * 3600000);
    setTempCustomExpiresAt(toLocalDateTimeInput(defaultCustom));
    setTempClearanceReason(
      emp.temporaryAdminClearance?.reason || "Trainee Admin Onboarding & Supervised Operations"
    );
  };

  // Grant or extend Temporary Trainee Admin Clearance
  const handleGrantTempClearance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tempClearanceEmployee) return;

    setTempClearanceError(null);
    setIsSubmitting(true);

    try {
      const payload: Record<string, any> = {
        reason: tempClearanceReason.trim() || "Trainee Admin Onboarding & Supervised Operations",
        grantedBy: user?.email || "HQ Administrator",
      };

      if (tempUseCustomExpiry) {
        if (!tempCustomExpiresAt) {
          throw new Error("Please select an expiration date and time.");
        }
        const parsed = new Date(tempCustomExpiresAt);
        if (Number.isNaN(parsed.getTime()) || parsed.getTime() <= Date.now()) {
          throw new Error("Custom expiration date and time must be in the future.");
        }
        payload.customExpiresAt = parsed.toISOString();
      } else {
        payload.durationHours = tempDurationHours;
      }

      const res = await fetch(`/api/admin/employees/${tempClearanceEmployee.id}/temp-clearance`, {
        method: "POST",
        headers: getAdminHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error || "Failed to activate temporary admin clearance.");
      }

      showToast(json.message || `Temporary Trainee Admin Clearance activated for ${tempClearanceEmployee.name}.`);
      setTempClearanceEmployee(json.data || null);
      await fetchEmployees();
    } catch (err: any) {
      setTempClearanceError(err.message || "Failed to update temporary clearance.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Revoke Temporary Trainee Admin Clearance
  const handleRevokeTempClearance = async (emp: EmployeeAccount) => {
    setTempClearanceError(null);
    setIsSubmitting(true);

    try {
      const res = await fetch(`/api/admin/employees/${emp.id}/temp-clearance`, {
        method: "DELETE",
        headers: getAdminHeaders(),
      });
      const json = await res.json();
      if (!json.success) {
        throw new Error(json.error || "Failed to revoke temporary admin clearance.");
      }

      showToast(json.message || `Temporary Trainee Admin Clearance revoked for ${emp.name}.`);
      setTempClearanceEmployee(null);
      await fetchEmployees();
    } catch (err: any) {
      setTempClearanceError(err.message || "Failed to revoke temporary clearance.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Open Quick Set Password Modal
  const handleOpenSetPasswordModal = (emp: EmployeeAccount) => {
    setPasswordModalEmployee(emp);
    const newPass = generatePassword();
    setQuickPassword(newPass);
    setQuickPasswordReason(`Admin manual password update requested for ${emp.name}`);
    setShowQuickPassword(true);
    setAssignedCredsData(null);
    setFormError(null);
  };

  // Submit Quick Manual Password
  const handleQuickPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordModalEmployee) return;

    if (!quickPassword || quickPassword.trim().length < 6) {
      setFormError("New password must be at least 6 characters long.");
      return;
    }

    setIsSubmitting(true);
    setFormError(null);

    try {
      const res = await fetch(`/api/admin/employees/${passwordModalEmployee.id}/set-password`, {
        method: "POST",
        headers: getAdminHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          newPassword: quickPassword.trim(),
          adminReason: quickPasswordReason,
          clearRestrictions: true,
        }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to set password");

      setAssignedCredsData({
        email: passwordModalEmployee.email,
        name: passwordModalEmployee.name,
        pass: quickPassword.trim(),
      });

      showToast(`New password for ${passwordModalEmployee.name} has been set and activated!`);
      await fetchEmployees();
    } catch (err: any) {
      setFormError(err.message || "Failed to assign new password.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Submit Create or Edit
  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    if (!formData.name.trim() || !formData.email.trim()) {
      setFormError("Full Name and Corporate / Operational Email are required.");
      return;
    }

    setIsSubmitting(true);

    try {
      if (editingEmployee) {
        // Edit API
        const res = await fetch(`/api/admin/employees/${editingEmployee.id}`, {
          method: "PUT",
          headers: getAdminHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(formData),
        });
        const json = await res.json();
        if (!json.success) throw new Error(json.error || "Failed to update employee");

        showToast(`Employee ${formData.name} updated successfully!`);
        setEditingEmployee(null);
      } else {
        // Create API
        const createPayload: any = {
          ...formData,
        };
        if (!hasAdminDbAccess(formData.role) && formData.grantTempClearance) {
          createPayload.temporaryAdminClearance = {
            active: true,
            grantedAt: new Date().toISOString(),
            expiresAt: new Date(Date.now() + (formData.tempClearanceHours || 24) * 3600000).toISOString(),
            grantedBy: user?.email || "HQ Administrator",
            reason: "Trainee Admin Provisioned with Temporary Clearance",
          };
        }
        const res = await fetch("/api/admin/employees", {
          method: "POST",
          headers: getAdminHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(createPayload),
        });
        const json = await res.json();
        if (!json.success) throw new Error(json.error || "Failed to create employee");

        showToast(`Employee ${formData.name} successfully provisioned! JSON file created: ${json.provisionedFile || "user record saved"}`);
        setShowCreateModal(false);
      }

      await fetchEmployees();
    } catch (err: any) {
      setFormError(err.message || "An unexpected error occurred.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // View individual provisioned JSON record
  const handleViewEmployeeJson = async (emp: EmployeeAccount) => {
    try {
      const res = await fetch(`/api/admin/provisioned-users/by-id/${emp.id}`, {
        headers: getAdminHeaders(),
      });
      const json = await res.json();
      if (json.success) {
        setSelectedUserJson({ fileName: json.fileName, data: json.data });
      } else {
        setSelectedUserJson({
          fileName: `${emp.id}_${emp.email.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`,
          data: emp
        });
      }
    } catch {
      setSelectedUserJson({
        fileName: `${emp.id}_${emp.email.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`,
        data: emp
      });
    }
  };

  // Download JSON directly from browser
  const handleDownloadJson = (fileName: string, data: any) => {
    const jsonString = `data:text/json;charset=utf-8,${encodeURIComponent(
      JSON.stringify(data, null, 2)
    )}`;
    const downloadAnchor = document.createElement("a");
    downloadAnchor.setAttribute("href", jsonString);
    downloadAnchor.setAttribute("download", fileName || "provisioned_user.json");
    document.body.appendChild(downloadAnchor);
    downloadAnchor.click();
    downloadAnchor.remove();
  };

  // Open full list of generated JSON files
  const handleOpenAllProvisionedFiles = async () => {
    setShowAllProvisionedFilesModal(true);
    setIsLoadingFiles(true);
    try {
      const res = await fetch("/api/admin/provisioned-users", {
        headers: getAdminHeaders(),
      });
      const json = await res.json();
      if (json.success) {
        setProvisionedFilesList(json.data || []);
      }
    } catch (err) {
      console.error("Failed to load provisioned JSON files:", err);
    } finally {
      setIsLoadingFiles(false);
    }
  };

  // Toggle quick Lock / Unlock
  const handleToggleStatus = async (emp: EmployeeAccount) => {
    const nextStatus = emp.status === "Active" ? "Locked" : "Active";
    try {
      const res = await fetch(`/api/admin/employees/${emp.id}`, {
        method: "PUT",
        headers: getAdminHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({ status: nextStatus }),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to change status");

      showToast(`Employee status updated to ${nextStatus}.`);
      await fetchEmployees();
    } catch (err: any) {
      showToast(err.message || "Failed to update status", "error");
    }
  };

  // Delete Confirm
  const handleConfirmDelete = async () => {
    if (!deletingEmployee) return;
    setIsSubmitting(true);
    try {
      const res = await fetch(`/api/admin/employees/${deletingEmployee.id}`, {
        method: "DELETE",
        headers: getAdminHeaders(),
      });
      const json = await res.json();
      if (!json.success) throw new Error(json.error || "Failed to delete employee");

      showToast(`Employee record for ${deletingEmployee.name} deleted.`);
      setDeletingEmployee(null);
      await fetchEmployees();
    } catch (err: any) {
      showToast(err.message || "Failed to delete employee", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Filtered List
  const filteredEmployees = employees.filter(emp => {
    const matchesSearch = !searchQuery || 
      emp.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      emp.email.toLowerCase().includes(searchQuery.toLowerCase()) ||
      emp.role.toLowerCase().includes(searchQuery.toLowerCase()) ||
      emp.branchName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (emp.phone && emp.phone.includes(searchQuery));
    
    const matchesBranch = branchFilter === "All" || emp.branchName === branchFilter || emp.branchCode === branchFilter;
    const matchesStatus = statusFilter === "All" || emp.status === statusFilter;
    const empHasPermanentAdmin = hasAdminDbAccess(emp.role);
    const empHasTempAdmin = !empHasPermanentAdmin && hasActiveTemporaryClearance(emp.temporaryAdminClearance);
    const empHasAdmin = empHasPermanentAdmin || empHasTempAdmin;
    const matchesAccess =
      accessFilter === "All" ||
      (accessFilter === "AdminDB" && empHasAdmin) ||
      (accessFilter === "TempClearance" && empHasTempAdmin) ||
      (accessFilter === "Standard" && !empHasAdmin);

    return matchesSearch && matchesBranch && matchesStatus && matchesAccess;
  });

  if (user && !hasAdminDbAccess(user.role, user.temporaryAdminClearance)) {
    return (
      <div className="bg-slate-900 border border-rose-500/30 rounded-3xl p-8 text-center space-y-3 shadow-xl">
        <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-400 flex items-center justify-center mx-auto">
          <Lock className="w-6 h-6" />
        </div>
        <h3 className="text-lg font-black text-white">Employee Accounts &amp; Admin DB Restricted</h3>
        <p className="text-xs text-slate-400 max-w-md mx-auto leading-relaxed">
          Your role (<strong className="text-white">{user.role}</strong>) does not have Admin DB access. Only roles <strong className="text-amber-300">Admin</strong> (Admin Assistant / Executive) or higher (<strong className="text-amber-300">Branch Manager</strong>, <strong className="text-amber-300">Operations Manager</strong>, <strong className="text-amber-300">CEO</strong>) are permitted.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* SECTION HEADER BANNER */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 shadow-xl relative overflow-hidden">
        <div className="absolute top-0 right-0 w-80 h-80 bg-blue-500/5 rounded-full blur-3xl pointer-events-none" />
        
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 relative z-10">
          <div>
            <div className="inline-flex items-center space-x-2 px-3 py-1 rounded-full bg-blue-500/10 border border-blue-500/20 text-blue-400 text-xs font-bold mb-2">
              <Users className="w-3.5 h-3.5" />
              <span>GELV INC Personnel Management</span>
            </div>
            <h2 className="text-xl md:text-2xl font-black text-white tracking-tight">
              Maintain & Edit Employee Accounts
            </h2>
            <p className="text-xs md:text-sm text-slate-400 mt-1 max-w-2xl">
              Directory and role administration across all 5 official branches (Sucat Door 11, Door 0, BF Homes, Victor Medina, and Taytay Rizal).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              onClick={handleOpenAllProvisionedFiles}
              className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-blue-300 text-xs font-bold rounded-xl border border-slate-700 transition-colors flex items-center space-x-2 shadow-sm"
              title="View & Download JSON files created for each provisioned user"
            >
              <FileJson className="w-4 h-4 text-blue-400" />
              <span>Provisioned JSON Files</span>
            </button>

            <button
              onClick={fetchEmployees}
              className="px-3.5 py-2.5 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl border border-slate-700 transition-colors flex items-center space-x-2"
              title="Refresh Personnel Directory"
            >
              <RefreshCcw className={`w-4 h-4 ${isLoading ? "animate-spin text-blue-400" : ""}`} />
              <span>Sync Directory</span>
            </button>

            <button
              onClick={handleOpenCreate}
              className="px-4 py-2.5 bg-blue-600 hover:bg-blue-500 text-white text-xs font-extrabold rounded-xl shadow-lg shadow-blue-600/20 transition-all flex items-center space-x-2"
            >
              <UserPlus className="w-4 h-4" />
              <span>Provision New Employee</span>
            </button>
          </div>
        </div>

        {/* Quick Stats Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-6 pt-6 border-t border-slate-800/80">
          <div className="bg-slate-950/60 p-3.5 rounded-2xl border border-slate-800/60">
            <span className="text-[11px] font-bold text-slate-400 block uppercase tracking-wider">Total Staff</span>
            <span className="text-xl font-black text-white mt-1 block">{employees.length}</span>
          </div>
          <div className="bg-slate-950/60 p-3.5 rounded-2xl border border-slate-800/60">
            <span className="text-[11px] font-bold text-emerald-400 block uppercase tracking-wider">Active Credentials</span>
            <span className="text-xl font-black text-emerald-400 mt-1 block">
              {employees.filter(e => e.status === "Active").length}
            </span>
          </div>
          <div className="bg-slate-950/60 p-3.5 rounded-2xl border border-slate-800/60">
            <span className="text-[11px] font-bold text-amber-400 block uppercase tracking-wider">Locked / Restricted</span>
            <span className="text-xl font-black text-amber-400 mt-1 block">
              {employees.filter(e => e.status === "Locked" || e.status === "Suspended").length}
            </span>
          </div>
          <div className="bg-slate-950/60 p-3.5 rounded-2xl border border-indigo-500/30">
            <span className="text-[11px] font-bold text-indigo-400 block uppercase tracking-wider">Admin DB Authorized</span>
            <div className="flex items-baseline space-x-2 mt-1">
              <span className="text-xl font-black text-indigo-300">
                {employees.filter(e => hasAdminDbAccess(e.role, e.temporaryAdminClearance)).length}
              </span>
              {employees.some(e => !hasAdminDbAccess(e.role) && hasActiveTemporaryClearance(e.temporaryAdminClearance)) && (
                <span className="text-[10px] font-bold text-violet-300 bg-violet-500/15 px-1.5 py-0.5 rounded border border-violet-500/30">
                  {employees.filter(e => !hasAdminDbAccess(e.role) && hasActiveTemporaryClearance(e.temporaryAdminClearance)).length} Trainee Temp
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Role-Based Admin DB Policy Notice */}
        <div className="mt-4 p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/25 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs">
          <div className="flex items-start sm:items-center space-x-2.5 text-amber-200">
            <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0 mt-0.5 sm:mt-0" />
            <span>
              <strong className="text-amber-300">Admin DB Clearance Rule:</strong> Permanent access applies to <strong className="text-white">Admin</strong> (<span className="text-amber-200">Admin Assistant, Admin Executive</span>) and higher (<span className="text-amber-200">Branch Manager, Operations Manager, CEO</span>). Standard staff can receive time-limited <strong className="text-violet-300">Temporary Trainee Admin Clearance</strong> via the clock action.
            </span>
          </div>
          <span className="text-[11px] font-mono text-amber-300/80 shrink-0">
            {employees.filter(e => !hasAdminDbAccess(e.role, e.temporaryAdminClearance)).length} Standard Staff
          </span>
        </div>
      </div>

      {/* FILTER & SEARCH BAR */}
      <div className="bg-slate-900 border border-slate-800 rounded-2xl p-4 flex flex-col md:flex-row gap-3 items-center justify-between">
        <div className="relative w-full md:w-80">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Search employee by name, email, role, phone..."
            className="w-full bg-slate-950 border border-slate-800 rounded-xl pl-9 pr-4 py-2 text-xs text-white placeholder-slate-500 focus:outline-none focus:border-blue-500 transition-colors"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full md:w-auto">
          <div className="flex items-center space-x-1.5 bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800 text-xs">
            <ShieldCheck className="w-3.5 h-3.5 text-amber-400" />
            <select
              value={accessFilter}
              onChange={(e) => setAccessFilter(e.target.value as any)}
              className="bg-transparent text-slate-200 focus:outline-none text-xs font-semibold cursor-pointer"
            >
              <option value="All" className="bg-slate-900">All Access Levels</option>
              <option value="AdminDB" className="bg-slate-900">Admin DB Access (Permanent + Trainee Temp)</option>
              <option value="TempClearance" className="bg-slate-900">Temporary Trainee Clearance Active</option>
              <option value="Standard" className="bg-slate-900">Standard Branch Only (No Admin DB)</option>
            </select>
          </div>

          <div className="flex items-center space-x-1.5 bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800 text-xs">
            <Building2 className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={branchFilter}
              onChange={(e) => setBranchFilter(e.target.value)}
              className="bg-transparent text-slate-200 focus:outline-none text-xs font-semibold cursor-pointer"
            >
              <option value="All" className="bg-slate-900">All Branches ({employees.length})</option>
              {OFFICIAL_BRANCHES.map(b => (
                <option key={b.code} value={b.name} className="bg-slate-900">
                  {b.name} ({b.code})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center space-x-1.5 bg-slate-950 px-3 py-1.5 rounded-xl border border-slate-800 text-xs">
            <Filter className="w-3.5 h-3.5 text-slate-400" />
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="bg-transparent text-slate-200 focus:outline-none text-xs font-semibold cursor-pointer"
            >
              <option value="All" className="bg-slate-900">All Statuses</option>
              <option value="Active" className="bg-slate-900">Active Only</option>
              <option value="Locked" className="bg-slate-900">Locked Only</option>
              <option value="Suspended" className="bg-slate-900">Suspended Only</option>
            </select>
          </div>
        </div>
      </div>

      {/* EMPLOYEES TABLE */}
      <div className="bg-slate-900 border border-slate-800 rounded-3xl overflow-hidden shadow-xl">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="bg-slate-950/80 border-b border-slate-800 text-slate-400 font-bold uppercase tracking-wider text-[11px]">
                <th className="py-3.5 px-4">Employee & Contact</th>
                <th className="py-3.5 px-4">Assigned Branch & Code</th>
                <th className="py-3.5 px-4">Position / Role</th>
                <th className="py-3.5 px-4">Account Status</th>
                <th className="py-3.5 px-4">Auth Method</th>
                <th className="py-3.5 px-4 text-right">Administrative Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/60 text-slate-300">
              {filteredEmployees.length === 0 ? (
                <tr>
                  <td colSpan={6} className="py-12 text-center text-slate-500">
                    <Users className="w-8 h-8 mx-auto mb-2 text-slate-600 opacity-60" />
                    <p className="font-bold">No employee profiles matched your filter criteria.</p>
                    <button
                      onClick={() => { setSearchQuery(""); setBranchFilter("All"); setStatusFilter("All"); }}
                      className="mt-2 text-blue-400 hover:underline text-xs font-semibold"
                    >
                      Clear filters
                    </button>
                  </td>
                </tr>
              ) : (
                filteredEmployees.map((emp) => {
                  const branchMeta = OFFICIAL_BRANCHES.find(b => b.name === emp.branchName);
                  return (
                    <tr key={emp.id} className="hover:bg-slate-800/40 transition-colors">
                      {/* Name & Contact */}
                      <td className="py-3.5 px-4">
                        <div className="flex items-center space-x-3">
                          <div className="w-9 h-9 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center shrink-0 font-black text-white text-xs">
                            {emp.picture ? (
                              <img src={emp.picture} alt={emp.name} className="w-full h-full rounded-xl object-cover" />
                            ) : (
                              emp.name.charAt(0).toUpperCase()
                            )}
                          </div>
                          <div>
                            <div className="font-extrabold text-white flex items-center space-x-1.5">
                              <span>{emp.name}</span>
                              <span className="text-[10px] text-slate-500 font-mono bg-slate-950 px-1.5 py-0.5 rounded">
                                {emp.id}
                              </span>
                            </div>
                            <div className="text-slate-400 flex items-center space-x-2 mt-0.5 text-[11px]">
                              <span className="flex items-center space-x-1">
                                <Mail className="w-3 h-3 text-slate-500" />
                                <span>{emp.email}</span>
                              </span>
                              {emp.phone && (
                                <span className="flex items-center space-x-1 text-slate-500">
                                  <span>•</span>
                                  <span>{emp.phone}</span>
                                </span>
                              )}
                            </div>
                          </div>
                        </div>
                      </td>

                      {/* Branch */}
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-200">{emp.branchName}</div>
                        <div className="flex items-center space-x-1.5 mt-0.5">
                          <span
                            className="inline-block w-2 h-2 rounded-full"
                            style={{ backgroundColor: branchMeta?.badgeColor || "#3b82f6" }}
                          />
                          <span className="text-[11px] font-mono text-slate-400 font-bold">
                            {emp.branchCode || branchMeta?.code || "HQ"}
                          </span>
                        </div>
                      </td>

                      {/* Role & Admin DB Clearance */}
                      <td className="py-3.5 px-4">
                        <div className="font-bold text-blue-300">{emp.role}</div>
                        <div className="text-[11px] text-slate-500">{emp.department || "Operations"}</div>
                        <div className="mt-1 space-y-1">
                          {hasAdminDbAccess(emp.role) ? (
                            <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/30 text-amber-300 text-[10px] font-bold">
                              <ShieldCheck className="w-3 h-3" />
                              <span>Admin DB Access</span>
                            </span>
                          ) : hasActiveTemporaryClearance(emp.temporaryAdminClearance) ? (
                            <div className="space-y-0.5">
                              <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-violet-500/20 border border-violet-500/40 text-violet-200 text-[10px] font-bold">
                                <Clock className="w-3 h-3 text-violet-300" />
                                <span>Temp Admin (Trainee)</span>
                              </span>
                              <div className="text-[10px] text-violet-300/80 font-mono">
                                Until {new Date(emp.temporaryAdminClearance!.expiresAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                              </div>
                            </div>
                          ) : (
                            <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded-md bg-slate-800/80 border border-slate-700 text-slate-400 text-[10px] font-semibold">
                              <Lock className="w-2.5 h-2.5" />
                              <span>Standard Only (No Admin DB)</span>
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Status */}
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-flex items-center space-x-1.5 px-2.5 py-1 rounded-lg text-[11px] font-bold ${
                            emp.status === "Active"
                              ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                              : emp.status === "Locked"
                              ? "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                              : "bg-rose-500/10 text-rose-400 border border-rose-500/20"
                          }`}
                        >
                          {emp.status === "Active" ? (
                            <CheckCircle2 className="w-3 h-3" />
                          ) : (
                            <Lock className="w-3 h-3" />
                          )}
                          <span>{emp.status}</span>
                        </span>
                      </td>

                      {/* Auth Provider */}
                      <td className="py-3.5 px-4">
                        <span className="text-[11px] font-medium text-slate-400 bg-slate-950 px-2 py-1 rounded-md border border-slate-800/80">
                          {emp.authProvider === "google" ? "Google OAuth" : "Corporate Passkey"}
                        </span>
                      </td>

                      {/* Actions */}
                      <td className="py-3.5 px-4 text-right">
                        <div className="flex items-center justify-end space-x-1.5">
                          {/* Temporary Trainee Admin Clearance Button */}
                          {!hasAdminDbAccess(emp.role) && (
                            <button
                              onClick={() => handleOpenTempClearanceModal(emp)}
                              title={
                                hasActiveTemporaryClearance(emp.temporaryAdminClearance)
                                  ? "Manage / Revoke Temporary Trainee Admin Clearance"
                                  : "Grant Temporary Admin Clearance (Trainee Admin)"
                              }
                              className={`p-1.5 rounded-lg border transition-colors ${
                                hasActiveTemporaryClearance(emp.temporaryAdminClearance)
                                  ? "bg-violet-500/25 border-violet-400/50 text-violet-200 hover:bg-violet-500/35"
                                  : "bg-violet-500/10 border-violet-500/20 text-violet-400 hover:bg-violet-500/20"
                              }`}
                            >
                              <Clock className="w-3.5 h-3.5" />
                            </button>
                          )}

                          {/* View & Download Provisioning JSON Record */}
                          <button
                            onClick={() => handleViewEmployeeJson(emp)}
                            title="View / Download Provisioning JSON Record File"
                            className="p-1.5 rounded-lg bg-blue-500/10 border border-blue-500/20 text-blue-400 hover:bg-blue-500/20 transition-colors"
                          >
                            <FileJson className="w-3.5 h-3.5" />
                          </button>

                          {/* Quick Set Password Button */}
                          <button
                            onClick={() => handleOpenSetPasswordModal(emp)}
                            title="Manually Set New Corporate Password"
                            className="p-1.5 rounded-lg bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 hover:bg-indigo-500/20 transition-colors"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                          </button>

                          {/* Quick Lock/Unlock */}
                          <button
                            onClick={() => handleToggleStatus(emp)}
                            title={emp.status === "Active" ? "Lock Account Access" : "Unlock Account Access"}
                            className={`p-1.5 rounded-lg border transition-colors ${
                              emp.status === "Active"
                                ? "bg-amber-500/10 border-amber-500/20 text-amber-400 hover:bg-amber-500/20"
                                : "bg-emerald-500/10 border-emerald-500/20 text-emerald-400 hover:bg-emerald-500/20"
                            }`}
                          >
                            {emp.status === "Active" ? <Lock className="w-3.5 h-3.5" /> : <Unlock className="w-3.5 h-3.5" />}
                          </button>

                          {/* Edit Details */}
                          <button
                            onClick={() => handleOpenEdit(emp)}
                            title="Edit Employee Information"
                            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 border border-slate-700 transition-colors"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                          </button>

                          {/* Delete Account */}
                          <button
                            onClick={() => setDeletingEmployee(emp)}
                            title="Delete Employee Record"
                            className="p-1.5 rounded-lg bg-rose-500/10 border border-rose-500/20 text-rose-400 hover:bg-rose-500/20 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* CREATE / EDIT MODAL */}
      {(showCreateModal || editingEmployee) && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-xl p-6 shadow-2xl relative my-8 animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <div className="flex items-center space-x-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-500/10 border border-blue-500/20 text-blue-400 flex items-center justify-center">
                  {editingEmployee ? <Edit3 className="w-5 h-5" /> : <UserPlus className="w-5 h-5" />}
                </div>
                <div>
                  <h3 className="text-base font-black text-white">
                    {editingEmployee ? `Edit Employee: ${editingEmployee.name}` : "Provision New Employee Account"}
                  </h3>
                  <p className="text-xs text-slate-400">
                    {editingEmployee ? "Update role assignment, contact info and branch" : "Create official credentials and branch clearance"}
                  </p>
                </div>
              </div>
              <button
                onClick={() => { setShowCreateModal(false); setEditingEmployee(null); }}
                className="text-slate-400 hover:text-white p-1 rounded-lg text-lg font-bold"
              >
                ✕
              </button>
            </div>

            {formError && (
              <div className="mt-4 p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-300 text-xs font-semibold flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            <form onSubmit={handleSubmit} className="mt-5 space-y-4 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-slate-300 font-bold mb-1.5">Full Name *</label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    placeholder="e.g. Marco Reyes"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white placeholder-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-bold mb-1.5">Corporate / Branch Email *</label>
                  <input
                    type="email"
                    required
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    placeholder="e.g. marco.gps@gelvinc.com"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white placeholder-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-slate-300 font-bold mb-1.5">Assigned Official Branch</label>
                  <select
                    value={formData.branchName}
                    onChange={(e) => handleBranchChange(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    {OFFICIAL_BRANCHES.map(b => (
                      <option key={b.code} value={b.name} className="bg-slate-900">
                        {b.name} ({b.code})
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label className="block text-slate-300 font-bold mb-1.5">Branch Position / Role</label>
                  <select
                    value={formData.role}
                    onChange={(e) => setFormData({ ...formData, role: e.target.value })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    {ROLES_BY_HIERARCHY.map(r => (
                      <option key={r} value={r} className="bg-slate-900">
                        {r} {hasAdminDbAccess(r) ? "— Admin DB Access" : "— Branch Only"}
                      </option>
                    ))}
                  </select>
                  {(() => {
                    const meta = getRoleAccessMeta(formData.role);
                    return (
                      <div
                        className={`mt-2 px-3 py-2 rounded-xl border text-[11px] flex items-center space-x-2 ${
                          meta.hasAccess
                            ? "bg-amber-500/10 border-amber-500/30 text-amber-200"
                            : "bg-slate-950 border-slate-800 text-slate-400"
                        }`}
                      >
                        {meta.hasAccess ? (
                          <ShieldCheck className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        ) : (
                          <Lock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                        )}
                        <span>
                          <strong className={meta.hasAccess ? "text-amber-300" : "text-slate-300"}>
                            {meta.badgeText}:
                          </strong>{" "}
                          {meta.description}
                        </span>
                      </div>
                    );
                  })()}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-slate-300 font-bold mb-1.5">Department / Division</label>
                  <input
                    type="text"
                    value={formData.department}
                    onChange={(e) => setFormData({ ...formData, department: e.target.value })}
                    placeholder="e.g. Large Format Substrates"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white placeholder-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="block text-slate-300 font-bold mb-1.5">Phone Number (Optional)</label>
                  <input
                    type="text"
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    placeholder="+63 917 XXX XXXX"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white placeholder-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-slate-300 font-bold mb-1.5">Account Status</label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value as any })}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value="Active" className="bg-slate-900">Active (Full Access)</option>
                    <option value="Locked" className="bg-slate-900">Locked (Suspended login)</option>
                    <option value="Pending Verification" className="bg-slate-900">Pending Verification</option>
                  </select>
                </div>

                <div>
                  <label className="block text-slate-300 font-bold mb-1.5">Admin Reference Note</label>
                  <input
                    type="text"
                    value={formData.recoveryNote}
                    onChange={(e) => setFormData({ ...formData, recoveryNote: e.target.value })}
                    placeholder="e.g. Door 0 printing operator"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white placeholder-slate-600 focus:outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              {/* Corporate Login Password Field */}
              <div className="bg-slate-950/80 p-4 rounded-2xl border border-slate-800 space-y-2">
                <div className="flex items-center justify-between">
                  <label className="block text-slate-300 font-bold">
                    Corporate Login Password {editingEmployee ? "(Leave empty to keep existing)" : "*"}
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      const newP = generatePassword();
                      setFormData({ ...formData, tempPassword: newP });
                      setShowFormPassword(true);
                    }}
                    className="text-[11px] text-blue-400 hover:text-blue-300 font-bold flex items-center space-x-1"
                  >
                    <span>Auto-Generate</span>
                  </button>
                </div>
                <div className="relative">
                  <input
                    type={showFormPassword ? "text" : "password"}
                    value={formData.tempPassword}
                    onChange={(e) => setFormData({ ...formData, tempPassword: e.target.value })}
                    placeholder="e.g. GelvInc@2026 or custom password"
                    className="w-full bg-white text-black font-semibold rounded-xl pl-3.5 pr-10 py-2.5 placeholder-slate-400 border border-slate-300 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowFormPassword(!showFormPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                  >
                    {showFormPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <p className="text-[11px] text-slate-500">
                  Password will be active immediately and allows the employee to log in via branch portal.
                </p>
              </div>

              {/* Optional Trainee Temporary Clearance during Provisioning */}
              {!editingEmployee && !hasAdminDbAccess(formData.role) && (
                <div className="bg-violet-950/30 border border-violet-500/30 rounded-2xl p-4 space-y-3">
                  <label className="flex items-center justify-between cursor-pointer">
                    <div className="flex items-center space-x-2">
                      <Clock className="w-4 h-4 text-violet-400" />
                      <div>
                        <span className="font-bold text-violet-200 block">
                          Grant Temporary Trainee Admin Clearance
                        </span>
                        <span className="text-[11px] text-violet-300/70">
                          Temporarily unlocks Admin DB access for trainee onboarding
                        </span>
                      </div>
                    </div>
                    <input
                      type="checkbox"
                      checked={formData.grantTempClearance}
                      onChange={(e) => setFormData({ ...formData, grantTempClearance: e.target.checked })}
                      className="w-4 h-4 accent-violet-500 rounded cursor-pointer"
                    />
                  </label>
                  {formData.grantTempClearance && (
                    <div className="flex items-center space-x-2 pt-1">
                      <span className="text-[11px] font-semibold text-violet-200">Clearance Duration:</span>
                      <select
                        value={formData.tempClearanceHours}
                        onChange={(e) => setFormData({ ...formData, tempClearanceHours: Number(e.target.value) })}
                        className="bg-slate-900 border border-violet-500/40 rounded-lg px-2.5 py-1 text-xs font-bold text-white outline-none"
                      >
                        <option value={2}>2 Hours</option>
                        <option value={8}>8 Hours (1 Shift)</option>
                        <option value={24}>24 Hours</option>
                        <option value={72}>3 Days (72 Hours)</option>
                        <option value={168}>7 Days</option>
                      </select>
                    </div>
                  )}
                </div>
              )}

              <div className="flex items-center justify-end space-x-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => { setShowCreateModal(false); setEditingEmployee(null); }}
                  className="px-4 py-2.5 rounded-xl border border-slate-700 text-slate-300 font-bold hover:bg-slate-800 transition-colors"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-extrabold shadow-lg shadow-blue-600/20 transition-all flex items-center space-x-2"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{isSubmitting ? "Saving to Database..." : editingEmployee ? "Update Employee Profile" : "Save & Provision Account"}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* QUICK MANUALLY SET PASSWORD MODAL */}
      {passwordModalEmployee && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-indigo-500/40 rounded-3xl w-full max-w-lg p-6 shadow-2xl relative animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-indigo-500/10 border border-indigo-500/20 text-indigo-400 flex items-center justify-center">
                  <KeyRound className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white">Manually Set Password</h3>
                  <p className="text-xs text-slate-400">
                    Assign a new corporate login password for <span className="text-white font-bold">{passwordModalEmployee.name}</span>
                  </p>
                </div>
              </div>
              <button
                onClick={() => { setPasswordModalEmployee(null); setAssignedCredsData(null); }}
                className="text-slate-400 hover:text-white p-1 rounded-lg text-lg font-bold"
              >
                ✕
              </button>
            </div>

            {formError && (
              <div className="mt-4 p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-300 text-xs font-semibold flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{formError}</span>
              </div>
            )}

            {assignedCredsData ? (
              <div className="mt-5 space-y-4 text-xs">
                <div className="bg-emerald-950/40 border border-emerald-500/40 rounded-2xl p-4 space-y-3">
                  <div className="flex items-center space-x-2 text-emerald-400 font-bold">
                    <CheckCircle2 className="w-4 h-4" />
                    <span>Password Successfully Set & Activated!</span>
                  </div>
                  <div className="bg-slate-950 p-3 rounded-xl border border-emerald-500/20 space-y-2">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Employee Email:</span>
                      <span className="text-white font-mono font-bold">{assignedCredsData.email}</span>
                    </div>
                    <div className="flex justify-between items-center">
                      <span className="text-slate-400">New Password:</span>
                      <span className="text-emerald-400 font-mono font-black text-sm bg-slate-900 px-2 py-0.5 rounded border border-slate-800">
                        {assignedCredsData.pass}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between pt-2">
                  <button
                    type="button"
                    onClick={() => {
                      const text = `GELV INC Advertising - Account Credentials\nName: ${assignedCredsData.name}\nEmail: ${assignedCredsData.email}\nNew Password: ${assignedCredsData.pass}\nBranch: ${passwordModalEmployee.branchName}`;
                      navigator.clipboard.writeText(text);
                      setCopiedQuickCreds(true);
                      setTimeout(() => setCopiedQuickCreds(false), 3000);
                    }}
                    className="px-4 py-2 bg-emerald-600 hover:bg-emerald-500 text-white font-bold rounded-xl flex items-center space-x-1.5 transition-colors shadow-lg"
                  >
                    {copiedQuickCreds ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                    <span>{copiedQuickCreds ? "Credentials Copied!" : "Copy Credentials"}</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => { setPasswordModalEmployee(null); setAssignedCredsData(null); }}
                    className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-white font-bold rounded-xl transition-colors"
                  >
                    Done
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleQuickPasswordSubmit} className="mt-5 space-y-4 text-xs">
                <div>
                  <div className="flex items-center justify-between mb-1.5">
                    <label className="block text-slate-300 font-bold">
                      New Password * <span className="text-slate-500 font-normal">(Min. 6 alphanumeric characters)</span>
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setQuickPassword(generatePassword());
                        setShowQuickPassword(true);
                      }}
                      className="text-[11px] text-indigo-400 hover:text-indigo-300 font-bold flex items-center space-x-1"
                    >
                      <span>Auto-Generate</span>
                    </button>
                  </div>
                  <div className="relative">
                    <input
                      type={showQuickPassword ? "text" : "password"}
                      required
                      value={quickPassword}
                      onChange={(e) => setQuickPassword(e.target.value)}
                      placeholder="Enter new password (e.g. Gelv#2026!kR)"
                      className="w-full bg-white text-black font-semibold rounded-xl pl-3.5 pr-10 py-2.5 placeholder-slate-400 border border-slate-300 focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowQuickPassword(!showQuickPassword)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-800"
                    >
                      {showQuickPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-slate-300 font-bold mb-1.5">
                    Administrative Audit Reason
                  </label>
                  <input
                    type="text"
                    value={quickPasswordReason}
                    onChange={(e) => setQuickPasswordReason(e.target.value)}
                    placeholder="e.g. Employee requested password reset via branch manager"
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white placeholder-slate-600 focus:outline-none focus:border-indigo-500"
                  />
                </div>

                <div className="p-3 bg-slate-950 rounded-xl border border-slate-800/80 text-[11px] text-slate-400">
                  <p>Setting this password will immediately update the database and activate the account if currently locked or suspended.</p>
                </div>

                <div className="flex items-center justify-end space-x-3 pt-4 border-t border-slate-800">
                  <button
                    type="button"
                    onClick={() => { setPasswordModalEmployee(null); }}
                    className="px-4 py-2.5 rounded-xl border border-slate-700 text-slate-300 font-bold hover:bg-slate-800 transition-colors"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting || !quickPassword}
                    className="px-5 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold shadow-lg shadow-indigo-600/20 transition-all flex items-center space-x-2"
                  >
                    <CheckCircle2 className="w-4 h-4" />
                    <span>{isSubmitting ? "Setting Password..." : "Save & Activate New Password"}</span>
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* INDIVIDUAL PROVISIONED USER JSON MODAL */}
      {selectedUserJson && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-blue-500/30 rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95">
            {/* Header */}
            <div className="p-5 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-blue-400 flex items-center justify-center">
                  <FileJson className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center space-x-2">
                    <h3 className="text-base font-extrabold text-white">Provisioned User JSON Record</h3>
                    <span className="text-[10px] font-mono bg-blue-950/80 text-blue-300 border border-blue-800/60 px-2 py-0.5 rounded-full font-bold">
                      {selectedUserJson.fileName}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Individual structured record automatically generated on user provisioning
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(JSON.stringify(selectedUserJson.data, null, 2));
                    setCopiedJsonText(true);
                    setTimeout(() => setCopiedJsonText(false), 2500);
                  }}
                  className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold border border-slate-700 transition-colors flex items-center space-x-1.5"
                >
                  {copiedJsonText ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedJsonText ? "Copied!" : "Copy JSON"}</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleDownloadJson(selectedUserJson.fileName, selectedUserJson.data)}
                  className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-xs font-extrabold shadow-md transition-all flex items-center space-x-1.5"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download .json</span>
                </button>

                <button
                  type="button"
                  onClick={() => setSelectedUserJson(null)}
                  className="w-8 h-8 rounded-xl bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center text-xs font-bold ml-1"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* Code Block Content */}
            <div className="p-5 overflow-y-auto max-h-[60vh] bg-slate-950 font-mono text-xs text-blue-200/90 leading-relaxed">
              <pre className="whitespace-pre-wrap select-all">
                {JSON.stringify(selectedUserJson.data, null, 2)}
              </pre>
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between text-xs text-slate-400">
              <span className="flex items-center space-x-1.5">
                <ShieldCheck className="w-4 h-4 text-emerald-400" />
                <span>Saved path: <code className="text-slate-300 font-mono">.data/provisioned_users/{selectedUserJson.fileName}</code></span>
              </span>
              <button
                type="button"
                onClick={() => setSelectedUserJson(null)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs transition-colors"
              >
                Close Viewer
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ALL PROVISIONED JSON FILES ARCHIVE MODAL */}
      {showAllProvisionedFilesModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl w-full max-w-4xl max-h-[90vh] flex flex-col shadow-2xl overflow-hidden animate-in fade-in zoom-in-95">
            {/* Header */}
            <div className="p-6 border-b border-slate-800 flex items-center justify-between bg-slate-950/60">
              <div className="flex items-center space-x-3">
                <div className="w-11 h-11 rounded-2xl bg-blue-500/10 border border-blue-500/20 text-blue-400 flex items-center justify-center">
                  <FolderArchive className="w-5 h-5" />
                </div>
                <div>
                  <div className="flex items-center space-x-2">
                    <h3 className="text-lg font-extrabold text-white">Provisioned User JSON Archive</h3>
                    <span className="text-xs font-bold bg-blue-600/20 text-blue-400 border border-blue-500/30 px-2 py-0.5 rounded-full font-mono">
                      {provisionedFilesList.length} Files
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 mt-0.5">
                    Physical location: <code className="text-blue-300 font-mono">.data/provisioned_users/</code> (Created on every user provision)
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  onClick={handleOpenAllProvisionedFiles}
                  disabled={isLoadingFiles}
                  className="px-3.5 py-2 bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-bold rounded-xl border border-slate-700 transition-colors flex items-center space-x-1.5"
                >
                  <RefreshCcw className={`w-3.5 h-3.5 ${isLoadingFiles ? "animate-spin text-blue-400" : ""}`} />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowAllProvisionedFilesModal(false)}
                  className="w-9 h-9 rounded-xl bg-slate-800 text-slate-400 hover:text-white flex items-center justify-center text-sm font-bold"
                >
                  ✕
                </button>
              </div>
            </div>

            {/* List Table */}
            <div className="p-6 overflow-y-auto max-h-[60vh]">
              {isLoadingFiles ? (
                <div className="py-12 text-center text-slate-400 text-xs flex flex-col items-center justify-center space-y-3">
                  <RefreshCcw className="w-6 h-6 animate-spin text-blue-400" />
                  <span>Scanning .data/provisioned_users directory...</span>
                </div>
              ) : provisionedFilesList.length === 0 ? (
                <div className="py-12 text-center text-slate-500 text-xs">
                  No provisioned user JSON files found in archive.
                </div>
              ) : (
                <div className="space-y-3">
                  {provisionedFilesList.map((file) => (
                    <div
                      key={file.fileName}
                      className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800/80 hover:border-blue-500/30 transition-all flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="flex items-start space-x-3.5">
                        <div className="w-9 h-9 rounded-xl bg-blue-950/60 border border-blue-800/50 text-blue-400 flex items-center justify-center shrink-0 mt-0.5">
                          <FileCode className="w-4 h-4" />
                        </div>
                        <div>
                          <div className="flex items-center space-x-2">
                            <span className="font-mono text-xs font-extrabold text-white">
                              {file.fileName}
                            </span>
                            <span className="text-[10px] text-slate-400 bg-slate-900 border border-slate-800 px-1.5 py-0.5 rounded font-mono">
                              {file.sizeBytes} B
                            </span>
                          </div>
                          <div className="text-xs text-slate-400 mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                            <span className="text-slate-200 font-semibold">{file.name}</span>
                            <span className="text-blue-400">({file.email})</span>
                            <span className="text-slate-500">•</span>
                            <span className="text-slate-300">{file.role}</span>
                            <span className="text-slate-500">•</span>
                            <span className="text-slate-400">{file.branchName}</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-1 flex items-center space-x-1.5">
                            <Clock className="w-3 h-3 text-slate-600" />
                            <span>Provisioned: {new Date(file.provisionedAt).toLocaleString()}</span>
                            <span>•</span>
                            <span>By: {file.provisionedBy}</span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center space-x-2 self-end sm:self-center shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedUserJson({ fileName: file.fileName, data: file.content || file });
                          }}
                          className="px-3 py-1.5 rounded-xl bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 border border-blue-500/20 text-xs font-bold transition-colors flex items-center space-x-1.5"
                        >
                          <Eye className="w-3.5 h-3.5" />
                          <span>View JSON</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDownloadJson(file.fileName, file.content || file)}
                          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 text-xs font-bold transition-colors flex items-center space-x-1.5"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Download</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Footer */}
            <div className="p-4 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between text-xs text-slate-400">
              <span>Automatic JSON serialization executes synchronously whenever a user is provisioned or auto-registered.</span>
              <button
                type="button"
                onClick={() => setShowAllProvisionedFilesModal(false)}
                className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-white font-bold text-xs transition-colors"
              >
                Close Archive
              </button>
            </div>
          </div>
        </div>
      )}

      {/* DELETE CONFIRM MODAL */}
      {deletingEmployee && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-rose-500/30 rounded-3xl w-full max-w-md p-6 shadow-2xl text-center">
            <div className="w-12 h-12 rounded-2xl bg-rose-500/10 border border-rose-500/20 text-rose-400 flex items-center justify-center mx-auto mb-3">
              <UserX className="w-6 h-6" />
            </div>
            <h3 className="text-lg font-black text-white">Delete Employee Account?</h3>
            <p className="text-xs text-slate-400 mt-2 leading-relaxed">
              Are you sure you want to remove <span className="text-white font-bold">{deletingEmployee.name}</span> ({deletingEmployee.email}) from <span className="text-white font-bold">{deletingEmployee.branchName}</span>? This will revoke their branch portal access.
            </p>

            <div className="flex items-center justify-center space-x-3 mt-6">
              <button
                onClick={() => setDeletingEmployee(null)}
                className="px-4 py-2.5 rounded-xl border border-slate-700 text-slate-300 font-bold text-xs hover:bg-slate-800 transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={handleConfirmDelete}
                disabled={isSubmitting}
                className="px-5 py-2.5 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs shadow-lg shadow-rose-600/20 transition-all"
              >
                {isSubmitting ? "Removing..." : "Yes, Delete Account"}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* TEMPORARY TRAINEE ADMIN CLEARANCE MODAL */}
      {tempClearanceEmployee && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-violet-500/40 rounded-3xl w-full max-w-lg p-6 shadow-2xl relative animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between pb-4 border-b border-slate-800">
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 rounded-xl bg-violet-500/15 border border-violet-500/30 text-violet-300 flex items-center justify-center">
                  <Clock className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base font-black text-white">Temporary Trainee Admin Clearance</h3>
                  <p className="text-xs text-slate-400">
                    Time-limited Admin DB elevation for <span className="text-white font-bold">{tempClearanceEmployee.name}</span> ({tempClearanceEmployee.role})
                  </p>
                </div>
              </div>
              <button
                onClick={() => setTempClearanceEmployee(null)}
                className="text-slate-400 hover:text-white p-1 rounded-lg text-lg font-bold"
              >
                ✕
              </button>
            </div>

            {tempClearanceError && (
              <div className="mt-4 p-3 bg-rose-500/10 border border-rose-500/20 rounded-xl text-rose-300 text-xs font-semibold flex items-center space-x-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{tempClearanceError}</span>
              </div>
            )}

            {/* Current Active Clearance Banner */}
            {hasActiveTemporaryClearance(tempClearanceEmployee.temporaryAdminClearance) && (
              <div className="mt-4 p-4 rounded-2xl bg-violet-950/50 border border-violet-500/40 space-y-2.5 text-xs">
                <div className="flex items-center justify-between">
                  <span className="inline-flex items-center space-x-1.5 font-extrabold text-violet-200">
                    <ShieldCheck className="w-4 h-4 text-violet-400" />
                    <span>Temporary Clearance Currently Active</span>
                  </span>
                  <span className="font-mono text-[10px] px-2 py-0.5 rounded bg-violet-500/20 text-violet-200 border border-violet-400/30">
                    Trainee Admin
                  </span>
                </div>
                <div className="text-slate-300 space-y-1 text-[11px]">
                  <div>Expires: <strong className="text-white font-mono">{new Date(tempClearanceEmployee.temporaryAdminClearance!.expiresAt).toLocaleString()}</strong></div>
                  <div>Granted By: <strong className="text-slate-200">{tempClearanceEmployee.temporaryAdminClearance!.grantedBy}</strong></div>
                  {tempClearanceEmployee.temporaryAdminClearance!.reason && (
                    <div>Reason: <span className="text-slate-300">{tempClearanceEmployee.temporaryAdminClearance!.reason}</span></div>
                  )}
                </div>
                <button
                  type="button"
                  disabled={isSubmitting}
                  onClick={() => handleRevokeTempClearance(tempClearanceEmployee)}
                  className="w-full py-2 px-3 rounded-xl bg-rose-600/20 hover:bg-rose-600/30 text-rose-300 border border-rose-500/40 font-bold text-xs transition-colors"
                >
                  {isSubmitting ? "Revoking..." : "Revoke Temporary Clearance Now"}
                </button>
              </div>
            )}

            <form onSubmit={handleGrantTempClearance} className="mt-5 space-y-4 text-xs">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <label className="font-bold text-slate-300">Select Clearance Duration</label>
                  <button
                    type="button"
                    onClick={() => setTempUseCustomExpiry((prev) => !prev)}
                    className="text-[11px] font-bold text-violet-400 hover:text-violet-300"
                  >
                    {tempUseCustomExpiry ? "Use Quick Presets" : "Use Custom Date & Time"}
                  </button>
                </div>

                {!tempUseCustomExpiry ? (
                  <div className="grid grid-cols-3 sm:grid-cols-5 gap-2">
                    {[
                      { label: "2 Hours", hours: 2 },
                      { label: "8 Hours", hours: 8 },
                      { label: "24 Hours", hours: 24 },
                      { label: "3 Days", hours: 72 },
                      { label: "7 Days", hours: 168 },
                    ].map((opt) => (
                      <button
                        key={opt.hours}
                        type="button"
                        onClick={() => setTempDurationHours(opt.hours)}
                        className={`py-2 px-2 rounded-xl font-bold border transition-all ${
                          tempDurationHours === opt.hours
                            ? "bg-violet-600 border-violet-400 text-white shadow-md shadow-violet-600/20"
                            : "bg-slate-950 border-slate-800 text-slate-300 hover:border-slate-700"
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  <input
                    type="datetime-local"
                    required
                    value={tempCustomExpiresAt}
                    onChange={(e) => setTempCustomExpiresAt(e.target.value)}
                    className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white focus:outline-none focus:border-violet-500"
                  />
                )}
              </div>

              <div>
                <label className="block text-slate-300 font-bold mb-1.5">
                  Training / Authorization Note
                </label>
                <input
                  type="text"
                  value={tempClearanceReason}
                  onChange={(e) => setTempClearanceReason(e.target.value)}
                  placeholder="e.g. Trainee Admin Onboarding & Supervised Operations"
                  className="w-full bg-slate-950 border border-slate-800 rounded-xl px-3.5 py-2.5 text-white placeholder-slate-600 focus:outline-none focus:border-violet-500"
                />
              </div>

              <div className="p-3 bg-slate-950 rounded-xl border border-slate-800/80 text-[11px] text-slate-400 leading-relaxed">
                Trainee accounts receive temporary access to the Admin DB sub-strain and all-branch requisition tracking until expiration. Access automatically reverts to standard branch-only permissions once expired or revoked.
              </div>

              <div className="flex items-center justify-end space-x-3 pt-4 border-t border-slate-800">
                <button
                  type="button"
                  onClick={() => setTempClearanceEmployee(null)}
                  className="px-4 py-2.5 rounded-xl border border-slate-700 text-slate-300 font-bold hover:bg-slate-800 transition-colors"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white font-extrabold shadow-lg shadow-violet-600/20 transition-all flex items-center space-x-2"
                >
                  <ShieldCheck className="w-4 h-4" />
                  <span>
                    {isSubmitting
                      ? "Saving..."
                      : hasActiveTemporaryClearance(tempClearanceEmployee.temporaryAdminClearance)
                      ? "Extend / Update Clearance"
                      : "Activate Temporary Clearance"}
                  </span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* TOAST NOTIFICATION */}
      {feedbackToast && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-950 text-white px-4 py-3 rounded-2xl shadow-2xl border border-slate-800 flex items-center space-x-3 animate-in fade-in slide-in-from-bottom-5">
          <div className={`w-8 h-8 rounded-xl flex items-center justify-center ${feedbackToast.type === 'success' ? 'bg-emerald-500/20 text-emerald-400' : 'bg-rose-500/20 text-rose-400'}`}>
            <CheckCircle2 className="w-5 h-5" />
          </div>
          <div className="text-xs font-semibold text-slate-200">
            {feedbackToast.message}
          </div>
        </div>
      )}
    </div>
  );
};
