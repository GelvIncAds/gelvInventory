import React, { useState, useEffect, useRef, useMemo } from "react";
import {
  Building2,
  PackageCheck,
  Send,
  Plus,
  Trash2,
  FileText,
  Clock,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Search,
  Sparkles,
  Download,
  Calendar,
  User,
  ShieldCheck,
  ArrowRight,
  Layers,
  ShoppingBag,
  Mail,
  ExternalLink,
  ChevronDown,
  ChevronUp,
  Check,
  Store,
  Truck,
  Bell,
  Package,
  MapPin,
  Navigation,
  Barcode,
  PlusCircle,
} from "lucide-react";
import { AdItem, AdCategory, BranchRequest, BranchRequestItem, GoogleUser } from "../types";
import {
  generateBranchRequestPDF,
  downloadPdfResult,
  extractPdfBase64,
  PDFGenerationResult,
} from "../utils/pdfGenerator";
import {
  HQ_GMAIL_RECIPIENT,
  HQ_GMAIL_RECIPIENTS,
  getRequisitionTargetEmails,
  getRequisitionTargetDisplay,
  GmailAuthExpiredError,
  buildBranchRequisitionEmailContent,
  buildGmailWebComposeUrl,
  formatGmailConnectError,
  sendGmailMessageWithAttachment,
} from "../utils/gmailSender";
import {
  cancelBranchRequestWithFallback,
  createBranchRequestWithFallback,
  deleteBranchRequestWithFallback,
  fetchBranchRequestsWithFallback,
  markBranchRequestEmailedWithFallback,
} from "../utils/branchRequestStore";
import { OFFICIAL_BRANCHES, COMPANY_ROLES } from "../data/branches";
import { useAuth } from "../context/AuthContext";
import { hasAdminDbAccess } from "../utils/roleAccess";

interface BranchRequestPortalProps {
  items: AdItem[];
  user: GoogleUser | null;
  onRefreshInventory: () => void;
}

const BRANCH_LIST = OFFICIAL_BRANCHES;

