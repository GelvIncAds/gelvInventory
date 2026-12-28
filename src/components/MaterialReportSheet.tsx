import React, { useMemo, useState } from "react";
import { Download, ExternalLink, FileSpreadsheet, FileText, Loader2, RefreshCw, Search, Table2, X } from "lucide-react";
import type { AdItem, BranchRequest, StockAuditLog } from "../types";
import {
  buildApprovedRequestAllocations,
  buildMaterialReportCsv,
  buildMaterialStockChangeRows,
  buildSkuStockReportRows,
} from "../utils/materialStockReport";
import { useAuth } from "../context/AuthContext";
import { SheetsAuthError } from "../utils/googleSheetsService";
import {
  createAndExportMaterialReportPdf,
  formatSheetsConnectError,
  triggerPdfBlobDownload,
  type MaterialReportSheetResult,
} from "../utils/materialReportSheetsExport";
import { generateMaterialReportExecutivePdfBlob } from "../utils/materialReportExecutivePdf";

interface MaterialReportSheetProps {
  items: AdItem[];
  branchRequests: BranchRequest[];
  auditLogs: StockAuditLog[];
  isRefreshing?: boolean;
  onRefresh?: () => void;
  onClose?: () => void;
  onSheetExported?: (result: MaterialReportSheetResult) => void;
}

