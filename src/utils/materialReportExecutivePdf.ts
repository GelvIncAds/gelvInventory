import { jsPDF } from "jspdf";
import type { AdItem, BranchRequest, StockAuditLog } from "../types";
import { getItemStockCondition } from "./stockThresholds";
import {
  buildApprovedRequestAllocations,
  buildMaterialStockChangeRows,
  buildSkuStockReportRows,
  type ApprovedRequestAllocationRow,
  type MaterialStockChangeRow,
  type SkuStockReportRow,
} from "./materialStockReport";

// Editorial executive palette matching reference snapshot
const COLORS = {
  bgCream: [247, 245, 238] as const,       // #F7F5EE
  cardWhite: [255, 255, 255] as const,     // #FFFFFF
  rowAlt: [243, 239, 231] as const,        // #F3EFE7
  pillBg: [236, 232, 223] as const,        // #ECE8DF
  trackBg: [238, 234, 225] as const,       // #EEEAE1
  border: [224, 219, 207] as const,        // #E0DBCF
  gridLine: [232, 228, 219] as const,      // #E8E4DB
  forest: [34, 92, 69] as const,           // #225C45
  sage: [49, 136, 94] as const,            // #31885E
  amber: [186, 107, 43] as const,          // #BA6B2B
  sandBar: [233, 217, 200] as const,       // #E9D9C8
  lightAmber: [215, 160, 104] as const,    // #D7A068
  rust: [184, 66, 43] as const,            // #B8422B
  ink: [35, 42, 38] as const,              // #232A26
  muted: [108, 111, 102] as const,         // #6C6F66
  subtle: [145, 148, 140] as const,        // #91948C
  white: [255, 255, 255] as const,
};

type RGB = readonly [number, number, number];

function setFill(doc: jsPDF, rgb: RGB) {
  doc.setFillColor(rgb[0], rgb[1], rgb[2]);
}

function setDraw(doc: jsPDF, rgb: RGB) {
  doc.setDrawColor(rgb[0], rgb[1], rgb[2]);
}

function setText(doc: jsPDF, rgb: RGB) {
  doc.setTextColor(rgb[0], rgb[1], rgb[2]);
}

function drawCard(doc: jsPDF, x: number, y: number, w: number, h: number) {
  setFill(doc, COLORS.cardWhite);
  setDraw(doc, COLORS.border);
  doc.setLineWidth(0.7);
  doc.roundedRect(x, y, w, h, 3, 3, "FD");
}

function drawArcPath(
  doc: jsPDF,
  cx: number,
  cy: number,
  radius: number,
  startDeg: number,
  endDeg: number,
  lineWidth: number,
  color: RGB
) {
  const steps = Math.max(12, Math.round(Math.abs(endDeg - startDeg) / 4));
  setDraw(doc, color);
  doc.setLineWidth(lineWidth);
  doc.setLineCap("round");

  let prevX = cx + radius * Math.cos((startDeg * Math.PI) / 180);
  let prevY = cy - radius * Math.sin((startDeg * Math.PI) / 180);

  for (let i = 1; i <= steps; i++) {
    const deg = startDeg + ((endDeg - startDeg) * i) / steps;
    const rad = (deg * Math.PI) / 180;
    const nx = cx + radius * Math.cos(rad);
    const ny = cy - radius * Math.sin(rad);
    doc.line(prevX, prevY, nx, ny);
    prevX = nx;
    prevY = ny;
  }
  doc.setLineCap("butt");
}

function truncateText(doc: jsPDF, text: string, maxWidth: number): string {
  if (!text) return "—";
  if (doc.getTextWidth(text) <= maxWidth) return text;
  let s = text;
  while (s.length > 1 && doc.getTextWidth(`${s}...`) > maxWidth) {
    s = s.slice(0, -1);
  }
  return `${s.trim()}...`;
}

export interface ExecutiveMaterialPdfInput {
  items: AdItem[];
  branchRequests: BranchRequest[];
  auditLogs: StockAuditLog[];
  sheetUrl?: string;
}