export const BranchRequestPortal: React.FC<BranchRequestPortalProps> = ({
  items,
  user,
  onRefreshInventory,
}) => {
  const {
    isAdmin,
    hasGmailAccess,
    getGmailAccessToken,
    connectGmailForSending,
    clearGmailToken,
  } = useAuth();
  const canViewAllRequisitions = Boolean(
    user ? hasAdminDbAccess(user.role, user.temporaryAdminClearance) : isAdmin
  );
  const canDeleteRequisition = Boolean(
    isAdmin && (!user || hasAdminDbAccess(user.role, user.temporaryAdminClearance))
  );
  const [activeTab, setActiveTab] = useState<"form" | "history">("form");

  // Determine user branch default
  const defaultBranchObj = user?.branchName
    ? BRANCH_LIST.find((b) => b.name === user.branchName || b.code === user.branchCode) || BRANCH_LIST[1]
    : BRANCH_LIST[1]; // Default to Great Print & Sign (GPS-02)

  // Form State
  const [selectedBranch, setSelectedBranch] = useState(defaultBranchObj.name);
  const [branchCode, setBranchCode] = useState(defaultBranchObj.code);
  const [isBranchDropdownOpen, setIsBranchDropdownOpen] = useState(false);
  const branchDropdownRef = useRef<HTMLDivElement>(null);

  const [customBranchName, setCustomBranchName] = useState("");
  const [requesterName, setRequesterName] = useState(user?.name || "");
  const [requesterEmail, setRequesterEmail] = useState(user?.email || "");
  const [requesterRole, setRequesterRole] = useState(
    user?.role || defaultBranchObj.managerRole || "Branch Manager"
  );
  const [requiredByDate, setRequiredByDate] = useState(() => {
    const d = new Date();
    d.setDate(d.getDate() + 5);
    return d.toISOString().split("T")[0];
  });
  const [purpose, setPurpose] = useState("");

  // Cart / Requisition Items State
  const [itemSelectionMode, setItemSelectionMode] = useState<"database" | "custom">("database");
  const [selectedItemId, setSelectedItemId] = useState<string>("");
  const [catalogSearch, setCatalogSearch] = useState<string>("");
  const [catalogCategoryFilter, setCatalogCategoryFilter] = useState<string>("All");
  const [requestQty, setRequestQty] = useState<number>(1);
  const [dbItemPriority, setDbItemPriority] = useState<"Normal" | "High Priority" | "Emergency Restock">("Normal");

  // Filtered Catalog Items for Database Mode Search
  const availableCategories = useMemo(() => {
    const cats = Array.from(new Set(items.map((i) => i.category).filter(Boolean)));
    return ["All", ...cats];
  }, [items]);

  const filteredCatalogItems = useMemo(() => {
    return items.filter((item) => {
      // Category filter
      if (catalogCategoryFilter !== "All" && item.category !== catalogCategoryFilter) {
        return false;
      }
      // Text search
      if (!catalogSearch.trim()) return true;
      const q = catalogSearch.toLowerCase().trim();
      return (
        item.title?.toLowerCase().includes(q) ||
        item.sku?.toLowerCase().includes(q) ||
        item.brand?.toLowerCase().includes(q) ||
        item.category?.toLowerCase().includes(q) ||
        item.dimensions?.toLowerCase().includes(q) ||
        item.thickness?.toLowerCase().includes(q) ||
        item.description?.toLowerCase().includes(q)
      );
    });
  }, [items, catalogSearch, catalogCategoryFilter]);

  // Sync selected item with search results
  useEffect(() => {
    if (filteredCatalogItems.length > 0) {
      if (!selectedItemId || !filteredCatalogItems.some((i) => i.id === selectedItemId)) {
        setSelectedItemId(filteredCatalogItems[0].id);
      }
    } else {
      setSelectedItemId("");
    }
  }, [filteredCatalogItems, selectedItemId]);

  // Custom Item Form State (Free entry unrestricted by database)
  const [customTitle, setCustomTitle] = useState("");
  const [customCategory, setCustomCategory] = useState<AdCategory | "Other">("Tarpaulin");
  const [customBrand, setCustomBrand] = useState("");
  const [customSku, setCustomSku] = useState("");
  const [customDimensions, setCustomDimensions] = useState("");
  const [customUnit, setCustomUnit] = useState("Rolls");
  const [customNotes, setCustomNotes] = useState("");
  const [customQty, setCustomQty] = useState<number>(1);
  const [customItemPriority, setCustomItemPriority] = useState<"Normal" | "High Priority" | "Emergency Restock">("Normal");

  const [requestCart, setRequestCart] = useState<BranchRequestItem[]>([]);

  // Feedback & Gmail Send State
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [submitSuccess, setSubmitSuccess] = useState<BranchRequest | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [gmailConfirmModal, setGmailConfirmModal] = useState<{
    req: BranchRequest;
    to: string;
    cc: string;
    subject: string;
    body: string;
    pdfRes: PDFGenerationResult;
  } | null>(null);
  const [isSendingGmail, setIsSendingGmail] = useState(false);
  const [gmailSendError, setGmailSendError] = useState<string | null>(null);
  const [needsGmailReconnect, setNeedsGmailReconnect] = useState(false);
  const [gmailSentMap, setGmailSentMap] = useState<Record<string, { sentAt: string; messageId: string; to: string }>>({});

  // History State
  const [history, setHistory] = useState<BranchRequest[]>([]);
  const [isLoadingHistory, setIsLoadingHistory] = useState(false);
  const [historySearch, setHistorySearch] = useState("");
  const [historyFilterStatus, setHistoryFilterStatus] = useState<string>("All");
  const [historyFilterBranch, setHistoryFilterBranch] = useState<string>("All");
  const [expandedNotifReqIds, setExpandedNotifReqIds] = useState<Record<string, boolean>>({});
  const [manageTargetReq, setManageTargetReq] = useState<BranchRequest | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [isMutatingReq, setIsMutatingReq] = useState(false);
  const [historyActionNotice, setHistoryActionNotice] = useState<{
    type: "success" | "error";
    text: string;
  } | null>(null);

  const lastSyncedEmailRef = useRef<string | null>(null);

  // Sync with logged in user
  useEffect(() => {
    if (user) {
      const userChanged = lastSyncedEmailRef.current !== user.email;
      if (user.branchName && (!canViewAllRequisitions || userChanged)) {
        setSelectedBranch(user.branchName);
        if (user.branchCode) setBranchCode(user.branchCode);
      }
      if (user.name) setRequesterName(user.name);
      if (user.email) setRequesterEmail(user.email);
      if (user.role) setRequesterRole(user.role);
      lastSyncedEmailRef.current = user.email;
    } else {
      lastSyncedEmailRef.current = null;
    }
    if (!canViewAllRequisitions) {
      setHistoryFilterBranch("All");
    }
  }, [user, canViewAllRequisitions]);

  // Close Branch Dropdown on click outside or Escape key
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (branchDropdownRef.current && !branchDropdownRef.current.contains(event.target as Node)) {
        setIsBranchDropdownOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setIsBranchDropdownOpen(false);
      }
    };

    document.addEventListener("mousedown", handleClickOutside);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("mousedown", handleClickOutside);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, []);

  // Set default selected item if available
  useEffect(() => {
    if (items.length > 0 && !selectedItemId) {
      setSelectedItemId(items[0].id);
    }
  }, [items, selectedItemId]);

  // Fetch History with strict role & branch isolation (Express + Firestore + localStorage fallback)
  const fetchHistory = async () => {
    if (!user && !canViewAllRequisitions) {
      setHistory([]);
      return;
    }

    setIsLoadingHistory(true);
    try {
      const list = await fetchBranchRequestsWithFallback({
        canViewAllRequisitions,
        userEmail: user?.email,
        userRole: user?.role,
        userBranchCode: user?.branchCode,
        userBranchName: user?.branchName,
        isAdmin,
      });
      setHistory(list);
    } catch (err) {
      console.error("Error fetching branch requests history:", err);
      setHistory([]);
    } finally {
      setIsLoadingHistory(false);
    }
  };

  useEffect(() => {
    fetchHistory();
  }, [activeTab, user?.email, user?.role, user?.branchCode, user?.branchName, canViewAllRequisitions, isAdmin]);

  const handleBranchChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    const bName = e.target.value;
    setSelectedBranch(bName);
    const found = BRANCH_LIST.find((b) => b.name === bName);
    if (found) {
      setBranchCode(found.code);
    }
  };

  const handleAddItemToCart = () => {
    if (!selectedItemId) return;
    const itemObj = items.find((i) => i.id === selectedItemId);
    if (!itemObj) return;

    if (requestQty < 1) {
      setErrorMessage("Quantity must be at least 1 unit.");
      return;
    }

    setErrorMessage(null);

    // Check if already in cart with same priority
    const existingIndex = requestCart.findIndex((c) => c.itemId === selectedItemId && (c.priority || "Normal") === dbItemPriority);
    if (existingIndex !== -1) {
      const updated = [...requestCart];
      updated[existingIndex].requestedQuantity += requestQty;
      setRequestCart(updated);
    } else {
      setRequestCart([
        ...requestCart,
        {
          itemId: itemObj.id,
          itemTitle: itemObj.title,
          category: itemObj.category,
          brand: itemObj.brand,
          sku: itemObj.sku,
          requestedQuantity: requestQty,
          priority: dbItemPriority,
          dimensions: itemObj.dimensions,
          unitPrice: itemObj.dailyPrice,
          unit: "Rolls",
          isCustom: false,
        },
      ]);
    }

    // Reset Qty to 1
    setRequestQty(1);
  };

  const handleAddCustomItemToCart = () => {
    if (!customTitle.trim()) {
      setErrorMessage("Please enter an Item / Material Name for your custom requisition.");
      return;
    }
    if (customQty < 1) {
      setErrorMessage("Quantity must be at least 1 unit.");
      return;
    }

    setErrorMessage(null);

    const customItem: BranchRequestItem = {
      itemId: `custom-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      itemTitle: customTitle.trim(),
      category: customCategory,
      brand: customBrand.trim() || undefined,
      sku: customSku.trim() ? customSku.trim().toUpperCase() : undefined,
      dimensions: customDimensions.trim() || "Custom Specs",
      specs: customDimensions.trim() || undefined,
      unit: customUnit,
      priority: customItemPriority,
      notes: customNotes.trim() || undefined,
      requestedQuantity: customQty,
      isCustom: true,
    };

    setRequestCart([...requestCart, customItem]);

    // Reset custom form inputs
    setCustomTitle("");
    setCustomBrand("");
    setCustomSku("");
    setCustomDimensions("");
    setCustomNotes("");
    setCustomQty(1);
  };

  const handleRemoveFromCart = (index: number) => {
    setRequestCart(requestCart.filter((_, i) => i !== index));
  };

  const activeTargetDisplay = useMemo(
    () => getRequisitionTargetDisplay(requesterEmail, user?.email),
    [requesterEmail, user?.email]
  );

  const openGmailConfirmDialog = (req: BranchRequest, prebuiltPdf?: PDFGenerationResult) => {
    try {
      const pdfRes = prebuiltPdf || generateBranchRequestPDF(req);
      const targets = getRequisitionTargetEmails(req.requesterEmail, user?.email);
      const { subject, body } = buildBranchRequisitionEmailContent(req, targets);
      setGmailSendError(null);
      setNeedsGmailReconnect(false);
      const reqEmailLower = (req.requesterEmail || "").trim().toLowerCase();
      const isAlreadyTarget = HQ_GMAIL_RECIPIENTS.some((e) => e.toLowerCase() === reqEmailLower);
      setGmailConfirmModal({
        req,
        to: targets.join(", "),
        cc: req.requesterEmail && !isAlreadyTarget ? req.requesterEmail : "",
        subject,
        body,
        pdfRes,
      });
    } catch (err: any) {
      setErrorMessage(err?.message || "Could not prepare PDF slip for Gmail dispatch.");
    }
  };

  const handleConfirmSendGmail = async () => {
    if (!gmailConfirmModal) return;
    setIsSendingGmail(true);
    setGmailSendError(null);
    const activeModal = gmailConfirmModal;
    try {
      const base64Data = extractPdfBase64(activeModal.pdfRes);
      if (!base64Data) {
        throw new Error("Could not encode the requisition PDF attachment. Please click 'Save Copy' and retry.");
      }

      // Trigger Google consent popup synchronously inside the user click gesture when no valid token exists
      let token = needsGmailReconnect ? null : getGmailAccessToken();
      if (!token) {
        token = await connectGmailForSending(user?.email || activeModal.req.requesterEmail);
        setNeedsGmailReconnect(false);
      }

      const res = await sendGmailMessageWithAttachment({
        accessToken: token,
        to: activeModal.to,
        cc: activeModal.cc || undefined,
        replyTo: activeModal.req.requesterEmail,
        subject: activeModal.subject,
        body: activeModal.body,
        attachment: {
          filename: activeModal.pdfRes.filename,
          mimeType: "application/pdf",
          base64Data,
        },
      });

      const sentAt = new Date().toISOString();
      setGmailSentMap((prev) => ({
        ...prev,
        [activeModal.req.id]: {
          sentAt,
          messageId: res.messageId,
          to: activeModal.to,
        },
      }));
      setNeedsGmailReconnect(false);

      // Persist email delivery metadata so status survives refresh
      const updatedReq = await markBranchRequestEmailedWithFallback(activeModal.req, {
        emailSentTo: activeModal.to,
        emailMessageId: res.messageId,
        actorName: user?.name || activeModal.req.requesterName,
        userEmail: user?.email || activeModal.req.requesterEmail,
      });
      setHistory((prev) => prev.map((r) => (r.id === updatedReq.id ? updatedReq : r)));
      setSubmitSuccess((prev) =>
        prev && prev.id === updatedReq.id ? { ...updatedReq, pdfDataUrl: prev.pdfDataUrl } : prev
      );
      setGmailConfirmModal(null);
    } catch (err: any) {
      if (err instanceof GmailAuthExpiredError) {
        // Clear stale token and ask user to click once more so the OAuth popup is never blocked
        clearGmailToken();
        setNeedsGmailReconnect(true);
        setGmailSendError(err.message);
      } else {
        setGmailSendError(formatGmailConnectError(err));
      }
    } finally {
      setIsSendingGmail(false);
    }
  };

  const handleDownloadReqPdf = (req: BranchRequest) => {
    try {
      setErrorMessage(null);
      const pdfRes = generateBranchRequestPDF(req);
      downloadPdfResult(pdfRes);
    } catch (err: any) {
      setErrorMessage(err?.message || "Failed to generate requisition PDF.");
    }
  };

  const handleSubmitRequisition = async (e: React.FormEvent) => {
    e.preventDefault();
    if (requestCart.length === 0) {
      setErrorMessage("Please add at least one material item to your branch requisition order.");
      return;
    }
    if (!requesterName.trim() || !requesterEmail.trim()) {
      setErrorMessage("Please fill in the Requester Name and Email address.");
      return;
    }

    setIsSubmitting(true);
    setErrorMessage(null);

    const effectiveBranchName = selectedBranch === "Other / Custom Branch" && customBranchName.trim()
      ? customBranchName.trim()
      : selectedBranch;

    const effectivePriority = requestCart.some((i) => i.priority === "Emergency Restock")
      ? "Emergency Restock"
      : requestCart.some((i) => i.priority === "High Priority")
      ? "High Priority"
      : "Normal";

    const payload = {
      branchName: effectiveBranchName,
      branchCode,
      requesterName: requesterName.trim(),
      requesterEmail: requesterEmail.trim(),
      activeAccountEmail: user?.email,
      requesterRole,
      requiredByDate,
      priority: effectivePriority as "Normal" | "High Priority" | "Emergency Restock",
      purpose: purpose.trim() || "Branch stock replenishment & local client installations",
      items: requestCart,
    };

    try {
      // 1. Save requisition (Express API + Firestore + localStorage fallback)
      const createdReq = await createBranchRequestWithFallback(payload);

      // 2. Immediately generate and auto-download the PDF requisition form
      const pdfObj = generateBranchRequestPDF(createdReq);
      downloadPdfResult(pdfObj);

      setSubmitSuccess({
        ...createdReq,
        pdfDataUrl: pdfObj.dataUrl,
      });

      // 3. Prompt explicit Gmail send confirmation with the PDF attached
      openGmailConfirmDialog(createdReq, pdfObj);

      // Clear cart
      setRequestCart([]);
      setPurpose("");

      // Trigger history reload and inventory refresh
      fetchHistory();
      onRefreshInventory();
    } catch (err: any) {
      setErrorMessage(err.message || "An error occurred while submitting requisition.");
    } finally {
      setIsSubmitting(false);
    }
  };

  // Determine user branch assignment
  const userBranch = user?.branchName || "";
  const userBranchCode = user?.branchCode || "";

  // Requisitions accessible by current user role:
  // Only Admins (Admin Assistant / Admin Executive), Managers (Branch / Operations Manager), and CEO can view all branches.
  // Branch staff only see requisitions submitted by their own branch.
  const userAccessibleHistory = canViewAllRequisitions
    ? history
    : user
    ? history.filter((r) => {
        const matchesCode =
          Boolean(userBranchCode) &&
          r.branchCode?.toLowerCase() === userBranchCode.toLowerCase();
        const matchesName =
          Boolean(userBranch) &&
          r.branchName?.toLowerCase() === userBranch.toLowerCase();
        return matchesCode || matchesName;
      })
    : [];

  const filteredHistory = userAccessibleHistory.filter((req) => {
    const matchesSearch =
      req.id.toLowerCase().includes(historySearch.toLowerCase()) ||
      req.branchName.toLowerCase().includes(historySearch.toLowerCase()) ||
      req.requesterName.toLowerCase().includes(historySearch.toLowerCase()) ||
      req.items.some((i) => i.itemTitle.toLowerCase().includes(historySearch.toLowerCase()));

    const matchesStatus = historyFilterStatus === "All" || req.status === historyFilterStatus;
    const matchesBranch =
      !canViewAllRequisitions ||
      historyFilterBranch === "All" ||
      req.branchName === historyFilterBranch ||
      req.branchCode === historyFilterBranch;

    return matchesSearch && matchesStatus && matchesBranch;
  });

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Top Banner */}
      <div className="relative overflow-hidden rounded-sm bg-slate-900 border border-slate-800 px-5 py-4 text-slate-100">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[10px] font-mono uppercase tracking-[0.07em] text-sky-400">
            <Building2 className="w-3.5 h-3.5" />
            <span>GELV INC Headquarters Supply Chain</span>
          </div>

          <h1 className="text-lg sm:text-xl font-bold uppercase tracking-[0.04em] text-white">
            Branch Stock Requisition &amp; Order Hub
          </h1>

          <p className="text-xs text-slate-400 max-w-3xl leading-relaxed">
            Submit material requests directly to HQ for Tarpaulins, Panaflex, Stickers, Photopapers, and Paperstocks. HQ Admins review, approve, and auto-dispatch inventory in real time.
          </p>

          <div className="pt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px] font-mono uppercase tracking-[0.05em] text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <Mail className="w-3 h-3 text-amber-400" />
              <span>Target HQ: <strong className="text-amber-300 font-semibold normal-case">{activeTargetDisplay}</strong></span>
            </span>
            <span className="text-slate-700">·</span>
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3 h-3 text-emerald-400" />
              <span>Central Sync</span>
            </span>
            <span className="text-slate-700">·</span>
            <span className="inline-flex items-center gap-1.5">
              <FileText className="w-3 h-3 text-sky-400" />
              <span>Auto PDF Slip</span>
            </span>
            <span className="text-slate-700">·</span>
            <span className="inline-flex items-center gap-1.5">
              <Clock className="w-3 h-3 text-sky-400" />
              <span>Real-Time Tracking</span>
            </span>
          </div>
        </div>
      </div>

      {/* Main Tabs Navigation */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-800 gap-3 pb-3">
        <div className="flex p-0.5 bg-slate-900 border border-slate-800 rounded-sm w-full sm:w-auto">
          <button
            onClick={() => {
              setActiveTab("form");
              setSubmitSuccess(null);
            }}
            className={`flex-1 sm:flex-initial flex items-center justify-center space-x-1.5 px-4 py-1.5 rounded-sm text-[11px] font-semibold uppercase tracking-[0.05em] transition-colors whitespace-nowrap ${
              activeTab === "form"
                ? "bg-sky-600 text-white"
                : "text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            }`}
          >
            <Send className="w-3.5 h-3.5" />
            <span>New Requisition</span>
          </button>

          <button
            onClick={() => setActiveTab("history")}
            className={`flex-1 sm:flex-initial flex items-center justify-center space-x-1.5 px-4 py-1.5 rounded-sm text-[11px] font-semibold uppercase tracking-[0.05em] transition-colors whitespace-nowrap tabular-nums ${
              activeTab === "history"
                ? "bg-sky-600 text-white"
                : "text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            }`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>Tracker &amp; History ({userAccessibleHistory.length})</span>
          </button>
        </div>

        {user && (
          <div className="text-[11px] text-slate-400 flex items-center space-x-2">
            <User className="w-3.5 h-3.5 text-sky-400" />
            <span><strong className="text-slate-200">{user.name}</strong> <span className="text-slate-600">·</span> <span className="font-mono text-[10px]">{user.email}</span></span>
          </div>
        )}
      </div>

      {/* TAB 1: FORM */}
      {activeTab === "form" && (
        <div className="space-y-5">
          {/* Submission Success Card */}
          {submitSuccess && (
            <div className="p-5 bg-emerald-500/10 border border-emerald-500/40 rounded-sm space-y-3.5 animate-in fade-in">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center space-x-3">
                  <div className="w-8 h-8 rounded-sm bg-emerald-500/20 border border-emerald-500/40 text-emerald-400 flex items-center justify-center shrink-0">
                    <CheckCircle2 className="w-4 h-4" />
                  </div>
                  <div>
                    <h3 className="text-sm font-bold uppercase tracking-[0.04em] text-emerald-300">
                      Requisition Submitted &amp; PDF Generated
                    </h3>
                    <p className="text-[11px] font-mono text-emerald-200/80">
                      Ref: <strong>{submitSuccess.id}</strong> · Priority: {submitSuccess.priority}
                    </p>
                  </div>
                </div>
                <button
                  onClick={() => setSubmitSuccess(null)}
                  className="text-emerald-300 hover:text-white text-[11px] font-semibold uppercase tracking-[0.04em] underline whitespace-nowrap"
                >
                  New Request
                </button>
              </div>

              <div className="text-xs text-slate-200 bg-slate-950 p-3.5 rounded-sm border border-emerald-500/30 space-y-1.5">
                <div className="font-semibold text-slate-100 flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] uppercase tracking-[0.05em] text-slate-400">Requisition Summary</span>
                  {gmailSentMap[submitSuccess.id] || submitSuccess.emailSentAt ? (
                    <span className="inline-flex items-center space-x-1 text-emerald-400 font-mono text-[10px]">
                      <CheckCircle2 className="w-3 h-3" />
                      <span>
                        Sent to {gmailSentMap[submitSuccess.id]?.to || submitSuccess.emailSentTo || submitSuccess.dispatchedToEmail} via Gmail
                      </span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center space-x-1 text-amber-300 font-mono text-[10px]">
                      <Mail className="w-3 h-3" />
                      <span>Not emailed yet · Target: {submitSuccess.dispatchedToEmail || getRequisitionTargetDisplay(submitSuccess.requesterEmail, user?.email)}</span>
                    </span>
                  )}
                </div>
                <div className="text-[11px] text-slate-300">Branch: <strong className="text-white">{submitSuccess.branchName}</strong> · By: {submitSuccess.requesterName} ({submitSuccess.requesterEmail})</div>
                <div className="text-[11px] text-slate-300 tabular-nums">Lines: <strong className="text-white">{submitSuccess.items.length}</strong> · Required By: <span className="font-mono">{submitSuccess.requiredByDate}</span></div>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => handleDownloadReqPdf(submitSuccess)}
                  className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold uppercase tracking-[0.04em] rounded-sm transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download PDF</span>
                </button>

                <button
                  type="button"
                  onClick={() => openGmailConfirmDialog(submitSuccess)}
                  className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold uppercase tracking-[0.04em] rounded-sm transition-colors"
                >
                  <Mail className="w-3.5 h-3.5" />
                  <span>
                    {gmailSentMap[submitSuccess.id] || submitSuccess.emailSentAt ? "Resend via Gmail" : "Send via Gmail"}
                  </span>
                </button>

                <button
                  type="button"
                  onClick={() => setActiveTab("history")}
                  className="inline-flex items-center space-x-1.5 px-3.5 py-2 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.04em] rounded-sm transition-colors"
                >
                  <span>View in Tracker</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {errorMessage && (
            <div className="p-3.5 bg-rose-500/10 border border-rose-500/40 text-rose-200 text-xs rounded-sm flex items-center space-x-2.5">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{errorMessage}</span>
            </div>
          )}

          <form onSubmit={handleSubmitRequisition} className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Left Column: Branch & Requester Info */}
            <div className="lg:col-span-5 space-y-4 bg-slate-900 p-5 rounded-sm border border-slate-800">
              <div className="flex items-center space-x-2 border-b border-slate-800 pb-3">
                <Building2 className="w-4 h-4 text-sky-400" />
                <h2 className="text-xs font-bold uppercase tracking-[0.07em] text-slate-100">
                  1. Branch &amp; Requester Info
                </h2>
              </div>

              <div className="space-y-3.5">
                {/* Branch Selection Dropdown / Locked Branch for Non-Privileged Branch Staff */}
                {!canViewAllRequisitions ? (
                  <div className="bg-slate-950 border border-slate-800 p-3.5 rounded-sm space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-[0.06em]">
                        Originating Branch
                      </label>
                      <span className="inline-flex items-center space-x-1 text-[10px] font-mono uppercase tracking-[0.04em] text-amber-400">
                        <ShieldCheck className="w-3 h-3" />
                        <span>Locked</span>
                      </span>
                    </div>

                    <div className="flex items-center space-x-3 p-2.5 bg-slate-900 border border-slate-800 rounded-sm">
                      <div
                        className="w-8 h-8 rounded-sm flex items-center justify-center font-mono font-bold text-[11px] shrink-0 text-white"
                        style={{
                          backgroundColor:
                            BRANCH_LIST.find((b) => b.name === selectedBranch || b.code === branchCode)?.badgeColor ||
                            "#0284c7",
                        }}
                      >
                        {branchCode.split("-")[0]}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="font-bold text-xs text-white truncate">
                          {selectedBranch}
                        </div>
                        <div className="text-[11px] text-slate-400 truncate">
                          {BRANCH_LIST.find((b) => b.name === selectedBranch)?.location || "Registered Branch"} ·{" "}
                          <span className="font-mono font-semibold text-slate-300">{branchCode}</span>
                        </div>
                      </div>
                    </div>

                    <p className="text-[10px] text-slate-500">
                      Non-admin accounts submit requisitions for their assigned branch only.
                    </p>
                  </div>
                ) : (
                  <div className="relative" ref={branchDropdownRef}>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-[0.06em]">
                        Originating Branch
                      </label>
                      <span className="text-[10px] font-mono font-semibold text-sky-400">
                        {branchCode}
                      </span>
                    </div>

                    {/* Dropdown Trigger Button */}
                    <button
                      type="button"
                      onClick={() => setIsBranchDropdownOpen((prev) => !prev)}
                      className={`w-full p-2.5 rounded-sm border text-left transition-colors flex items-center justify-between ${
                        isBranchDropdownOpen
                          ? "bg-slate-950 border-sky-500 ring-1 ring-sky-500"
                          : "bg-slate-950 hover:border-slate-600 border-slate-700/80"
                      }`}
                    >
                      <div className="flex items-center space-x-2.5 min-w-0">
                        <div className="w-8 h-8 rounded-sm bg-sky-600/20 border border-sky-500/40 text-sky-400 flex items-center justify-center shrink-0">
                          <Store className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="font-bold text-xs text-white truncate">
                            {selectedBranch}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {BRANCH_LIST.find((b) => b.name === selectedBranch)?.location || "Registered Branch"}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center space-x-2 shrink-0 ml-2">
                        <span className="font-mono text-[10px] text-slate-400">
                          {branchCode}
                        </span>
                        {isBranchDropdownOpen ? (
                          <ChevronUp className="w-4 h-4 text-sky-400" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-slate-500" />
                        )}
                      </div>
                    </button>

                    {/* Dropdown Menu Panel */}
                    {isBranchDropdownOpen && (
                      <div className="absolute top-full left-0 right-0 mt-1.5 bg-slate-900 rounded-sm border border-slate-700 shadow-2xl z-30 overflow-hidden">
                        <div className="px-3 py-1.5 bg-slate-950 border-b border-slate-800 flex items-center justify-between text-[10px] font-mono uppercase tracking-[0.06em] text-slate-500">
                          <span>5 Official Branches</span>
                          <span>ID</span>
                        </div>

                        <div className="p-1 space-y-0.5 max-h-72 overflow-y-auto">
                          {BRANCH_LIST.map((b) => {
                            const isSelected = selectedBranch === b.name;
                            return (
                              <button
                                key={b.code}
                                type="button"
                                onClick={() => {
                                  setSelectedBranch(b.name);
                                  setBranchCode(b.code);
                                  if (b.managerRole && (!requesterRole || requesterRole === "Branch Store Manager")) {
                                    setRequesterRole(b.managerRole);
                                  }
                                  setIsBranchDropdownOpen(false);
                                }}
                                className={`w-full p-2 rounded-sm text-left transition-colors flex items-center justify-between ${
                                  isSelected
                                    ? "bg-sky-500/15 border border-sky-500/40 text-white"
                                    : "border border-transparent hover:bg-slate-800 text-slate-300"
                                }`}
                              >
                                <div className="flex items-center space-x-2.5 min-w-0">
                                  <div
                                    className="w-7 h-7 rounded-sm flex items-center justify-center font-mono font-bold text-[10px] shrink-0 text-white"
                                    style={{ backgroundColor: b.badgeColor || "#0284c7" }}
                                  >
                                    {b.code.split("-")[0]}
                                  </div>
                                  <div className="min-w-0">
                                    <div className="text-xs font-semibold text-white truncate">
                                      {b.name}
                                      {b.managerRole && (
                                        <span className="ml-1.5 text-[10px] font-normal text-slate-400">
                                          · {b.managerRole}
                                        </span>
                                      )}
                                    </div>
                                    <div className="text-[10px] text-slate-500 truncate">
                                      {b.location}
                                    </div>
                                  </div>
                                </div>

                                <div className="flex items-center space-x-2 shrink-0 ml-2">
                                  <span className="font-mono text-[10px] text-slate-400">
                                    {b.code}
                                  </span>
                                  {isSelected ? (
                                    <Check className="w-3.5 h-3.5 text-sky-400" />
                                  ) : (
                                    <div className="w-3.5 h-3.5" />
                                  )}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-[0.06em] mb-1">
                      Requester Name
                    </label>
                    <input
                      type="text"
                      required
                      value={requesterName}
                      onChange={(e) => setRequesterName(e.target.value)}
                      placeholder="Full Name"
                      className="w-full px-3 py-2 border border-slate-700/80 rounded-sm text-xs text-slate-100 placeholder:text-slate-600 bg-slate-950 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                    />
                  </div>

                  <div>
                    <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-[0.06em] mb-1">
                      Role / Position
                    </label>
                    <div className="relative">
                      <select
                        required
                        value={requesterRole}
                        onChange={(e) => setRequesterRole(e.target.value)}
                        className="w-full px-3 py-2 border border-slate-700/80 rounded-sm text-xs font-medium text-slate-100 bg-slate-950 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none cursor-pointer appearance-none pr-8"
                      >
                        <option value="" disabled>Select Role / Position</option>
                        {COMPANY_ROLES.map((role) => (
                          <option key={role} value={role}>
                            {role}
                          </option>
                        ))}
                      </select>
                      <div className="absolute right-2.5 top-1/2 -translate-y-1/2 pointer-events-none text-slate-500">
                        <ChevronDown className="w-3.5 h-3.5" />
                      </div>
                    </div>
                  </div>
                </div>

                <div>
                  <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-[0.06em] mb-1">
                    Branch Email Address
                  </label>
                  <input
                    type="email"
                    required
                    value={requesterEmail}
                    onChange={(e) => setRequesterEmail(e.target.value)}
                    placeholder="branch@gelvinc.com"
                    className="w-full px-3 py-2 border border-slate-700/80 rounded-sm text-xs text-slate-100 placeholder:text-slate-600 bg-slate-950 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-[0.06em] mb-1">
                    Required By Date
                  </label>
                  <input
                    type="date"
                    required
                    value={requiredByDate}
                    onChange={(e) => setRequiredByDate(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-700/80 rounded-sm text-xs font-mono text-slate-100 bg-slate-950 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block text-[10px] font-semibold text-slate-400 uppercase tracking-[0.06em] mb-1">
                    Project Purpose &amp; Remarks
                  </label>
                  <textarea
                    rows={3}
                    value={purpose}
                    onChange={(e) => setPurpose(e.target.value)}
                    placeholder="Client order reference, store campaign, or reason for stock request..."
                    className="w-full px-3 py-2 border border-slate-700/80 rounded-sm text-xs text-slate-100 placeholder:text-slate-600 bg-slate-950 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                  />
                </div>
              </div>
            </div>

            {/* Right Column: Item Selector & Cart */}
            <div className="lg:col-span-7 space-y-5">
              {/* Material Selection Card */}
              <div className="bg-slate-900 p-5 rounded-sm border border-slate-800 space-y-4">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-3">
                  <div className="flex items-center space-x-2">
                    <PackageCheck className="w-4 h-4 text-sky-400" />
                    <h2 className="text-xs font-bold uppercase tracking-[0.07em] text-slate-100">
                      2. Add Materials &amp; Supplies
                    </h2>
                  </div>

                  {/* Mode Toggle Buttons */}
                  <div className="flex items-center bg-slate-950 border border-slate-800 p-0.5 rounded-sm text-[11px]">
                    <button
                      type="button"
                      onClick={() => setItemSelectionMode("database")}
                      className={`px-2.5 py-1 rounded-sm font-semibold uppercase tracking-[0.04em] transition-colors flex items-center space-x-1.5 whitespace-nowrap ${
                        itemSelectionMode === "database"
                          ? "bg-sky-600 text-white"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <Package className="w-3 h-3" />
                      <span>Catalog</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setItemSelectionMode("custom")}
                      className={`px-2.5 py-1 rounded-sm font-semibold uppercase tracking-[0.04em] transition-colors flex items-center space-x-1.5 whitespace-nowrap ${
                        itemSelectionMode === "custom"
                          ? "bg-sky-600 text-white"
                          : "text-slate-400 hover:text-slate-200"
                      }`}
                    >
                      <PlusCircle className="w-3 h-3" />
                      <span>Custom Item</span>
                    </button>
                  </div>
                </div>

                {/* MODE 1: FROM HQ DATABASE */}
                {itemSelectionMode === "database" && (
                  <div className="space-y-3.5">
                    {/* Live Catalog Search & Filter Controls */}
                    <div className="bg-slate-950 p-3 rounded-sm border border-slate-800 space-y-2.5">
                      <div className="flex flex-col sm:flex-row gap-2 items-stretch sm:items-center">
                        <div className="relative flex-1">
                          <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-slate-500" />
                          <input
                            type="text"
                            value={catalogSearch}
                            onChange={(e) => setCatalogSearch(e.target.value)}
                            placeholder="Search catalog by name, SKU, brand, dimensions..."
                            className="w-full pl-8 pr-7 py-2 border border-slate-700/80 rounded-sm text-xs text-slate-100 bg-slate-900 placeholder:text-slate-600 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                          />
                          {catalogSearch && (
                            <button
                              type="button"
                              onClick={() => setCatalogSearch("")}
                              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-[10px] w-4 h-4 rounded-sm flex items-center justify-center bg-slate-800"
                              title="Clear search"
                            >
                              ✕
                            </button>
                          )}
                        </div>

                        <div className="flex items-center space-x-2 shrink-0">
                          <label className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500">Category:</label>
                          <select
                            value={catalogCategoryFilter}
                            onChange={(e) => setCatalogCategoryFilter(e.target.value)}
                            className="py-2 px-2.5 border border-slate-700/80 rounded-sm text-xs text-slate-100 bg-slate-900 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                          >
                            {availableCategories.map((cat) => (
                              <option key={cat} value={cat}>
                                {cat === "All" ? "All Categories" : cat}
                              </option>
                            ))}
                          </select>
                        </div>
                      </div>

                      <div className="flex items-center justify-between text-[11px] text-slate-500 px-0.5 tabular-nums">
                        <span>
                          Showing <strong className="text-slate-200">{filteredCatalogItems.length}</strong> of {items.length} materials
                          {catalogSearch && <span> matching &ldquo;<strong className="text-sky-400">{catalogSearch}</strong>&rdquo;</span>}
                        </span>
                        {(catalogSearch || catalogCategoryFilter !== "All") && (
                          <button
                            type="button"
                            onClick={() => {
                              setCatalogSearch("");
                              setCatalogCategoryFilter("All");
                            }}
                            className="text-sky-400 hover:text-sky-300 font-semibold hover:underline"
                          >
                            Reset filters
                          </button>
                        )}
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2.5 items-end bg-slate-950 p-3.5 rounded-sm border border-slate-800">
                      <div className="sm:col-span-5 space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 flex items-center justify-between">
                          <span>HQ Material Item</span>
                          {filteredCatalogItems.length > 0 && (
                            <span className="text-[10px] text-sky-400 font-mono tabular-nums">
                              {filteredCatalogItems.length} avail
                            </span>
                          )}
                        </label>
                        <select
                          value={selectedItemId}
                          onChange={(e) => setSelectedItemId(e.target.value)}
                          disabled={filteredCatalogItems.length === 0}
                          className="w-full p-2 border border-slate-700/80 rounded-sm text-xs text-slate-100 bg-slate-900 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none disabled:opacity-50"
                        >
                          {filteredCatalogItems.length === 0 ? (
                            <option value="">No materials match current search</option>
                          ) : (
                            filteredCatalogItems.map((item) => (
                              <option key={item.id} value={item.id}>
                                {item.sku ? `[${item.sku}] ` : `[${item.category}] `}{item.brand ? `(${item.brand}) ` : ""}{item.title} (HQ Stock: {item.stock})
                              </option>
                            ))
                          )}
                        </select>
                      </div>

                      <div className="sm:col-span-3 space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Priority</label>
                        <select
                          value={dbItemPriority}
                          onChange={(e: any) => setDbItemPriority(e.target.value)}
                          className="w-full p-2 border border-slate-700/80 rounded-sm text-xs text-slate-100 bg-slate-900 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                        >
                          <option value="Normal">Normal Restock</option>
                          <option value="High Priority">High Priority</option>
                          <option value="Emergency Restock">Emergency</option>
                        </select>
                      </div>

                      <div className="sm:col-span-2 space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Qty</label>
                        <div className="flex items-center space-x-1">
                          <button
                            type="button"
                            onClick={() => setRequestQty(Math.max(1, requestQty - 1))}
                            className="w-7 h-8 rounded-sm bg-slate-800 border border-slate-700 text-slate-200 font-bold hover:bg-slate-700 flex items-center justify-center text-xs"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            min={1}
                            value={requestQty}
                            onChange={(e) => setRequestQty(Math.max(1, parseInt(e.target.value) || 1))}
                            className="w-11 text-center p-1.5 border border-slate-700/80 rounded-sm text-xs font-mono font-bold text-slate-100 bg-slate-900 tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={() => setRequestQty(requestQty + 1)}
                            className="w-7 h-8 rounded-sm bg-slate-800 border border-slate-700 text-slate-200 font-bold hover:bg-slate-700 flex items-center justify-center text-xs"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="sm:col-span-2">
                        <button
                          type="button"
                          onClick={handleAddItemToCart}
                          disabled={!selectedItemId || filteredCatalogItems.length === 0}
                          className="w-full py-2 px-3 bg-sky-600 hover:bg-sky-500 disabled:bg-slate-800 disabled:text-slate-600 disabled:cursor-not-allowed text-white font-semibold uppercase tracking-[0.04em] text-[11px] rounded-sm flex items-center justify-center space-x-1 transition-colors"
                        >
                          <Plus className="w-3.5 h-3.5" />
                          <span>Add</span>
                        </button>
                      </div>
                    </div>

                    {filteredCatalogItems.length === 0 && (
                      <div className="p-3 bg-amber-500/10 border border-amber-500/30 rounded-sm text-xs text-amber-200 flex items-center justify-between gap-2">
                        <div className="flex items-center space-x-2">
                          <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
                          <span>No catalog items match &ldquo;<strong>{catalogSearch}</strong>&rdquo;.</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => setItemSelectionMode("custom")}
                          className="text-[11px] font-semibold text-sky-400 hover:text-sky-300 underline flex items-center space-x-1 whitespace-nowrap"
                        >
                          <PlusCircle className="w-3.5 h-3.5" />
                          <span>Use Custom Item</span>
                        </button>
                      </div>
                    )}

                    {/* Selected Item Details Preview */}
                    {selectedItemId && (() => {
                      const sel = items.find((i) => i.id === selectedItemId);
                      if (!sel) return null;
                      return (
                        <div className="text-[11px] text-slate-400 bg-slate-950 border border-slate-800 px-3.5 py-2.5 rounded-sm flex flex-wrap gap-x-3 gap-y-1 items-center">
                          {sel.brand && (
                            <>
                              <span>Brand: <strong className="text-slate-200">{sel.brand}</strong></span>
                              <span className="text-slate-700">·</span>
                            </>
                          )}
                          {sel.sku && (
                            <>
                              <span>SKU: <strong className="font-mono text-amber-400">{sel.sku}</strong></span>
                              <span className="text-slate-700">·</span>
                            </>
                          )}
                          <span>Category: <strong className="text-slate-200">{sel.category}</strong></span>
                          <span className="text-slate-700">·</span>
                          <span className="tabular-nums">HQ Stock: <strong className={sel.stock > 0 ? "text-emerald-400 font-mono" : "text-rose-400 font-mono"}>{sel.stock}</strong></span>
                        </div>
                      );
                    })()}
                  </div>
                )}

                {/* MODE 2: CUSTOM / ANY ITEM (UNRESTRICTED FREEDOM) */}
                {itemSelectionMode === "custom" && (
                  <div className="space-y-3.5 bg-slate-950 p-4 rounded-sm border border-slate-800">
                    <div className="flex items-start space-x-2 text-[11px] text-slate-300 bg-slate-900 p-2.5 rounded-sm border border-slate-800">
                      <Sparkles className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                      <div>
                        <strong className="text-white">Custom Requisition:</strong> Enter any printing media, inks, specialty films, spare parts, or custom roll dimensions without catalog restrictions.
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 text-xs">
                      <div className="sm:col-span-2 lg:col-span-2 space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Item / Material Name *</label>
                        <input
                          type="text"
                          value={customTitle}
                          onChange={(e) => setCustomTitle(e.target.value)}
                          placeholder="e.g. Eco-Solvent Cyan Ink (1L Bottle), 3.2m Frontlit..."
                          className="w-full p-2 bg-slate-900 border border-slate-700/80 rounded-sm text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Brand</label>
                        <input
                          type="text"
                          value={customBrand}
                          onChange={(e) => setCustomBrand(e.target.value)}
                          placeholder="e.g. Roland, 3M, Starflex"
                          className="w-full p-2 bg-slate-900 border border-slate-700/80 rounded-sm text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Category</label>
                        <select
                          value={customCategory}
                          onChange={(e) => setCustomCategory(e.target.value as any)}
                          className="w-full p-2 bg-slate-900 border border-slate-700/80 rounded-sm text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                        >
                          <option value="Tarpaulin">Tarpaulin</option>
                          <option value="Panaflex">Panaflex</option>
                          <option value="Stickers">Stickers</option>
                          <option value="Photopapers">Photopapers</option>
                          <option value="Paperstocks">Paperstocks</option>
                          <option value="Inks">Inks</option>
                          <option value="Films">Films</option>
                          <option value="Tape">Tape</option>
                          <option value="Miscellaneous">Miscellaneous</option>
                          <option value="Other">Other / Specialty Supplies</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Priority</label>
                        <select
                          value={customItemPriority}
                          onChange={(e: any) => setCustomItemPriority(e.target.value)}
                          className="w-full p-2 bg-slate-900 border border-slate-700/80 rounded-sm text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                        >
                          <option value="Normal">Normal Restock</option>
                          <option value="High Priority">High Priority</option>
                          <option value="Emergency Restock">Emergency</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Item Code / SKU</label>
                        <input
                          type="text"
                          value={customSku}
                          onChange={(e) => setCustomSku(e.target.value)}
                          placeholder="e.g. INK-CY-01"
                          className="w-full p-2 bg-slate-900 border border-slate-700/80 rounded-sm text-xs font-mono uppercase tracking-wider text-amber-300 placeholder:text-slate-600 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Dimensions / Specs</label>
                        <input
                          type="text"
                          value={customDimensions}
                          onChange={(e) => setCustomDimensions(e.target.value)}
                          placeholder="e.g. 1000ml, 3.2m x 50m"
                          className="w-full p-2 bg-slate-900 border border-slate-700/80 rounded-sm text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                        />
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Unit Type</label>
                        <select
                          value={customUnit}
                          onChange={(e) => setCustomUnit(e.target.value)}
                          className="w-full p-2 bg-slate-900 border border-slate-700/80 rounded-sm text-xs text-slate-100 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                        >
                          <option value="Rolls">Rolls</option>
                          <option value="Liters">Liters</option>
                          <option value="Bottles">Bottles</option>
                          <option value="Boxes">Boxes</option>
                          <option value="Packs">Packs</option>
                          <option value="Units">Units</option>
                          <option value="Sheets">Sheets</option>
                          <option value="Yards">Yards</option>
                          <option value="Pieces">Pieces</option>
                        </select>
                      </div>

                      <div className="space-y-1">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Quantity</label>
                        <div className="flex items-center space-x-1">
                          <button
                            type="button"
                            onClick={() => setCustomQty(Math.max(1, customQty - 1))}
                            className="w-8 h-8 rounded-sm bg-slate-800 border border-slate-700 text-slate-200 font-bold hover:bg-slate-700 flex items-center justify-center text-xs"
                          >
                            -
                          </button>
                          <input
                            type="number"
                            min={1}
                            value={customQty}
                            onChange={(e) => setCustomQty(Math.max(1, parseInt(e.target.value) || 1))}
                            className="w-14 text-center p-1.5 border border-slate-700/80 rounded-sm text-xs font-mono font-bold text-slate-100 bg-slate-900 tabular-nums"
                          />
                          <button
                            type="button"
                            onClick={() => setCustomQty(customQty + 1)}
                            className="w-8 h-8 rounded-sm bg-slate-800 border border-slate-700 text-slate-200 font-bold hover:bg-slate-700 flex items-center justify-center text-xs"
                          >
                            +
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1 sm:col-span-2 lg:col-span-2">
                        <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">Notes / Remarks</label>
                        <input
                          type="text"
                          value={customNotes}
                          onChange={(e) => setCustomNotes(e.target.value)}
                          placeholder="e.g. Required for high-speed solvent printer"
                          className="w-full p-2 bg-slate-900 border border-slate-700/80 rounded-sm text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                        />
                      </div>
                    </div>

                    <div className="pt-1 flex justify-end">
                      <button
                        type="button"
                        onClick={handleAddCustomItemToCart}
                        className="py-2 px-4 bg-sky-600 hover:bg-sky-500 text-white font-semibold uppercase tracking-[0.05em] text-[11px] rounded-sm flex items-center space-x-1.5 transition-colors"
                      >
                        <PlusCircle className="w-3.5 h-3.5" />
                        <span>Add Custom Item</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>

              {/* Cart / Line Items Table */}
              <div className="bg-slate-900 p-5 rounded-sm border border-slate-800 space-y-3.5">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div className="flex items-center space-x-2">
                    <ShoppingBag className="w-4 h-4 text-amber-400" />
                    <h2 className="text-xs font-bold uppercase tracking-[0.07em] text-slate-100 tabular-nums">
                      3. Requisition List ({requestCart.length})
                    </h2>
                  </div>
                  {requestCart.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setRequestCart([])}
                      className="text-[10px] font-mono uppercase tracking-[0.05em] text-rose-400 hover:text-rose-300"
                    >
                      Clear List
                    </button>
                  )}
                </div>

                {requestCart.length === 0 ? (
                  <div className="p-7 text-center border border-dashed border-slate-700 rounded-sm text-slate-500 text-xs space-y-1.5 bg-slate-950/50">
                    <Layers className="w-6 h-6 mx-auto text-slate-600" />
                    <div>No materials added yet.</div>
                    <p className="text-[11px] text-slate-600">Select items from the catalog or switch to Custom Item.</p>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-800 border border-slate-800 rounded-sm bg-slate-950">
                    {requestCart.map((cartItem, idx) => (
                      <div
                        key={idx}
                        className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs"
                      >
                        <div className="space-y-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                            {cartItem.isCustom && (
                              <span className="text-[10px] font-mono uppercase tracking-[0.04em] text-sky-400 font-bold">
                                Custom
                              </span>
                            )}
                            <select
                              value={cartItem.priority || "Normal"}
                              onChange={(e) => {
                                const updated = [...requestCart];
                                updated[idx].priority = e.target.value as any;
                                setRequestCart(updated);
                              }}
                              className={`px-1.5 py-0.5 rounded-sm text-[10px] font-mono font-semibold border outline-none cursor-pointer bg-slate-900 ${
                                (cartItem.priority || "Normal") === "Emergency Restock"
                                  ? "text-rose-400 border-rose-500/40"
                                  : (cartItem.priority || "Normal") === "High Priority"
                                  ? "text-amber-400 border-amber-500/40"
                                  : "text-emerald-400 border-emerald-500/40"
                              }`}
                              title="Set priority for this specific item"
                            >
                              <option value="Normal">Normal</option>
                              <option value="High Priority">High Priority</option>
                              <option value="Emergency Restock">Emergency</option>
                            </select>
                            <span className="text-[10px] font-mono text-slate-400">{cartItem.category}</span>
                            {cartItem.brand && (
                              <>
                                <span className="text-slate-700">·</span>
                                <span className="text-[10px] text-slate-300">{cartItem.brand}</span>
                              </>
                            )}
                            {cartItem.sku && (
                              <>
                                <span className="text-slate-700">·</span>
                                <span className="text-[10px] font-mono text-amber-400">{cartItem.sku}</span>
                              </>
                            )}
                          </div>

                          <div className="font-semibold text-white text-xs">{cartItem.itemTitle}</div>
                          <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2">
                            <span>Specs: <strong className="text-slate-300">{cartItem.dimensions || cartItem.specs || "Standard"}</strong></span>
                            {cartItem.notes && (
                              <>
                                <span className="text-slate-700">·</span>
                                <span className="text-sky-400/90 italic">&ldquo;{cartItem.notes}&rdquo;</span>
                              </>
                            )}
                          </div>
                        </div>

                        <div className="flex items-center space-x-3 shrink-0">
                          <div className="text-xs font-mono tabular-nums text-slate-400">
                            Qty: <strong className="text-sky-400">{cartItem.requestedQuantity}</strong> <span className="text-slate-500">{cartItem.unit || "unit(s)"}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemoveFromCart(idx)}
                            className="p-1.5 text-slate-500 hover:text-rose-400 rounded-sm hover:bg-rose-500/10 transition-colors"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Final Submit Button */}
                <div className="pt-2">
                  <button
                    type="submit"
                    disabled={isSubmitting || requestCart.length === 0}
                    className="w-full py-2.5 px-5 bg-sky-600 hover:bg-sky-500 text-white text-xs font-bold uppercase tracking-[0.06em] rounded-sm transition-colors disabled:opacity-40 flex items-center justify-center space-x-2"
                  >
                    {isSubmitting ? (
                      <span>Submitting Requisition to HQ...</span>
                    ) : (
                      <>
                        <Send className="w-3.5 h-3.5" />
                        <span>Submit Requisition to Headquarters</span>
                      </>
                    )}
                  </button>
                </div>
              </div>
            </div>
          </form>
        </div>
      )}

      {/* TAB 2: HISTORY & TRACKER */}
      {activeTab === "history" && (
        <div className="space-y-4">
          {/* Controls Bar */}
          <div className="bg-slate-900 p-3.5 rounded-sm border border-slate-800 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="relative w-full sm:w-80">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-3 top-2.5" />
                <input
                  type="text"
                  placeholder="Search branch name, ID, or items..."
                  value={historySearch}
                  onChange={(e) => setHistorySearch(e.target.value)}
                  className="w-full pl-8 pr-3 py-2 bg-slate-950 border border-slate-700/80 rounded-sm text-xs text-slate-100 placeholder:text-slate-600 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                />
              </div>

              <div className="flex items-center space-x-2 w-full sm:w-auto">
                <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500">Status:</span>
                <select
                  value={historyFilterStatus}
                  onChange={(e) => setHistoryFilterStatus(e.target.value)}
                  className="p-2 border border-slate-700/80 rounded-sm text-xs text-slate-100 bg-slate-950 focus:border-sky-500 focus:ring-1 focus:ring-sky-500 outline-none"
                >
                  <option value="All">All Statuses</option>
                  <option value="Pending HQ Review">Pending HQ Review</option>
                  <option value="Approved &amp; Dispatched">Approved &amp; Dispatched</option>
                  <option value="Completed">Completed</option>
                  <option value="Declined">Declined</option>
                  <option value="Cancelled">Cancelled</option>
                </select>
              </div>
            </div>

            {/* Non-Admin/Manager/CEO Branch Isolation Notice Banner */}
            {!canViewAllRequisitions && (
              <div className="bg-amber-500/10 border border-amber-500/30 p-3 rounded-sm flex items-center justify-between gap-3 text-xs text-amber-200">
                <div className="flex items-center space-x-2.5">
                  <ShieldCheck className="w-4 h-4 text-amber-400 shrink-0" />
                  <div>
                    <div className="font-bold text-amber-300">
                      {user
                        ? `Branch Scoped: ${userBranch}${userBranchCode ? ` (${userBranchCode})` : ""}`
                        : "Sign In Required to View Branch Requisitions"}
                    </div>
                    <div className="text-[11px] text-amber-200/80">
                      {user
                        ? "Showing requisitions for your assigned branch only."
                        : "Sign in with your branch account to track your requests."}
                    </div>
                  </div>
                </div>
                <span className="hidden sm:inline-block font-mono text-[10px] text-amber-300 tabular-nums shrink-0">
                  {userAccessibleHistory.length} req
                </span>
              </div>
            )}

            {/* Branch Filter Chips */}
            {canViewAllRequisitions ? (
              <div className="flex items-center gap-1.5 overflow-x-auto pt-1 pb-0.5">
                <span className="text-[10px] text-slate-500 font-semibold uppercase tracking-[0.06em] shrink-0 mr-1">Branch:</span>
                <button
                  type="button"
                  onClick={() => setHistoryFilterBranch("All")}
                  className={`px-2.5 py-1 rounded-sm text-[11px] font-semibold transition-colors shrink-0 border tabular-nums ${
                    historyFilterBranch === "All"
                      ? "bg-sky-600 border-sky-500 text-white"
                      : "bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-800"
                  }`}
                >
                  All ({history.length})
                </button>
                {BRANCH_LIST.map((b) => {
                  const count = history.filter((h) => h.branchName === b.name || h.branchCode === b.code).length;
                  const isSelected = historyFilterBranch === b.name;
                  return (
                    <button
                      key={b.code}
                      type="button"
                      onClick={() => setHistoryFilterBranch(b.name)}
                      className={`px-2.5 py-1 rounded-sm text-[11px] font-semibold transition-colors shrink-0 flex items-center space-x-1.5 border tabular-nums ${
                        isSelected
                          ? "bg-sky-600 border-sky-500 text-white"
                          : "bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-800"
                      }`}
                    >
                      <span>{b.name}</span>
                      <span className="font-mono text-[10px] opacity-80">{count}</span>
                    </button>
                  );
                })}
              </div>
            ) : user ? (
              <div className="flex items-center space-x-2 pt-0.5 text-[11px] text-slate-400">
                <span className="uppercase tracking-[0.06em] text-[10px] text-slate-500 font-semibold">Branch:</span>
                <span className="inline-flex items-center gap-1.5 text-slate-200 font-semibold tabular-nums">
                  <Store className="w-3.5 h-3.5 text-sky-400" />
                  {userBranch}{userBranchCode ? ` (${userBranchCode})` : ""}
                  <span className="text-slate-600">·</span>
                  <span className="font-mono text-[10px] text-sky-400">{userAccessibleHistory.length} req</span>
                </span>
              </div>
            ) : null}
          </div>

          {historyActionNotice && (
            <div
              className={`p-3 rounded-sm border text-xs flex items-center justify-between gap-2 ${
                historyActionNotice.type === "success"
                  ? "bg-emerald-500/10 border-emerald-500/30 text-emerald-300"
                  : "bg-rose-500/10 border-rose-500/30 text-rose-300"
              }`}
            >
              <span>{historyActionNotice.text}</span>
              <button
                type="button"
                onClick={() => setHistoryActionNotice(null)}
                className="text-current opacity-70 hover:opacity-100 cursor-pointer shrink-0"
                aria-label="Dismiss notice"
              >
                &times;
              </button>
            </div>
          )}

          {/* History List */}
          {isLoadingHistory ? (
            <div className="p-10 text-center text-slate-500 font-mono text-xs uppercase tracking-[0.06em]">
              Loading branch requisitions...
            </div>
          ) : filteredHistory.length === 0 ? (
            <div className="p-10 text-center bg-slate-900 rounded-sm border border-slate-800 text-slate-500 text-xs space-y-2">
              <FileText className="w-8 h-8 mx-auto text-slate-600" />
              <div>
                {!user && !canViewAllRequisitions
                  ? "Sign in with your branch employee account to view requisitions submitted by your branch."
                  : "No branch requisitions found matching your filter criteria."}
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredHistory.map((req) => {
                const isApproved = req.status === "Approved & Dispatched";
                const isDeclined = req.status === "Declined";
                const isCancelled = req.status === "Cancelled";
                const isShipped =
                  req.shippingStatus === "Dispatched" ||
                  req.shippingStatus === "Shipped Out & En Route";
                const isDelivered = req.shippingStatus === "Delivered" || req.status === "Completed";
                const notifList = req.notifications || [];
                const isExpanded = expandedNotifReqIds[req.id];
                const showCancelBtn = Boolean(user || isAdmin) && !isCancelled && !isDelivered;
                const showDeleteBtn = canDeleteRequisition && (isCancelled || isDelivered);

                return (
                  <div
                    key={req.id}
                    className="bg-slate-900 p-4 rounded-sm border border-slate-800 space-y-3.5"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 border-b border-slate-800 pb-3">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span className="font-mono font-bold text-white text-sm">{req.id}</span>
                          <span className="text-slate-600">·</span>
                          <span className="text-[11px] font-semibold text-slate-300">
                            {req.branchName} <span className="font-mono text-slate-500">({req.branchCode})</span>
                          </span>
                          {req.shippingStatus && (
                            <>
                              <span className="text-slate-600">·</span>
                              <span
                                className={`font-mono text-[10px] inline-flex items-center gap-1 ${
                                  isShipped
                                    ? "text-sky-400"
                                    : isDelivered
                                    ? "text-emerald-400"
                                    : "text-amber-400"
                                }`}
                              >
                                <Truck className="w-3 h-3" />
                                {req.shippingStatus}
                              </span>
                            </>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span>By <strong className="text-slate-300">{req.requesterName}</strong> ({req.requesterEmail})</span>
                          <span className="text-slate-700">·</span>
                          <span className="font-mono">{new Date(req.createdAt).toLocaleDateString()}</span>
                          <span className="text-slate-700">·</span>
                          <span>Due: <strong className="font-mono text-slate-300">{req.requiredByDate}</strong></span>
                        </div>
                      </div>

                      <div className="flex items-center gap-x-3 text-[10px] font-mono uppercase tracking-[0.06em] shrink-0">
                        <span
                          className={
                            req.priority === "Emergency Restock"
                              ? "text-rose-400 font-bold"
                              : req.priority === "High Priority"
                              ? "text-amber-400 font-bold"
                              : "text-sky-400"
                          }
                        >
                          {req.priority}
                        </span>
                        <span className="text-slate-700">·</span>
                        <span
                          className={`font-bold ${
                            isApproved
                              ? "text-emerald-400"
                              : isDeclined || isCancelled
                              ? "text-rose-400"
                              : "text-amber-400"
                          }`}
                        >
                          {req.status}
                        </span>
                      </div>
                    </div>

                    {/* LIVE DISPATCH & SHIPPING TRACKER BANNER */}
                    {(isApproved || req.shippingStatus || req.courierName) && (
                      <div className={`p-3 rounded-sm border flex flex-col md:flex-row md:items-center justify-between gap-2.5 ${
                        isShipped
                          ? "bg-sky-500/10 border-sky-500/30"
                          : isDelivered
                          ? "bg-emerald-500/10 border-emerald-500/30"
                          : "bg-slate-950 border-slate-800"
                      }`}>
                        <div className="flex items-center space-x-2.5">
                          <div className={`w-8 h-8 rounded-sm flex items-center justify-center shrink-0 ${
                            isShipped ? "bg-sky-500/20 text-sky-400" : isDelivered ? "bg-emerald-500/20 text-emerald-400" : "bg-slate-800 text-sky-400"
                          }`}>
                            <Truck className="w-4 h-4" />
                          </div>
                          <div>
                            <div className="font-bold text-xs text-white flex flex-wrap items-center gap-x-1.5">
                              <span>Dispatch:</span>
                              <span className={isShipped ? "text-sky-400" : isDelivered ? "text-emerald-400" : "text-slate-300"}>
                                {req.shippingStatus || "Approved - Warehouse Preparation"}
                              </span>
                            </div>
                            <div className="text-[11px] text-slate-400 mt-0.5 flex flex-wrap items-center gap-x-2">
                              <span>Courier: <strong className="text-slate-200">{req.courierName || "GELV Logistics Fleet"}</strong></span>
                              <span className="text-slate-700">·</span>
                              <span>Tracking: <span className="font-mono text-amber-300">{req.trackingNumber || "Pending Waybill"}</span></span>
                              <span className="text-slate-700">·</span>
                              <span>ETA: <strong className="text-slate-200">{req.estimatedDeliveryDate || "In Schedule"}</strong></span>
                            </div>
                          </div>
                        </div>

                        {req.shippedAt && (
                          <div className="text-[10px] font-mono text-sky-300 self-start md:self-auto shrink-0">
                            Dispatched: {new Date(req.shippedAt).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                          </div>
                        )}
                      </div>
                    )}

                    {/* HQ NOTIFICATIONS & DISPATCH NOTICES ACCORDION */}
                    {notifList.length > 0 && (
                      <div className="bg-slate-950 border border-slate-800 rounded-sm p-3 space-y-2.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center space-x-2">
                            <Bell className="w-3.5 h-3.5 text-sky-400" />
                            <span className="font-semibold text-[11px] uppercase tracking-[0.05em] text-slate-200 tabular-nums">
                              HQ Notices ({notifList.length})
                            </span>
                          </div>

                          <button
                            type="button"
                            onClick={() =>
                              setExpandedNotifReqIds((prev) => ({
                                ...prev,
                                [req.id]: !prev[req.id],
                              }))
                            }
                            className="text-[11px] font-semibold text-sky-400 hover:text-sky-300 flex items-center space-x-1"
                          >
                            <span>{isExpanded ? "Hide Details" : "View All"}</span>
                            {isExpanded ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                          </button>
                        </div>

                        {/* Latest notification */}
                        <div className={`p-2.5 rounded-sm border space-y-1 ${
                          notifList[0].type === "Request Declined"
                            ? "bg-rose-500/10 border-rose-500/30"
                            : "bg-slate-900 border-slate-800"
                        }`}>
                          <div className="flex items-center justify-between text-[10px] font-mono">
                            <span className={notifList[0].type === "Request Declined" ? "text-rose-400 font-bold" : "text-sky-400"}>
                              {notifList[0].type}
                            </span>
                            <span className="text-slate-500">
                              {new Date(notifList[0].timestamp).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                            </span>
                          </div>
                          <div className={`font-semibold text-xs ${
                            notifList[0].type === "Request Declined" ? "text-rose-200" : "text-slate-100"
                          }`}>{notifList[0].title}</div>
                          <p className={`text-[11px] whitespace-pre-line leading-relaxed ${
                            notifList[0].type === "Request Declined" ? "text-rose-200/80" : "text-slate-400"
                          }`}>
                            {notifList[0].message}
                          </p>
                          <div className="text-[10px] font-mono text-slate-500 pt-0.5">
                            From: {notifList[0].sentBy} · To: {notifList[0].recipientEmail}
                          </div>
                        </div>

                        {isExpanded && notifList.length > 1 && (
                          <div className="space-y-1.5 pt-2 border-t border-slate-800">
                            {notifList.slice(1).map((notif) => (
                              <div key={notif.id} className={`p-2.5 rounded-sm border space-y-1 text-[11px] ${
                                notif.type === "Request Declined"
                                  ? "bg-rose-500/10 border-rose-500/30"
                                  : "bg-slate-900 border-slate-800"
                              }`}>
                                <div className="flex items-center justify-between text-[10px] font-mono">
                                  <span className={notif.type === "Request Declined" ? "text-rose-400 font-bold" : "text-slate-400"}>
                                    {notif.type}
                                  </span>
                                  <span className="text-slate-500">
                                    {new Date(notif.timestamp).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                                  </span>
                                </div>
                                <div className="font-semibold text-slate-200">{notif.title}</div>
                                <p className="text-slate-400 whitespace-pre-line leading-relaxed">{notif.message}</p>
                                <div className="text-[10px] font-mono text-slate-500">
                                  From: {notif.sentBy}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}

                    {/* Requisition Items Table */}
                    <div className="space-y-1.5">
                      <div className="text-[10px] font-semibold text-slate-400 uppercase tracking-[0.06em] tabular-nums">
                        Material Items ({req.items.length})
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
                        {req.items.map((item, i) => (
                          <div key={i} className="p-2.5 rounded-sm border border-slate-800 bg-slate-950 text-xs flex justify-between items-center gap-2">
                            <div className="space-y-0.5 min-w-0">
                              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[10px] font-mono">
                                {item.priority && (
                                  <span
                                    className={
                                      item.priority === "Emergency Restock"
                                        ? "text-rose-400 font-bold"
                                        : item.priority === "High Priority"
                                        ? "text-amber-400 font-bold"
                                        : "text-emerald-400"
                                    }
                                  >
                                    {item.priority === "Emergency Restock" ? "EMERGENCY" : item.priority === "High Priority" ? "HIGH" : "NORMAL"}
                                  </span>
                                )}
                                {item.isCustom && (
                                  <>
                                    <span className="text-slate-700">·</span>
                                    <span className="text-sky-400 font-bold">CUSTOM</span>
                                  </>
                                )}
                                <span className="text-slate-700">·</span>
                                <span className="text-slate-400">{item.category}</span>
                                {item.brand && (
                                  <>
                                    <span className="text-slate-700">·</span>
                                    <span className="text-slate-300">{item.brand}</span>
                                  </>
                                )}
                                {item.sku && (
                                  <>
                                    <span className="text-slate-700">·</span>
                                    <span className="text-amber-400">{item.sku}</span>
                                  </>
                                )}
                              </div>
                              <div className="font-semibold text-white text-xs truncate">{item.itemTitle}</div>
                              <div className="text-[10px] text-slate-500">{item.dimensions || item.specs || "Standard"}</div>
                              {item.notes && <div className="text-[10px] text-sky-400/90 italic">&ldquo;{item.notes}&rdquo;</div>}
                            </div>
                            <span className="font-mono font-bold text-sky-400 tabular-nums shrink-0 text-xs">
                              {item.requestedQuantity} <span className="text-[10px] font-normal text-slate-500">{item.unit || "u"}</span>
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>

                    {/* Remarks & HQ Notes */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs bg-slate-950 p-3 rounded-sm border border-slate-800">
                      <div>
                        <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500 block">Branch Remarks</span>
                        <p className="text-slate-300 mt-0.5 text-[11px]">{req.purpose || "N/A"}</p>
                      </div>
                      <div>
                        <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-500 block">HQ Operations Notes</span>
                        <p className="text-slate-300 mt-0.5 text-[11px]">{req.hqNotes || (isApproved ? "Approved and dispatched from HQ Warehouse." : "Awaiting HQ Admin review.")}</p>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2 border-t border-slate-800">
                      <div className="flex items-center space-x-1.5 text-slate-500 text-[11px]">
                        <Mail className="w-3.5 h-3.5 text-amber-400 shrink-0" />
                        <span>HQ: <strong className="text-slate-300">{getRequisitionTargetDisplay(req.requesterEmail, user?.email)}</strong></span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        {gmailSentMap[req.id] || req.emailSentAt ? (
                          <span className="inline-flex items-center space-x-1 text-emerald-400 text-[10px] font-mono">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Sent via Gmail</span>
                          </span>
                        ) : (
                          <span className="inline-flex items-center space-x-1 text-amber-400 text-[10px] font-mono">
                            <Mail className="w-3 h-3" />
                            <span>Not emailed yet</span>
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => openGmailConfirmDialog(req)}
                          className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold uppercase tracking-[0.04em] rounded-sm transition-colors"
                        >
                          <Mail className="w-3.5 h-3.5" />
                          <span>{gmailSentMap[req.id] || req.emailSentAt ? "Resend via Gmail" : "Send via Gmail"}</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleDownloadReqPdf(req)}
                          className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-100 text-[11px] font-semibold uppercase tracking-[0.04em] rounded-sm transition-colors"
                        >
                          <Download className="w-3.5 h-3.5 text-sky-400" />
                          <span>PDF Slip</span>
                        </button>

                        {(showCancelBtn || showDeleteBtn) && (
                          <button
                            type="button"
                            onClick={() => {
                              setCancelReason("");
                              setHistoryActionNotice(null);
                              setManageTargetReq(req);
                            }}
                            className="inline-flex items-center space-x-1.5 px-3 py-1.5 bg-rose-500/10 hover:bg-rose-500/20 border border-rose-500/40 text-rose-400 text-[11px] font-semibold uppercase tracking-[0.04em] rounded-sm transition-colors cursor-pointer"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>{showDeleteBtn ? "Delete" : "Cancel"}</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* GMAIL SEND CONFIRMATION MODAL */}
      {gmailConfirmModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-slate-900 rounded-sm border border-slate-700/80 w-full max-w-xl p-5 space-y-4 shadow-2xl text-xs">
            <div className="flex items-start justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center space-x-2.5">
                <div className="w-8 h-8 rounded-sm bg-sky-600/20 border border-sky-500/40 text-sky-400 flex items-center justify-center shrink-0">
                  <Mail className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-white">
                    Confirm &amp; Send via Gmail
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Request filed &amp; PDF downloaded. Click below to email it with the PDF attached
                    {user?.email ? ` from ${user.email}` : " from your Google account"}.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => !isSendingGmail && setGmailConfirmModal(null)}
                className="text-slate-400 hover:text-white font-bold text-lg px-1 leading-none"
                aria-label="Cancel Gmail send"
              >
                &times;
              </button>
            </div>

            {gmailSendError && (
              <div className="p-3 rounded-sm bg-rose-500/10 border border-rose-500/30 text-rose-200 flex items-start space-x-2">
                <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <div>{gmailSendError}</div>
                  {needsGmailReconnect && (
                    <div className="text-[10px] text-rose-300/90">
                      When the Google permission window opens, check the box to allow sending email on your behalf.
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">To (HQ Gmail)</label>
                  <input
                    type="text"
                    value={gmailConfirmModal.to}
                    onChange={(e) =>
                      setGmailConfirmModal((prev) => (prev ? { ...prev, to: e.target.value } : null))
                    }
                    placeholder="jade.gelv8@gmail.com, admingelv@gmail.com"
                    className="w-full p-2 border border-slate-700/80 rounded-sm text-slate-100 bg-slate-950 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">CC (Optional)</label>
                  <input
                    type="text"
                    value={gmailConfirmModal.cc}
                    onChange={(e) =>
                      setGmailConfirmModal((prev) => (prev ? { ...prev, cc: e.target.value } : null))
                    }
                    placeholder="branch@gmail.com"
                    className="w-full p-2 border border-slate-700/80 rounded-sm text-slate-100 bg-slate-950 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">Subject</label>
                <input
                  type="text"
                  value={gmailConfirmModal.subject}
                  onChange={(e) =>
                    setGmailConfirmModal((prev) => (prev ? { ...prev, subject: e.target.value } : null))
                  }
                  className="w-full p-2 border border-slate-700/80 rounded-sm font-semibold text-slate-100 bg-slate-950 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                />
              </div>

              <div className="flex items-center justify-between p-2.5 rounded-sm bg-emerald-500/10 border border-emerald-500/30 text-emerald-200">
                <div className="flex items-center space-x-2 min-w-0">
                  <FileText className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span className="font-mono font-semibold truncate">{gmailConfirmModal.pdfRes.filename}</span>
                </div>
                <button
                  type="button"
                  onClick={() => downloadPdfResult(gmailConfirmModal.pdfRes)}
                  className="text-emerald-300 hover:text-white font-semibold underline shrink-0 ml-2"
                >
                  Save Copy
                </button>
              </div>

              <div>
                <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">Message Body</label>
                <textarea
                  rows={6}
                  value={gmailConfirmModal.body}
                  onChange={(e) =>
                    setGmailConfirmModal((prev) => (prev ? { ...prev, body: e.target.value } : null))
                  }
                  className="w-full p-2.5 border border-slate-700/80 rounded-sm font-mono text-[11px] text-slate-200 bg-slate-950 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-slate-800">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px]">
                <a
                  href={buildGmailWebComposeUrl({
                    to: gmailConfirmModal.to,
                    cc: gmailConfirmModal.cc || undefined,
                    subject: gmailConfirmModal.subject,
                    body: gmailConfirmModal.body,
                  })}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center space-x-1 text-sky-400 hover:text-sky-300 underline font-medium"
                >
                  <span>Open in Gmail Web</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
                <a
                  href={`mailto:${encodeURIComponent(gmailConfirmModal.to)}?${
                    gmailConfirmModal.cc ? `cc=${encodeURIComponent(gmailConfirmModal.cc)}&` : ""
                  }subject=${encodeURIComponent(gmailConfirmModal.subject)}&body=${encodeURIComponent(
                    gmailConfirmModal.body
                  )}`}
                  className="text-slate-400 hover:text-sky-400 underline"
                >
                  Mail app
                </a>
              </div>

              <div className="flex items-center space-x-2">
                <button
                  type="button"
                  disabled={isSendingGmail}
                  onClick={() => setGmailConfirmModal(null)}
                  className="px-3.5 py-1.5 rounded-sm border border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700 font-semibold disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={isSendingGmail || !gmailConfirmModal.to.trim()}
                  onClick={handleConfirmSendGmail}
                  className="px-4 py-1.5 rounded-sm bg-sky-600 hover:bg-sky-500 disabled:opacity-50 text-white font-semibold uppercase tracking-[0.04em] flex items-center space-x-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>
                    {isSendingGmail
                      ? "Sending..."
                      : needsGmailReconnect
                      ? "Reconnect Gmail & Send"
                      : hasGmailAccess
                      ? "Send via Gmail"
                      : "Connect & Send"}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* CANCEL / DELETE REQUISITION CONFIRMATION MODAL */}
      {manageTargetReq && (() => {
        const canCancelTarget =
          manageTargetReq.status !== "Cancelled" &&
          manageTargetReq.status !== "Completed" &&
          manageTargetReq.shippingStatus !== "Delivered";
        const canDeleteTarget = canDeleteRequisition && !canCancelTarget;
        const actorCtx = {
          userEmail: user?.email,
          userName: user?.name || user?.email,
          userRole: user?.role,
          userBranchCode: user?.branchCode,
          userBranchName: user?.branchName,
          isAdmin,
        };

        const handleCancelRequest = async () => {
          if (isMutatingReq) return;
          setIsMutatingReq(true);
          setHistoryActionNotice(null);
          try {
            const updated = await cancelBranchRequestWithFallback(
              manageTargetReq,
              actorCtx,
              cancelReason
            );
            setHistory((prev) =>
              prev.map((r) => (r.id === updated.id ? updated : r))
            );
            setHistoryActionNotice({
              type: "success",
              text: canDeleteRequisition
                ? `Requisition ${updated.id} has been marked as Cancelled. Click "Delete" to remove it permanently.`
                : `Requisition ${updated.id} has been marked as Cancelled.`,
            });
            setManageTargetReq(null);
            setCancelReason("");
          } catch (err: any) {
            setHistoryActionNotice({
              type: "error",
              text: err?.message || "Could not cancel this requisition.",
            });
          } finally {
            setIsMutatingReq(false);
          }
        };

        const handleDeleteRequest = async () => {
          if (isMutatingReq || !canDeleteTarget) return;
          setIsMutatingReq(true);
          setHistoryActionNotice(null);
          try {
            await deleteBranchRequestWithFallback(manageTargetReq.id, actorCtx);
            setHistory((prev) => prev.filter((r) => r.id !== manageTargetReq.id));
            setHistoryActionNotice({
              type: "success",
              text: `Requisition ${manageTargetReq.id} has been permanently deleted.`,
            });
            setManageTargetReq(null);
            setCancelReason("");
          } catch (err: any) {
            setHistoryActionNotice({
              type: "error",
              text: err?.message || "Could not delete this requisition.",
            });
          } finally {
            setIsMutatingReq(false);
          }
        };

        return (
          <div
            onClick={() => {
              if (!isMutatingReq) setManageTargetReq(null);
            }}
            className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[1px] flex items-center justify-center p-4"
          >
            <div
              role="dialog"
              aria-label={canCancelTarget ? "Cancel requisition" : "Delete requisition"}
              onClick={(e) => e.stopPropagation()}
              className="w-full max-w-md bg-slate-900 border border-slate-700 rounded-sm shadow-2xl p-5 space-y-4 text-xs"
            >
              <div className="flex items-start justify-between gap-2 border-b border-slate-800 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-white flex items-center gap-2">
                    <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
                    <span>
                      {canCancelTarget
                        ? `Cancel Requisition ${manageTargetReq.id}`
                        : `Delete Requisition ${manageTargetReq.id}`}
                    </span>
                  </h3>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    {manageTargetReq.branchName} · {manageTargetReq.items.length} item(s) · Status: {manageTargetReq.status}
                  </p>
                </div>
                <button
                  type="button"
                  disabled={isMutatingReq}
                  onClick={() => setManageTargetReq(null)}
                  className="text-slate-400 hover:text-white text-lg leading-none cursor-pointer disabled:opacity-50"
                  aria-label="Close modal"
                >
                  &times;
                </button>
              </div>

              {canCancelTarget && (
                <div className="space-y-1.5">
                  <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400">
                    Reason for Cancelling (Optional)
                  </label>
                  <textarea
                    rows={2}
                    value={cancelReason}
                    onChange={(e) => setCancelReason(e.target.value)}
                    maxLength={300}
                    placeholder="e.g. No longer needed, submitted duplicate request..."
                    className="w-full p-2 rounded-sm bg-slate-950 border border-slate-700/80 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-500 outline-none"
                  />
                </div>
              )}

              <div className="space-y-2">
                {canCancelTarget && (
                  <button
                    type="button"
                    disabled={isMutatingReq}
                    onClick={handleCancelRequest}
                    className="w-full px-3.5 py-2.5 rounded-sm bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/40 text-amber-300 text-left transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <div className="font-bold flex items-center gap-1.5">
                      <XCircle className="w-3.5 h-3.5 shrink-0" />
                      <span>{isMutatingReq ? "Processing..." : "Cancel Request"}</span>
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">
                      Keeps this request in history marked as Cancelled for reference.
                    </div>
                  </button>
                )}

                {canDeleteTarget && (
                  <button
                    type="button"
                    disabled={isMutatingReq}
                    onClick={handleDeleteRequest}
                    className="w-full px-3.5 py-2.5 rounded-sm bg-rose-600 hover:bg-rose-500 text-white text-left transition-colors cursor-pointer disabled:opacity-50"
                  >
                    <div className="font-bold flex items-center gap-1.5">
                      <Trash2 className="w-3.5 h-3.5 shrink-0" />
                      <span>{isMutatingReq ? "Processing..." : "Delete Request Permanently"}</span>
                    </div>
                    <div className="text-[10px] text-white/85 mt-0.5">
                      Removes this requisition completely from history and storage.
                    </div>
                  </button>
                )}
              </div>

              <div className="pt-2 border-t border-slate-800 flex justify-end">
                <button
                  type="button"
                  disabled={isMutatingReq}
                  onClick={() => setManageTargetReq(null)}
                  className="px-3.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold cursor-pointer disabled:opacity-50"
                >
                  {canCancelTarget ? "Keep Request" : "Close"}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
