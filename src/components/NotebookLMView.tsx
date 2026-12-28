import React, { useEffect, useMemo, useRef, useState } from "react";
import { jsPDF } from "jspdf";
import type {
  AdItem,
  BranchRequest,
  EmployeeAccount,
  GoogleUser,
  NotebookChatMessage,
  NotebookSource,
  NotebookStudioNote,
  NotebookWorkspace,
  StockAuditLog,
} from "../types";
import {
  askNotebook,
  buildNotebookMarkdownBundle,
  createNotebookWorkspace,
  deleteNotebookWorkspace,
  fetchAuditLogsForNotebook,
  fetchNotebooks,
  generateNotebookAudioOverview,
  generateNotebookStudio,
  saveNotebookWorkspace,
} from "../utils/notebookStore";
import { fetchBranchRequestsWithFallback } from "../utils/branchRequestStore";
import { fetchEmployeeDirectory, readLocalEmployees } from "../utils/employeeStore";
import { useAuth } from "../context/AuthContext";
import { buildAdminSubStrainHeaders } from "../admin/adminApiClient";
import { SheetsAuthError } from "../utils/googleSheetsService";
import {
  createAndExportMaterialReportPdf,
  formatSheetsConnectError,
  type MaterialReportSheetResult,
} from "../utils/materialReportSheetsExport";
import type { NotebookReportMode } from "../utils/staticNotebookEngine";
import {
  BookOpen,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Headphones,
  ListChecks,
  Loader2,
  MessageSquare,
  Play,
  Plus,
  Send,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Users,
  X,
  AlertCircle,
  BarChart3,
  BookmarkPlus,
  ClipboardList,
  HelpCircle,
  Package,
  Table2,
} from "lucide-react";
import { MaterialReportSheet } from "./MaterialReportSheet";

interface NotebookLMViewProps {
  items: AdItem[];
  user: GoogleUser | null;
}

const SUGGESTED_PROMPTS = [
  "Generate an employee management report with roles, statuses, and branch headcount.",
  "Generate an inventory stocks report highlighting critical and low-stock SKUs.",
  "Generate a branch requisitions report with pending HQ approvals and priorities.",
  "Generate a combined operations report covering employees, inventory, and requisitions.",
];

function renderSourceIcon(type: NotebookSource["type"]) {
  switch (type) {
    case "portal_inventory":
      return <ClipboardList className="w-3.5 h-3.5 text-emerald-400 shrink-0" />;
    case "portal_requests":
      return <ListChecks className="w-3.5 h-3.5 text-amber-400 shrink-0" />;
    case "portal_employees":
      return <Users className="w-3.5 h-3.5 text-cyan-400 shrink-0" />;
    case "portal_logs":
      return <FileText className="w-3.5 h-3.5 text-blue-400 shrink-0" />;
    case "portal_branches":
      return <BookOpen className="w-3.5 h-3.5 text-sky-400 shrink-0" />;
    default:
      return <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />;
  }
}

