import React from "react";
import { AdItem } from "../types";
import { getItemStockCondition } from "../utils/stockThresholds";
import {
  X,
  Layers,
  CheckCircle2,
  AlertTriangle,
  XCircle,
  Clock,
  Ruler,
  Package,
  Sparkles,
  Barcode,
} from "lucide-react";

interface ItemDetailModalProps {
  item: AdItem | null;
  onClose: () => void;
  onSubmitInquiry?: (data: any) => Promise<void>;
  isSubmitting?: boolean;
}

export const ItemDetailModal: React.FC<ItemDetailModalProps> = ({
  item,
  onClose,
}) => {
  if (!item) return null;

  const isSoldOut = item.stock === 0;
  const cond = getItemStockCondition(item);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 overflow-y-auto animate-in fade-in duration-150">
      <div className="relative w-full max-w-3xl bg-slate-900 rounded-sm shadow-2xl border border-slate-700 overflow-hidden my-6 text-slate-100">
        
        {/* Header Image Display */}
        <div className="relative h-52 sm:h-64 w-full bg-slate-950 border-b border-slate-800">
          <img
            src={item.imageUrl}
            alt={item.title}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
          />
          <div className="absolute inset-0 bg-gradient-to-t from-slate-950 via-slate-950/55 to-transparent"></div>

          {/* Close button */}
          <button
            type="button"
            onClick={onClose}
            aria-label="Close specifications"
            className="absolute top-3 right-3 bg-slate-900/90 border border-slate-700 text-slate-300 hover:text-white hover:border-slate-500 p-1.5 rounded-sm transition-colors z-20 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>

          {/* Title & Inline Metadata Overlay */}
          <div className="absolute bottom-4 left-5 right-5 text-white space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] uppercase tracking-wider font-semibold">
              <span className="text-sky-400">{item.category}</span>
              {item.brand && (
                <>
                  <span className="text-slate-500">&middot;</span>
                  <span className="text-slate-200">{item.brand}</span>
                </>
              )}
              {item.sku && (
                <>
                  <span className="text-slate-500">&middot;</span>
                  <span className="text-amber-400 font-mono inline-flex items-center gap-1">
                    <Barcode className="w-3 h-3" />
                    <span>{item.sku}</span>
                  </span>
                </>
              )}
              <span className="text-slate-500">&middot;</span>
              {isSoldOut ? (
                <span className="text-rose-400 inline-flex items-center gap-1">
                  <XCircle className="w-3 h-3" />
                  <span>Sold Out</span>
                </span>
              ) : cond.isCritical ? (
                <span className="text-rose-400 inline-flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  <span>Critical ({item.stock} left &middot; Crit &le; {cond.criticalThreshold})</span>
                </span>
              ) : cond.needsOrdering ? (
                <span className="text-amber-400 inline-flex items-center gap-1">
                  <AlertTriangle className="w-3 h-3" />
                  <span>Needs Ordering ({item.stock} left &middot; Low &le; {cond.lowThreshold})</span>
                </span>
              ) : (
                <span className="text-emerald-400 inline-flex items-center gap-1">
                  <CheckCircle2 className="w-3 h-3" />
                  <span>In Stock ({item.stock})</span>
                </span>
              )}
            </div>

            <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white">{item.title}</h2>
          </div>
        </div>

        {/* Modal Content */}
        <div className="p-5 space-y-5 max-h-[60vh] overflow-y-auto">
          {/* Asset Description & Key Metrics */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="md:col-span-2 space-y-2.5">
              <h3 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-400">Material Overview</h3>
              <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{item.description}</p>
              
              <div className="pt-1 flex flex-wrap gap-2 text-xs text-slate-300">
                {item.dimensions && (
                  <div className="bg-slate-950 border border-slate-800 px-2.5 py-1 rounded-sm flex items-center gap-1.5">
                    <Ruler className="w-3.5 h-3.5 text-sky-400" />
                    <span><span className="text-slate-500">Dimensions:</span> {item.dimensions}</span>
                  </div>
                )}
                {item.thickness && (
                  <div className="bg-slate-950 border border-slate-800 px-2.5 py-1 rounded-sm flex items-center gap-1.5">
                    <Layers className="w-3.5 h-3.5 text-sky-400" />
                    <span><span className="text-slate-500">Thickness:</span> {item.thickness}</span>
                  </div>
                )}
                <div className="bg-slate-950 border border-slate-800 px-2.5 py-1 rounded-sm flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5 text-emerald-400" />
                  <span className="tabular-nums"><span className="text-slate-500">Stock:</span> {item.stock} {item.stock === 1 ? "Unit" : "Units"}</span>
                </div>
              </div>
            </div>

            {/* Material Category / Specs & Stock Status */}
            <div className="bg-slate-950 border border-slate-800 rounded-sm p-3.5 flex flex-col justify-between gap-3">
              <div>
                <div className="flex items-center gap-1.5 text-[10px] uppercase tracking-wider text-slate-500 font-semibold mb-1">
                  <Ruler className="w-3 h-3 text-sky-400" />
                  <span>{item.dimensions ? "Material Size" : "Substrate Category"}</span>
                </div>
                <span className="text-lg font-bold text-sky-400 block leading-tight">
                  {item.dimensions || item.category}
                </span>
                <span className="text-[11px] text-slate-500 block mt-0.5">
                  {item.dimensions ? "Physical Substrate Specs" : (item.brand || "GELV Inventory Item")}
                </span>
              </div>

              <div className="border-t border-slate-800 pt-2.5">
                <span className="text-[10px] uppercase tracking-wider text-slate-500 font-semibold block">Availability</span>
                <span className="text-lg font-bold font-mono tabular-nums text-emerald-400">
                  {item.stock} <span className="text-xs font-sans font-normal text-slate-400">{item.stock === 1 ? "unit" : "units"}</span>
                </span>
              </div>
            </div>
          </div>

          {/* Technical Specifications */}
          <div className="space-y-2.5">
            <h3 className="text-[11px] font-semibold uppercase tracking-[0.07em] text-slate-400 flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-sky-400" />
              <span>Technical Specifications</span>
            </h3>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
              {item.specs.resolution && (
                <div className="bg-slate-950 p-2.5 rounded-sm border border-slate-800">
                  <span className="text-slate-500 block text-[10px] uppercase tracking-wider">Resolution</span>
                  <span className="text-slate-100 font-semibold">{item.specs.resolution}</span>
                </div>
              )}

              {item.specs.operatingHours && (
                <div className="bg-slate-950 p-2.5 rounded-sm border border-slate-800">
                  <span className="text-slate-500 block text-[10px] uppercase tracking-wider">Durability / Schedule</span>
                  <span className="text-slate-100 font-semibold">{item.specs.operatingHours}</span>
                </div>
              )}

              {item.specs.minLoopFrequency && (
                <div className="bg-slate-950 p-2.5 rounded-sm border border-slate-800">
                  <span className="text-slate-500 block text-[10px] uppercase tracking-wider">Material Grade</span>
                  <span className="text-slate-100 font-semibold">{item.specs.minLoopFrequency}</span>
                </div>
              )}

              {item.specs.targetDemographic && (
                <div className="bg-slate-950 p-2.5 rounded-sm border border-slate-800">
                  <span className="text-slate-500 block text-[10px] uppercase tracking-wider">Substrate Properties</span>
                  <span className="text-slate-100 font-semibold">{item.specs.targetDemographic}</span>
                </div>
              )}
            </div>
          </div>

          {/* Branch Requisition Guidance Notice */}
          <div className="bg-slate-950 border border-slate-800 rounded-sm p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-0.5">
              <h4 className="text-xs font-semibold text-slate-200 flex items-center gap-1.5">
                <Sparkles className="w-3.5 h-3.5 text-sky-400" />
                <span>Need to requisition this material?</span>
              </h4>
              <p className="text-[11px] text-slate-400">
                Use the <strong className="text-slate-200">Branch Requests</strong> tab to submit formal orders and generate signed PDFs.
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-1.5 bg-sky-600 hover:bg-sky-500 text-white font-semibold text-xs uppercase tracking-wider rounded-sm border border-sky-500/70 transition-colors shrink-0 cursor-pointer"
            >
              Close
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
