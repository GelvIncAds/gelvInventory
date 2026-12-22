import React, { useEffect, useMemo, useState } from "react";
import {
  Printer,
  Clock,
  Cog,
  CheckCircle2,
  Plus,
  Search,
  RefreshCw,
  Building2,
  ExternalLink,
  AlertCircle,
  ChevronDown,
  ChevronUp,
  Lock,
  Send,
  X,
  FileText,
  ArrowRight,
  LogIn,
  FileSpreadsheet,
  Link2,
  Unlink,
  Settings2,
} from "lucide-react";
import {
  AdItem,
  GoogleUser,
  PrintQueuePriority,
  PrintQueueRequest,
  PrintQueueSheetConfig,
  PrintQueueStatus,
} from "../types";
import { OFFICIAL_BRANCHES } from "../data/branches";
import { useAuth } from "../context/AuthContext";
import {
  createPrintQueueRequestWithFallback,
  fetchAllPrintQueueHistoryForSheet,
  fetchPrintQueueWithFallback,
  getPrintQueueActor,
  PRINT_QUEUE_UI_MAX_AGE_DAYS,
  subscribeToPrintQueueLive,
  updatePrintQueueStatusWithFallback,
} from "../utils/printQueueStore";
import {
  createPrintQueueHistorySheet,
  disconnectPrintQueueSheetConfig,
  fetchPrintQueueSheetConfig,
  getSpreadsheetMetadata,
  parseSpreadsheetId,
  savePrintQueueSheetConfig,
  SheetsAuthError,
  syncAllPrintQueueHistoryToSheet,
  upsertPrintQueueRowInSheet,
} from "../utils/googleSheetsService";

interface PrintQueueViewProps {
  items: AdItem[];
  user: GoogleUser | null;
}

const STATUS_ORDER: PrintQueueStatus[] = [
  "Pending Completion",
  "Processing",
  "Printed",
  "Completed",
];

const MACHINE_REASONS = [
  "Exceeds branch unit print width",
  "Heavy-duty UV / Solvent curing required",
  "High volume batch beyond unit capacity",
  "Specialized substrate (Panaflex / Mesh / Reflective)",
  "Branch printer under maintenance",
  "Color-calibrated large-format output required",
  "Other",
];

const UNIT_OPTIONS = ["pcs", "rolls", "sheets", "panels", "sets", "sq.ft"];

function getStatusMeta(status: PrintQueueStatus): {
  label: string;
  textClass: string;
  bgClass: string;
  borderClass: string;
  dotClass: string;
} {
  switch (status) {
    case "Pending Completion":
      return {
        label: "Pending Completion",
        textClass: "text-amber-400",
        bgClass: "bg-amber-500/10",
        borderClass: "border-amber-500/40",
        dotClass: "bg-amber-400",
      };
    case "Processing":
      return {
        label: "Processing",
        textClass: "text-sky-400",
        bgClass: "bg-sky-500/10",
        borderClass: "border-sky-500/40",
        dotClass: "bg-sky-400",
      };
    case "Printed":
      return {
        label: "Printed",
        textClass: "text-cyan-300",
        bgClass: "bg-cyan-500/10",
        borderClass: "border-cyan-500/40",
        dotClass: "bg-cyan-300",
      };
    case "Completed":
      return {
        label: "Completed",
        textClass: "text-emerald-400",
        bgClass: "bg-emerald-500/10",
        borderClass: "border-emerald-500/40",
        dotClass: "bg-emerald-400",
      };
  }
}

function getPriorityClass(priority: PrintQueuePriority): string {
  switch (priority) {
    case "Rush":
      return "text-rose-400 border-rose-500/40 bg-rose-500/10";
    case "Urgent":
      return "text-amber-400 border-amber-500/40 bg-amber-500/10";
    default:
      return "text-slate-300 border-slate-700 bg-slate-800/80";
  }
}

function formatDateTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const PrintQueueView: React.FC<PrintQueueViewProps> = ({ items, user }) => {
  const {
    isAdmin,
    openSignInModal,
    hasSheetsAccess,
    getSheetsAccessToken,
    connectGoogleSheets,
    clearSheetsToken,
  } = useAuth();
  const actor = useMemo(() => getPrintQueueActor(user, isAdmin), [user, isAdmin]);
  const canRequestPrint = actor.isSignedIn && !actor.isGelvEmployee;

  const [viewMode, setViewMode] = useState<"queue" | "new">("queue");
  const [jobs, setJobs] = useState<PrintQueueRequest[]>([]);
  const [isLoading, setIsLoading] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<PrintQueueStatus | "All">("All");
  const [branchFilter, setBranchFilter] = useState<string>("All");
  const [expandedJobId, setExpandedJobId] = useState<string | null>(null);

  // Toast feedback
  const [feedback, setFeedback] = useState<{ text: string; type: "success" | "error" } | null>(null);
  const showFeedback = (text: string, type: "success" | "error" = "success") => {
    setFeedback({ text, type });
    setTimeout(() => setFeedback(null), 4500);
  };

  // New Print Request Form State
  const defaultDue = useMemo(
    () => new Date(Date.now() + 2 * 86400000).toISOString().split("T")[0],
    []
  );
  const [jobTitle, setJobTitle] = useState("");
  const [materialChoice, setMaterialChoice] = useState("");
  const [customMaterial, setCustomMaterial] = useState("");
  const [dimensions, setDimensions] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unit, setUnit] = useState("pcs");
  const [machineReason, setMachineReason] = useState(MACHINE_REASONS[0]);
  const [customReason, setCustomReason] = useState("");
  const [priority, setPriority] = useState<PrintQueuePriority>("Normal");
  const [dueDate, setDueDate] = useState(defaultDue);
  const [fileLink, setFileLink] = useState("");
  const [notes, setNotes] = useState("");
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Status Transition Modal State
  const [pendingTransition, setPendingTransition] = useState<{
    job: PrintQueueRequest;
    nextStatus: PrintQueueStatus;
  } | null>(null);
  const [transitionNote, setTransitionNote] = useState("");
  const [isUpdatingStatus, setIsUpdatingStatus] = useState(false);

  // Google Sheets History Archive State (strictly GELV INC employees only)
  const [sheetConfig, setSheetConfig] = useState<PrintQueueSheetConfig | null>(null);
  const [showSheetModal, setShowSheetModal] = useState(false);
  const [sheetUrlInput, setSheetUrlInput] = useState("");
  const [newSheetTitle, setNewSheetTitle] = useState("GELV INC - Print Queue History");
  const [isSheetBusy, setIsSheetBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [sheetNotice, setSheetNotice] = useState<string | null>(null);
  const [sheetAuthNeeded, setSheetAuthNeeded] = useState(false);
  const [pendingSheetAction, setPendingSheetAction] = useState<
    | { type: "sync"; totalCount: number; allJobs: PrintQueueRequest[] }
    | { type: "disconnect" }
    | null
  >(null);

  // Reset to queue view if user switches to GELV INC (cannot submit)
  useEffect(() => {
    if (!canRequestPrint && viewMode === "new") {
      setViewMode("queue");
    }
  }, [canRequestPrint, viewMode]);

  // Load Google Sheet link metadata strictly for GELV INC employees
  useEffect(() => {
    if (!actor.isSignedIn || !actor.isGelvEmployee) {
      setSheetConfig(null);
      setShowSheetModal(false);
      setPendingSheetAction(null);
      return;
    }
    let cancelled = false;
    fetchPrintQueueSheetConfig(user, isAdmin)
      .then((cfg) => {
        if (!cancelled) setSheetConfig(cfg);
      })
      .catch(() => {
        if (!cancelled) setSheetConfig(null);
      });
    return () => {
      cancelled = true;
    };
  }, [actor.isSignedIn, actor.isGelvEmployee, user?.email, isAdmin]);

  const materialOptions = useMemo(() => {
    const titles = Array.from(
      new Set(
        items
          .map((i) => (i.title ? i.title.trim() : ""))
          .filter(Boolean)
      )
    );
    const categories = [
      "Tarpaulin (13oz / Heavy Duty)",
      "Panaflex Backlit",
      "Vinyl Sticker",
      "Photopaper",
      "Mesh Tarpaulin",
      "Reflective Sticker",
    ];
    return Array.from(new Set([...titles, ...categories]));
  }, [items]);

  const loadJobs = async (showSpinner = false) => {
    if (!actor.isSignedIn) {
      setJobs([]);
      return;
    }
    if (showSpinner) setIsLoading(true);
    try {
      const data = await fetchPrintQueueWithFallback(user, isAdmin);
      setJobs(data);
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadJobs(true);
    const unsubscribe = subscribeToPrintQueueLive({
      user,
      isAdmin,
      onUpdate: (liveJobs) => setJobs(liveJobs),
    });
    return () => unsubscribe();
  }, [user?.email, user?.branchCode, user?.branchName, isAdmin]);

  const statusCounts = useMemo(() => {
    const counts: Record<PrintQueueStatus, number> = {
      "Pending Completion": 0,
      Processing: 0,
      Printed: 0,
      Completed: 0,
    };
    for (const job of jobs) {
      if (job.status in counts) counts[job.status]++;
    }
    return counts;
  }, [jobs]);

  const nonGelvBranches = useMemo(
    () => OFFICIAL_BRANCHES.filter((b) => b.code !== "GELV-01"),
    []
  );

  const filteredJobs = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return jobs.filter((job) => {
      if (statusFilter !== "All" && job.status !== statusFilter) return false;
      if (actor.isGelvEmployee && branchFilter !== "All" && job.branchCode !== branchFilter) {
        return false;
      }
      if (!q) return true;
      return (
        job.id.toLowerCase().includes(q) ||
        job.jobTitle.toLowerCase().includes(q) ||
        job.materialType.toLowerCase().includes(q) ||
        job.dimensions.toLowerCase().includes(q) ||
        job.branchName.toLowerCase().includes(q) ||
        job.branchCode.toLowerCase().includes(q) ||
        job.requesterName.toLowerCase().includes(q) ||
        job.machineReason.toLowerCase().includes(q)
      );
    });
  }, [jobs, searchQuery, statusFilter, branchFilter, actor.isGelvEmployee]);

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canRequestPrint) {
      showFeedback("Only non-GELV INC branches can submit print queue requests.", "error");
      return;
    }
    const resolvedMaterial =
      materialChoice === "__custom__" ? customMaterial.trim() : materialChoice.trim();
    const resolvedReason =
      machineReason === "Other" ? customReason.trim() || "Exceeds branch unit print capacity" : machineReason;

    if (!jobTitle.trim() || !resolvedMaterial || !dimensions.trim()) {
      showFeedback("Please fill in Job Title, Material Type, and Dimensions.", "error");
      return;
    }

    setIsSubmitting(true);
    try {
      const created = await createPrintQueueRequestWithFallback(
        {
          jobTitle: jobTitle.trim(),
          materialType: resolvedMaterial,
          dimensions: dimensions.trim(),
          quantity: Math.max(1, Math.floor(Number(quantity) || 1)),
          unit,
          machineReason: resolvedReason,
          priority,
          dueDate,
          fileLink: fileLink.trim() || undefined,
          notes: notes.trim() || undefined,
        },
        user,
        isAdmin
      );

      setJobTitle("");
      setMaterialChoice("");
      setCustomMaterial("");
      setDimensions("");
      setQuantity("1");
      setUnit("pcs");
      setMachineReason(MACHINE_REASONS[0]);
      setCustomReason("");
      setPriority("Normal");
      setDueDate(defaultDue);
      setFileLink("");
      setNotes("");
      setViewMode("queue");
      setStatusFilter("All");
      setExpandedJobId(created.id);
      showFeedback(`Print request ${created.id} submitted as Pending Completion.`);
    } catch (err: any) {
      showFeedback(err?.message || "Failed to submit print request.", "error");
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmTransition = async () => {
    if (!pendingTransition) return;
    setIsUpdatingStatus(true);
    try {
      const updated = await updatePrintQueueStatusWithFallback(
        pendingTransition.job.id,
        pendingTransition.nextStatus,
        transitionNote.trim() || undefined,
        user,
        isAdmin
      );
      setPendingTransition(null);
      setTransitionNote("");
      showFeedback(`Job ${updated.id} updated to ${updated.status}.`);

      // Best-effort auto-upsert into the connected Google Sheet when GELV INC operator has an active Sheets token
      if (actor.isGelvEmployee && sheetConfig) {
        const token = getSheetsAccessToken();
        if (token) {
          upsertPrintQueueRowInSheet(token, sheetConfig, updated)
            .then(() => {
              const updatedCfg: PrintQueueSheetConfig = {
                ...sheetConfig,
                lastSyncedAt: new Date().toISOString(),
              };
              setSheetConfig(updatedCfg);
              void savePrintQueueSheetConfig(updatedCfg, user, isAdmin);
            })
            .catch((err) => {
              if (err instanceof SheetsAuthError) {
                clearSheetsToken();
                setSheetAuthNeeded(true);
              }
              console.warn("Google Sheet row auto-sync skipped:", err);
            });
        }
      }
    } catch (err: any) {
      showFeedback(err?.message || "Failed to update print job status.", "error");
    } finally {
      setIsUpdatingStatus(false);
    }
  };

  // GELV-INC-only Google Sheets handlers
  const openSheetModal = () => {
    if (!actor.isGelvEmployee) return;
    setSheetError(null);
    setSheetNotice(null);
    setPendingSheetAction(null);
    setSheetAuthNeeded(!getSheetsAccessToken());
    setShowSheetModal(true);
  };

  const handleAuthorizeGoogleSheets = async () => {
    if (!actor.isGelvEmployee) return;
    setIsSheetBusy(true);
    setSheetError(null);
    setSheetNotice(null);
    try {
      await connectGoogleSheets(user?.email);
      setSheetAuthNeeded(false);
      setSheetNotice("Google Sheets access connected for this session.");
    } catch (err: any) {
      setSheetError(err?.message || "Google sign-in was cancelled or blocked. Please allow pop-ups and try again.");
    } finally {
      setIsSheetBusy(false);
    }
  };

  const handleCreateNewSheet = async () => {
    if (!actor.isGelvEmployee) return;
    setSheetError(null);
    setSheetNotice(null);
    const token = getSheetsAccessToken();
    if (!token) {
      setSheetAuthNeeded(true);
      setSheetError("Please connect your Google account first to create a Google Sheet.");
      return;
    }

    setIsSheetBusy(true);
    try {
      const created = await createPrintQueueHistorySheet(
        token,
        newSheetTitle.trim() || "GELV INC - Print Queue History"
      );
      const allJobs = await fetchAllPrintQueueHistoryForSheet(user, isAdmin);
      const cfg: PrintQueueSheetConfig = {
        spreadsheetId: created.spreadsheetId,
        spreadsheetUrl: created.spreadsheetUrl,
        title: created.title,
        sheetTitle: created.sheetTitle,
        connectedByEmail: actor.email,
        connectedByName: actor.name,
        connectedAt: new Date().toISOString(),
      };
      if (allJobs.length > 0) {
        const syncRes = await syncAllPrintQueueHistoryToSheet(token, cfg, allJobs);
        cfg.lastSyncedAt = syncRes.lastSyncedAt;
        cfg.lastSyncedCount = syncRes.syncedCount;
        cfg.sheetTitle = syncRes.sheetTitle;
      }
      await savePrintQueueSheetConfig(cfg, user, isAdmin);
      setSheetConfig(cfg);
      setSheetNotice(
        `Created "${cfg.title}" and archived ${allJobs.length} total print request(s).`
      );
      showFeedback(`Google Sheet connected and synced (${allJobs.length} total requests).`);
    } catch (err: any) {
      if (err instanceof SheetsAuthError) {
        clearSheetsToken();
        setSheetAuthNeeded(true);
      }
      setSheetError(err?.message || "Failed to create Google Sheet.");
    } finally {
      setIsSheetBusy(false);
    }
  };

  const handleLinkExistingSheet = async () => {
    if (!actor.isGelvEmployee) return;
    setSheetError(null);
    setSheetNotice(null);
    const parsedId = parseSpreadsheetId(sheetUrlInput);
    if (!parsedId) {
      setSheetError("Please paste a valid Google Sheets URL or Spreadsheet ID.");
      return;
    }
    const token = getSheetsAccessToken();
    if (!token) {
      setSheetAuthNeeded(true);
      setSheetError("Please connect your Google account first to link this spreadsheet.");
      return;
    }

    setIsSheetBusy(true);
    try {
      const meta = await getSpreadsheetMetadata(token, parsedId);
      const cfg: PrintQueueSheetConfig = {
        spreadsheetId: meta.spreadsheetId,
        spreadsheetUrl: meta.spreadsheetUrl,
        title: meta.title,
        sheetTitle: meta.sheetTitle,
        connectedByEmail: actor.email,
        connectedByName: actor.name,
        connectedAt: new Date().toISOString(),
      };
      await savePrintQueueSheetConfig(cfg, user, isAdmin);
      setSheetConfig(cfg);
      setSheetUrlInput("");
      setSheetNotice(`Linked "${cfg.title}" (${cfg.sheetTitle}). Click "Sync Full History" to write all requests.`);
    } catch (err: any) {
      if (err instanceof SheetsAuthError) {
        clearSheetsToken();
        setSheetAuthNeeded(true);
      }
      setSheetError(err?.message || "Could not access that Google Sheet.");
    } finally {
      setIsSheetBusy(false);
    }
  };

  // Step 1 of mandatory confirmation before overwriting Google Sheet contents
  const handlePrepareSyncConfirmation = async () => {
    if (!actor.isGelvEmployee || !sheetConfig) return;
    setSheetError(null);
    setSheetNotice(null);
    if (!getSheetsAccessToken()) {
      setSheetAuthNeeded(true);
      setSheetError("Please connect your Google account first to sync the spreadsheet.");
      return;
    }
    setIsSheetBusy(true);
    try {
      const allJobs = await fetchAllPrintQueueHistoryForSheet(user, isAdmin);
      setPendingSheetAction({
        type: "sync",
        totalCount: allJobs.length,
        allJobs,
      });
    } catch (err: any) {
      setSheetError(err?.message || "Failed to load complete print queue history.");
    } finally {
      setIsSheetBusy(false);
    }
  };

  // Step 2 after explicit user confirmation
  const handleConfirmSheetAction = async () => {
    if (!pendingSheetAction || !actor.isGelvEmployee) return;
    setSheetError(null);
    setSheetNotice(null);

    if (pendingSheetAction.type === "disconnect") {
      setIsSheetBusy(true);
      try {
        await disconnectPrintQueueSheetConfig(user, isAdmin);
        setSheetConfig(null);
        setPendingSheetAction(null);
        setSheetNotice("Disconnected Google Sheet link. The spreadsheet itself was not deleted.");
      } catch (err: any) {
        setSheetError(err?.message || "Failed to disconnect Google Sheet.");
      } finally {
        setIsSheetBusy(false);
      }
      return;
    }

    if (pendingSheetAction.type === "sync" && sheetConfig) {
      const token = getSheetsAccessToken();
      if (!token) {
        setSheetAuthNeeded(true);
        setPendingSheetAction(null);
        setSheetError("Google Sheets authorization expired. Please reconnect and try again.");
        return;
      }
      setIsSheetBusy(true);
      try {
        const res = await syncAllPrintQueueHistoryToSheet(
          token,
          sheetConfig,
          pendingSheetAction.allJobs
        );
        const updatedCfg: PrintQueueSheetConfig = {
          ...sheetConfig,
          sheetTitle: res.sheetTitle,
          lastSyncedAt: res.lastSyncedAt,
          lastSyncedCount: res.syncedCount,
        };
        await savePrintQueueSheetConfig(updatedCfg, user, isAdmin);
        setSheetConfig(updatedCfg);
        setPendingSheetAction(null);
        setSheetNotice(
          `Synced ${res.syncedCount} historical print request(s) to "${updatedCfg.title}".`
        );
        showFeedback(`Google Sheet updated with all ${res.syncedCount} historical requests.`);
      } catch (err: any) {
        if (err instanceof SheetsAuthError) {
          clearSheetsToken();
          setSheetAuthNeeded(true);
        }
        setPendingSheetAction(null);
        setSheetError(err?.message || "Failed to sync history to Google Sheet.");
      } finally {
        setIsSheetBusy(false);
      }
    }
  };

  const canMarkCompleted = (job: PrintQueueRequest): boolean => {
    if (!actor.isSignedIn || actor.isGelvEmployee || job.status !== "Printed") return false;
    const codeMatch =
      Boolean(actor.branchCode) &&
      job.branchCode.toLowerCase() === actor.branchCode.toLowerCase();
    const nameMatch =
      Boolean(actor.branchName) &&
      job.branchName.toLowerCase() === actor.branchName.toLowerCase();
    return codeMatch || nameMatch;
  };

  if (!actor.isSignedIn) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-sm p-8 text-center space-y-4">
        <div className="w-11 h-11 rounded-sm bg-slate-950 border border-slate-700 flex items-center justify-center mx-auto text-sky-400">
          <Printer className="w-5 h-5" />
        </div>
        <div className="space-y-1 max-w-md mx-auto">
          <h2 className="text-base font-bold uppercase tracking-[0.04em] text-white">
            Branch Print Queue
          </h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Sign in with your branch employee account to submit heavy print jobs to GELV INC HQ or manage incoming production jobs.
          </p>
        </div>
        <button
          type="button"
          onClick={openSignInModal}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold uppercase tracking-wider border border-sky-500/70 transition-colors cursor-pointer"
        >
          <LogIn className="w-3.5 h-3.5" />
          <span>Sign In to Access Queue</span>
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* Feedback Banner */}
      {feedback && (
        <div
          className={`px-3.5 py-2.5 rounded-sm border text-xs flex items-center justify-between gap-3 ${
            feedback.type === "error"
              ? "bg-rose-500/10 border-rose-500/40 text-rose-300"
              : "bg-emerald-500/10 border-emerald-500/40 text-emerald-300"
          }`}
        >
          <div className="flex items-center gap-2">
            {feedback.type === "error" ? (
              <AlertCircle className="w-4 h-4 shrink-0" />
            ) : (
              <CheckCircle2 className="w-4 h-4 shrink-0" />
            )}
            <span>{feedback.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            className="text-current opacity-70 hover:opacity-100 cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Header Panel */}
      <div className="bg-slate-900 border border-slate-800 rounded-sm p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold uppercase tracking-[0.07em]">
              <span className="inline-flex items-center gap-1.5 text-sky-400">
                <Printer className="w-3.5 h-3.5" />
                <span>Heavy-Unit Production Queue</span>
              </span>
              <span className="text-slate-700">&middot;</span>
              <span
                className={`font-mono ${
                  actor.isGelvEmployee ? "text-amber-400" : "text-emerald-400"
                }`}
              >
                {actor.branchCode || "BR"} &middot; {actor.branchName || "Branch"}
                {actor.isGelvEmployee ? " (Main HQ)" : ""}
              </span>
            </div>
            <h1 className="text-base sm:text-lg font-bold uppercase tracking-[0.03em] text-white">
              Print Queue System
            </h1>
            <p className="text-xs text-slate-400 max-w-2xl">
              {actor.isGelvEmployee
                ? "Process heavy print requests submitted by partner branches. GELV INC employees move jobs from Pending Completion to Processing and Printed. Delivery completion is confirmed exclusively by the requesting branch."
                : "Submit oversized or heavy-duty print jobs that exceed your branch unit capacity to GELV INC main branch. Confirm Completed once the printed job is delivered."}
            </p>
            <div className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
              <Clock className="w-3 h-3 text-sky-400" />
              <span>
                UI displays requests from the last <strong className="text-slate-200 font-mono">{PRINT_QUEUE_UI_MAX_AGE_DAYS} days</strong>
                {actor.isGelvEmployee ? " · Full history archived in Google Sheets" : ""}
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {/* Google Sheet button — STRICTLY visible only to GELV INC employees */}
            {actor.isGelvEmployee && (
              <div className="inline-flex items-center">
                {sheetConfig ? (
                  <>
                    <a
                      href={sheetConfig.spreadsheetUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-3 rounded-l-sm bg-emerald-600/20 hover:bg-emerald-600/30 border border-emerald-500/50 text-emerald-300 text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors whitespace-nowrap"
                      title={`Open ${sheetConfig.title}`}
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      <span>View Google Sheet</span>
                      <ExternalLink className="w-3 h-3 opacity-80" />
                    </a>
                    <button
                      type="button"
                      onClick={openSheetModal}
                      className="h-8 px-2 rounded-r-sm bg-slate-950 hover:bg-slate-800 border border-l-0 border-emerald-500/50 text-emerald-300 hover:text-white inline-flex items-center justify-center transition-colors cursor-pointer"
                      title="Manage & sync Google Sheet history"
                    >
                      <Settings2 className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={openSheetModal}
                    className="h-8 px-3 rounded-sm bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/45 text-emerald-300 text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>View Google Sheet</span>
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              onClick={() => setViewMode("queue")}
              className={`h-8 px-3 rounded-sm text-[11px] font-semibold uppercase tracking-wider border transition-colors cursor-pointer ${
                viewMode === "queue"
                  ? "bg-slate-800 text-sky-300 border-sky-500/60"
                  : "bg-slate-950 text-slate-400 border-slate-800 hover:text-white"
              }`}
            >
              Queue ({jobs.length})
            </button>

            {canRequestPrint && (
              <button
                type="button"
                onClick={() => setViewMode("new")}
                className={`h-8 px-3 rounded-sm text-[11px] font-semibold uppercase tracking-wider border inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
                  viewMode === "new"
                    ? "bg-sky-600 text-white border-sky-500"
                    : "bg-sky-600/90 hover:bg-sky-500 text-white border-sky-500/70"
                }`}
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Request Print</span>
              </button>
            )}
          </div>
        </div>

        {/* Branch Role Restriction Strip */}
        {actor.isGelvEmployee ? (
          <div className="flex items-center gap-2 px-3 py-2 rounded-sm bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-300">
            <Lock className="w-3.5 h-3.5 shrink-0" />
            <span>
              Main branch restriction: GELV INC fulfills incoming jobs and cannot submit print requests or mark jobs as{" "}
              <strong className="text-white">Completed</strong>.
            </span>
          </div>
        ) : (
          <div className="flex items-center gap-2 px-3 py-2 rounded-sm bg-slate-950 border border-slate-700/80 text-[11px] text-slate-300">
            <Lock className="w-3.5 h-3.5 shrink-0 text-amber-400" />
            <span>
              Branch restriction: You cannot change a request status until GELV INC updates it to{" "}
              <strong className="text-cyan-300">Printed</strong>.
            </span>
          </div>
        )}

        {/* Status Pipeline KPI Strip */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 pt-3 border-t border-slate-800">
          {STATUS_ORDER.map((status) => {
            const meta = getStatusMeta(status);
            const active = statusFilter === status && viewMode === "queue";
            return (
              <button
                key={status}
                type="button"
                onClick={() => {
                  setViewMode("queue");
                  setStatusFilter((prev) => (prev === status ? "All" : status));
                }}
                className={`text-left p-3 rounded-sm border transition-colors cursor-pointer ${
                  active
                    ? `${meta.bgClass} ${meta.borderClass}`
                    : "bg-slate-950 border-slate-800 hover:border-slate-700"
                }`}
              >
                <div className={`text-[10px] font-semibold uppercase tracking-[0.06em] flex items-center gap-1.5 ${meta.textClass}`}>
                  <span className={`w-1.5 h-1.5 rounded-full ${meta.dotClass}`} />
                  <span>{status}</span>
                </div>
                <div className="text-lg font-bold font-mono tabular-nums text-white mt-0.5">
                  {statusCounts[status]}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* NEW PRINT REQUEST FORM (Non-GELV Branches ONLY) */}
      {viewMode === "new" && canRequestPrint && (
        <form
          onSubmit={handleSubmitRequest}
          className="bg-slate-900 border border-slate-800 rounded-sm p-5 space-y-4 text-xs"
        >
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <div>
              <h2 className="text-sm font-bold uppercase tracking-[0.05em] text-white">
                Submit Heavy Print Request
              </h2>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Automatically queued to GELV INC Advertising (Main HQ) with status{" "}
                <span className="text-amber-400 font-semibold">Pending Completion</span>.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setViewMode("queue")}
              className="p-1.5 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                Job Title / Client Project *
              </label>
              <input
                type="text"
                required
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="e.g. Mega Mall Atrium Tarpaulin Banner"
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 placeholder-slate-500 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                Material / Substrate *
              </label>
              <select
                required
                value={materialChoice}
                onChange={(e) => setMaterialChoice(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 outline-none cursor-pointer"
              >
                <option value="" className="bg-slate-900">Select material...</option>
                {materialOptions.map((opt) => (
                  <option key={opt} value={opt} className="bg-slate-900">
                    {opt}
                  </option>
                ))}
                <option value="__custom__" className="bg-slate-900">Other (Specify manually)</option>
              </select>
            </div>

            {materialChoice === "__custom__" ? (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                  Specify Material *
                </label>
                <input
                  type="text"
                  required
                  value={customMaterial}
                  onChange={(e) => setCustomMaterial(e.target.value)}
                  placeholder="Enter exact substrate name"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 placeholder-slate-500 outline-none"
                />
              </div>
            ) : (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                  Dimensions / Print Size *
                </label>
                <input
                  type="text"
                  required
                  value={dimensions}
                  onChange={(e) => setDimensions(e.target.value)}
                  placeholder="e.g. 12ft x 24ft"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 placeholder-slate-500 outline-none font-mono"
                />
              </div>
            )}

            {materialChoice === "__custom__" && (
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                  Dimensions / Print Size *
                </label>
                <input
                  type="text"
                  required
                  value={dimensions}
                  onChange={(e) => setDimensions(e.target.value)}
                  placeholder="e.g. 12ft x 24ft"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 placeholder-slate-500 outline-none font-mono"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                  Quantity *
                </label>
                <input
                  type="number"
                  min={1}
                  required
                  value={quantity}
                  onChange={(e) => setQuantity(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 font-mono tabular-nums outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                  Unit
                </label>
                <select
                  value={unit}
                  onChange={(e) => setUnit(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 outline-none cursor-pointer"
                >
                  {UNIT_OPTIONS.map((u) => (
                    <option key={u} value={u} className="bg-slate-900">
                      {u}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                  Priority
                </label>
                <select
                  value={priority}
                  onChange={(e) => setPriority(e.target.value as PrintQueuePriority)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 outline-none cursor-pointer"
                >
                  <option value="Normal" className="bg-slate-900">Normal</option>
                  <option value="Urgent" className="bg-slate-900">Urgent</option>
                  <option value="Rush" className="bg-slate-900">Rush</option>
                </select>
              </div>
              <div>
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                  Target Date
                </label>
                <input
                  type="date"
                  value={dueDate}
                  onChange={(e) => setDueDate(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 font-mono outline-none"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                Reason Unit Cannot Handle Job
              </label>
              <select
                value={machineReason}
                onChange={(e) => setMachineReason(e.target.value)}
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 outline-none cursor-pointer"
              >
                {MACHINE_REASONS.map((r) => (
                  <option key={r} value={r} className="bg-slate-900">
                    {r}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                Artwork / File Link (Optional)
              </label>
              <input
                type="url"
                value={fileLink}
                onChange={(e) => setFileLink(e.target.value)}
                placeholder="https://drive.google.com/..."
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 placeholder-slate-500 outline-none"
              />
            </div>

            {machineReason === "Other" && (
              <div className="md:col-span-2">
                <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                  Specify Reason
                </label>
                <input
                  type="text"
                  value={customReason}
                  onChange={(e) => setCustomReason(e.target.value)}
                  placeholder="Describe why your branch unit cannot run this print"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 placeholder-slate-500 outline-none"
                />
              </div>
            )}

            <div className="md:col-span-2">
              <label className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                Finishing / Production Notes (Optional)
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Eyelets every 2ft, reinforced hems, matte lamination, pickup/delivery instructions..."
                className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 placeholder-slate-500 outline-none"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
            <span className="text-[11px] text-slate-400">
              Requesting as <strong className="text-slate-200">{actor.name}</strong> ({actor.branchCode} &middot; {actor.branchName})
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setViewMode("queue")}
                className="px-3.5 py-2 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold uppercase tracking-wider text-[11px] cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-sm bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold uppercase tracking-wider text-[11px] border border-sky-500/70 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                <span>{isSubmitting ? "Submitting..." : "Submit to Print Queue"}</span>
              </button>
            </div>
          </div>
        </form>
      )}

      {/* QUEUE LIST VIEW */}
      {viewMode === "queue" && (
        <div className="space-y-3">
          {/* Filters Toolbar */}
          <div className="bg-slate-900 border border-slate-800 rounded-sm p-3 flex flex-col md:flex-row gap-2.5 items-stretch md:items-center justify-between">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 text-sky-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by job ID, title, material, branch, or requester..."
                className="w-full pl-8 pr-3 py-1.5 bg-slate-950 border border-slate-800 focus:border-sky-500 rounded-sm text-xs text-slate-100 placeholder-slate-500 outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as PrintQueueStatus | "All")}
                className="px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-sm text-xs text-slate-200 outline-none cursor-pointer"
              >
                <option value="All" className="bg-slate-900">All Statuses</option>
                {STATUS_ORDER.map((s) => (
                  <option key={s} value={s} className="bg-slate-900">
                    {s}
                  </option>
                ))}
              </select>

              {actor.isGelvEmployee && (
                <select
                  value={branchFilter}
                  onChange={(e) => setBranchFilter(e.target.value)}
                  className="px-2.5 py-1.5 bg-slate-950 border border-slate-800 rounded-sm text-xs text-slate-200 outline-none cursor-pointer"
                >
                  <option value="All" className="bg-slate-900">All Branches</option>
                  {nonGelvBranches.map((b) => (
                    <option key={b.code} value={b.code} className="bg-slate-900">
                      {b.code} · {b.name}
                    </option>
                  ))}
                </select>
              )}

              <button
                type="button"
                onClick={() => void loadJobs(true)}
                disabled={isLoading}
                className="p-1.5 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white cursor-pointer"
                title="Refresh Print Queue"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin text-sky-400" : ""}`} />
              </button>
            </div>
          </div>

          {/* Jobs List */}
          {isLoading && jobs.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-sm py-14 text-center space-y-2">
              <RefreshCw className="w-5 h-5 text-sky-400 animate-spin mx-auto" />
              <p className="text-xs uppercase tracking-wider text-slate-400">
                Loading print queue...
              </p>
            </div>
          ) : filteredJobs.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-sm p-10 text-center space-y-2.5">
              <div className="w-10 h-10 bg-slate-950 border border-slate-800 rounded-sm flex items-center justify-center mx-auto text-slate-500">
                <FileText className="w-5 h-5" />
              </div>
              <h3 className="text-sm font-semibold text-slate-100">No print jobs in queue</h3>
              <p className="text-xs text-slate-400 max-w-md mx-auto">
                {canRequestPrint
                  ? "Submit a heavy print job request to send it to GELV INC main branch for production."
                  : "Incoming print requests from partner branches will appear here automatically."}
              </p>
              {canRequestPrint && (
                <button
                  type="button"
                  onClick={() => setViewMode("new")}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold uppercase tracking-wider border border-sky-500/70 cursor-pointer mt-1"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>New Print Request</span>
                </button>
              )}
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredJobs.map((job) => {
                const statusMeta = getStatusMeta(job.status);
                const stageIndex = STATUS_ORDER.indexOf(job.status);
                const isExpanded = expandedJobId === job.id;
                const allowComplete = canMarkCompleted(job);

                return (
                  <div
                    key={job.id}
                    className="bg-slate-900 border border-slate-800 rounded-sm overflow-hidden"
                  >
                    <div className="p-4 space-y-3">
                      {/* Top Row */}
                      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-3">
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2 text-[10px] font-semibold uppercase tracking-wider">
                            <span className="font-mono text-sky-400">{job.id}</span>
                            <span className="text-slate-700">&middot;</span>
                            <span className="inline-flex items-center gap-1 text-slate-300">
                              <Building2 className="w-3 h-3 text-amber-400" />
                              <span>{job.branchCode} &middot; {job.branchName}</span>
                            </span>
                            <span className={`px-1.5 py-0.5 rounded-sm border ${getPriorityClass(job.priority)}`}>
                              {job.priority}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-sm border ${statusMeta.bgClass} ${statusMeta.borderClass} ${statusMeta.textClass}`}
                            >
                              <span className={`w-1.5 h-1.5 rounded-full ${statusMeta.dotClass}`} />
                              <span>{job.status}</span>
                            </span>
                          </div>

                          <h3 className="text-sm font-bold text-white leading-snug">
                            {job.jobTitle}
                          </h3>

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                            <span>
                              Material: <strong className="text-slate-200">{job.materialType}</strong>
                            </span>
                            <span className="text-slate-700">&middot;</span>
                            <span>
                              Size: <strong className="text-slate-200 font-mono">{job.dimensions}</strong>
                            </span>
                            <span className="text-slate-700">&middot;</span>
                            <span>
                              Qty: <strong className="text-slate-200 font-mono tabular-nums">{job.quantity} {job.unit}</strong>
                            </span>
                            <span className="text-slate-700">&middot;</span>
                            <span>
                              Target: <strong className="text-slate-200 font-mono">{job.dueDate}</strong>
                            </span>
                          </div>

                          <p className="text-[11px] text-slate-400">
                            Reason: <span className="text-slate-300">{job.machineReason}</span>
                            {job.assignedOperator && (
                              <>
                                {" "}
                                <span className="text-slate-700">&middot;</span> Operator:{" "}
                                <span className="text-sky-300">{job.assignedOperator}</span>
                              </>
                            )}
                          </p>
                        </div>

                        {/* Status Action Controls */}
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          {job.fileLink && /^https?:\/\//i.test(job.fileLink) && (
                            <a
                              href={job.fileLink}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="h-8 px-2.5 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-700 text-slate-200 text-[11px] font-medium inline-flex items-center gap-1.5 transition-colors"
                            >
                              <ExternalLink className="w-3 h-3 text-sky-400" />
                              <span>Artwork</span>
                            </a>
                          )}

                          {/* GELV INC: Pending Completion -> Processing */}
                          {job.status === "Pending Completion" && actor.isGelvEmployee && (
                            <button
                              type="button"
                              onClick={() => {
                                setTransitionNote("");
                                setPendingTransition({ job, nextStatus: "Processing" });
                              }}
                              className="h-8 px-3 rounded-sm bg-sky-600 hover:bg-sky-500 border border-sky-500/70 text-white text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Cog className="w-3.5 h-3.5" />
                              <span>Start Processing</span>
                            </button>
                          )}

                          {/* GELV INC: Processing -> Printed */}
                          {job.status === "Processing" && actor.isGelvEmployee && (
                            <button
                              type="button"
                              onClick={() => {
                                setTransitionNote("");
                                setPendingTransition({ job, nextStatus: "Printed" });
                              }}
                              className="h-8 px-3 rounded-sm bg-cyan-600 hover:bg-cyan-500 border border-cyan-500/70 text-white text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Printer className="w-3.5 h-3.5" />
                              <span>Mark as Printed</span>
                            </button>
                          )}

                          {/* Non-GELV Requesting Branch: Printed -> Completed */}
                          {job.status === "Printed" && allowComplete && (
                            <button
                              type="button"
                              onClick={() => {
                                setTransitionNote("");
                                setPendingTransition({ job, nextStatus: "Completed" });
                              }}
                              className="h-8 px-3 rounded-sm bg-emerald-600 hover:bg-emerald-500 border border-emerald-500/70 text-white text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Mark Completed</span>
                            </button>
                          )}

                          {/* Status Lock Hints */}
                          {job.status === "Pending Completion" && !actor.isGelvEmployee && (
                            <span className="h-8 px-2.5 rounded-sm bg-slate-950 border border-slate-800 text-[10px] uppercase tracking-wider text-slate-400 inline-flex items-center gap-1.5">
                              <Lock className="w-3 h-3 text-amber-400" />
                              <span>Locked Until Printed</span>
                            </span>
                          )}
                          {job.status === "Processing" && !actor.isGelvEmployee && (
                            <span className="h-8 px-2.5 rounded-sm bg-slate-950 border border-slate-800 text-[10px] uppercase tracking-wider text-sky-400 inline-flex items-center gap-1.5">
                              <Lock className="w-3 h-3 text-sky-400" />
                              <span>Printing &middot; Locked Until Printed</span>
                            </span>
                          )}
                          {job.status === "Printed" && actor.isGelvEmployee && (
                            <span className="h-8 px-2.5 rounded-sm bg-slate-950 border border-slate-800 text-[10px] uppercase tracking-wider text-amber-300 inline-flex items-center gap-1.5">
                              <Lock className="w-3 h-3" />
                              <span>Branch Confirms Delivery</span>
                            </span>
                          )}
                          {job.status === "Completed" && (
                            <span className="h-8 px-2.5 rounded-sm bg-emerald-500/10 border border-emerald-500/30 text-[10px] uppercase tracking-wider text-emerald-400 inline-flex items-center gap-1.5 font-semibold">
                              <CheckCircle2 className="w-3 h-3" />
                              <span>Delivered</span>
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => setExpandedJobId(isExpanded ? null : job.id)}
                            className="h-8 px-2 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white inline-flex items-center gap-1 text-[10px] uppercase tracking-wider cursor-pointer"
                            title="Toggle details & history"
                          >
                            <span>Details</span>
                            {isExpanded ? (
                              <ChevronUp className="w-3.5 h-3.5" />
                            ) : (
                              <ChevronDown className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      </div>

                      {/* 4-Step Progress Bar */}
                      <div className="grid grid-cols-4 gap-1.5 pt-2 border-t border-slate-800/80">
                        {STATUS_ORDER.map((step, idx) => {
                          const reached = idx <= stageIndex;
                          const isCurrent = idx === stageIndex;
                          const stepMeta = getStatusMeta(step);
                          return (
                            <div key={step} className="space-y-1">
                              <div
                                className={`h-1 rounded-sm transition-colors ${
                                  reached
                                    ? isCurrent
                                      ? stepMeta.dotClass
                                      : "bg-slate-500"
                                    : "bg-slate-800"
                                }`}
                              />
                              <div
                                className={`text-[9px] sm:text-[10px] uppercase tracking-wider truncate ${
                                  isCurrent
                                    ? `${stepMeta.textClass} font-semibold`
                                    : reached
                                    ? "text-slate-300"
                                    : "text-slate-600"
                                }`}
                              >
                                {step}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>

                    {/* Expanded Details & Timeline */}
                    {isExpanded && (
                      <div className="px-4 py-3 bg-slate-950/70 border-t border-slate-800 space-y-3 text-xs">
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div className="space-y-1">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                              Request Info
                            </div>
                            <div className="text-slate-300">
                              Requested by <strong className="text-white">{job.requesterName}</strong> ({job.requesterRole})
                            </div>
                            <div className="text-[11px] text-slate-400 font-mono">{job.requesterEmail}</div>
                            <div className="text-[11px] text-slate-500">
                              Submitted {formatDateTime(job.createdAt)}
                            </div>
                          </div>
                          {(job.notes || job.hqNotes) && (
                            <div className="space-y-1">
                              <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                                Notes
                              </div>
                              {job.notes && (
                                <p className="text-[11px] text-slate-300">
                                  <span className="text-slate-500">Branch:</span> {job.notes}
                                </p>
                              )}
                              {job.hqNotes && (
                                <p className="text-[11px] text-sky-300">
                                  <span className="text-slate-500">GELV INC:</span> {job.hqNotes}
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        {Array.isArray(job.statusHistory) && job.statusHistory.length > 0 && (
                          <div className="space-y-1.5 pt-2 border-t border-slate-800">
                            <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                              Status History
                            </div>
                            <div className="space-y-1.5">
                              {job.statusHistory.map((ev, i) => {
                                const evMeta = getStatusMeta(ev.status);
                                return (
                                  <div
                                    key={`${job.id}-ev-${i}`}
                                    className="flex flex-wrap items-baseline justify-between gap-2 text-[11px] bg-slate-900/70 border border-slate-800 rounded-sm px-2.5 py-1.5"
                                  >
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      <span className={`font-semibold uppercase tracking-wider text-[10px] ${evMeta.textClass}`}>
                                        {ev.status}
                                      </span>
                                      <ArrowRight className="w-3 h-3 text-slate-600" />
                                      <span className="text-slate-200">{ev.updatedBy}</span>
                                      <span className="text-slate-500 font-mono text-[10px]">
                                        ({ev.updatedByBranchCode})
                                      </span>
                                      {ev.note && (
                                        <span className="text-slate-400">&mdash; {ev.note}</span>
                                      )}
                                    </div>
                                    <span className="text-[10px] text-slate-500 font-mono tabular-nums">
                                      {formatDateTime(ev.timestamp)}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Status Transition Confirm Modal */}
      {pendingTransition && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-sm shadow-2xl overflow-hidden text-slate-100">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <div className="space-y-0.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-sky-400 font-mono">
                  {pendingTransition.job.id}
                </div>
                <h3 className="text-sm font-bold text-white">
                  Update Status to &ldquo;{pendingTransition.nextStatus}&rdquo;
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setPendingTransition(null)}
                className="p-1 text-slate-400 hover:text-white rounded-sm cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3 text-xs">
              <p className="text-slate-300">
                <strong className="text-white">{pendingTransition.job.jobTitle}</strong> ({pendingTransition.job.branchCode} &middot; {pendingTransition.job.dimensions})
              </p>

              <div className="flex items-center gap-2 text-[11px] bg-slate-950 border border-slate-800 rounded-sm px-3 py-2">
                <span className={getStatusMeta(pendingTransition.job.status).textClass}>
                  {pendingTransition.job.status}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-500" />
                <span className={`font-semibold ${getStatusMeta(pendingTransition.nextStatus).textClass}`}>
                  {pendingTransition.nextStatus}
                </span>
              </div>

              <div>
                <label className="block text-[10px] font-semibold uppercase tracking-wider text-slate-400 mb-1">
                  {pendingTransition.nextStatus === "Completed"
                    ? "Delivery Confirmation Note (Optional)"
                    : "Production Note (Optional)"}
                </label>
                <textarea
                  rows={2}
                  value={transitionNote}
                  onChange={(e) => setTransitionNote(e.target.value)}
                  placeholder={
                    pendingTransition.nextStatus === "Completed"
                      ? "e.g. Received in good condition by branch staff"
                      : pendingTransition.nextStatus === "Printed"
                      ? "e.g. Printed & cured, ready for pickup/delivery"
                      : "e.g. Assigned to UV flatbed printer #2"
                  }
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700/90 focus:border-sky-500 rounded-sm text-slate-100 placeholder-slate-500 outline-none"
                />
              </div>
            </div>

            <div className="px-4 py-3 border-t border-slate-800 bg-slate-950/60 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingTransition(null)}
                className="px-3 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-wider cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isUpdatingStatus}
                onClick={() => void handleConfirmTransition()}
                className={`px-3.5 py-1.5 rounded-sm text-white text-[11px] font-semibold uppercase tracking-wider border disabled:opacity-50 cursor-pointer ${
                  pendingTransition.nextStatus === "Completed"
                    ? "bg-emerald-600 hover:bg-emerald-500 border-emerald-500/70"
                    : pendingTransition.nextStatus === "Printed"
                    ? "bg-cyan-600 hover:bg-cyan-500 border-cyan-500/70"
                    : "bg-sky-600 hover:bg-sky-500 border-sky-500/70"
                }`}
              >
                {isUpdatingStatus ? "Saving..." : `Confirm ${pendingTransition.nextStatus}`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* GELV INC ONLY: Google Sheets Complete History Modal */}
      {actor.isGelvEmployee && showSheetModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-lg bg-slate-900 border border-slate-700 rounded-sm shadow-2xl overflow-hidden text-slate-100">
            <div className="px-4 py-3 border-b border-slate-800 flex items-center justify-between">
              <div className="space-y-0.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
                  <FileSpreadsheet className="w-3.5 h-3.5" />
                  <span>GELV INC Only &middot; Complete History Archive</span>
                </div>
                <h3 className="text-sm font-bold text-white">
                  Google Sheets Integration
                </h3>
              </div>
              <button
                type="button"
                onClick={() => {
                  setShowSheetModal(false);
                  setPendingSheetAction(null);
                }}
                className="p-1 text-slate-400 hover:text-white rounded-sm cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-4 text-xs">
              <p className="text-slate-400 leading-relaxed">
                The Print Queue UI only shows requests from the last{" "}
                <strong className="text-slate-200">{PRINT_QUEUE_UI_MAX_AGE_DAYS} days</strong>. Connect a Google Sheet to keep the complete permanent history of every print request ever submitted.
              </p>

              {sheetError && (
                <div className="px-3 py-2 rounded-sm bg-rose-500/10 border border-rose-500/40 text-rose-300 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{sheetError}</span>
                </div>
              )}

              {sheetNotice && (
                <div className="px-3 py-2 rounded-sm bg-emerald-500/10 border border-emerald-500/40 text-emerald-300 flex items-start gap-2">
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{sheetNotice}</span>
                </div>
              )}

              {/* Mandatory confirmation step before overwriting Sheet or disconnecting */}
              {pendingSheetAction ? (
                <div className="bg-slate-950 border border-amber-500/40 rounded-sm p-3.5 space-y-3">
                  <div className="text-[11px] font-semibold uppercase tracking-wider text-amber-400">
                    Confirm Action
                  </div>
                  <p className="text-slate-200 leading-relaxed">
                    {pendingSheetAction.type === "sync" ? (
                      <>
                        Update the contents of{" "}
                        <strong className="text-white">&ldquo;{sheetConfig?.title}&rdquo;</strong>{" "}
                        with all{" "}
                        <strong className="text-emerald-400 font-mono">
                          {pendingSheetAction.totalCount}
                        </strong>{" "}
                        historical print request(s)? Existing rows in the{" "}
                        <span className="font-mono text-slate-300">{sheetConfig?.sheetTitle}</span>{" "}
                        tab will be refreshed.
                      </>
                    ) : (
                      <>
                        Disconnect{" "}
                        <strong className="text-white">&ldquo;{sheetConfig?.title}&rdquo;</strong>{" "}
                        from this portal? Your Google Sheet file will remain safely in your Google account.
                      </>
                    )}
                  </p>
                  <div className="flex items-center justify-end gap-2">
                    <button
                      type="button"
                      disabled={isSheetBusy}
                      onClick={() => setPendingSheetAction(null)}
                      className="px-3 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-wider cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      disabled={isSheetBusy}
                      onClick={() => void handleConfirmSheetAction()}
                      className={`px-3.5 py-1.5 rounded-sm text-white text-[11px] font-semibold uppercase tracking-wider border disabled:opacity-50 cursor-pointer ${
                        pendingSheetAction.type === "disconnect"
                          ? "bg-rose-600 hover:bg-rose-500 border-rose-500/70"
                          : "bg-emerald-600 hover:bg-emerald-500 border-emerald-500/70"
                      }`}
                    >
                      {isSheetBusy
                        ? "Working..."
                        : pendingSheetAction.type === "disconnect"
                        ? "Confirm Disconnect"
                        : "Confirm Sync"}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  {/* Authorization Status */}
                  {(!hasSheetsAccess || sheetAuthNeeded) && (
                    <div className="bg-slate-950 border border-slate-800 rounded-sm p-3.5 space-y-2.5">
                      <div className="text-[11px] font-semibold text-slate-200">
                        Authorize Google Sheets Access
                      </div>
                      <p className="text-[11px] text-slate-400">
                        Sign in with your Google account to create, link, or update the print request archive spreadsheet.
                      </p>
                      <button
                        type="button"
                        disabled={isSheetBusy}
                        onClick={() => void handleAuthorizeGoogleSheets()}
                        className="inline-flex items-center gap-2.5 bg-white hover:bg-slate-100 text-slate-900 font-medium px-3.5 py-2 rounded-sm border border-slate-300 text-xs transition-colors cursor-pointer disabled:opacity-50"
                      >
                        <svg className="w-4 h-4 shrink-0" viewBox="0 0 48 48" aria-hidden="true">
                          <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
                          <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
                          <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
                          <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
                        </svg>
                        <span>{isSheetBusy ? "Connecting..." : "Sign in with Google"}</span>
                      </button>
                    </div>
                  )}

                  {/* Currently Linked Sheet */}
                  {sheetConfig ? (
                    <div className="bg-slate-950 border border-emerald-500/35 rounded-sm p-3.5 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                            Connected Spreadsheet
                          </div>
                          <div className="text-sm font-bold text-white truncate">
                            {sheetConfig.title}
                          </div>
                          <div className="text-[11px] text-slate-400 font-mono">
                            Tab: {sheetConfig.sheetTitle}
                            {sheetConfig.lastSyncedAt && (
                              <> &middot; Synced {formatDateTime(sheetConfig.lastSyncedAt)}</>
                            )}
                            {typeof sheetConfig.lastSyncedCount === "number" && (
                              <> ({sheetConfig.lastSyncedCount} rows)</>
                            )}
                          </div>
                        </div>
                        <a
                          href={sheetConfig.spreadsheetUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-8 px-3 rounded-sm bg-emerald-600 hover:bg-emerald-500 border border-emerald-500/70 text-white text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 shrink-0"
                        >
                          <span>Open Sheet</span>
                          <ExternalLink className="w-3 h-3" />
                        </a>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-slate-800">
                        <button
                          type="button"
                          disabled={isSheetBusy}
                          onClick={() => void handlePrepareSyncConfirmation()}
                          className="h-8 px-3 rounded-sm bg-sky-600 hover:bg-sky-500 disabled:opacity-50 border border-sky-500/70 text-white text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isSheetBusy ? "animate-spin" : ""}`} />
                          <span>Sync Full History</span>
                        </button>

                        <button
                          type="button"
                          disabled={isSheetBusy}
                          onClick={() => setPendingSheetAction({ type: "disconnect" })}
                          className="h-8 px-3 rounded-sm bg-slate-900 hover:bg-rose-500/15 border border-slate-700 hover:border-rose-500/40 text-slate-300 hover:text-rose-300 text-[11px] font-semibold uppercase tracking-wider inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Unlink className="w-3.5 h-3.5" />
                          <span>Disconnect</span>
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {/* Create New Sheet */}
                      <div className="bg-slate-950 border border-slate-800 rounded-sm p-3.5 space-y-2.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-200">
                          Create New History Sheet
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={newSheetTitle}
                            onChange={(e) => setNewSheetTitle(e.target.value)}
                            placeholder="GELV INC - Print Queue History"
                            className="flex-1 px-3 py-1.5 bg-slate-900 border border-slate-700 focus:border-emerald-500 rounded-sm text-xs text-slate-100 placeholder-slate-500 outline-none"
                          />
                          <button
                            type="button"
                            disabled={isSheetBusy}
                            onClick={() => void handleCreateNewSheet()}
                            className="h-8 px-3 rounded-sm bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 border border-emerald-500/70 text-white text-[11px] font-semibold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Create &amp; Sync</span>
                          </button>
                        </div>
                      </div>

                      {/* Link Existing Sheet */}
                      <div className="bg-slate-950 border border-slate-800 rounded-sm p-3.5 space-y-2.5">
                        <div className="text-[11px] font-semibold uppercase tracking-wider text-slate-200">
                          Or Link Existing Google Sheet
                        </div>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            type="text"
                            value={sheetUrlInput}
                            onChange={(e) => setSheetUrlInput(e.target.value)}
                            placeholder="Paste Google Sheets URL or Spreadsheet ID..."
                            className="flex-1 px-3 py-1.5 bg-slate-900 border border-slate-700 focus:border-sky-500 rounded-sm text-xs text-slate-100 placeholder-slate-500 outline-none"
                          />
                          <button
                            type="button"
                            disabled={isSheetBusy}
                            onClick={() => void handleLinkExistingSheet()}
                            className="h-8 px-3 rounded-sm bg-slate-800 hover:bg-slate-700 disabled:opacity-50 border border-slate-700 text-slate-100 text-[11px] font-semibold uppercase tracking-wider inline-flex items-center justify-center gap-1.5 whitespace-nowrap cursor-pointer"
                          >
                            <Link2 className="w-3.5 h-3.5 text-sky-400" />
                            <span>Link Sheet</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-slate-800 bg-slate-950/60 flex items-center justify-end">
              <button
                type="button"
                onClick={() => {
                  setShowSheetModal(false);
                  setPendingSheetAction(null);
                }}
                className="px-3 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-wider cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