export function generateMaterialReportExecutivePdfBlob(
  input: ExecutiveMaterialPdfInput
): { blob: Blob; fileName: string } {
  const { items, branchRequests, auditLogs } = input;
  const now = new Date();
  const dateTag = now.toISOString().slice(0, 10);
  const year = now.getFullYear();
  const monthLabel = now.toLocaleDateString("en-US", { month: "short", year: "numeric" }).toUpperCase();
  const fullDateLabel = now.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
  }).toUpperCase();

  const skuRows = buildSkuStockReportRows(items, auditLogs, branchRequests);
  const stockRows = buildMaterialStockChangeRows(auditLogs, items, branchRequests);
  const approvedRows = buildApprovedRequestAllocations(branchRequests);

  const totalSkus = items.length;
  const totalUnits = items.reduce((s, i) => s + Number(i.stock || 0), 0);
  const soldOutCount = items.filter((i) => Number(i.stock || 0) <= 0).length;
  const criticalOnlyCount = items.filter((i) => {
    const c = getItemStockCondition(i);
    return Number(i.stock || 0) > 0 && c.isCritical;
  }).length;
  const lowCount = items.filter((i) => {
    const c = getItemStockCondition(i);
    return c.needsOrdering && !c.isCritical;
  }).length;
  const healthyCount = Math.max(0, totalSkus - soldOutCount - criticalOnlyCount - lowCount);

  const totalIn = stockRows.filter((r) => r.delta > 0).reduce((s, r) => s + r.delta, 0);
  const totalOut = stockRows.filter((r) => r.delta < 0).reduce((s, r) => s + Math.abs(r.delta), 0);
  const dispatchedApproved = approvedRows.filter((r) => r.stockDeducted).length;
  const pendingDispatchApproved = approvedRows.length - dispatchedApproved;

  // Category aggregation
  const catMap = new Map<string, { units: number; alerts: number; skus: number }>();
  for (const item of items) {
    const key = item.category || "Other";
    const cur = catMap.get(key) || { units: 0, alerts: 0, skus: 0 };
    cur.units += Number(item.stock || 0);
    cur.skus += 1;
    if (getItemStockCondition(item).needsOrdering) cur.alerts += 1;
    catMap.set(key, cur);
  }
  const categories = Array.from(catMap.entries())
    .sort((a, b) => b[1].units - a[1].units)
    .slice(0, 6);

  // Portrait A4 (595.28 x 841.89 pt)
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const pageH = doc.internal.pageSize.getHeight();
  const padX = 28;
  const contentW = pageW - padX * 2;

  const paintPageFrame = (pageNum: number, totalPages?: number) => {
    setFill(doc, COLORS.bgCream);
    doc.rect(0, 0, pageW, pageH, "F");

    // Bottom footer
    const footY = pageH - 18;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    setText(doc, COLORS.muted);
    doc.text("DATA: LIVE HQ INVENTORY & AUDIT LOGS", padX, footY);
    doc.text(`PERIOD: ${monthLabel}`, padX + 185, footY);
    doc.text(`DATE: ${fullDateLabel}`, padX + 305, footY);
    const rightText = totalPages
      ? `GELV INC ADVERTISING © ${year}  ·  ${pageNum}/${totalPages}`
      : `GELV INC ADVERTISING © ${year}`;
    doc.text(rightText, pageW - padX, footY, { align: "right" });
  };

  // =========================================================================
  // PAGE 1 — EXECUTIVE DASHBOARD SNAPSHOT
  // =========================================================================
  paintPageFrame(1);

  // --- HEADER ---
  const headerY = 22;
  // Forest green rounded icon box
  setFill(doc, COLORS.forest);
  doc.roundedRect(padX, headerY, 28, 28, 3, 3, "F");
  // Minimal warehouse/box mark inside icon box
  setDraw(doc, COLORS.white);
  doc.setLineWidth(1.5);
  doc.rect(padX + 7.5, headerY + 12, 13, 9.5);
  doc.line(padX + 6, headerY + 12, padX + 14, headerY + 6.5);
  doc.line(padX + 22, headerY + 12, padX + 14, headerY + 6.5);
  setFill(doc, COLORS.amber);
  doc.rect(padX + 12, headerY + 16, 4, 5.5, "F");

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7.5);
  setText(doc, COLORS.muted);
  doc.text("GELV INC ADVERTISING", padX + 37, headerY + 10);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  setText(doc, COLORS.ink);
  doc.text("MATERIAL STOCK REPORT SNAPSHOT", padX + 37, headerY + 25.5);

  // Right summary pill
  const pillW = 122;
  const pillX = pageW - padX - pillW;
  setFill(doc, COLORS.pillBg);
  doc.roundedRect(pillX, headerY + 6, pillW, 18, 9, 9, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  setText(doc, COLORS.ink);
  doc.text(`REPORT SUMMARY ${year}`, pillX + pillW / 2, headerY + 17.5, { align: "center" });

  // --- ROW 1: 3 KPI CARDS ---
  const kpiY = 66;
  const kpiGap = 12;
  const kpiW = (contentW - kpiGap * 2) / 3;
  const kpiH = 62;

  const kpis = [
    {
      label: "TOTAL ACTIVE UNITS",
      value: totalUnits.toLocaleString(),
      valueColor: COLORS.forest,
      sub: `Across ${totalSkus} Tracked SKU${totalSkus === 1 ? "" : "s"}`,
      subColor: COLORS.forest,
    },
    {
      label: "APPROVED REQUESTS",
      value: String(approvedRows.length),
      valueColor: COLORS.amber,
      sub: `${dispatchedApproved} Dispatched · ${pendingDispatchApproved} Pending HQ`,
      subColor: COLORS.amber,
    },
    {
      label: "STOCK MOVEMENTS",
      value: String(stockRows.length),
      valueColor: COLORS.ink,
      sub: `+${totalIn} In  /  -${totalOut} Out Units`,
      subColor: COLORS.sage,
    },
  ];

  kpis.forEach((kpi, idx) => {
    const cx = padX + idx * (kpiW + kpiGap);
    drawCard(doc, cx, kpiY, kpiW, kpiH);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    setText(doc, COLORS.muted);
    doc.text(kpi.label, cx + 12, kpiY + 15);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(20);
    setText(doc, kpi.valueColor);
    doc.text(kpi.value, cx + 12, kpiY + 38.5);

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7.2);
    setText(doc, kpi.subColor);
    doc.text(truncateText(doc, kpi.sub, kpiW - 24), cx + 12, kpiY + 52);
  });

  // --- ROW 2: COMBO TREND / CATEGORY INVENTORY CARD ---
  const chartCardY = 140;
  const chartCardH = 190;
  drawCard(doc, padX, chartCardY, contentW, chartCardH);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  setText(doc, COLORS.ink);
  doc.text("STOCK VOLUME & LOW-STOCK ALERTS BY CATEGORY", padX + 14, chartCardY + 19);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  setText(doc, COLORS.muted);
  doc.text(
    "Active warehouse units (line) and tracked SKU counts (bars) across primary catalog categories",
    padX + 14,
    chartCardY + 30
  );

  // Legend top right
  const legY = chartCardY + 13;
  setFill(doc, COLORS.forest);
  doc.rect(pageW - padX - 180, legY, 7, 7, "F");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  setText(doc, COLORS.ink);
  doc.text("Active Units", pageW - padX - 169, legY + 6);

  setFill(doc, COLORS.sandBar);
  doc.rect(pageW - padX - 102, legY, 7, 7, "F");
  doc.text("Tracked SKUs", pageW - padX - 91, legY + 6);

  // Chart plot area
  const plotX = padX + 42;
  const plotY = chartCardY + 48;
  const plotW = contentW - 84;
  const plotH = 112;

  const maxUnits = Math.max(10, ...categories.map(([, v]) => v.units));
  const maxSkus = Math.max(4, ...categories.map(([, v]) => v.skus));

  // Horizontal dashed gridlines & dual axis labels
  for (let i = 0; i <= 4; i++) {
    const gy = plotY + plotH - (plotH * i) / 4;
    setDraw(doc, COLORS.gridLine);
    doc.setLineWidth(0.5);
    if (i > 0) {
      doc.setLineDashPattern([2, 2], 0);
    } else {
      doc.setLineDashPattern([], 0);
    }
    doc.line(plotX, gy, plotX + plotW, gy);

    const leftVal = Math.round((maxUnits * i) / 4);
    const rightVal = Math.round((maxSkus * i) / 4);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    setText(doc, COLORS.subtle);
    doc.text(`${leftVal}`, plotX - 6, gy + 2, { align: "right" });
    doc.text(`${rightVal}`, plotX + plotW + 6, gy + 2, { align: "left" });
  }
  doc.setLineDashPattern([], 0);

  if (categories.length === 0) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9);
    setText(doc, COLORS.muted);
    doc.text("No inventory categories loaded.", plotX + plotW / 2, plotY + plotH / 2, { align: "center" });
  } else {
    const slotW = plotW / categories.length;
    const barW = Math.min(28, slotW * 0.42);
    const linePts: Array<{ x: number; y: number; units: number }> = [];

    categories.forEach(([cat, v], i) => {
      const cx = plotX + slotW * i + slotW / 2;
      const barH = Math.max(4, (v.skus / maxSkus) * plotH);
      const barY = plotY + plotH - barH;

      // Vertical sand bar (Tracked SKUs)
      setFill(doc, COLORS.sandBar);
      doc.rect(cx - barW / 2, barY, barW, barH, "F");

      // Bar label inside top when tall enough, otherwise just above
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.2);
      setText(doc, COLORS.amber);
      const barLabelY = barH >= 15 ? barY + 9.5 : barY - 3;
      doc.text(`${v.skus} SKU`, cx, barLabelY, { align: "center" });

      // X-axis label
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.5);
      setText(doc, COLORS.ink);
      doc.text(truncateText(doc, cat, slotW - 6), cx, plotY + plotH + 12, { align: "center" });

      // Save line point (Active Units)
      const ly = plotY + plotH - (v.units / maxUnits) * plotH;
      linePts.push({ x: cx, y: ly, units: v.units });
    });

    // Draw connecting line
    setDraw(doc, COLORS.forest);
    doc.setLineWidth(1.5);
    for (let i = 0; i < linePts.length - 1; i++) {
      doc.line(linePts[i].x, linePts[i].y, linePts[i + 1].x, linePts[i + 1].y);
    }

    // Draw dots & value labels
    linePts.forEach((pt) => {
      setFill(doc, COLORS.forest);
      doc.circle(pt.x, pt.y, 2.7, "F");
      setFill(doc, COLORS.white);
      doc.circle(pt.x, pt.y, 1.0, "F");

      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.8);
      setText(doc, COLORS.forest);
      doc.text(`${pt.units} u`, pt.x, Math.max(plotY - 4, pt.y - 6), { align: "center" });
    });
  }

  // --- ROW 3: MATERIAL STOCK CHANGES TABLE CARD ---
  const tblCardY = 342;
  const maxPage1Rows = 6;
  const previewRows = stockRows.slice(0, maxPage1Rows);
  const tblRowH = 21;
  const tblHeaderY = tblCardY + 48;
  const tblCardH = 196;
  drawCard(doc, padX, tblCardY, contentW, tblCardH);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  setText(doc, COLORS.ink);
  doc.text("MATERIAL STOCK CHANGES BREAKDOWN", padX + 14, tblCardY + 19);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(7);
  setText(doc, COLORS.muted);
  doc.text(
    "Recent stock movements — branch & requester attribution applies strictly to approved requests",
    padX + 14,
    tblCardY + 30
  );

  // Table columns
  const cols = [
    { label: "MATERIAL / SKU", x: padX + 14, w: 140, align: "left" as const },
    { label: "PREV / NEW", x: padX + 158, w: 62, align: "right" as const },
    { label: "CHANGE", x: padX + 224, w: 48, align: "right" as const },
    { label: "TYPE", x: padX + 280, w: 72, align: "left" as const },
    { label: "APPROVED BRANCH", x: padX + 356, w: 88, align: "left" as const },
    { label: "REQUESTED BY", x: padX + 448, w: 82, align: "left" as const },
  ];

  doc.setFont("helvetica", "bold");
  doc.setFontSize(6.5);
  setText(doc, COLORS.muted);
  cols.forEach((c) => {
    doc.text(c.label, c.align === "right" ? c.x + c.w : c.x, tblHeaderY - 5, {
      align: c.align,
    });
  });

  // Forest green header divider
  setDraw(doc, COLORS.forest);
  doc.setLineWidth(1.0);
  doc.line(padX + 12, tblHeaderY, pageW - padX - 12, tblHeaderY);

  if (previewRows.length === 0) {
    setFill(doc, COLORS.rowAlt);
    doc.rect(padX + 12, tblHeaderY + 8, contentW - 24, 34, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    setText(doc, COLORS.ink);
    doc.text("No material stock changes recorded yet.", padX + 24, tblHeaderY + 23);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.8);
    setText(doc, COLORS.muted);
    doc.text(
      "Adjust catalog inventory or mark an approved requisition as Dispatched to populate this sheet.",
      padX + 24,
      tblHeaderY + 34
    );
  } else {
    previewRows.forEach((row, idx) => {
      const ry = tblHeaderY + 2 + idx * tblRowH;
      if (idx % 2 === 0) {
        setFill(doc, COLORS.rowAlt);
        doc.rect(padX + 12, ry, contentW - 24, tblRowH, "F");
      }

      const textY = ry + 13;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.8);
      setText(doc, COLORS.ink);
      doc.text(truncateText(doc, `${row.itemTitle} (${row.sku})`, cols[0].w), cols[0].x, textY);

      doc.setFont("helvetica", "normal");
      setText(doc, COLORS.muted);
      doc.text(`${row.previousStock} -> ${row.newStock}`, cols[1].x + cols[1].w, textY, { align: "right" });

      doc.setFont("helvetica", "bold");
      const deltaColor = row.delta > 0 ? COLORS.forest : row.delta < 0 ? COLORS.rust : COLORS.muted;
      setText(doc, deltaColor);
      const changeStr = row.delta > 0 ? `+${row.delta}` : row.delta < 0 ? `${row.delta}` : "0";
      const valRight = cols[2].x + cols[2].w;
      doc.text(changeStr, valRight, textY, { align: "right" });
      if (row.delta !== 0) {
        const triX = valRight - doc.getTextWidth(changeStr) - 6;
        setFill(doc, deltaColor);
        if (row.delta > 0) {
          doc.triangle(triX - 2.2, textY - 0.5, triX + 2.2, textY - 0.5, triX, textY - 4.2, "F");
        } else {
          doc.triangle(triX - 2.2, textY - 4.2, triX + 2.2, textY - 4.2, triX, textY - 0.5, "F");
        }
      }

      doc.setFont("helvetica", "normal");
      setText(doc, row.changeType === "Dispatch Deduction" ? COLORS.forest : COLORS.ink);
      doc.text(truncateText(doc, row.changeType, cols[3].w), cols[3].x, textY);

      doc.setFont("helvetica", row.isApprovedRequest ? "bold" : "normal");
      setText(doc, row.isApprovedRequest ? COLORS.ink : COLORS.subtle);
      doc.text(
        row.isApprovedRequest ? truncateText(doc, row.branchName, cols[4].w) : "—",
        cols[4].x,
        textY
      );

      doc.setFont("helvetica", "normal");
      setText(doc, row.isApprovedRequest ? COLORS.ink : COLORS.subtle);
      doc.text(
        row.isApprovedRequest ? truncateText(doc, row.requesterName, cols[5].w) : "—",
        cols[5].x,
        textY
      );
    });
  }

  // Footnote divider inside table card
  const footNoteY = tblCardY + tblCardH - 18;
  setDraw(doc, COLORS.border);
  doc.setLineWidth(0.5);
  doc.line(padX + 12, footNoteY - 8, pageW - padX - 12, footNoteY - 8);
  doc.setFont("helvetica", "italic");
  doc.setFontSize(6.2);
  setText(doc, COLORS.muted);
  const moreHint =
    stockRows.length > maxPage1Rows
      ? `Showing latest ${maxPage1Rows} of ${stockRows.length} changes; full ledger & approved allocations continue on Page 2.`
      : "*HQ stock deducts only when an approved requisition enters Dispatched status or leaves HQ.";
  doc.text(moreHint, padX + 14, footNoteY);

  // --- ROW 4: TWO HORIZONTAL BAR PROFILE CARDS ---
  const row4Y = 550;
  const row4H = 128;
  const halfGap = 12;
  const halfW = (contentW - halfGap) / 2;

  // Left card: Stock Health Profile
  drawCard(doc, padX, row4Y, halfW, row4H);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  setText(doc, COLORS.ink);
  doc.text("STOCK HEALTH PROFILE", padX + 14, row4Y + 18);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.8);
  setText(doc, COLORS.muted);
  doc.text("Proportion of tracked SKUs by reorder threshold", padX + 14, row4Y + 28.5);

  const healthBars = [
    { label: "HEALTHY STOCK", sub: "Above reorder point", count: healthyCount, color: COLORS.forest },
    { label: "NEEDS ORDERING", sub: "Below low threshold", count: lowCount, color: COLORS.sage },
    { label: "CRITICAL LEVEL", sub: "Urgent restock needed", count: criticalOnlyCount, color: COLORS.lightAmber },
    { label: "SOLD OUT (0)", sub: "Immediate procurement", count: soldOutCount, color: COLORS.amber },
  ];

  const denom = Math.max(1, totalSkus);
  healthBars.forEach((b, i) => {
    const by = row4Y + 46 + i * 20;
    const pct = Math.round((b.count / denom) * 100);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.5);
    setText(doc, COLORS.ink);
    doc.text(b.label, padX + 14, by);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(5.7);
    setText(doc, COLORS.subtle);
    doc.text(b.sub, padX + 14, by + 7.5);

    const trackX = padX + 114;
    const trackW = 104;
    setFill(doc, COLORS.trackBg);
    doc.roundedRect(trackX, by - 4.5, trackW, 7, 1.5, 1.5, "F");
    if (pct > 0) {
      setFill(doc, b.color);
      doc.roundedRect(trackX, by - 4.5, Math.max(4, (trackW * pct) / 100), 7, 1.5, 1.5, "F");
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(7);
    setText(doc, COLORS.ink);
    doc.text(`${pct}%`, padX + halfW - 14, by + 1, { align: "right" });
  });

  // Right card: Category Unit Distribution
  const rx = padX + halfW + halfGap;
  drawCard(doc, rx, row4Y, halfW, row4H);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  setText(doc, COLORS.ink);
  doc.text("CATEGORY STOCK MIX", rx + 14, row4Y + 18);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(6.8);
  setText(doc, COLORS.muted);
  doc.text("Share of active units across top material categories", rx + 14, row4Y + 28.5);

  const barPalette: RGB[] = [COLORS.forest, COLORS.amber, COLORS.sage, COLORS.rust];
  const topCats = categories.slice(0, 4);
  const unitDenom = Math.max(1, totalUnits);

  if (topCats.length === 0) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(7.5);
    setText(doc, COLORS.muted);
    doc.text("No category stock data available.", rx + 14, row4Y + 66);
  } else {
    topCats.forEach(([cat, v], i) => {
      const by = row4Y + 46 + i * 19;
      const pct = (v.units / unitDenom) * 100;
      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.5);
      setText(doc, COLORS.ink);
      doc.text(truncateText(doc, cat, 70), rx + 14, by + 1);

      const trackX = rx + 88;
      const trackW = 92;
      setFill(doc, COLORS.trackBg);
      doc.roundedRect(trackX, by - 4.5, trackW, 7, 1.5, 1.5, "F");
      if (pct > 0) {
        setFill(doc, barPalette[i % barPalette.length]);
        doc.roundedRect(trackX, by - 4.5, Math.max(4, (trackW * pct) / 100), 7, 1.5, 1.5, "F");
      }

      doc.setFont("helvetica", "bold");
      doc.setFontSize(6.5);
      setText(doc, barPalette[i % barPalette.length]);
      doc.text(`${pct.toFixed(0)}% (${v.units}u)`, rx + halfW - 14, by + 1, { align: "right" });
    });
  }

  // Mini baseline axis for Category mix
  const axisX = rx + 88;
  const axisW = 92;
  const axisY = row4Y + row4H - 12;
  doc.setFont("helvetica", "normal");
  doc.setFontSize(5.5);
  setText(doc, COLORS.subtle);
  [0, 25, 50, 75, 100].forEach((mark) => {
    const mx = axisX + (axisW * mark) / 100;
    doc.text(`${mark}%`, mx, axisY, { align: "center" });
  });

  // --- ROW 5: 3 SEMI-CIRCULAR GAUGES CARD ---
  const gaugeY = 690;
  const gaugeH = 114;
  drawCard(doc, padX, gaugeY, contentW, gaugeH);

  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  setText(doc, COLORS.ink);
  doc.text("INVENTORY HEALTH & DISPATCH GAUGES", padX + 14, gaugeY + 18);

  const healthyPct = totalSkus > 0 ? (healthyCount / totalSkus) * 100 : 0;
  const alertPct = totalSkus > 0 ? ((lowCount + criticalOnlyCount + soldOutCount) / totalSkus) * 100 : 0;
  const dispatchPct = approvedRows.length > 0 ? (dispatchedApproved / approvedRows.length) * 100 : 0;

  const gauges = [
    {
      label: "Healthy Catalog Rate",
      pct: healthyPct,
      color: COLORS.forest,
      line1: `${healthyCount} of ${totalSkus} SKUs`,
      line2: "Above reorder point",
    },
    {
      label: "Low / Critical Share",
      pct: alertPct,
      color: COLORS.amber,
      line1: `${lowCount + criticalOnlyCount + soldOutCount} alert SKU${lowCount + criticalOnlyCount + soldOutCount === 1 ? "" : "s"}`,
      line2: "Needs replenishment review",
    },
    {
      label: "Dispatched / Deducted",
      pct: dispatchPct,
      color: approvedRows.length === 0 ? COLORS.subtle : dispatchedApproved === approvedRows.length ? COLORS.forest : COLORS.rust,
      line1: `${dispatchedApproved} of ${approvedRows.length} approved`,
      line2: pendingDispatchApproved > 0 ? `${pendingDispatchApproved} awaiting dispatch` : "No pending dispatch",
    },
  ];

  const colW = contentW / 3;
  gauges.forEach((g, idx) => {
    const gx = padX + idx * colW;
    if (idx > 0) {
      setDraw(doc, COLORS.border);
      doc.setLineWidth(0.6);
      doc.line(gx, gaugeY + 32, gx, gaugeY + gaugeH - 12);
    }

    const cx = gx + colW / 2;
    const cy = gaugeY + 74;
    const radius = 26;

    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    setText(doc, COLORS.muted);
    doc.text(g.label, cx, gaugeY + 37, { align: "center" });

    drawArcPath(doc, cx, cy, radius, 180, 0, 7, COLORS.trackBg);
    if (g.pct > 0) {
      const endDeg = 180 - (Math.min(100, g.pct) / 100) * 180;
      drawArcPath(doc, cx, cy, radius, 180, endDeg, 7, g.color);
    }

    doc.setFont("helvetica", "bold");
    doc.setFontSize(10.5);
    setText(doc, COLORS.ink);
    doc.text(`${g.pct.toFixed(1)}%`, cx, cy - 2.5, { align: "center" });

    doc.setFont("helvetica", "bold");
    doc.setFontSize(6.6);
    setText(doc, g.color === COLORS.subtle ? COLORS.muted : g.color);
    doc.text(g.line1, cx, cy + 14, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.2);
    setText(doc, COLORS.muted);
    doc.text(g.line2, cx, cy + 23.5, { align: "center" });
  });

  // =========================================================================
  // PAGE 2+ — APPROVED BRANCH ALLOCATIONS & FULL STOCK CHANGES LEDGER
  // =========================================================================
  const addDetailPageHeader = (title: string, subtitle: string) => {
    doc.addPage();
    paintPageFrame(doc.getNumberOfPages());

    let y = 30;
    doc.setFont("helvetica", "bold");
    doc.setFontSize(12);
    setText(doc, COLORS.ink);
    doc.text(title, padX, y);
    y += 12;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.2);
    setText(doc, COLORS.muted);
    doc.text(subtitle, padX, y);
    return y + 16;
  };

  if (skuRows.length > 0 || approvedRows.length > 0 || stockRows.length > maxPage1Rows) {
    let cursorY = addDetailPageHeader(
      "PER-SKU STOCK CHANGES & APPROVED ALLOCATIONS",
      "Exact stock number changes per SKU and requester attribution (strictly approved requisitions). HQ stock deducts only when Dispatched / leaves HQ."
    );

    // Per-SKU Stock Changes & Requesters Table Card(s) — paginated with wrapped requester list
    if (skuRows.length > 0) {
      const kCols: Array<{ label: string; x: number; w: number; align?: "left" | "right" }> = [
        { label: "SKU / MATERIAL", x: padX + 14, w: 112 },
        { label: "CURR", x: padX + 132, w: 30, align: "right" },
        { label: "+IN / -OUT", x: padX + 168, w: 48, align: "right" },
        { label: "NET", x: padX + 222, w: 30, align: "right" },
        { label: "LAST CHANGE", x: padX + 258, w: 74 },
        { label: "REQUESTED BY (APPROVED ONLY)", x: padX + 338, w: 186 },
      ];

      // Pre-compute wrapped requester lines & height for every SKU row
      doc.setFont("helvetica", "normal");
      doc.setFontSize(5.9);
      const measuredSkuRows = skuRows.map((row: SkuStockReportRow) => {
        const reqText =
          row.approvedRequesters.length === 0
            ? "—"
            : row.approvedRequesters
                .map(
                  (r) =>
                    `${r.requesterName} (${r.branchCode}, ${r.quantity} ${r.unit}, ${r.requestId}${
                      r.stockDeducted ? " - Deducted" : " - Pending"
                    })`
                )
                .join("; ");
        const reqLines = (doc.splitTextToSize(reqText, kCols[5].w) as string[]).slice(0, 4);
        if (reqLines.length === 4 && reqText.length > 180) {
          reqLines[3] = truncateText(doc, reqLines[3], kCols[5].w);
        }
        const rowH = Math.max(20, reqLines.length * 7.8 + 8);
        return { row, reqLines, rowH };
      });

      let offset = 0;
      while (offset < measuredSkuRows.length) {
        const availH = pageH - cursorY - 38;
        const maxBodyH = availH - 44;
        if (maxBodyH < 24) {
          cursorY = addDetailPageHeader(
            "PER-SKU STOCK CHANGES & REQUESTERS (CONTINUED)",
            "Exact stock changes per SKU and requester attribution from approved requests only."
          );
          continue;
        }

        let usedH = 0;
        let count = 0;
        while (offset + count < measuredSkuRows.length) {
          const nextH = measuredSkuRows[offset + count].rowH;
          if (count > 0 && usedH + nextH > maxBodyH) break;
          usedH += nextH;
          count += 1;
        }

        const chunk = measuredSkuRows.slice(offset, offset + count);
        const kCardH = 44 + usedH;
        drawCard(doc, padX, cursorY, contentW, kCardH);

        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        setText(doc, COLORS.ink);
        const heading =
          offset === 0
            ? `PER-SKU STOCK CHANGES & REQUESTERS (${skuRows.length} SKUs)`
            : `PER-SKU STOCK CHANGES & REQUESTERS (${offset + 1}-${offset + chunk.length} of ${skuRows.length})`;
        doc.text(heading, padX + 14, cursorY + 18);

        const khY = cursorY + 34;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.0);
        setText(doc, COLORS.muted);
        kCols.forEach((c) => {
          doc.text(c.label, c.align === "right" ? c.x + c.w : c.x, khY - 4, { align: c.align });
        });
        setDraw(doc, COLORS.forest);
        doc.setLineWidth(1);
        doc.line(padX + 12, khY, pageW - padX - 12, khY);

        let ry = khY + 2;
        chunk.forEach(({ row, reqLines, rowH }, i) => {
          if (i % 2 === 0) {
            setFill(doc, COLORS.rowAlt);
            doc.rect(padX + 12, ry, contentW - 24, rowH, "F");
          }

          const ty = ry + 9.5;
          doc.setFont("helvetica", "bold");
          doc.setFontSize(6.1);
          setText(doc, COLORS.amber);
          doc.text(truncateText(doc, row.sku, kCols[0].w), kCols[0].x, ty);

          doc.setFont("helvetica", "normal");
          doc.setFontSize(5.8);
          setText(doc, COLORS.ink);
          doc.text(truncateText(doc, row.itemTitle, kCols[0].w), kCols[0].x, ty + 7.2);

          doc.setFont("helvetica", "bold");
          doc.setFontSize(6.4);
          setText(doc, COLORS.ink);
          doc.text(String(row.currentStock), kCols[1].x + kCols[1].w, ty, { align: "right" });

          doc.setFont("helvetica", "normal");
          doc.setFontSize(6.0);
          setText(doc, COLORS.muted);
          doc.text(`+${row.unitsAdded} / -${row.unitsDeducted}`, kCols[2].x + kCols[2].w, ty, {
            align: "right",
          });

          doc.setFont("helvetica", "bold");
          doc.setFontSize(6.3);
          setText(doc, row.netChange > 0 ? COLORS.forest : row.netChange < 0 ? COLORS.rust : COLORS.subtle);
          doc.text(row.netChange > 0 ? `+${row.netChange}` : String(row.netChange), kCols[3].x + kCols[3].w, ty, {
            align: "right",
          });

          doc.setFont("helvetica", "normal");
          doc.setFontSize(5.8);
          setText(doc, row.movementCount > 0 ? COLORS.ink : COLORS.subtle);
          doc.text(truncateText(doc, row.lastChangeSummary, kCols[4].w), kCols[4].x, ty);
          if (row.movementCount > 0) {
            setText(doc, COLORS.subtle);
            doc.text(`${row.movementCount} log${row.movementCount === 1 ? "" : "s"}`, kCols[4].x, ty + 7.2);
          }

          doc.setFont("helvetica", "normal");
          doc.setFontSize(5.9);
          setText(doc, row.approvedRequesters.length > 0 ? COLORS.ink : COLORS.subtle);
          reqLines.forEach((line, li) => {
            doc.text(line, kCols[5].x, ty + li * 7.8);
          });

          ry += rowH;
        });

        offset += chunk.length;
        cursorY += kCardH + 14;
      }
    }

    // Approved Requests Table Card(s) — paginated so zero rows are dropped
    if (approvedRows.length > 0) {
      const aRowH = 22;
      const aCols: Array<{ label: string; x: number; w: number; align?: "left" | "right" }> = [
        { label: "REQUISITION", x: padX + 14, w: 68 },
        { label: "BRANCH", x: padX + 86, w: 94 },
        { label: "REQUESTED BY", x: padX + 184, w: 102 },
        { label: "MATERIALS", x: padX + 290, w: 118 },
        { label: "UNITS", x: padX + 412, w: 32, align: "right" },
        { label: "STOCK STATUS", x: padX + 450, w: 76 },
      ];

      let offset = 0;
      while (offset < approvedRows.length) {
        const availH = pageH - cursorY - 38;
        const maxFit = Math.floor((availH - 42) / aRowH);
        if (maxFit < 2) {
          cursorY = addDetailPageHeader(
            "APPROVED BRANCH REQUESTS (CONTINUED)",
            "Enumerated branch & requester allocations for approved requisitions."
          );
          continue;
        }

        const chunk = approvedRows.slice(offset, offset + maxFit);
        const aCardH = 44 + chunk.length * aRowH;
        drawCard(doc, padX, cursorY, contentW, aCardH);

        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        setText(doc, COLORS.ink);
        const heading =
          offset === 0
            ? `APPROVED BRANCH REQUESTS (${approvedRows.length})`
            : `APPROVED BRANCH REQUESTS (${offset + 1}-${offset + chunk.length} of ${approvedRows.length})`;
        doc.text(heading, padX + 14, cursorY + 18);

        const ahY = cursorY + 34;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.2);
        setText(doc, COLORS.muted);
        aCols.forEach((c) => {
          doc.text(c.label, c.align === "right" ? c.x + c.w : c.x, ahY - 4, { align: c.align });
        });
        setDraw(doc, COLORS.forest);
        doc.setLineWidth(1);
        doc.line(padX + 12, ahY, pageW - padX - 12, ahY);

        chunk.forEach((r: ApprovedRequestAllocationRow, i) => {
          const ry = ahY + 2 + i * aRowH;
          if (i % 2 === 0) {
            setFill(doc, COLORS.rowAlt);
            doc.rect(padX + 12, ry, contentW - 24, aRowH, "F");
          }
          const ty = ry + 13;
          doc.setFont("helvetica", "bold");
          doc.setFontSize(6.5);
          setText(doc, COLORS.forest);
          doc.text(truncateText(doc, r.requestId, aCols[0].w), aCols[0].x, ty);

          doc.setFont("helvetica", "bold");
          setText(doc, COLORS.ink);
          doc.text(truncateText(doc, `${r.branchName} (${r.branchCode})`, aCols[1].w), aCols[1].x, ty);

          doc.setFont("helvetica", "normal");
          setText(doc, COLORS.ink);
          doc.text(truncateText(doc, r.requesterName, aCols[2].w), aCols[2].x, ty);

          setText(doc, COLORS.muted);
          doc.text(truncateText(doc, r.itemsSummary, aCols[3].w), aCols[3].x, ty);

          doc.setFont("helvetica", "bold");
          setText(doc, COLORS.ink);
          doc.text(String(r.totalUnits), aCols[4].x + aCols[4].w, ty, { align: "right" });

          setText(doc, r.stockDeducted ? COLORS.forest : COLORS.amber);
          doc.text(r.stockDeducted ? "Deducted" : "Pending Dispatch", aCols[5].x, ty);
        });

        offset += chunk.length;
        cursorY += aCardH + 14;
      }
    }

    // Extended Stock Changes Table(s) — paginated so zero rows are dropped
    if (stockRows.length > maxPage1Rows) {
      const remaining = stockRows.slice(maxPage1Rows);
      const sRowH = 20;
      const sCols = [
        { label: "MATERIAL / SKU", x: padX + 14, w: 140, align: "left" as const },
        { label: "PREV / NEW", x: padX + 158, w: 62, align: "right" as const },
        { label: "CHANGE", x: padX + 224, w: 42, align: "right" as const },
        { label: "ATTRIBUTION (APPROVED ONLY) / REASON", x: padX + 280, w: 245, align: "left" as const },
      ];

      let offset = 0;
      while (offset < remaining.length) {
        const availH = pageH - cursorY - 38;
        const maxFit = Math.floor((availH - 42) / sRowH);
        if (maxFit < 2) {
          cursorY = addDetailPageHeader(
            "MATERIAL STOCK CHANGES LEDGER (CONTINUED)",
            "Remaining stock movements recorded in live HQ audit logs."
          );
          continue;
        }

        const shown = remaining.slice(offset, offset + maxFit);
        const sCardH = 44 + shown.length * sRowH;
        drawCard(doc, padX, cursorY, contentW, sCardH);

        doc.setFont("helvetica", "bold");
        doc.setFontSize(9);
        setText(doc, COLORS.ink);
        doc.text(
          `CONTINUED STOCK CHANGES (${offset + maxPage1Rows + 1}-${offset + maxPage1Rows + shown.length} of ${stockRows.length})`,
          padX + 14,
          cursorY + 18
        );

        const shY = cursorY + 34;
        doc.setFont("helvetica", "bold");
        doc.setFontSize(6.2);
        setText(doc, COLORS.muted);
        sCols.forEach((c) => {
          doc.text(c.label, c.align === "right" ? c.x + c.w : c.x, shY - 4, { align: c.align });
        });
        setDraw(doc, COLORS.forest);
        doc.setLineWidth(1);
        doc.line(padX + 12, shY, pageW - padX - 12, shY);

        shown.forEach((row: MaterialStockChangeRow, i) => {
          const ry = shY + 2 + i * sRowH;
          if (i % 2 === 0) {
            setFill(doc, COLORS.rowAlt);
            doc.rect(padX + 12, ry, contentW - 24, sRowH, "F");
          }
          const ty = ry + 12.5;
          doc.setFont("helvetica", "bold");
          doc.setFontSize(6.4);
          setText(doc, COLORS.ink);
          doc.text(truncateText(doc, `${row.itemTitle} (${row.sku})`, sCols[0].w), sCols[0].x, ty);

          doc.setFont("helvetica", "normal");
          setText(doc, COLORS.muted);
          doc.text(`${row.previousStock} -> ${row.newStock}`, sCols[1].x + sCols[1].w, ty, { align: "right" });

          doc.setFont("helvetica", "bold");
          setText(doc, row.delta > 0 ? COLORS.forest : row.delta < 0 ? COLORS.rust : COLORS.muted);
          doc.text(row.delta > 0 ? `+${row.delta}` : String(row.delta), sCols[2].x + sCols[2].w, ty, { align: "right" });

          doc.setFont("helvetica", "normal");
          setText(doc, COLORS.ink);
          doc.text(
            truncateText(
              doc,
              row.isApprovedRequest
                ? `${row.branchName} (${row.branchCode}) - ${row.requesterName} [${row.requestId}]`
                : row.reason,
              sCols[3].w
            ),
            sCols[3].x,
            ty
          );
        });

        offset += shown.length;
        cursorY += sCardH + 14;
      }
    }
  }

  // Stamp consistent page numbers in footer across every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    // Cover only the right footer label strip with cream before rewriting
    setFill(doc, COLORS.bgCream);
    doc.rect(pageW - padX - 180, pageH - 27, 182, 14, "F");
    doc.setFont("helvetica", "normal");
    doc.setFontSize(6.5);
    setText(doc, COLORS.muted);
    const rightText =
      totalPages > 1
        ? `GELV INC ADVERTISING © ${year}  ·  PAGE ${p}/${totalPages}`
        : `GELV INC ADVERTISING © ${year}`;
    doc.text(rightText, pageW - padX, pageH - 18, { align: "right" });
  }

  const fileName = `gelv-material-report-snapshot-${dateTag}.pdf`;
  return {
    blob: doc.output("blob"),
    fileName,
  };
}
