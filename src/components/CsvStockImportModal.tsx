import React, { useMemo, useRef, useState } from "react";
import { AdItem } from "../types";
import { useAuth } from "../context/AuthContext";
import { buildAdminSubStrainHeaders } from "../admin/adminApiClient";
import { generateInventoryCsv, parseInventoryCsv } from "../utils/csvStockParser";
import { bulkCsvImportWithFallback, BulkCsvImportResult } from "../utils/inventoryStore";
import {
  Upload,
  FileSpreadsheet,
  Download,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  X,
  Plus,
  RefreshCcw,
  Sparkles,
  FileText,
} from "lucide-react";

interface CsvStockImportModalProps {
  isOpen: boolean;
  onClose: () => void;
  items: AdItem[];
  onImportSuccess: (result: BulkCsvImportResult, fileName: string) => Promise<void>;
}

export const CsvStockImportModal: React.FC<CsvStockImportModalProps> = ({
  isOpen,
  onClose,
  items,
  onImportSuccess,
}) => {
  const { user, isAdmin } = useAuth();
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [csvText, setCsvText] = useState<string>("");
  const [fileName, setFileName] = useState<string>("");
  const [createMissing, setCreateMissing] = useState<boolean>(true);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [isApplying, setIsApplying] = useState<boolean>(false);
  const [importError, setImportError] = useState<string | null>(null);

  const parsedSummary = useMemo(() => {
    if (!csvText.trim()) return null;
    return parseInventoryCsv(csvText, items);
  }, [csvText, items]);

  if (!isOpen) return null;

  const handleReadFile = async (file: File) => {
    setImportError(null);
    setFileName(file.name);
    try {
      const content = await file.text();
      setCsvText(content);
    } catch (err: any) {
      setImportError(err?.message || "Failed to read CSV file.");
    }
  };

  const handleDownloadTemplate = () => {
    const csvContent = generateInventoryCsv(items);
    const blob = new Blob([csvContent], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.setAttribute(
      "download",
      items.length > 0
        ? `gelv_stock_thresholds_${Date.now()}.csv`
        : "gelv_stock_import_template.csv"
    );
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleLoadSampleCsv = () => {
    setImportError(null);
    setFileName("sample_stock_thresholds.csv");
    setCsvText(generateInventoryCsv(items));
  };

  const handleApplyImport = async () => {
    if (!parsedSummary || parsedSummary.validRows.length === 0) {
      setImportError("No valid product rows found in this CSV.");
      return;
    }

    const actionableRows = createMissing
      ? parsedSummary.validRows
      : parsedSummary.validRows.filter((r) => !r.isNewItem);

    if (actionableRows.length === 0) {
      setImportError(
        "No rows matched existing products. Enable 'Create new items for unmatched Product Names' to import new products."
      );
      return;
    }

    setIsApplying(true);
    setImportError(null);

    try {
      const result = await bulkCsvImportWithFallback(
        {
          rows: actionableRows,
          createMissing,
          updatedBy: user ? `${user.name} (${user.email})` : "HQ Admin CSV Importer",
          sourceFileName: fileName || "csv_upload.csv",
        },
        buildAdminSubStrainHeaders(user, isAdmin)
      );

      await onImportSuccess(result, fileName || "csv_upload.csv");
      setCsvText("");
      setFileName("");
      onClose();
    } catch (err: any) {
      setImportError(err?.message || "Failed to apply CSV stock import.");
    } finally {
      setIsApplying(false);
    }
  };

  const healthyCount = parsedSummary
    ? parsedSummary.validRows.filter((r) => !r.needsOrdering && !r.isCritical).length
    : 0;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-slate-900 rounded-sm w-full max-w-4xl border border-slate-700/80 overflow-hidden my-6 flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="bg-slate-950 text-white px-4 py-3 flex items-center justify-between border-b border-slate-800 shrink-0 gap-3">
          <div className="flex items-center space-x-3 min-w-0">
            <div className="w-8 h-8 rounded-sm bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-xs font-bold uppercase tracking-[0.06em] text-white truncate">
                CSV Stocks &amp; Threshold Importer
              </h3>
              <p className="text-[11px] text-slate-400 truncate">
                Import product stocks, per-item low stock thresholds, and automatic Needs Ordering / Critical alerts
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2 shrink-0">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="h-8 px-2.5 rounded-sm bg-slate-800 hover:bg-slate-700 text-amber-400 border border-slate-700/80 text-[11px] font-semibold uppercase tracking-[0.04em] flex items-center space-x-1.5 transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{items.length > 0 ? "Export Current CSV" : "Download CSV Template"}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="w-8 h-8 rounded-sm text-slate-400 hover:text-white hover:bg-slate-800 border border-transparent hover:border-slate-700 flex items-center justify-center transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-4 space-y-4 overflow-y-auto flex-1">
          {/* Upload / Dropzone */}
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              const droppedFile = e.dataTransfer.files?.[0];
              if (droppedFile) handleReadFile(droppedFile);
            }}
            className={`rounded-sm border border-dashed p-4 transition-colors text-center ${
              isDragging
                ? "border-amber-400 bg-amber-500/10"
                : "border-slate-700 bg-slate-950 hover:border-amber-500/50"
            }`}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,text/csv"
              className="hidden"
              onChange={(e) => {
                const file = e.target.files?.[0];
                if (file) handleReadFile(file);
                e.target.value = "";
              }}
            />

            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 text-left">
              <div className="flex items-center space-x-3">
                <div className="w-9 h-9 rounded-sm bg-amber-500/10 border border-amber-500/30 text-amber-400 flex items-center justify-center shrink-0">
                  <Upload className="w-4 h-4" />
                </div>
                <div>
                  <div className="text-xs font-bold text-white">
                    {fileName ? `Loaded File: ${fileName}` : "Drop a Stock CSV file here or browse"}
                  </div>
                  <p className="text-[11px] text-slate-400 mt-0.5">
                    Expected columns: <strong className="text-slate-200">Brand</strong>, <strong className="text-slate-200">Product Name</strong>, <strong className="text-slate-200">Stock</strong>,{" "}
                    <strong className="text-slate-200">Low Stock Threshold</strong> (optional: SKU, Category, Dimensions, Thickness, Critical Threshold, Condition, Unit, Description)
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2 shrink-0">
                <button
                  type="button"
                  onClick={handleLoadSampleCsv}
                  className="h-8 px-2.5 rounded-sm bg-slate-800 hover:bg-slate-700 border border-slate-700/80 text-slate-200 text-[11px] font-semibold uppercase tracking-[0.04em] flex items-center space-x-1.5 transition-colors whitespace-nowrap"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-400" />
                  <span>Load Sample</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-8 px-3 rounded-sm bg-amber-500 hover:bg-amber-400 text-slate-950 text-[11px] font-bold uppercase tracking-[0.04em] flex items-center space-x-1.5 transition-colors whitespace-nowrap"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>Choose CSV File</span>
                </button>
              </div>
            </div>
          </div>

          {/* Paste CSV Text Box (Optional / Quick Edit) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 flex items-center space-x-1.5">
                <FileText className="w-3.5 h-3.5 text-slate-500" />
                <span>CSV Content Preview / Direct Paste</span>
              </label>
              {csvText && (
                <button
                  type="button"
                  onClick={() => {
                    setCsvText("");
                    setFileName("");
                    setImportError(null);
                  }}
                  className="text-[11px] font-semibold uppercase tracking-[0.04em] text-rose-400 hover:text-rose-300"
                >
                  Clear CSV
                </button>
              )}
            </div>
            <textarea
              rows={4}
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                if (!fileName) setFileName("pasted_stock_sheet.csv");
              }}
              placeholder={`Brand,Product Name,SKU,Category,Dimensions,Thickness,Stock,Low Stock Threshold,Critical Threshold,Condition,Unit,Description\nStarflex,Heavy-Duty Frontlit Gloss Tarpaulin 13oz,TARP-13OZ-10X164,Tarpaulin,10ft x 164ft,13oz Gloss,12,5,2,In Stock,rolls,Outdoor solvent weather-resistant tarpaulin\nAvery Dennison,Matte Vinyl Adhesive Sticker Roll,STK-MAT-4X150,Stickers,4ft x 150ft,80 microns,4,5,2,Needs Ordering,rolls,High-tack matte polymeric vinyl film\nRoland,Eco-Solvent Cyan Ink 1L Bottle,INK-ES-CY1L,Inks,1 Liter Bottle,Eco-Solvent,1,4,2,Critical Condition,bottles,High-gamut eco-solvent cyan ink`}
              className="w-full p-3 rounded-sm border border-slate-700/80 bg-slate-950 font-mono text-[11px] text-slate-200 placeholder:text-slate-600 outline-none focus:border-amber-500"
            />
          </div>

          {importError && (
            <div className="p-3 rounded-sm bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs font-medium flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
              <span>{importError}</span>
            </div>
          )}

          {/* Parsed Preview & Stock Condition Summary */}
          {parsedSummary && (
            <div className="space-y-3">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="p-3 rounded-sm bg-slate-950 border border-slate-800">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-slate-400 block">Parsed Rows</span>
                  <div className="text-base font-bold font-mono tabular-nums text-white mt-0.5">
                    {parsedSummary.validRows.length}{" "}
                    <span className="text-[10px] font-normal text-slate-500">
                      ({parsedSummary.updateCount} upd <span className="text-slate-700">·</span> {parsedSummary.newCount} new)
                    </span>
                  </div>
                </div>

                <div className="p-3 rounded-sm bg-slate-950 border border-emerald-500/30">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-emerald-400 block">In Stock / Healthy</span>
                  <div className="text-base font-bold font-mono tabular-nums text-emerald-300 mt-0.5">
                    {healthyCount}{" "}
                    <span className="text-[10px] font-normal text-slate-500">products</span>
                  </div>
                </div>

                <div className="p-3 rounded-sm bg-slate-950 border border-amber-500/30">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-amber-400 block">Needs Ordering</span>
                  <div className="text-base font-bold font-mono tabular-nums text-amber-300 mt-0.5">
                    {parsedSummary.needsOrderingCount}{" "}
                    <span className="text-[10px] font-normal text-slate-500">at/below low</span>
                  </div>
                </div>

                <div className="p-3 rounded-sm bg-slate-950 border border-rose-500/30">
                  <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-rose-400 block">Critical Condition</span>
                  <div className="text-base font-bold font-mono tabular-nums text-rose-300 mt-0.5">
                    {parsedSummary.criticalCount}{" "}
                    <span className="text-[10px] font-normal text-slate-500">urgent restock</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-950 px-3.5 py-2 rounded-sm border border-slate-800 text-xs">
                <label className="flex items-center space-x-2 cursor-pointer font-medium text-slate-200">
                  <input
                    type="checkbox"
                    checked={createMissing}
                    onChange={(e) => setCreateMissing(e.target.checked)}
                    className="w-3.5 h-3.5 rounded-sm border-slate-700 bg-slate-900 accent-amber-500"
                  />
                  <span>Create new inventory items for unmatched Product Names</span>
                </label>

                <span className="text-[10px] font-mono text-slate-500">
                  Columns: {parsedSummary.detectedColumns.slice(0, 6).join(", ")}
                  {parsedSummary.detectedColumns.length > 6 ? "..." : ""}
                </span>
              </div>

              {/* Parsed Rows Table */}
              <div className="overflow-x-auto rounded-sm border border-slate-800 max-h-64 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-950 text-slate-400 text-[10px] font-semibold uppercase tracking-[0.06em] sticky top-0 z-10 border-b border-slate-800">
                    <tr>
                      <th className="p-2.5">Action</th>
                      <th className="p-2.5">Brand</th>
                      <th className="p-2.5">Product Name / SKU</th>
                      <th className="p-2.5">Stock Count</th>
                      <th className="p-2.5">Per-Item Thresholds</th>
                      <th className="p-2.5">Stock Condition</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-800 bg-slate-900">
                    {parsedSummary.rows.map((row) => (
                      <tr
                        key={`${row.rowNumber}-${row.productName}`}
                        className={row.error ? "bg-rose-500/5" : "hover:bg-slate-800/40"}
                      >
                        <td className="p-2.5 whitespace-nowrap">
                          {row.error ? (
                            <span className="inline-flex items-center space-x-1 text-rose-400 font-semibold text-[10px] uppercase tracking-[0.04em]">
                              <XCircle className="w-3 h-3" />
                              <span>Row {row.rowNumber} Error</span>
                            </span>
                          ) : row.isNewItem ? (
                            <span className="inline-flex items-center space-x-1 text-sky-400 font-semibold text-[10px] uppercase tracking-[0.04em]">
                              <Plus className="w-3 h-3" />
                              <span>New Item</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center space-x-1 text-emerald-400 font-semibold text-[10px] uppercase tracking-[0.04em]">
                              <RefreshCcw className="w-3 h-3" />
                              <span>Update</span>
                            </span>
                          )}
                        </td>

                        <td className="p-2.5 whitespace-nowrap">
                          {row.brand ? (
                            <span className="text-slate-200 font-semibold text-[11px]">
                              {row.brand}
                            </span>
                          ) : (
                            <span className="text-slate-600">&mdash;</span>
                          )}
                        </td>

                        <td className="p-2.5">
                          <div className="font-semibold text-white">{row.productName}</div>
                          <div className="text-[10px] text-slate-500 font-mono">
                            {row.category}
                            {row.sku ? ` · ${row.sku}` : ""}
                            {row.error ? ` · ${row.error}` : ""}
                          </div>
                        </td>

                        <td className="p-2.5 font-mono tabular-nums font-semibold text-white whitespace-nowrap">
                          {row.previousStock !== undefined ? (
                            <span>
                              <span className="text-slate-500">{row.previousStock}</span> &rarr;{" "}
                              <span className="text-white">{row.stock}</span>
                            </span>
                          ) : (
                            <span>{row.stock} units</span>
                          )}
                        </td>

                        <td className="p-2.5 whitespace-nowrap font-mono tabular-nums">
                          <div className="text-slate-300 text-[11px]">
                            Low: &le; {row.lowStockThreshold}
                          </div>
                          <div className="text-[10px] text-rose-400">
                            Critical: &le; {row.criticalStockThreshold ?? 0}
                          </div>
                        </td>

                        <td className="p-2.5 whitespace-nowrap">
                          {row.error ? (
                            <span className="text-rose-400 font-semibold text-[11px]">{row.conditionLabel}</span>
                          ) : row.conditionLevel === "sold-out" || row.conditionLevel === "critical" ? (
                            <span className="inline-flex items-center space-x-1 text-rose-400 font-semibold text-[11px]">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>{row.conditionLabel}</span>
                            </span>
                          ) : row.conditionLevel === "needs-ordering" ? (
                            <span className="inline-flex items-center space-x-1 text-amber-400 font-semibold text-[11px]">
                              <AlertTriangle className="w-3.5 h-3.5" />
                              <span>Needs Ordering</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center space-x-1 text-emerald-400 font-semibold text-[11px]">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>In Stock</span>
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="px-4 py-3 bg-slate-950 border-t border-slate-800 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="h-8 px-3 rounded-sm border border-slate-700/80 bg-slate-900 text-slate-300 font-semibold uppercase tracking-[0.05em] text-[11px] hover:bg-slate-800 transition-colors"
          >
            Cancel
          </button>

          <button
            type="button"
            disabled={
              isApplying ||
              !parsedSummary ||
              parsedSummary.validRows.length === 0 ||
              (!createMissing && parsedSummary.updateCount === 0)
            }
            onClick={handleApplyImport}
            className="h-8 px-4 rounded-sm bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-bold uppercase tracking-[0.05em] text-[11px] flex items-center space-x-1.5 transition-colors"
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>
              {isApplying
                ? "Importing CSV to Inventory DB..."
                : parsedSummary
                ? `Apply CSV Import (${
                    createMissing ? parsedSummary.validRows.length : parsedSummary.updateCount
                  } Products)`
                : "Upload CSV to Continue"}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
