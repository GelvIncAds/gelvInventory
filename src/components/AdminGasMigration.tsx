import React, { useState, useEffect } from "react";
import { useAuth } from "../context/AuthContext";
import { buildAdminSubStrainHeaders } from "../admin/adminApiClient";
import {
  FileCode2,
  Copy,
  Check,
  Download,
  RefreshCcw,
  Terminal,
  CheckCircle2,
  FolderGit2,
  BookOpen,
} from "lucide-react";

interface GasFileRecord {
  fileName: string;
  language: string;
  description: string;
  sizeBytes: number;
  lineCount: number;
  content: string;
}

export const AdminGasMigration: React.FC = () => {
  const { user, isAdmin } = useAuth();
  const [files, setFiles] = useState<GasFileRecord[]>([]);
  const [selectedFile, setSelectedFile] = useState<string>("Code.gs");
  const [isLoading, setIsLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);
  const [copiedFile, setCopiedFile] = useState<string | null>(null);

  const loadGasFiles = async () => {
    setIsLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/gas-migration/files", {
        headers: buildAdminSubStrainHeaders(user, isAdmin),
      });
      const json = await res.json();
      if (!res.ok || !json.success) {
        throw new Error(json.error || "Failed to load Google Apps Script migration bundle.");
      }
      setFiles(json.data || []);
      if (json.data?.length && !json.data.some((f: GasFileRecord) => f.fileName === selectedFile)) {
        setSelectedFile(json.data[0].fileName);
      }
    } catch (err: any) {
      setError(err.message || "Unable to load Apps Script files.");
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    loadGasFiles();
  }, []);

  const currentFile = files.find((f) => f.fileName === selectedFile) || files[0] || null;

  const handleCopy = (file: GasFileRecord) => {
    navigator.clipboard.writeText(file.content);
    setCopiedFile(file.fileName);
    setTimeout(() => setCopiedFile(null), 2500);
  };

  const handleDownload = (file: GasFileRecord) => {
    const blob = new Blob([file.content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = file.fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadAll = () => {
    files.forEach((file, idx) => {
      setTimeout(() => handleDownload(file), idx * 150);
    });
  };

  return (
    <div className="space-y-4">
      {/* Header Banner */}
      <div className="bg-slate-900 border border-slate-800 rounded-sm p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="flex items-center space-x-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-emerald-400">
            <FolderGit2 className="w-3.5 h-3.5" />
            <span>Google Apps Script (V8) Migration Bundle</span>
          </div>
          <h2 className="text-base font-bold uppercase tracking-[0.03em] text-white">
            Ready-to-Deploy Google Apps Script System
          </h2>
          <p className="text-xs text-slate-400 max-w-2xl">
            Full migration of the GELV INC Advertising system backed by <strong className="text-slate-200">Google Sheets</strong> (auto-provisioned workbook), <strong className="text-slate-200">Google Drive</strong> (per-employee JSON provisioning archive), and <strong className="text-slate-200">MailApp</strong> (HQ dispatch to <span className="font-mono text-emerald-400">jade.gelv8@gmail.com</span>).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={loadGasFiles}
            className="h-8 px-3 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.05em] border border-slate-700/80 flex items-center space-x-1.5 transition-colors whitespace-nowrap"
          >
            <RefreshCcw className={`w-3.5 h-3.5 ${isLoading ? "animate-spin text-sky-400" : ""}`} />
            <span>Refresh Files</span>
          </button>
          <button
            type="button"
            disabled={files.length === 0}
            onClick={handleDownloadAll}
            className="h-8 px-3 rounded-sm bg-emerald-600 hover:bg-emerald-500 disabled:opacity-50 text-white text-[11px] font-semibold uppercase tracking-[0.05em] flex items-center space-x-1.5 transition-colors whitespace-nowrap"
          >
            <Download className="w-3.5 h-3.5" />
            <span>Download All GAS Files</span>
          </button>
        </div>
      </div>

      {/* Migrated Capabilities Summary */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
        {[
          { title: "Sheets Database", desc: "Inventory, Employees, BranchRequests, Inquiries & AuditLogs auto-created." },
          { title: "Drive JSON Archive", desc: "Writes EMP-*.json in GELV_Provisioned_Users on every account/clearance update." },
          { title: "RBAC & Temp Clearance", desc: "Admin Sub-Strain guard + Temporary Trainee Admin presets, expiry & revocation." },
          { title: "Branch Isolation & Mail", desc: "Branch-scoped trackers + MailApp alerts to jade.gelv8@gmail.com and requestors." },
        ].map((card) => (
          <div key={card.title} className="bg-slate-900 border border-slate-800 rounded-sm p-3.5 space-y-1">
            <div className="flex items-center space-x-1.5 text-emerald-400 text-[11px] font-semibold uppercase tracking-[0.04em]">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>{card.title}</span>
            </div>
            <p className="text-[11px] text-slate-400 leading-relaxed">{card.desc}</p>
          </div>
        ))}
      </div>

      {error && (
        <div className="p-3 rounded-sm bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-medium">
          {error}
        </div>
      )}

      {/* File Selector & Code Viewer */}
      <div className="bg-slate-900 border border-slate-800 rounded-sm overflow-hidden">
        <div className="bg-slate-950 border-b border-slate-800 p-2.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5">
            {files.map((file) => (
              <button
                key={file.fileName}
                type="button"
                onClick={() => setSelectedFile(file.fileName)}
                className={`h-8 px-3 rounded-sm text-[11px] font-semibold flex items-center space-x-1.5 transition-colors border whitespace-nowrap ${
                  currentFile?.fileName === file.fileName
                    ? "bg-sky-600 border-sky-500 text-white"
                    : "bg-slate-900 text-slate-300 border-slate-800 hover:bg-slate-800"
                }`}
              >
                {file.fileName.endsWith(".md") ? (
                  <BookOpen className="w-3.5 h-3.5" />
                ) : (
                  <FileCode2 className="w-3.5 h-3.5" />
                )}
                <span className="font-mono">{file.fileName}</span>
                <span className="text-[10px] font-mono tabular-nums opacity-75">({file.lineCount}L)</span>
              </button>
            ))}
          </div>

          {currentFile && (
            <div className="flex items-center space-x-1.5">
              <button
                type="button"
                onClick={() => handleCopy(currentFile)}
                className="h-8 px-2.5 rounded-sm bg-slate-800 hover:bg-slate-700 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.04em] border border-slate-700/80 flex items-center space-x-1.5 transition-colors whitespace-nowrap"
              >
                {copiedFile === currentFile.fileName ? (
                  <Check className="w-3.5 h-3.5 text-emerald-400" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                <span>{copiedFile === currentFile.fileName ? "Copied!" : "Copy Code"}</span>
              </button>
              <button
                type="button"
                onClick={() => handleDownload(currentFile)}
                className="h-8 px-2.5 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold uppercase tracking-[0.04em] flex items-center space-x-1.5 transition-colors whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download {currentFile.fileName}</span>
              </button>
            </div>
          )}
        </div>

        {currentFile ? (
          <div>
            <div className="px-3.5 py-2 bg-slate-900 border-b border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
              <span>{currentFile.description}</span>
              <span className="font-mono tabular-nums">
                {(currentFile.sizeBytes / 1024).toFixed(1)} KB <span className="text-slate-700">·</span> {currentFile.lineCount} lines
              </span>
            </div>
            <pre className="p-4 bg-slate-950 text-emerald-200/95 font-mono text-[11px] leading-relaxed overflow-auto max-h-[540px]">
              <code>{currentFile.content}</code>
            </pre>
          </div>
        ) : (
          <div className="p-10 text-center text-slate-500 text-xs">
            {isLoading ? "Loading Google Apps Script migration files..." : "No migration files found."}
          </div>
        )}
      </div>

      {/* Quick Deploy Instructions */}
      <div className="bg-slate-900 border border-slate-800 rounded-sm p-4 text-xs text-slate-300 space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-white flex items-center space-x-2">
          <Terminal className="w-3.5 h-3.5 text-sky-400" />
          <span>Quick Deployment Steps (script.google.com or clasp)</span>
        </div>
        <ol className="list-decimal list-inside space-y-1 text-slate-400 text-[11px] leading-relaxed">
          <li>Open <span className="text-slate-200 font-semibold">script.google.com</span>, create a new project, enable <span className="font-mono text-slate-200">appsscript.json</span> in Project Settings, and paste <span className="font-mono text-slate-200">appsscript.json</span>, <span className="font-mono text-slate-200">Code.gs</span>, and HTML file <span className="font-mono text-slate-200">index</span>.</li>
          <li>Run <span className="font-mono text-emerald-400">setupGelvDatabase()</span> once from the Apps Script editor to authorize Sheets, Drive, and Mail permissions and auto-create the database workbook.</li>
          <li>Click <span className="text-slate-200 font-semibold">Deploy &rarr; New deployment &rarr; Web app</span> (Execute as: Me) to launch the live Google Apps Script portal.</li>
        </ol>
      </div>
    </div>
  );
};
