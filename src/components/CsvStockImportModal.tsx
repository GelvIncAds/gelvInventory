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
    <div className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-sm flex items-center justify-center p-4 overflow-y-auto animate-in fade-in duration-150">
      <div className="bg-white rounded-3xl w-full max-w-4xl border border-slate-200 shadow-2xl overflow-hidden my-6 flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="bg-slate-900 text-white px-6 py-4 flex items-center justify-between border-b border-slate-800 shrink-0">
          <div className="flex items-center space-x-3">
            <div className="w-10 h-10 rounded-xl bg-amber-500/20 border border-amber-500/30 text-amber-400 flex items-center justify-center">
              <FileSpreadsheet className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-base font-extrabold text-white">
                CSV Stocks &amp; Threshold Importer
              </h3>
              <p className="text-xs text-slate-400">
                Import product stocks, per-item low stock thresholds, and automatic Needs Ordering / Critical alerts
              </p>
            </div>
          </div>

          <div className="flex items-center space-x-2">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 text-xs font-bold flex items-center space-x-1.5 transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>{items.length > 0 ? "Export Current CSV" : "Download CSV Template"}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Scrollable Body */}
        <div className="p-6 space-y-5 overflow-y-auto flex-1">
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
            className={`rounded-2xl border-2 border-dashed p-5 transition-all text-center ${
              isDragging
                ? "border-amber-500 bg-amber-50"
                : "border-slate-300 bg-slate-50 hover:border-amber-400"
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
                <div className="w-11 h-11 rounded-2xl bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                  <Upload className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-sm font-extrabold text-slate-900">
                    {fileName ? `Loaded File: ${fileName}` : "Drop a Stock CSV file here or browse"}
                  </div>
                  <p className="text-xs text-slate-500 mt-0.5">
                    Expected columns: <strong>Brand</strong>, <strong>Product Name</strong>, <strong>Stock</strong>,{" "}
                    <strong>Low Stock Threshold</strong> (optional: SKU, Category, Dimensions, Thickness, Critical Threshold, Condition, Unit, Description)
                  </p>
                </div>
              </div>

              <div className="flex items-center space-x-2 shrink-0">
                <button
                  type="button"
                  onClick={handleLoadSampleCsv}
                  className="px-3 py-2 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 text-xs font-bold flex items-center space-x-1.5 transition-colors"
                >
                  <Sparkles className="w-3.5 h-3.5 text-amber-500" />
                  <span>Load Sample</span>
                </button>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-extrabold shadow-sm flex items-center space-x-1.5 transition-colors"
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
              <label className="font-bold text-slate-700 flex items-center space-x-1.5">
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
                  className="text-xs font-bold text-rose-600 hover:text-rose-700"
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
              className="w-full p-3 rounded-2xl border border-slate-200 bg-slate-50 focus:bg-white font-mono text-[11px] text-slate-800 outline-none focus:ring-2 focus:ring-amber-500"
            />
          </div>

          {importError && (
            <div className="p-3.5 rounded-2xl bg-rose-50 border border-rose-200 text-rose-800 text-xs font-bold flex items-center space-x-2">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
              <span>{importError}</span>
            </div>
          )}

          {/* Parsed Preview & Stock Condition Summary */}
          {parsedSummary && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="p-3 rounded-2xl bg-slate-50 border border-slate-200">
                  <span className="text-[11px] font-bold text-slate-500 block">Parsed Rows</span>
                  <div className="text-lg font-black text-slate-900 mt-0.5">
                    {parsedSummary.validRows.length}{" "}
                    <span className="text-[11px] font-semibold text-slate-500">
                      ({parsedSummary.updateCount} upd / {parsedSummary.newCount} new)
                    </span>
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-emerald-50 border border-emerald-200">
                  <span className="text-[11px] font-bold text-emerald-700 block">In Stock / Healthy</span>
                  <div className="text-lg font-black text-emerald-900 mt-0.5">
                    {healthyCount}{" "}
                    <span className="text-[11px] font-semibold text-emerald-700">products</span>
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-amber-50 border border-amber-200">
                  <span className="text-[11px] font-bold text-amber-800 block">Needs Ordering</span>
                  <div className="text-lg font-black text-amber-900 mt-0.5">
                    {parsedSummary.needsOrderingCount}{" "}
                    <span className="text-[11px] font-semibold text-amber-700">at/below low threshold</span>
                  </div>
                </div>

                <div className="p-3 rounded-2xl bg-rose-50 border border-rose-200">
                  <span className="text-[11px] font-bold text-rose-800 block">Critical Condition</span>
                  <div className="text-lg font-black text-rose-900 mt-0.5">
                    {parsedSummary.criticalCount}{" "}
                    <span className="text-[11px] font-semibold text-rose-700">urgent restock</span>
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-50 px-4 py-2.5 rounded-2xl border border-slate-200 text-xs">
                <label className="flex items-center space-x-2 cursor-pointer font-bold text-slate-800">
                  <input
                    type="checkbox"
                    checked={createMissing}
                    onChange={(e) => setCreateMissing(e.target.checked)}
                    className="w-4 h-4 rounded border-slate-300 text-amber-500 focus:ring-amber-500"
                  />
                  <span>Create new inventory items for unmatched Product Names</span>
                </label>

                <span className="text-[11px] text-slate-500">
                  Columns: {parsedSummary.detectedColumns.slice(0, 6).join(", ")}
                  {parsedSummary.detectedColumns.length > 6 ? "..." : ""}
                </span>
              </div>

              {/* Parsed Rows Table */}
              <div className="overflow-x-auto rounded-2xl border border-slate-200 max-h-64 overflow-y-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-100 text-slate-600 font-bold uppercase tracking-wider sticky top-0 z-10">
                    <tr>
                      <th className="p-3">Action</th>
                      <th className="p-3">Brand</th>
                      <th className="p-3">Product Name / SKU</th>
                      <th className="p-3">Stock Count</th>
                      <th className="p-3">Per-Item Thresholds</th>
                      <th className="p-3">Stock Condition</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {parsedSummary.rows.map((row) => (
                      <tr
                        key={`${row.rowNumber}-${row.productName}`}
                        className={row.error ? "bg-rose-50/70" : "hover:bg-slate-50"}
                      >
                        <td className="p-3 whitespace-nowrap">
                          {row.error ? (
                            <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-rose-100 text-rose-800 font-bold text-[10px]">
                              <XCircle className="w-3 h-3" />
                              <span>Row {row.rowNumber} Error</span>
                            </span>
                          ) : row.isNewItem ? (
                            <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-blue-100 text-blue-800 font-bold text-[10px]">
                              <Plus className="w-3 h-3" />
                              <span>New Item</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center space-x-1 px-2 py-0.5 rounded bg-emerald-100 text-emerald-800 font-bold text-[10px]">
                              <RefreshCcw className="w-3 h-3" />
                              <span>Update</span>
                            </span>
                          )}
                        </td>

                        <td className="p-3 whitespace-nowrap">
                          {row.brand ? (
                            <span className="inline-block px-2 py-0.5 rounded bg-slate-100 border border-slate-200 text-slate-800 font-bold text-[10px]">
                              {row.brand}
                            </span>
                          ) : (
                            <span className="text-slate-400">&mdash;</span>
                          )}
                        </td>

                        <td className="p-3">
                          <div className="font-extrabold text-slate-900">{row.productName}</div>
                          <div className="text-[10px] text-slate-500">
                            {row.category}
                            {row.sku ? ` • ${row.sku}` : ""}
                            {row.error ? ` • ${row.error}` : ""}
                          </div>
                        </td>

                        <td className="p-3 font-mono font-bold text-slate-900 whitespace-nowrap">
                          {row.previousStock !== undefined ? (
                            <span>
                              <span className="text-slate-400">{row.previousStock}</span> &rarr;{" "}
                              <span className="text-slate-900">{row.stock}</span>
                            </span>
                          ) : (
                            <span>{row.stock} units</span>
                          )}
                        </td>

                        <td className="p-3 whitespace-nowrap">
                          <div className="font-semibold text-slate-800">
                            Low: &le; {row.lowStockThreshold}
                          </div>
                          <div className="text-[10px] text-rose-700 font-semibold">
                            Critical: &le; {row.criticalStockThreshold ?? 0}
                          </div>
                        </td>

                        <td className="p-3 whitespace-nowrap">
                          {row.error ? (
                            <span className="text-rose-700 font-bold text-[11px]">{row.conditionLabel}</span>
                          ) : row.conditionLevel === "sold-out" || row.conditionLevel === "critical" ? (
                            <span className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-rose-100 text-rose-900 border border-rose-200 font-extrabold text-[11px]">
                              <AlertTriangle className="w-3.5 h-3.5 text-rose-600" />
                              <span>{row.conditionLabel}</span>
                            </span>
                          ) : row.conditionLevel === "needs-ordering" ? (
                            <span className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-amber-100 text-amber-900 border border-amber-200 font-extrabold text-[11px]">
                              <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                              <span>Needs Ordering</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center space-x-1 px-2.5 py-1 rounded-lg bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-[11px]">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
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
        <div className="px-6 py-4 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-3 shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-slate-300 text-slate-700 font-bold text-xs hover:bg-slate-100 transition-colors"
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
            className="px-5 py-2.5 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-40 disabled:cursor-not-allowed text-slate-950 font-extrabold text-xs shadow-md flex items-center space-x-2 transition-all"
          >
            <CheckCircle2 className="w-4 h-4" />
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