export const MaterialReportSheet: React.FC<MaterialReportSheetProps> = ({
  items,
  branchRequests,
  auditLogs,
  isRefreshing = false,
  onRefresh,
  onClose,
  onSheetExported,
}) => {
  const { user, hasSheetsAccess, getSheetsAccessToken, connectGoogleSheets, clearSheetsToken } = useAuth();
  const [sheetTab, setSheetTab] = useState<"sku" | "changes" | "approved">("sku");
  const [searchQuery, setSearchQuery] = useState("");
  const [isExportingPdf, setIsExportingPdf] = useState(false);
  const [needsSheetsReconnect, setNeedsSheetsReconnect] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [lastExportResult, setLastExportResult] = useState<MaterialReportSheetResult | null>(null);

  const skuRows = useMemo(
    () => buildSkuStockReportRows(items, auditLogs, branchRequests),
    [items, auditLogs, branchRequests]
  );

  const stockRows = useMemo(
    () => buildMaterialStockChangeRows(auditLogs, items, branchRequests),
    [auditLogs, items, branchRequests]
  );

  const approvedRows = useMemo(
    () => buildApprovedRequestAllocations(branchRequests),
    [branchRequests]
  );

  const query = searchQuery.trim().toLowerCase();

  const filteredSkuRows = useMemo(() => {
    if (!query) return skuRows;
    return skuRows.filter((row) =>
      [
        row.sku,
        row.itemTitle,
        row.category,
        row.lastChangeSummary,
        row.approvedRequestersSummary,
        ...row.approvedRequesters.flatMap((r) => [
          r.requestId,
          r.branchName,
          r.branchCode,
          r.requesterName,
          r.requesterEmail,
        ]),
      ]
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  }, [skuRows, query]);

  const filteredStockRows = useMemo(() => {
    if (!query) return stockRows;
    return stockRows.filter((row) =>
      [
        row.sku,
        row.itemTitle,
        row.changeType,
        row.updatedBy,
        row.reason,
        row.isApprovedRequest ? row.branchName : "",
        row.isApprovedRequest ? row.branchCode : "",
        row.isApprovedRequest ? row.requesterName : "",
        row.isApprovedRequest ? row.requesterEmail : "",
        row.isApprovedRequest ? row.requestId : "",
      ]
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  }, [stockRows, query]);

  const filteredApprovedRows = useMemo(() => {
    if (!query) return approvedRows;
    return approvedRows.filter((row) =>
      [
        row.requestId,
        row.branchName,
        row.branchCode,
        row.requesterName,
        row.requesterEmail,
        row.shippingStatus,
        row.itemsSummary,
      ]
        .join(" ")
        .toLowerCase()
        .includes(query)
    );
  }, [approvedRows, query]);

  const totalUnitsDeducted = useMemo(
    () =>
      stockRows
        .filter((r) => r.delta < 0)
        .reduce((sum, r) => sum + Math.abs(r.delta), 0),
    [stockRows]
  );

  const totalUnitsAdded = useMemo(
    () =>
      stockRows
        .filter((r) => r.delta > 0)
        .reduce((sum, r) => sum + r.delta, 0),
    [stockRows]
  );

  const dispatchedCount = useMemo(
    () => approvedRows.filter((r) => r.stockDeducted).length,
    [approvedRows]
  );

  const handleExportCsv = () => {
    const csv = buildMaterialReportCsv(stockRows, approvedRows, skuRows);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `gelv-material-stock-report-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadExecutivePdf = () => {
    const { blob, fileName } = generateMaterialReportExecutivePdfBlob({
      items,
      branchRequests,
      auditLogs,
      sheetUrl: lastExportResult?.spreadsheetUrl,
    });
    triggerPdfBlobDownload(blob, fileName);
  };

  const handleExportGoogleSheetPdf = async () => {
    if (isExportingPdf) return;
    setIsExportingPdf(true);
    setExportError(null);
    try {
      // Request Google OAuth popup synchronously inside click gesture when missing or needing reconnect
      let token = needsSheetsReconnect ? null : getSheetsAccessToken();
      if (!token) {
        token = await connectGoogleSheets(user?.email);
        setNeedsSheetsReconnect(false);
      }

      const result = await createAndExportMaterialReportPdf(token, {
        items,
        branchRequests,
        auditLogs,
      });
      setNeedsSheetsReconnect(false);
      setLastExportResult(result);
      onSheetExported?.(result);
    } catch (err: any) {
      if (err instanceof SheetsAuthError) {
        clearSheetsToken();
        setNeedsSheetsReconnect(true);
        setExportError(err.message);
      } else {
        setExportError(formatSheetsConnectError(err));
      }
    } finally {
      setIsExportingPdf(false);
    }
  };

  return (
    <section
      aria-label="Material Report Stock Changes Sheet"
      className="bg-slate-900 border border-slate-800 rounded-sm overflow-hidden"
    >
      {/* Header */}
      <div className="px-4 py-3 border-b border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-sm bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 flex items-center justify-center shrink-0">
            <Table2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold uppercase tracking-[0.06em] text-white">
              Material Report — Stock Changes Sheet
            </h2>
            <p className="text-[11px] text-slate-400">
              Stock deducts only when an approved request enters <span className="font-semibold text-sky-400">Dispatched</span> / leaves HQ. Branch &amp; requester attribution applies only to approved requests.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {onRefresh && (
            <button
              type="button"
              disabled={isRefreshing}
              onClick={onRefresh}
              className="px-2.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700/80 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.04em] flex items-center space-x-1.5 transition-colors disabled:opacity-50 cursor-pointer"
              title="Refresh stock changes and approved requests"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${isRefreshing ? "animate-spin" : ""}`} />
              <span>Refresh</span>
            </button>
          )}
          <button
            type="button"
            disabled={isExportingPdf}
            onClick={() => void handleExportGoogleSheetPdf()}
            className="px-2.5 py-1.5 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-[11px] font-semibold uppercase tracking-[0.04em] flex items-center space-x-1.5 transition-colors disabled:opacity-50 cursor-pointer"
            style={{ color: "#ffffff" }}
            title="Create a formatted Google Sheet with stock changes and export it back as a downloadable PDF"
          >
            {isExportingPdf ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <FileSpreadsheet className="w-3.5 h-3.5" />
            )}
            <span>
              {isExportingPdf
                ? "Creating Sheet & PDF..."
                : needsSheetsReconnect
                ? "Reconnect Sheets → PDF"
                : hasSheetsAccess
                ? "Google Sheet → PDF"
                : "Connect Sheets → PDF"}
            </span>
          </button>
          <button
            type="button"
            onClick={handleDownloadExecutivePdf}
            className="px-2.5 py-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700/80 text-slate-100 text-[11px] font-semibold uppercase tracking-[0.04em] flex items-center space-x-1.5 transition-colors cursor-pointer"
            title="Download formatted Material Report snapshot PDF directly"
          >
            <FileText className="w-3.5 h-3.5 text-emerald-400" />
            <span>PDF Snapshot</span>
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="px-2.5 py-1.5 rounded-sm bg-emerald-600 hover:bg-emerald-500 text-white text-[11px] font-semibold uppercase tracking-[0.04em] flex items-center space-x-1.5 transition-colors cursor-pointer"
            style={{ color: "#ffffff" }}
          >
            <Download className="w-3.5 h-3.5" />
            <span>Export CSV</span>
          </button>
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700/80 text-slate-300 hover:text-white transition-colors cursor-pointer"
              aria-label="Hide material report sheet"
              title="Hide sheet"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {/* Google Sheets → PDF Export Result / Error Banner */}
      {exportError && (
        <div className="px-4 py-2.5 border-b border-rose-500/30 bg-rose-500/10 flex flex-wrap items-center justify-between gap-2 text-xs text-rose-300">
          <div className="space-y-1 flex-1 min-w-0">
            <div>{exportError}</div>
            {needsSheetsReconnect && (
              <div className="text-[10px] text-rose-300/90">
                Allow pop-ups for this site and check the Google Sheets permission box when signing in.
              </div>
            )}
          </div>
          <div className="flex items-center gap-2 shrink-0">
            {needsSheetsReconnect && (
              <button
                type="button"
                disabled={isExportingPdf}
                onClick={() => void handleExportGoogleSheetPdf()}
                className="px-2.5 py-1 rounded-sm bg-sky-600 hover:bg-sky-500 text-white text-[10px] font-semibold uppercase tracking-[0.04em] cursor-pointer disabled:opacity-50"
              >
                Reconnect Google Sheets
              </button>
            )}
            <button
              type="button"
              onClick={() => setExportError(null)}
              className="text-rose-300 hover:text-white cursor-pointer shrink-0"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
      {lastExportResult && (
        <div className="px-4 py-2 border-b border-emerald-500/30 bg-emerald-500/10 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-300">
          <span>
            Created &amp; opened Google Sheet <strong>{lastExportResult.title}</strong> ({lastExportResult.skuCount} SKU{lastExportResult.skuCount === 1 ? "" : "s"}, {lastExportResult.stockChangeCount} stock change{lastExportResult.stockChangeCount === 1 ? "" : "s"}, {lastExportResult.approvedCount} approved request{lastExportResult.approvedCount === 1 ? "" : "s"}) and downloaded PDF.
          </span>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => triggerPdfBlobDownload(lastExportResult.pdfBlob, lastExportResult.fileName)}
              className="px-2 py-1 rounded-sm bg-slate-900 border border-slate-700 text-slate-200 hover:text-white text-[10px] font-semibold uppercase tracking-[0.04em] flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3 h-3" />
              <span>Download PDF Again</span>
            </button>
            <a
              href={lastExportResult.spreadsheetUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="px-2 py-1 rounded-sm bg-emerald-600 hover:bg-emerald-500 text-white text-[10px] font-semibold uppercase tracking-[0.04em] flex items-center gap-1"
              style={{ color: "#ffffff" }}
            >
              <span>Open in Google Sheets</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
        </div>
      )}

      {/* KPI Strip + Tabs + Search */}
      <div className="px-4 py-2.5 border-b border-slate-800 bg-slate-950/60 flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center border border-slate-700/80 rounded-sm overflow-hidden">
            <button
              type="button"
              onClick={() => setSheetTab("sku")}
              className={`px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.04em] transition-colors cursor-pointer ${
                sheetTab === "sku"
                  ? "bg-sky-600 text-white"
                  : "bg-slate-900 text-slate-300 hover:bg-slate-800"
              }`}
              style={sheetTab === "sku" ? { color: "#ffffff" } : undefined}
            >
              Per-SKU Report ({skuRows.length})
            </button>
            <button
              type="button"
              onClick={() => setSheetTab("changes")}
              className={`px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.04em] transition-colors cursor-pointer border-l border-slate-700/80 ${
                sheetTab === "changes"
                  ? "bg-sky-600 text-white"
                  : "bg-slate-900 text-slate-300 hover:bg-slate-800"
              }`}
              style={sheetTab === "changes" ? { color: "#ffffff" } : undefined}
            >
              Stock Changes ({stockRows.length})
            </button>
            <button
              type="button"
              onClick={() => setSheetTab("approved")}
              className={`px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.04em] transition-colors cursor-pointer border-l border-slate-700/80 ${
                sheetTab === "approved"
                  ? "bg-sky-600 text-white"
                  : "bg-slate-900 text-slate-300 hover:bg-slate-800"
              }`}
              style={sheetTab === "approved" ? { color: "#ffffff" } : undefined}
            >
              Approved Requests ({approvedRows.length})
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono tabular-nums text-slate-400">
            <span>
              In: <strong className="text-emerald-400">+{totalUnitsAdded}</strong>
            </span>
            <span>
              Out: <strong className="text-rose-400">-{totalUnitsDeducted}</strong>
            </span>
            <span>
              Dispatched: <strong className="text-sky-400">{dispatchedCount}/{approvedRows.length}</strong>
            </span>
          </div>
        </div>

        <div className="flex items-center bg-slate-900 border border-slate-700/80 focus-within:border-sky-500 rounded-sm px-2.5 py-1.5 w-full lg:w-72">
          <Search className="w-3.5 h-3.5 text-slate-400 mr-2 shrink-0" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter SKU, material, branch, requester..."
            className="flex-1 bg-transparent text-xs text-white placeholder-slate-500 outline-none min-w-0"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery("")}
              className="text-slate-400 hover:text-white ml-1 cursor-pointer"
              aria-label="Clear filter"
            >
              <X className="w-3 h-3" />
            </button>
          )}
        </div>
      </div>

      {/* Table Content */}
      <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
        {sheetTab === "sku" ? (
          <table className="w-full text-left border-collapse text-[11px]">
            <thead className="sticky top-0 z-10 bg-slate-950 border-b border-slate-800">
              <tr className="text-[10px] font-mono uppercase tracking-[0.06em] text-slate-400">
                <th className="px-3 py-2.5 whitespace-nowrap">SKU</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Material</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Current</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Added</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Deducted</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Net</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Last Change</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Approved Qty</th>
                <th className="px-3 py-2.5 min-w-[260px]">Requested By (Approved Requests Only)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {filteredSkuRows.length === 0 ? (
                <tr>
                  <td colSpan={9} className="px-4 py-8 text-center text-slate-400 text-xs">
                    {skuRows.length === 0
                      ? "No tracked SKUs loaded yet."
                      : "No SKUs match your filter."}
                  </td>
                </tr>
              ) : (
                filteredSkuRows.map((row) => (
                  <tr key={row.itemId} className="hover:bg-slate-800/40 align-top">
                    <td className="px-3 py-2 font-mono text-amber-400 whitespace-nowrap font-bold">
                      {row.sku}
                    </td>
                    <td className="px-3 py-2 max-w-[200px]">
                      <div className="font-semibold text-white truncate" title={row.itemTitle}>
                        {row.itemTitle}
                      </div>
                      <div className="text-[10px] font-mono text-slate-500">{row.category}</div>
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-white tabular-nums whitespace-nowrap">
                      {row.currentStock}
                      <span className="text-[10px] font-normal text-slate-500 ml-1">{row.unit}</span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-emerald-400 tabular-nums whitespace-nowrap">
                      +{row.unitsAdded}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-rose-400 tabular-nums whitespace-nowrap">
                      -{row.unitsDeducted}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                        row.netChange > 0
                          ? "text-emerald-400"
                          : row.netChange < 0
                          ? "text-rose-400"
                          : "text-slate-400"
                      }`}
                    >
                      {row.netChange > 0 ? `+${row.netChange}` : row.netChange}
                    </td>
                    <td className="px-3 py-2 font-mono whitespace-nowrap">
                      <div className={row.movementCount > 0 ? "text-slate-200" : "text-slate-500"}>
                        {row.lastChangeSummary}
                      </div>
                      {row.lastChangeTimestamp && (
                        <div className="text-[10px] text-slate-500">
                          {new Date(row.lastChangeTimestamp).toLocaleDateString()} · {row.movementCount} log{row.movementCount === 1 ? "" : "s"}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-sky-400 tabular-nums whitespace-nowrap">
                      {row.approvedTotalRequested > 0 ? row.approvedTotalRequested : "—"}
                    </td>
                    <td className="px-3 py-2 text-slate-300 leading-relaxed">
                      {row.approvedRequesters.length === 0 ? (
                        <span className="text-slate-500">—</span>
                      ) : (
                        <ul className="space-y-1">
                          {row.approvedRequesters.map((req, i) => (
                            <li key={`${req.requestId}-${i}`} className="text-[11px] leading-snug">
                              <span className="font-semibold text-white">{req.requesterName}</span>{" "}
                              <span className="font-mono text-[10px] text-slate-400">
                                ({req.branchName}, {req.branchCode})
                              </span>{" "}
                              — <span className="font-mono text-sky-400">{req.quantity} {req.unit}</span>{" "}
                              <span className="font-mono text-[10px] text-slate-400">[{req.requestId}]</span>{" "}
                              <span
                                className={`font-mono text-[10px] font-semibold ${
                                  req.stockDeducted ? "text-emerald-400" : "text-amber-400"
                                }`}
                              >
                                {req.stockDeducted ? "Deducted" : "Pending Dispatch"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : sheetTab === "changes" ? (
          <table className="w-full text-left border-collapse text-[11px]">
            <thead className="sticky top-0 z-10 bg-slate-950 border-b border-slate-800">
              <tr className="text-[10px] font-mono uppercase tracking-[0.06em] text-slate-400">
                <th className="px-3 py-2.5 whitespace-nowrap">Date</th>
                <th className="px-3 py-2.5 whitespace-nowrap">SKU</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Material</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Prev</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Change</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">New</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Type</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Approved Branch</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Requested By</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Requisition</th>
                <th className="px-3 py-2.5 min-w-[240px]">Explanation</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {filteredStockRows.length === 0 ? (
                <tr>
                  <td colSpan={11} className="px-4 py-8 text-center text-slate-400 text-xs">
                    {stockRows.length === 0
                      ? "No material stock changes recorded yet. Adjust inventory or mark an approved requisition as Dispatched to populate this sheet."
                      : "No stock changes match your filter."}
                  </td>
                </tr>
              ) : (
                filteredStockRows.map((row) => (
                  <tr key={row.id} className="hover:bg-slate-800/40 align-top">
                    <td className="px-3 py-2 font-mono text-slate-400 whitespace-nowrap tabular-nums">
                      {new Date(row.timestamp).toLocaleString()}
                    </td>
                    <td className="px-3 py-2 font-mono text-amber-400 whitespace-nowrap">
                      {row.sku}
                    </td>
                    <td className="px-3 py-2 font-semibold text-white whitespace-nowrap max-w-[200px] truncate" title={row.itemTitle}>
                      {row.itemTitle}
                    </td>
                    <td className="px-3 py-2 text-right font-mono text-slate-300 tabular-nums whitespace-nowrap">
                      {row.previousStock}
                    </td>
                    <td
                      className={`px-3 py-2 text-right font-mono font-bold tabular-nums whitespace-nowrap ${
                        row.delta > 0
                          ? "text-emerald-400"
                          : row.delta < 0
                          ? "text-rose-400"
                          : "text-slate-400"
                      }`}
                    >
                      {row.delta > 0 ? `+${row.delta}` : row.delta}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-white tabular-nums whitespace-nowrap">
                      {row.newStock}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`text-[10px] font-semibold uppercase tracking-[0.04em] ${
                          row.changeType === "Dispatch Deduction"
                            ? "text-sky-400"
                            : row.changeType === "Restock / Increase"
                            ? "text-emerald-400"
                            : "text-slate-300"
                        }`}
                      >
                        {row.changeType}
                      </span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-200">
                      {row.isApprovedRequest ? (
                        <span>
                          <strong className="text-white">{row.branchName}</strong>{" "}
                          <span className="font-mono text-[10px] text-slate-400">({row.branchCode})</span>
                        </span>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap text-slate-200">
                      {row.isApprovedRequest ? (
                        <div className="leading-tight">
                          <div className="font-semibold text-white">{row.requesterName}</div>
                          <div className="text-[10px] font-mono text-slate-400">{row.requesterEmail}</div>
                        </div>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap font-mono">
                      {row.isApprovedRequest ? (
                        <div className="leading-tight">
                          <div className="text-sky-400 font-bold">{row.requestId}</div>
                          {row.shippingStatus && (
                            <div className="text-[10px] text-slate-400">{row.shippingStatus}</div>
                          )}
                        </div>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-slate-300 leading-relaxed">
                      <div>{row.reason}</div>
                      <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                        Updated by: {row.updatedBy}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        ) : (
          <table className="w-full text-left border-collapse text-[11px]">
            <thead className="sticky top-0 z-10 bg-slate-950 border-b border-slate-800">
              <tr className="text-[10px] font-mono uppercase tracking-[0.06em] text-slate-400">
                <th className="px-3 py-2.5 whitespace-nowrap">Requisition</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Branch</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Requested By</th>
                <th className="px-3 py-2.5 min-w-[220px]">Materials Requested</th>
                <th className="px-3 py-2.5 text-right whitespace-nowrap">Total Units</th>
                <th className="px-3 py-2.5 whitespace-nowrap">Shipping Status</th>
                <th className="px-3 py-2.5 whitespace-nowrap">HQ Stock Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/80">
              {filteredApprovedRows.length === 0 ? (
                <tr>
                  <td colSpan={7} className="px-4 py-8 text-center text-slate-400 text-xs">
                    {approvedRows.length === 0
                      ? "No approved requisitions found. Pending, declined, and cancelled requests are excluded."
                      : "No approved requisitions match your filter."}
                  </td>
                </tr>
              ) : (
                filteredApprovedRows.map((row) => (
                  <tr key={row.requestId} className="hover:bg-slate-800/40 align-top">
                    <td className="px-3 py-2 font-mono font-bold text-sky-400 whitespace-nowrap">
                      {row.requestId}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="font-semibold text-white">{row.branchName}</div>
                      <div className="text-[10px] font-mono text-slate-400">{row.branchCode}</div>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="font-semibold text-white">{row.requesterName}</div>
                      <div className="text-[10px] font-mono text-slate-400">
                        {row.requesterEmail} · {row.requesterRole}
                      </div>
                    </td>
                    <td className="px-3 py-2 text-slate-300 leading-relaxed">
                      {row.itemsSummary}
                    </td>
                    <td className="px-3 py-2 text-right font-mono font-bold text-white tabular-nums whitespace-nowrap">
                      {row.totalUnits}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span className="font-semibold text-sky-400">{row.shippingStatus}</span>
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <span
                        className={`font-mono text-[10px] font-bold uppercase ${
                          row.stockDeducted ? "text-emerald-400" : "text-amber-400"
                        }`}
                      >
                        {row.stockDeducted
                          ? `Deducted${row.stockDeductedAt ? ` (${new Date(row.stockDeductedAt).toLocaleDateString()})` : ""}`
                          : "Pending Dispatch (At HQ)"}
                      </span>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        )}
      </div>
    </section>
  );
};