export const NotebookLMView: React.FC<NotebookLMViewProps> = ({ items, user }) => {
  const { isAdmin, hasSheetsAccess, getSheetsAccessToken, connectGoogleSheets, clearSheetsToken } = useAuth();
  const [notebooks, setNotebooks] = useState<NotebookWorkspace[]>([]);
  const [activeId, setActiveId] = useState<string>("");
  const [isLoadingList, setIsLoadingList] = useState<boolean>(true);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [exportingNoteId, setExportingNoteId] = useState<string | null>(null);
  const [needsSheetsReconnect, setNeedsSheetsReconnect] = useState<boolean>(false);
  const [lastSheetExport, setLastSheetExport] = useState<MaterialReportSheetResult | null>(null);

  // Add Source / New Notebook modals
  const [showAddSource, setShowAddSource] = useState<boolean>(false);
  const [newSourceTitle, setNewSourceTitle] = useState<string>("");
  const [newSourceContent, setNewSourceContent] = useState<string>("");
  const [showNewNotebook, setShowNewNotebook] = useState<boolean>(false);
  const [newNotebookTitle, setNewNotebookTitle] = useState<string>("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Chat state
  const [question, setQuestion] = useState<string>("");
  const [isAsking, setIsAsking] = useState<boolean>(false);
  const chatEndRef = useRef<HTMLDivElement | null>(null);

  // Studio state
  const [generatingMode, setGeneratingMode] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [expandedTranscriptId, setExpandedTranscriptId] = useState<string | null>(null);
  const [backendMode, setBackendMode] = useState<"live" | "static">("live");
  const [branchRequests, setBranchRequests] = useState<BranchRequest[]>([]);
  const [auditLogs, setAuditLogs] = useState<StockAuditLog[]>([]);
  const [employees, setEmployees] = useState<EmployeeAccount[]>([]);
  const [speakingNoteId, setSpeakingNoteId] = useState<string | null>(null);
  const [showMaterialSheet, setShowMaterialSheet] = useState<boolean>(true);
  const [isRefreshingSheet, setIsRefreshingSheet] = useState<boolean>(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setIsLoadingList(true);
      try {
        const adminHeaders = buildAdminSubStrainHeaders(user, isAdmin);
        const [{ notebooks: list, backendMode: mode }, reqs, logs, emps] = await Promise.all([
          fetchNotebooks(),
          fetchBranchRequestsWithFallback({
            canViewAllRequisitions: true,
            userEmail: user?.email,
            userRole: user?.role,
            userBranchCode: user?.branchCode,
            userBranchName: user?.branchName,
            isAdmin,
          }).catch(() => [] as BranchRequest[]),
          fetchAuditLogsForNotebook(adminHeaders).catch(() => [] as StockAuditLog[]),
          fetchEmployeeDirectory(adminHeaders).catch(() => readLocalEmployees()),
        ]);
        if (!cancelled) {
          setNotebooks(list);
          setBackendMode(mode);
          setBranchRequests(reqs);
          setAuditLogs(logs);
          setEmployees(emps);
          if (list.length > 0) {
            setActiveId(list[0].id);
          }
        }
      } catch (err: any) {
        if (!cancelled) setErrorBanner(err?.message || "Could not load notebooks.");
      } finally {
        if (!cancelled) setIsLoadingList(false);
      }
    })();
    return () => {
      cancelled = true;
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, [user?.email, user?.role, user?.branchCode, user?.branchName, isAdmin]);

  const handleRefreshMaterialData = async () => {
    setIsRefreshingSheet(true);
    try {
      const adminHeaders = buildAdminSubStrainHeaders(user, isAdmin);
      const [reqs, logs] = await Promise.all([
        fetchBranchRequestsWithFallback({
          canViewAllRequisitions: true,
          userEmail: user?.email,
          userRole: user?.role,
          userBranchCode: user?.branchCode,
          userBranchName: user?.branchName,
          isAdmin,
        }).catch(() => branchRequests),
        fetchAuditLogsForNotebook(adminHeaders).catch(() => auditLogs),
      ]);
      setBranchRequests(reqs);
      setAuditLogs(logs);
      showTransientNotice("Refreshed material stock changes sheet");
    } finally {
      setIsRefreshingSheet(false);
    }
  };

  const staticContext = useMemo(
    () => ({ items, branchRequests, auditLogs, employees }),
    [items, branchRequests, auditLogs, employees]
  );

  const activeNotebook = useMemo(
    () => notebooks.find((n) => n.id === activeId) || notebooks[0] || null,
    [notebooks, activeId]
  );

  const enabledSourcesCount = useMemo(
    () => (activeNotebook ? activeNotebook.sources.filter((s) => s.enabled).length : 0),
    [activeNotebook]
  );

  const showTransientNotice = (msg: string) => {
    setStatusNotice(msg);
    setTimeout(() => {
      setStatusNotice((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const persistNotebookUpdate = async (updated: NotebookWorkspace) => {
    setNotebooks((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    await saveNotebookWorkspace(updated);
  };

  const handleToggleSource = async (sourceId: string) => {
    if (!activeNotebook) return;
    const nextSources = activeNotebook.sources.map((s) =>
      s.id === sourceId ? { ...s, enabled: !s.enabled } : s
    );
    await persistNotebookUpdate({ ...activeNotebook, sources: nextSources });
  };

  const handleRemoveSource = async (sourceId: string) => {
    if (!activeNotebook) return;
    const nextSources = activeNotebook.sources.filter((s) => s.id !== sourceId);
    await persistNotebookUpdate({ ...activeNotebook, sources: nextSources });
  };

  const handleAddNoteSource = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeNotebook || !newSourceTitle.trim() || !newSourceContent.trim()) return;
    const src: NotebookSource = {
      id: `src-${Date.now()}`,
      title: newSourceTitle.trim().slice(0, 100),
      type: "note",
      content: newSourceContent.trim().slice(0, 20000),
      enabled: true,
      addedAt: new Date().toISOString(),
    };
    await persistNotebookUpdate({
      ...activeNotebook,
      sources: [...activeNotebook.sources, src],
    });
    setNewSourceTitle("");
    setNewSourceContent("");
    setShowAddSource(false);
    showTransientNotice(`Added source "${src.title}"`);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !activeNotebook) return;
    try {
      const text = await file.text();
      const src: NotebookSource = {
        id: `src-file-${Date.now()}`,
        title: file.name,
        type: "file",
        content: text.slice(0, 20000),
        enabled: true,
        addedAt: new Date().toISOString(),
      };
      await persistNotebookUpdate({
        ...activeNotebook,
        sources: [...activeNotebook.sources, src],
      });
      showTransientNotice(`Imported "${file.name}" into sources`);
    } catch {
      setErrorBanner("Could not read uploaded file. Please use a plain text, CSV, Markdown, or JSON file.");
    } finally {
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  };

  const handleCreateNotebook = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newNotebookTitle.trim()) return;
    setErrorBanner(null);
    try {
      const created = await createNotebookWorkspace(
        newNotebookTitle.trim(),
        "",
        user ? `${user.name} (${user.email})` : "Portal User"
      );
      setNotebooks((prev) => [created, ...prev]);
      setActiveId(created.id);
      setNewNotebookTitle("");
      setShowNewNotebook(false);
      showTransientNotice(`Created notebook "${created.title}"`);
    } catch (err: any) {
      setErrorBanner(err?.message || "Failed to create notebook.");
    }
  };

  const handleDeleteNotebook = async () => {
    if (!activeNotebook || notebooks.length <= 1) return;
    setErrorBanner(null);
    try {
      await deleteNotebookWorkspace(activeNotebook.id);
      const remaining = notebooks.filter((n) => n.id !== activeNotebook.id);
      setNotebooks(remaining);
      setActiveId(remaining[0]?.id || "");
      showTransientNotice("Notebook removed");
    } catch (err: any) {
      setErrorBanner(err?.message || "Failed to delete notebook.");
    }
  };

  const handleAsk = async (promptOverride?: string) => {
    if (!activeNotebook || isAsking) return;
    const text = (promptOverride ?? question).trim();
    if (!text) return;

    setErrorBanner(null);
    setIsAsking(true);
    setQuestion("");

    const userMsg: NotebookChatMessage = {
      id: `msg-u-${Date.now()}`,
      role: "user",
      content: text,
      createdAt: new Date().toISOString(),
    };

    const withUser = {
      ...activeNotebook,
      messages: [...activeNotebook.messages, userMsg],
    };
    setNotebooks((prev) => prev.map((n) => (n.id === withUser.id ? withUser : n)));

    try {
      const result = await askNotebook({
        question: text,
        sources: activeNotebook.sources,
        history: activeNotebook.messages.slice(-6).map((m) => ({
          role: m.role,
          content: m.content,
        })),
        staticContext,
      });
      setBackendMode(result.mode);

      const assistantMsg: NotebookChatMessage = {
        id: `msg-a-${Date.now()}`,
        role: "assistant",
        content: result.answer,
        citations: result.citations,
        createdAt: new Date().toISOString(),
      };

      const finalized = {
        ...withUser,
        messages: [...withUser.messages, assistantMsg],
      };
      await persistNotebookUpdate(finalized);
      setTimeout(() => chatEndRef.current?.scrollIntoView({ behavior: "smooth" }), 80);
    } catch (err: any) {
      setErrorBanner(err?.message || "Failed to query NotebookLM assistant.");
      await persistNotebookUpdate(withUser);
    } finally {
      setIsAsking(false);
    }
  };

  const handleSaveMessageToNote = async (msg: NotebookChatMessage) => {
    if (!activeNotebook) return;
    const note: NotebookStudioNote = {
      id: `note-${Date.now()}`,
      title: `Saved Answer (${new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })})`,
      mode: "saved_answer",
      content: msg.content,
      createdAt: new Date().toISOString(),
    };
    await persistNotebookUpdate({
      ...activeNotebook,
      notes: [note, ...activeNotebook.notes],
    });
    showTransientNotice("Saved response to Studio Notes");
  };

  const handleClearChat = async () => {
    if (!activeNotebook) return;
    await persistNotebookUpdate({ ...activeNotebook, messages: [] });
  };

  const handleGenerateStudio = async (mode: NotebookReportMode) => {
    if (!activeNotebook || generatingMode) return;
    setErrorBanner(null);
    setGeneratingMode(mode);
    try {
      const res = await generateNotebookStudio({
        mode,
        sources: activeNotebook.sources,
        staticContext,
      });
      setBackendMode(res.engineMode);
      const note: NotebookStudioNote = {
        id: `note-${Date.now()}`,
        title: res.title,
        mode: res.mode,
        content: res.content,
        createdAt: new Date().toISOString(),
      };
      await persistNotebookUpdate({
        ...activeNotebook,
        notes: [note, ...activeNotebook.notes],
      });
      if (mode === "inventory_report") {
        setShowMaterialSheet(true);
        void handleRefreshMaterialData();
      }
      showTransientNotice(`Generated ${res.title}`);
    } catch (err: any) {
      setErrorBanner(err?.message || "Failed to generate Studio guide.");
    } finally {
      setGeneratingMode(null);
    }
  };

  const handleGenerateAudioOverview = async () => {
    if (!activeNotebook || generatingMode) return;
    setErrorBanner(null);
    setGeneratingMode("audio_overview");
    try {
      const res = await generateNotebookAudioOverview({
        sources: activeNotebook.sources,
        staticContext,
      });
      setBackendMode(res.engineMode);
      const note: NotebookStudioNote = {
        id: `audio-${Date.now()}`,
        title: res.title || "Audio Overview",
        mode: "audio_overview",
        content: res.script,
        audioBase64: res.audioBase64,
        audioMimeType: res.audioMimeType || "audio/wav",
        createdAt: new Date().toISOString(),
      };
      // Keep audio in active React state so user can play & download it immediately
      setNotebooks((prev) =>
        prev.map((n) =>
          n.id === activeNotebook.id ? { ...n, notes: [note, ...n.notes] } : n
        )
      );
      setExpandedTranscriptId(note.id);
      await saveNotebookWorkspace({
        ...activeNotebook,
        notes: [note, ...activeNotebook.notes],
      });
      showTransientNotice(
        res.audioBase64 ? "Audio Overview ready to play" : "Audio Overview script ready (click Play Speech)"
      );
    } catch (err: any) {
      setErrorBanner(err?.message || "Failed to generate Audio Overview.");
    } finally {
      setGeneratingMode(null);
    }
  };

  const handleToggleSpeechPlayback = (note: NotebookStudioNote) => {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) {
      setErrorBanner("Speech playback is not supported in this browser.");
      return;
    }
    const synth = window.speechSynthesis;
    if (speakingNoteId === note.id) {
      synth.cancel();
      setSpeakingNoteId(null);
      return;
    }
    synth.cancel();
    setSpeakingNoteId(note.id);

    const lines = note.content
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    const voices = synth.getVoices();
    const enVoices = voices.filter((v) => v.lang.toLowerCase().startsWith("en"));

    let idx = 0;
    const speakNext = () => {
      if (idx >= lines.length) {
        setSpeakingNoteId(null);
        return;
      }
      const raw = lines[idx++];
      const isHostB = raw.startsWith("Host B:");
      const spokenText = raw.replace(/^Host [AB]:\s*/i, "");
      const utter = new SpeechSynthesisUtterance(spokenText);
      if (enVoices.length > 0) {
        utter.voice = isHostB && enVoices.length > 1 ? enVoices[1] : enVoices[0];
      }
      utter.rate = isHostB ? 1.03 : 0.98;
      utter.pitch = isHostB ? 1.06 : 0.95;
      utter.onend = speakNext;
      utter.onerror = () => setSpeakingNoteId(null);
      synth.speak(utter);
    };
    speakNext();
  };

  const handleDeleteNote = async (noteId: string) => {
    if (!activeNotebook) return;
    const nextNotes = activeNotebook.notes.filter((n) => n.id !== noteId);
    await persistNotebookUpdate({ ...activeNotebook, notes: nextNotes });
  };

  const handleCopyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 2000);
    } catch {
      setErrorBanner("Clipboard copy failed. Please copy manually.");
    }
  };

  const handleExportBundle = () => {
    if (!activeNotebook) return;
    const markdown = buildNotebookMarkdownBundle(
      activeNotebook,
      items,
      branchRequests,
      auditLogs,
      employees
    );
    const blob = new Blob([markdown], { type: "text/markdown;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${activeNotebook.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-notebooklm-sources.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showTransientNotice("Downloaded Markdown bundle for Google NotebookLM");
  };

  const handleCopyBundle = async () => {
    if (!activeNotebook) return;
    const markdown = buildNotebookMarkdownBundle(
      activeNotebook,
      items,
      branchRequests,
      auditLogs,
      employees
    );
    await handleCopyText("bundle", markdown);
    showTransientNotice("Copied NotebookLM source bundle to clipboard");
  };

  const handleConnectSheetsDirectly = async () => {
    setErrorBanner(null);
    try {
      await connectGoogleSheets(user?.email);
      setNeedsSheetsReconnect(false);
      showTransientNotice("Google Sheets connected! You can now export the Material Report.");
    } catch (err: any) {
      setErrorBanner(formatSheetsConnectError(err));
    }
  };

  const handleDownloadNotePdf = async (note: NotebookStudioNote) => {
    if (note.mode === "inventory_report") {
      if (exportingNoteId) return;
      setExportingNoteId(note.id);
      setErrorBanner(null);
      try {
        // CRITICAL: request Google OAuth popup BEFORE any async fetch so browsers never block it
        let token = needsSheetsReconnect ? null : getSheetsAccessToken();
        if (!token) {
          token = await connectGoogleSheets(user?.email);
          setNeedsSheetsReconnect(false);
        }

        // Ensure we have latest logs & branch requests before populating Google Sheet
        const adminHeaders = buildAdminSubStrainHeaders(user, isAdmin);
        const [freshReqs, freshLogs] = await Promise.all([
          fetchBranchRequestsWithFallback({
            canViewAllRequisitions: true,
            userEmail: user?.email,
            userRole: user?.role,
            userBranchCode: user?.branchCode,
            userBranchName: user?.branchName,
            isAdmin,
          }).catch(() => branchRequests),
          fetchAuditLogsForNotebook(adminHeaders).catch(() => auditLogs),
        ]);
        setBranchRequests(freshReqs);
        setAuditLogs(freshLogs);

        const result = await createAndExportMaterialReportPdf(token, {
          items,
          branchRequests: freshReqs,
          auditLogs: freshLogs,
        });
        setNeedsSheetsReconnect(false);
        setLastSheetExport(result);
        setShowMaterialSheet(true);
        showTransientNotice(`Opened Google Sheet copy & downloaded ${result.fileName}`);
      } catch (err: any) {
        if (err instanceof SheetsAuthError) {
          clearSheetsToken();
          setNeedsSheetsReconnect(true);
          setErrorBanner(err.message);
        } else {
          setErrorBanner(formatSheetsConnectError(err));
        }
      } finally {
        setExportingNoteId(null);
      }
      return;
    }

    try {
      const pdf = new jsPDF({ unit: "pt", format: "a4" });
      const pageWidth = pdf.internal.pageSize.getWidth();
      const pageHeight = pdf.internal.pageSize.getHeight();
      const margin = 42;
      const contentWidth = pageWidth - margin * 2;
      let y = margin;

      pdf.setFont("helvetica", "bold");
      pdf.setFontSize(14);
      pdf.text(note.title, margin, y);
      y += 18;

      pdf.setFont("helvetica", "normal");
      pdf.setFontSize(9);
      pdf.setTextColor(100, 116, 139);
      pdf.text(
        `GELV INC Advertising • Generated ${new Date(note.createdAt).toLocaleString()}`,
        margin,
        y
      );
      y += 18;

      pdf.setDrawColor(203, 213, 225);
      pdf.line(margin, y - 6, pageWidth - margin, y - 6);

      pdf.setTextColor(30, 41, 59);
      pdf.setFontSize(10);

      const cleaned = note.content.replace(/^#{1,3}\s+/gm, "");
      const lines = pdf.splitTextToSize(cleaned, contentWidth) as string[];
      for (const line of lines) {
        if (y > pageHeight - margin) {
          pdf.addPage();
          y = margin;
        }
        pdf.text(line, margin, y);
        y += 14;
      }

      const fileName = `${note.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.pdf`;
      pdf.save(fileName);
      showTransientNotice(`Downloaded ${fileName}`);
    } catch {
      setErrorBanner("Could not generate PDF for this report.");
    }
  };

  const handleDownloadTranscript = (note: NotebookStudioNote) => {
    const blob = new Blob([note.content], { type: "text/plain;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${note.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-script.txt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  if (isLoadingList) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-sm p-12 text-center space-y-3">
        <Loader2 className="w-6 h-6 animate-spin text-sky-400 mx-auto" />
        <p className="text-xs font-mono uppercase tracking-[0.06em] text-slate-400">Loading NotebookLM workspace...</p>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {/* Top Bar */}
      <div className="bg-slate-900 border border-slate-800 rounded-sm px-4 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center space-x-3">
          <div className="w-9 h-9 rounded-sm bg-slate-950 border border-sky-500/40 flex items-center justify-center text-sky-400 shrink-0">
            <BookOpen className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-sm sm:text-base font-bold uppercase tracking-[0.06em] text-white">
                NotebookLM Workspace
              </h1>
              <span className="text-slate-600">·</span>
              <span className="text-[10px] font-mono uppercase tracking-[0.06em] text-sky-400">
                {backendMode === "static" ? "Static Source Mode" : "Source-Grounded"}
              </span>
            </div>
            <p className="text-[11px] text-slate-400 mt-0.5">
              Query live inventory, branch requisitions, audit logs, and custom docs — or export to Google NotebookLM.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={handleCopyBundle}
            className="px-2.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700/80 text-[11px] font-semibold uppercase tracking-[0.04em] flex items-center space-x-1.5 transition-colors whitespace-nowrap"
            title="Copy all enabled sources to paste into Google NotebookLM"
          >
            {copiedId === "bundle" ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>{copiedId === "bundle" ? "Copied" : "Copy Sources"}</span>
          </button>

          <button
            type="button"
            onClick={handleExportBundle}
            className="px-2.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700/80 text-[11px] font-semibold uppercase tracking-[0.04em] flex items-center space-x-1.5 transition-colors whitespace-nowrap"
            title="Download Markdown file ready to upload to Google NotebookLM"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export .md</span>
          </button>

          <button
            type="button"
            onClick={() => setShowMaterialSheet((prev) => !prev)}
            className={`px-2.5 py-1.5 rounded-sm border text-[11px] font-semibold uppercase tracking-[0.04em] flex items-center space-x-1.5 transition-colors whitespace-nowrap cursor-pointer ${
              showMaterialSheet
                ? "bg-emerald-600/20 border-emerald-500/50 text-emerald-300"
                : "bg-slate-800 hover:bg-slate-700 text-slate-200 border-slate-700/80"
            }`}
            title="Toggle tabled Material Report stock changes sheet"
          >
            <Table2 className="w-3.5 h-3.5" />
            <span>Material Sheet</span>
          </button>

          <a
            href="https://notebooklm.google.com/"
            target="_blank"
            rel="noopener noreferrer"
            className="px-3 py-1.5 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold uppercase tracking-[0.04em] flex items-center space-x-1.5 transition-colors whitespace-nowrap"
          >
            <span>Open NotebookLM</span>
            <ExternalLink className="w-3.5 h-3.5" />
          </a>
        </div>
      </div>

      {/* Status / Error Feedback */}
      {errorBanner && (
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-sm px-3.5 py-2.5 flex flex-wrap items-start justify-between gap-3 text-xs text-rose-200">
          <div className="flex items-start space-x-2 min-w-0 flex-1">
            <AlertCircle className="w-4 h-4 text-rose-400 shrink-0 mt-0.5" />
            <div className="space-y-1.5">
              <span>{errorBanner}</span>
              {needsSheetsReconnect && (
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button
                    type="button"
                    onClick={() => void handleConnectSheetsDirectly()}
                    className="px-2.5 py-1 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-semibold uppercase tracking-[0.04em] cursor-pointer"
                  >
                    Reconnect Google Sheets
                  </button>
                  <span className="text-[10px] text-rose-300/90">
                    Make sure the Google Sheets permission checkbox is checked in the popup.
                  </span>
                </div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setErrorBanner(null)}
            className="text-rose-300 hover:text-white shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {statusNotice && (
        <div className="bg-emerald-500/10 border border-emerald-500/30 rounded-sm px-3.5 py-2 flex items-center space-x-2 text-xs font-semibold text-emerald-300">
          <Check className="w-3.5 h-3.5" />
          <span>{statusNotice}</span>
        </div>
      )}

      {lastSheetExport && (
        <div className="bg-sky-500/10 border border-sky-500/30 rounded-sm px-3.5 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-200">
          <span>
            Material Report Google Sheet ready &amp; opened: <strong>{lastSheetExport.title}</strong> ({lastSheetExport.skuCount} SKU{lastSheetExport.skuCount === 1 ? "" : "s"}, {lastSheetExport.stockChangeCount} stock change{lastSheetExport.stockChangeCount === 1 ? "" : "s"}, {lastSheetExport.approvedCount} approved request{lastSheetExport.approvedCount === 1 ? "" : "s"})
          </span>
          <a
            href={lastSheetExport.spreadsheetUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="px-2.5 py-1 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold uppercase tracking-[0.04em] inline-flex items-center space-x-1"
            style={{ color: "#ffffff" }}
          >
            <span>Open Google Sheet</span>
            <ExternalLink className="w-3 h-3" />
          </a>
        </div>
      )}

      {/* 3-Column NotebookLM Workspace */}
      {activeNotebook && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          {/* LEFT: Sources */}
          <section className="lg:col-span-3 bg-slate-900 border border-slate-800 rounded-sm p-3.5 space-y-3.5">
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-300">
                  Notebook
                </h2>
                <div className="flex items-center space-x-1">
                  <button
                    type="button"
                    onClick={() => setShowNewNotebook(true)}
                    className="p-1 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700/80 text-slate-300 hover:text-white transition-colors"
                    title="New notebook"
                  >
                    <Plus className="w-3.5 h-3.5" />
                  </button>
                  {notebooks.length > 1 && (
                    <button
                      type="button"
                      onClick={handleDeleteNotebook}
                      className="p-1 rounded-sm bg-slate-800 hover:bg-rose-500/20 border border-slate-700/80 text-slate-400 hover:text-rose-300 transition-colors"
                      title="Delete notebook"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <select
                value={activeNotebook.id}
                onChange={(e) => setActiveId(e.target.value)}
                className="w-full bg-slate-950 border border-slate-700/80 rounded-sm px-2.5 py-1.5 text-xs font-medium text-slate-100 outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
              >
                {notebooks.map((nb) => (
                  <option key={nb.id} value={nb.id}>
                    {nb.title}
                  </option>
                ))}
              </select>
            </div>

            <div className="border-t border-slate-800 pt-3 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-300 tabular-nums">
                  Sources ({enabledSourcesCount}/{activeNotebook.sources.length})
                </h3>
                <div className="flex items-center space-x-1">
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".txt,.md,.csv,.json"
                    onChange={handleFileUpload}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="p-1 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700/80 text-slate-300 hover:text-white transition-colors"
                    title="Upload .txt, .md, .csv, or .json source"
                  >
                    <Upload className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowAddSource(true)}
                    className="px-2 py-1 rounded-sm bg-sky-600/20 hover:bg-sky-600/30 text-sky-300 border border-sky-500/40 text-[10px] font-semibold uppercase tracking-[0.04em] flex items-center space-x-1 transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                    <span>Add Note</span>
                  </button>
                </div>
              </div>

              <div className="space-y-1.5 max-h-[380px] overflow-y-auto pr-1">
                {activeNotebook.sources.map((src) => {
                  const isPortal = src.type.startsWith("portal_");
                  return (
                    <div
                      key={src.id}
                      className={`p-2 rounded-sm border transition-colors flex items-start gap-2 ${
                        src.enabled
                          ? "bg-slate-950 border-sky-500/40"
                          : "bg-slate-950/50 border-slate-800 opacity-60"
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={src.enabled}
                        onChange={() => handleToggleSource(src.id)}
                        className="mt-0.5 accent-sky-500 cursor-pointer shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center space-x-1.5">
                          {renderSourceIcon(src.type)}
                          <span className="text-[11px] font-semibold text-slate-100 truncate">
                            {src.title}
                          </span>
                        </div>
                        <p className="text-[10px] text-slate-500 mt-0.5 line-clamp-2">
                          {isPortal ? "Live portal feed" : src.content}
                        </p>
                      </div>
                      {!isPortal && (
                        <button
                          type="button"
                          onClick={() => handleRemoveSource(src.id)}
                          className="text-slate-500 hover:text-rose-400 p-0.5"
                          title="Remove source"
                        >
                          <X className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          </section>

          {/* CENTER: Grounded Chat */}
          <section className="lg:col-span-5 bg-slate-900 border border-slate-800 rounded-sm flex flex-col min-h-[540px] max-h-[700px]">
            <div className="px-4 py-2.5 border-b border-slate-800 flex items-center justify-between shrink-0">
              <div className="flex items-center space-x-2 min-w-0">
                <MessageSquare className="w-3.5 h-3.5 text-sky-400 shrink-0" />
                <h2 className="text-xs font-bold uppercase tracking-[0.06em] text-slate-100 truncate">{activeNotebook.title}</h2>
              </div>
              {activeNotebook.messages.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearChat}
                  className="text-[10px] font-mono uppercase tracking-[0.04em] text-slate-400 hover:text-rose-300 transition-colors shrink-0"
                >
                  Clear chat
                </button>
              )}
            </div>

            <div className="flex-1 overflow-y-auto p-4 space-y-3">
              {activeNotebook.messages.length === 0 ? (
                <div className="h-full flex flex-col justify-center items-center text-center py-8 space-y-4">
                  <div className="w-10 h-10 rounded-sm bg-slate-950 border border-sky-500/40 flex items-center justify-center text-sky-400">
                    <Sparkles className="w-5 h-5" />
                  </div>
                  <div className="space-y-1 max-w-sm">
                    <h3 className="text-sm font-bold uppercase tracking-[0.04em] text-white">
                      Ask your live sources
                    </h3>
                    <p className="text-[11px] text-slate-400">
                      Grounded in the {enabledSourcesCount} active source{enabledSourcesCount === 1 ? "" : "s"} selected on the left, with inline citations.
                    </p>
                  </div>
                  <div className="w-full grid grid-cols-1 gap-1.5 text-left">
                    {SUGGESTED_PROMPTS.map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        onClick={() => void handleAsk(prompt)}
                        className="px-3 py-2 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-sky-500/50 text-xs text-slate-200 transition-colors text-left"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                activeNotebook.messages.map((msg) => (
                  <div
                    key={msg.id}
                    className={`flex flex-col ${
                      msg.role === "user" ? "items-end" : "items-start"
                    }`}
                  >
                    <div
                      className={`max-w-[92%] rounded-sm px-3.5 py-2.5 text-xs leading-relaxed whitespace-pre-wrap ${
                        msg.role === "user"
                          ? "bg-sky-600 text-white font-medium"
                          : "bg-slate-950 border border-slate-800 text-slate-200"
                      }`}
                    >
                      {msg.content}
                    </div>

                    {msg.role === "assistant" && (
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-[10px] text-slate-400">
                        {msg.citations && msg.citations.length > 0 && (
                          <span className="truncate max-w-[260px] font-mono">
                            Sources: {msg.citations.join(", ")}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopyText(msg.id, msg.content)}
                          className="hover:text-white flex items-center space-x-1"
                        >
                          {copiedId === msg.id ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
                          <span>Copy</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleSaveMessageToNote(msg)}
                          className="hover:text-sky-300 flex items-center space-x-1"
                        >
                          <BookmarkPlus className="w-3 h-3" />
                          <span>Save to note</span>
                        </button>
                      </div>
                    )}
                  </div>
                ))
              )}

              {isAsking && (
                <div className="flex items-center space-x-2 text-xs text-sky-300 bg-slate-950 border border-slate-800 rounded-sm px-3.5 py-2.5 w-fit">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>Analyzing enabled sources...</span>
                </div>
              )}
              <div ref={chatEndRef} />
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void handleAsk();
              }}
              className="p-3 border-t border-slate-800 shrink-0"
            >
              <div className="flex items-center space-x-2 bg-slate-950 border border-slate-700/80 focus-within:border-sky-500 rounded-sm px-2.5 py-1.5">
                <input
                  type="text"
                  value={question}
                  onChange={(e) => setQuestion(e.target.value)}
                  disabled={isAsking}
                  placeholder={`Ask about your ${enabledSourcesCount} active source${enabledSourcesCount === 1 ? "" : "s"}...`}
                  className="flex-1 bg-transparent text-xs text-white placeholder-slate-500 outline-none"
                />
                <button
                  type="submit"
                  disabled={isAsking || !question.trim()}
                  className="p-1.5 rounded-sm bg-sky-600 hover:bg-sky-500 disabled:opacity-40 text-white transition-colors"
                  title="Ask"
                >
                  <Send className="w-3.5 h-3.5" />
                </button>
              </div>
            </form>
          </section>

          {/* RIGHT: Studio & Saved Notes */}
          <section className="lg:col-span-4 bg-slate-900 border border-slate-800 rounded-sm p-3.5 space-y-3.5">
            <div>
              <h2 className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-300">
                Studio Guides &amp; Audio Overview
              </h2>
              <p className="text-[11px] text-slate-500 mt-0.5">
                Generate artifacts directly from selected sources.
              </p>
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-mono uppercase tracking-[0.07em] text-slate-500">
                Operations Reports
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={Boolean(generatingMode)}
                  onClick={() => void handleGenerateStudio("employee_report")}
                  className="p-2 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-cyan-500/50 text-left space-y-0.5 transition-colors disabled:opacity-50"
                >
                  <div className="flex items-center space-x-1.5 text-cyan-400">
                    {generatingMode === "employee_report" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Users className="w-3.5 h-3.5" />}
                    <span className="text-[11px] font-bold text-slate-100">Employee Report</span>
                  </div>
                  <p className="text-[10px] text-slate-500">Roles, statuses &amp; branches</p>
                </button>

                <button
                  type="button"
                  disabled={Boolean(generatingMode)}
                  onClick={() => void handleGenerateStudio("inventory_report")}
                  className="p-2 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-emerald-500/50 text-left space-y-0.5 transition-colors disabled:opacity-50"
                >
                  <div className="flex items-center space-x-1.5 text-emerald-400">
                    {generatingMode === "inventory_report" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Package className="w-3.5 h-3.5" />}
                    <span className="text-[11px] font-bold text-slate-100">Material Report</span>
                  </div>
                  <p className="text-[10px] text-slate-500">Stock changes &amp; sheet</p>
                </button>

                <button
                  type="button"
                  disabled={Boolean(generatingMode)}
                  onClick={() => void handleGenerateStudio("requisitions_report")}
                  className="p-2 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-amber-500/50 text-left space-y-0.5 transition-colors disabled:opacity-50"
                >
                  <div className="flex items-center space-x-1.5 text-amber-400">
                    {generatingMode === "requisitions_report" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ListChecks className="w-3.5 h-3.5" />}
                    <span className="text-[11px] font-bold text-slate-100">Requisitions</span>
                  </div>
                  <p className="text-[10px] text-slate-500">HQ queue &amp; priorities</p>
                </button>

                <button
                  type="button"
                  disabled={Boolean(generatingMode)}
                  onClick={() => void handleGenerateStudio("operations_report")}
                  className="p-2 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-sky-500/50 text-left space-y-0.5 transition-colors disabled:opacity-50"
                >
                  <div className="flex items-center space-x-1.5 text-sky-400">
                    {generatingMode === "operations_report" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BarChart3 className="w-3.5 h-3.5" />}
                    <span className="text-[11px] font-bold text-slate-100">Full Ops Report</span>
                  </div>
                  <p className="text-[10px] text-slate-500">Combined HQ snapshot</p>
                </button>
              </div>
            </div>

            <div className="space-y-1.5">
              <p className="text-[10px] font-mono uppercase tracking-[0.07em] text-slate-500">
                Guides &amp; Audio
              </p>
              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  disabled={Boolean(generatingMode)}
                  onClick={() => void handleGenerateStudio("briefing")}
                  className="p-2 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-sky-500/50 text-left space-y-0.5 transition-colors disabled:opacity-50"
                >
                  <div className="flex items-center space-x-1.5 text-sky-400">
                    {generatingMode === "briefing" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FileText className="w-3.5 h-3.5" />}
                    <span className="text-[11px] font-bold text-slate-100">Briefing Doc</span>
                  </div>
                  <p className="text-[10px] text-slate-500">Executive summary &amp; risks</p>
                </button>

                <button
                  type="button"
                  disabled={Boolean(generatingMode)}
                  onClick={() => void handleGenerateStudio("faq")}
                  className="p-2 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-emerald-500/50 text-left space-y-0.5 transition-colors disabled:opacity-50"
                >
                  <div className="flex items-center space-x-1.5 text-emerald-400">
                    {generatingMode === "faq" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <HelpCircle className="w-3.5 h-3.5" />}
                    <span className="text-[11px] font-bold text-slate-100">FAQ Guide</span>
                  </div>
                  <p className="text-[10px] text-slate-500">Operations Q&amp;A sheet</p>
                </button>

                <button
                  type="button"
                  disabled={Boolean(generatingMode)}
                  onClick={() => void handleGenerateStudio("restock_plan")}
                  className="p-2 rounded-sm bg-slate-950 hover:bg-slate-800 border border-slate-800 hover:border-amber-500/50 text-left space-y-0.5 transition-colors disabled:opacity-50"
                >
                  <div className="flex items-center space-x-1.5 text-amber-400">
                    {generatingMode === "restock_plan" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ListChecks className="w-3.5 h-3.5" />}
                    <span className="text-[11px] font-bold text-slate-100">Restock Plan</span>
                  </div>
                  <p className="text-[10px] text-slate-500">Prioritized SKU actions</p>
                </button>

                <button
                  type="button"
                  disabled={Boolean(generatingMode)}
                  onClick={() => void handleGenerateAudioOverview()}
                  className="p-2 rounded-sm bg-sky-600/15 hover:bg-sky-600/25 border border-sky-500/40 text-left space-y-0.5 transition-colors disabled:opacity-50"
                >
                  <div className="flex items-center space-x-1.5 text-sky-300">
                    {generatingMode === "audio_overview" ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Headphones className="w-3.5 h-3.5" />}
                    <span className="text-[11px] font-bold text-white">Audio Overview</span>
                  </div>
                  <p className="text-[10px] text-sky-200/70">2-host spoken podcast</p>
                </button>
              </div>
            </div>

            <div className="border-t border-slate-800 pt-3 space-y-2">
              <h3 className="text-[11px] font-bold uppercase tracking-[0.07em] text-slate-300 tabular-nums">
                Notes &amp; Artifacts ({activeNotebook.notes.length})
              </h3>

              {activeNotebook.notes.length === 0 ? (
                <div className="p-4 rounded-sm bg-slate-950/60 border border-slate-800 text-center text-[11px] text-slate-500">
                  Generated reports, briefings, FAQs, Audio Overviews, and saved answers appear here.
                </div>
              ) : (
                <div className="space-y-2 max-h-[380px] overflow-y-auto pr-1">
                  {activeNotebook.notes.map((note) => {
                    const isAudio = note.mode === "audio_overview";
                    const showScript = !isAudio || expandedTranscriptId === note.id;
                    return (
                      <article
                        key={note.id}
                        className="p-3 rounded-sm bg-slate-950 border border-slate-800 space-y-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <h4 className="text-xs font-bold text-white truncate">
                              {note.title}
                            </h4>
                            <span className="text-[10px] font-mono text-slate-500">
                              {new Date(note.createdAt).toLocaleString()}
                            </span>
                          </div>
                          <div className="flex items-center space-x-1 shrink-0">
                            {note.mode === "inventory_report" && (
                              <button
                                type="button"
                                onClick={() => {
                                  setShowMaterialSheet(true);
                                  void handleRefreshMaterialData();
                                }}
                                className="px-1.5 py-0.5 rounded-sm bg-emerald-600/15 hover:bg-emerald-600/25 border border-emerald-500/40 text-[10px] font-mono text-emerald-300 flex items-center space-x-1 cursor-pointer"
                                title="Open tabled stock changes sheet"
                              >
                                <Table2 className="w-3 h-3" />
                                <span>Sheet</span>
                              </button>
                            )}
                            {!isAudio && (
                              <button
                                type="button"
                                disabled={exportingNoteId === note.id}
                                onClick={() => void handleDownloadNotePdf(note)}
                                className="px-1.5 py-0.5 rounded-sm bg-slate-900 hover:bg-sky-600/25 border border-slate-700 hover:border-sky-500/50 text-[10px] font-mono text-slate-300 hover:text-white flex items-center space-x-1 disabled:opacity-50 cursor-pointer"
                                title={
                                  note.mode === "inventory_report"
                                    ? "Create Google Sheet with stock changes and export as downloadable PDF"
                                    : "Download report as PDF"
                                }
                              >
                                {exportingNoteId === note.id ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Download className="w-3 h-3" />
                                )}
                                <span>
                                  {note.mode === "inventory_report"
                                    ? exportingNoteId === note.id
                                      ? "Sheet..."
                                      : needsSheetsReconnect
                                      ? "Reconnect→.pdf"
                                      : hasSheetsAccess
                                      ? "Sheet→.pdf"
                                      : "Connect→.pdf"
                                    : ".pdf"}
                                </span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => handleCopyText(note.id, note.content)}
                              className="p-1 text-slate-400 hover:text-white"
                              title="Copy note"
                            >
                              {copiedId === note.id ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleDeleteNote(note.id)}
                              className="p-1 text-slate-500 hover:text-rose-400"
                              title="Delete note"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {isAudio && (
                          <div className="space-y-2">
                            {note.audioBase64 ? (
                              <audio
                                controls
                                className="w-full h-9"
                                src={`data:${note.audioMimeType || "audio/wav"};base64,${note.audioBase64}`}
                              />
                            ) : (
                              <button
                                type="button"
                                onClick={() => handleToggleSpeechPlayback(note)}
                                className={`w-full px-3 py-1.5 rounded-sm text-xs font-semibold flex items-center justify-center space-x-2 transition-colors ${
                                  speakingNoteId === note.id
                                    ? "bg-rose-600/20 text-rose-300 border border-rose-500/40"
                                    : "bg-sky-600/20 text-sky-200 border border-sky-500/40 hover:bg-sky-600/30"
                                }`}
                              >
                                {speakingNoteId === note.id ? (
                                  <>
                                    <Square className="w-3.5 h-3.5" />
                                    <span>Stop Browser Speech</span>
                                  </>
                                ) : (
                                  <>
                                    <Play className="w-3.5 h-3.5" />
                                    <span>Play Speech Overview</span>
                                  </>
                                )}
                              </button>
                            )}
                            <div className="flex items-center justify-between text-[11px]">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedTranscriptId((prev) =>
                                    prev === note.id ? null : note.id
                                  )
                                }
                                className="text-sky-400 hover:text-sky-300 font-semibold"
                              >
                                {showScript ? "Hide transcript" : "Show transcript"}
                              </button>
                              {note.audioBase64 ? (
                                <a
                                  download={`${note.title.toLowerCase().replace(/[^a-z0-9]+/g, "-")}.wav`}
                                  href={`data:${note.audioMimeType || "audio/wav"};base64,${note.audioBase64}`}
                                  className="text-slate-300 hover:text-white flex items-center space-x-1 font-semibold"
                                >
                                  <Download className="w-3 h-3" />
                                  <span>Download .wav</span>
                                </a>
                              ) : (
                                <button
                                  type="button"
                                  onClick={() => handleDownloadTranscript(note)}
                                  className="text-slate-300 hover:text-white flex items-center space-x-1 font-semibold"
                                >
                                  <Download className="w-3 h-3" />
                                  <span>Download .txt</span>
                                </button>
                              )}
                            </div>
                          </div>
                        )}

                        {showScript && (
                          <p className="text-[11px] leading-relaxed text-slate-300 whitespace-pre-wrap max-h-52 overflow-y-auto pr-1">
                            {note.content}
                          </p>
                        )}
                      </article>
                    );
                  })}
                </div>
              )}
            </div>
          </section>
        </div>
      )}

      {/* Tabled Material Report Sheet */}
      {showMaterialSheet && (
        <MaterialReportSheet
          items={items}
          branchRequests={branchRequests}
          auditLogs={auditLogs}
          isRefreshing={isRefreshingSheet}
          onRefresh={() => void handleRefreshMaterialData()}
          onClose={() => setShowMaterialSheet(false)}
          onSheetExported={setLastSheetExport}
        />
      )}

      {/* Add Note Source Modal */}
      {showAddSource && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleAddNoteSource}
            className="w-full max-w-lg bg-slate-900 border border-slate-700/80 rounded-sm p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-white">Add Source Note</h3>
              <button
                type="button"
                onClick={() => setShowAddSource(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">
                  Source Title
                </label>
                <input
                  type="text"
                  required
                  value={newSourceTitle}
                  onChange={(e) => setNewSourceTitle(e.target.value)}
                  placeholder="e.g. Supplier Lead Times Q1"
                  className="w-full bg-slate-950 border border-slate-700/80 rounded-sm px-3 py-2 text-xs text-white outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">
                  Source Content
                </label>
                <textarea
                  required
                  rows={6}
                  value={newSourceContent}
                  onChange={(e) => setNewSourceContent(e.target.value)}
                  placeholder="Paste supplier memos, SOPs, pricing sheets, or branch notes..."
                  className="w-full bg-slate-950 border border-slate-700/80 rounded-sm px-3 py-2 text-xs text-white outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                />
              </div>
            </div>
            <div className="flex justify-end space-x-2 pt-1">
              <button
                type="button"
                onClick={() => setShowAddSource(false)}
                className="px-3.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold uppercase tracking-[0.04em]"
              >
                Add Source
              </button>
            </div>
          </form>
        </div>
      )}

      {/* New Notebook Modal */}
      {showNewNotebook && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <form
            onSubmit={handleCreateNotebook}
            className="w-full max-w-md bg-slate-900 border border-slate-700/80 rounded-sm p-5 space-y-4 shadow-2xl"
          >
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-white">Create Notebook</h3>
              <button
                type="button"
                onClick={() => setShowNewNotebook(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 mb-1">
                Notebook Title
              </label>
              <input
                type="text"
                required
                value={newNotebookTitle}
                onChange={(e) => setNewNotebookTitle(e.target.value)}
                placeholder="e.g. Q1 Tarpaulin Procurement Review"
                className="w-full bg-slate-950 border border-slate-700/80 rounded-sm px-3 py-2 text-xs text-white outline-none focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
              />
            </div>
            <div className="flex justify-end space-x-2 pt-1">
              <button
                type="button"
                onClick={() => setShowNewNotebook(false)}
                className="px-3.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-xs font-semibold"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-3.5 py-1.5 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-xs font-semibold uppercase tracking-[0.04em]"
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
