import { jsPDF } from "jspdf";
import { Inquiry, AdItem, BranchRequest } from "../types";
import { getRequisitionTargetDisplay } from "./gmailSender";

export interface PDFGenerationResult {
  doc: jsPDF;
  dataUrl: string;
  blob: Blob;
  filename: string;
}

function safeText(val: unknown, fallback = ""): string {
  if (val === undefined || val === null) return fallback;
  if (typeof val === "object") {
    try {
      return JSON.stringify(val);
    } catch {
      return fallback;
    }
  }
  const str = String(val).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "").trim();
  return str || fallback;
}

export function extractPdfBase64(pdfRes: PDFGenerationResult): string {
  const dataUrl = pdfRes.dataUrl || pdfRes.doc.output("datauristring");
  const idx = dataUrl.indexOf("base64,");
  if (idx !== -1) {
    return dataUrl.slice(idx + 7);
  }
  const fallbackDataUrl = pdfRes.doc.output("datauristring");
  const idx2 = fallbackDataUrl.indexOf("base64,");
  return idx2 !== -1 ? fallbackDataUrl.slice(idx2 + 7) : "";
}

export function downloadPdfResult(pdfRes: PDFGenerationResult): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;
  try {
    const url = URL.createObjectURL(pdfRes.blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = pdfRes.filename;
    link.rel = "noopener";
    link.style.display = "none";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => {
      try {
        URL.revokeObjectURL(url);
      } catch {
        // ignore revoke failures
      }
    }, 5000);
  } catch {
    pdfRes.doc.save(pdfRes.filename);
  }
}

export function generateRequestPDF(
  inquiry: Partial<Inquiry>,
  item?: AdItem | null
): PDFGenerationResult {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // ~210mm
  const margin = 15;
  let y = 20;

  // Header Banner Background
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, pageWidth, 35, "F");

  // Title in Header
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("GELV INC ADVERTISING", margin, 18);

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(148, 163, 184); // slate-400
  doc.text("Official Tarpaulin, Signage & Media Space Reservation Form", margin, 25);

  // Status Badge in top right
  doc.setFillColor(16, 185, 129); // emerald-500
  doc.roundedRect(pageWidth - margin - 35, 12, 35, 8, 2, 2, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8);
  doc.text("CONFIRMED", pageWidth - margin - 32, 17.5);

  y = 45;

  // Document Info Bar
  doc.setFillColor(241, 245, 249); // slate-100
  doc.roundedRect(margin, y, pageWidth - margin * 2, 16, 2, 2, "F");

  doc.setTextColor(51, 65, 85); // slate-700
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("Request Reference ID:", margin + 4, y + 6);
  doc.setFont("helvetica", "normal");
  doc.text(safeText(inquiry.id, "REQ-DRAFT"), margin + 42, y + 6);

  doc.setFont("helvetica", "bold");
  doc.text("Created Date:", margin + 4, y + 12);
  doc.setFont("helvetica", "normal");
  doc.text(
    inquiry.createdAt ? new Date(inquiry.createdAt).toLocaleString() : new Date().toLocaleString(),
    margin + 28,
    y + 12
  );

  doc.setFont("helvetica", "bold");
  doc.text("Dispatch Status:", pageWidth - margin - 60, y + 9);
  doc.setTextColor(37, 99, 235); // blue-600
  doc.text("Sent to Site Admins", pageWidth - margin - 32, y + 9);

  y += 24;

  // Section 1: Client Information
  doc.setFillColor(226, 232, 240); // slate-200
  doc.rect(margin, y, pageWidth - margin * 2, 7, "F");
  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("1. CLIENT & AUTHENTICATION DETAILS", margin + 3, y + 5);

  y += 10;
  doc.setTextColor(51, 65, 85);
  doc.setFontSize(9);

  doc.setFont("helvetica", "bold");
  doc.text("Google Account User:", margin + 3, y);
  doc.setFont("helvetica", "normal");
  doc.text(safeText(inquiry.userName, "Verified Google User"), margin + 42, y);

  y += 6;
  doc.setFont("helvetica", "bold");
  doc.text("Verified Email:", margin + 3, y);
  doc.setFont("helvetica", "normal");
  doc.text(safeText(inquiry.userEmail, "N/A"), margin + 42, y);

  y += 6;
  doc.setFont("helvetica", "bold");
  doc.text("Authentication Mode:", margin + 3, y);
  doc.setFont("helvetica", "normal");
  doc.text("Google Identity OAuth Session", margin + 42, y);

  y += 12;

  // Section 2: Advertising Item Information
  doc.setFillColor(226, 232, 240);
  doc.rect(margin, y, pageWidth - margin * 2, 7, "F");
  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("2. ADVERTISING ASSET DETAILS", margin + 3, y + 5);

  y += 10;
  doc.setTextColor(51, 65, 85);
  doc.setFontSize(9);

  doc.setFont("helvetica", "bold");
  doc.text("Asset Title:", margin + 3, y);
  doc.setFont("helvetica", "normal");
  doc.text(safeText(inquiry.itemTitle || item?.title, "Advertising Space"), margin + 42, y);

  if (item) {
    y += 6;
    doc.setFont("helvetica", "bold");
    doc.text("Category:", margin + 3, y);
    doc.setFont("helvetica", "normal");
    doc.text(safeText(item.category, "Miscellaneous"), margin + 42, y);

    if (item.brand || item.sku) {
      y += 6;
      doc.setFont("helvetica", "bold");
      doc.text("Brand / SKU:", margin + 3, y);
      doc.setFont("helvetica", "normal");
      doc.text(
        [safeText(item.brand), safeText(item.sku)].filter(Boolean).join(" • ") || "Standard",
        margin + 42,
        y
      );
    }

    y += 6;
    doc.setFont("helvetica", "bold");
    doc.text("Daily Reach / Impressions:", margin + 3, y);
    doc.setFont("helvetica", "normal");
    const impressions = typeof item.dailyImpressions === "number" ? item.dailyImpressions.toLocaleString() : "0";
    doc.text(`${impressions} daily audience`, margin + 42, y);
  }

  y += 12;

  // Section 3: Campaign & Financial Schedule
  doc.setFillColor(226, 232, 240);
  doc.rect(margin, y, pageWidth - margin * 2, 7, "F");
  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("3. CAMPAIGN SCHEDULE & FINANCIAL INVESTMENTS", margin + 3, y + 5);

  y += 10;

  const col1 = margin + 3;
  const col2 = margin + 65;
  const col3 = margin + 110;
  const col4 = margin + 145;

  doc.setFillColor(248, 250, 252);
  doc.rect(margin, y, pageWidth - margin * 2, 8, "F");
  doc.setFont("helvetica", "bold");
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text("TERM", col1, y + 5.5);
  doc.text("UNITS & DURATION", col2, y + 5.5);
  doc.text("START DATE", col3, y + 5.5);
  doc.text("INVESTMENT", col4, y + 5.5);

  y += 8;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(15, 23, 42);

  doc.text(`${Number(inquiry.durationDays) || 7} Days Campaign`, col1, y + 6);
  doc.text(`${Number(inquiry.requestedUnits) || 1} Unit(s)`, col2, y + 6);
  doc.text(safeText(inquiry.startDate, "Immediate"), col3, y + 6);

  const totalAmountStr = inquiry.totalAmount
    ? `$${Number(inquiry.totalAmount).toLocaleString()}`
    : "$0.00";
  doc.setFont("helvetica", "bold");
  doc.text(totalAmountStr, col4, y + 6);

  y += 12;

  // Summary box
  doc.setFillColor(239, 246, 255); // blue-50
  doc.setDrawColor(191, 219, 254); // blue-200
  doc.roundedRect(margin, y, pageWidth - margin * 2, 20, 2, 2, "FD");

  doc.setTextColor(30, 58, 138); // blue-900
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("TOTAL CONTRACT VALUE:", margin + 5, y + 8);

  doc.setFontSize(14);
  doc.setTextColor(29, 78, 216); // blue-700
  doc.text(totalAmountStr, margin + 58, y + 8.5);

  doc.setFontSize(8);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(71, 85, 105);
  doc.text(
    "Hold status: Reserved in GELV INC Advertising inventory. Stock automatically decremented in central server.",
    margin + 5,
    y + 15
  );

  y += 30;

  // Section 4: Admin Dispatch & Security Audit Seal
  doc.setLineWidth(0.3);
  doc.setDrawColor(203, 213, 225);
  doc.line(margin, y, pageWidth - margin, y);

  y += 6;
  doc.setFontSize(8);
  doc.setFont("helvetica", "bold");
  doc.setTextColor(100, 116, 139);
  doc.text("AUTOMATED ADMIN NOTIFICATION DISPATCH", margin, y);

  y += 4;
  doc.setFont("helvetica", "normal");
  doc.setTextColor(148, 163, 184);
  doc.text(
    "A PDF copy of this request form has been compiled and dispatched to all connected site administrators:",
    margin,
    y
  );

  y += 4;
  doc.setFont("helvetica", "bold");
  doc.setTextColor(51, 65, 85);
  doc.text(
    "• Primary Dispatch Recipient: jade.gelv8@gmail.com\n• Operations Team: admingelv@gmail.com\n• GELV INC Central Inventory Real-time Database",
    margin + 3,
    y
  );

  // Footer Signature Line
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 275, pageWidth, 22, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(8);
  doc.setFont("helvetica", "bold");
  doc.text("GELV INC Advertising Inventory Management System", margin, 283);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(148, 163, 184);
  doc.text("Generated automatically via Google Account verified portal.", margin, 288);

  const safeId = safeText(inquiry.id, "REQ").replace(/[^a-zA-Z0-9_-]/g, "_");
  const filename = `GELV_INC_Advertising_Request_${safeId}.pdf`;
  const dataUrl = doc.output("datauristring");
  const blob = doc.output("blob");

  return { doc, dataUrl, blob, filename };
}

function drawBranchPdfFooter(doc: jsPDF, pageWidth: number, margin: number): void {
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 275, pageWidth, 22, "F");

  doc.setTextColor(255, 255, 255);
  doc.setFontSize(8);
  doc.setFont("helvetica", "bold");
  doc.text("GELV INC Advertising - Branch Requisition Portal", margin, 283);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(148, 163, 184);
  doc.text("Official HQ Supply Chain Document. Confidential & Internal Use Only.", margin, 288);
}

export function generateBranchRequestPDF(
  request: BranchRequest
): PDFGenerationResult {
  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // ~210mm
  const margin = 15;
  let y = 20;

  const reqId = safeText(request?.id, `BR-${Date.now().toString().slice(-6)}`);
  const reqStatus = safeText(request?.status, "Pending HQ Review");
  const reqBranchName = safeText(request?.branchName, "GELV Branch");
  const reqBranchCode = safeText(request?.branchCode, "BR-01");
  const reqPriority = safeText(request?.priority, "Normal");
  const reqByDate = safeText(request?.requiredByDate, new Date().toISOString().split("T")[0]);
  const reqName = safeText(request?.requesterName, "Branch Staff");
  const reqRole = safeText(request?.requesterRole, "Staff");
  const reqEmail = safeText(request?.requesterEmail, "N/A");
  const reqItems = Array.isArray(request?.items) ? request.items : [];

  // Header Banner Background
  doc.setFillColor(15, 23, 42); // slate-900
  doc.rect(0, 0, pageWidth, 35, "F");

  // Title in Header
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(18);
  doc.text("GELV INC ADVERTISING - HQ", margin, 18);

  doc.setFontSize(10);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(148, 163, 184);
  doc.text("Official Branch Inventory Requisition & Material Order Form", margin, 25);

  // Status Badge in top right
  if (reqStatus === "Approved & Dispatched" || reqStatus === "Completed") {
    doc.setFillColor(16, 185, 129); // emerald-500
  } else if (reqStatus === "Declined") {
    doc.setFillColor(239, 68, 68); // red-500
  } else {
    doc.setFillColor(245, 158, 11); // amber-500
  }
  doc.roundedRect(pageWidth - margin - 48, 12, 48, 8, 2, 2, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7.5);
  doc.text(reqStatus.toUpperCase().slice(0, 24), pageWidth - margin - 45, 17.3);

  y = 45;

  // Document Info Bar
  doc.setFillColor(241, 245, 249);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 18, 2, 2, "F");

  doc.setTextColor(51, 65, 85);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9);
  doc.text("Requisition Ref ID:", margin + 4, y + 6);
  doc.setFont("helvetica", "normal");
  doc.text(reqId, margin + 38, y + 6);

  doc.setFont("helvetica", "bold");
  doc.text("Originating Branch:", margin + 4, y + 13);
  doc.setFont("helvetica", "normal");
  doc.text(`${reqBranchName} (${reqBranchCode})`.slice(0, 40), margin + 38, y + 13);

  doc.setFont("helvetica", "bold");
  doc.text("Priority Level:", pageWidth - margin - 65, y + 6);
  if (reqPriority === "Emergency Restock") {
    doc.setTextColor(220, 38, 38);
  } else {
    doc.setTextColor(37, 99, 235);
  }
  doc.text(reqPriority.slice(0, 20), pageWidth - margin - 38, y + 6);

  doc.setTextColor(51, 65, 85);
  doc.setFont("helvetica", "bold");
  doc.text("Required By:", pageWidth - margin - 65, y + 13);
  doc.setFont("helvetica", "normal");
  doc.text(reqByDate, pageWidth - margin - 38, y + 13);

  y += 26;

  // Section 1: Branch Requester Details
  doc.setFillColor(226, 232, 240);
  doc.rect(margin, y, pageWidth - margin * 2, 7, "F");
  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("1. BRANCH REQUESTER & CONTACT DETAILS", margin + 3, y + 5);

  y += 10;
  doc.setTextColor(51, 65, 85);
  doc.setFontSize(9);

  doc.setFont("helvetica", "bold");
  doc.text("Requester Name:", margin + 3, y);
  doc.setFont("helvetica", "normal");
  doc.text(reqName, margin + 40, y);

  y += 6;
  doc.setFont("helvetica", "bold");
  doc.text("Role / Position:", margin + 3, y);
  doc.setFont("helvetica", "normal");
  doc.text(reqRole, margin + 40, y);

  y += 6;
  doc.setFont("helvetica", "bold");
  doc.text("Branch Email:", margin + 3, y);
  doc.setFont("helvetica", "normal");
  doc.text(reqEmail, margin + 40, y);

  y += 12;

  // Section 2: Requisition Items List
  doc.setFillColor(226, 232, 240);
  doc.rect(margin, y, pageWidth - margin * 2, 7, "F");
  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("2. REQUESTED MATERIALS FROM HQ WAREHOUSE", margin + 3, y + 5);

  y += 10;

  const col1 = margin + 3;
  const col2 = margin + 84;
  const col3 = margin + 118;
  const col4 = margin + 158;

  const drawItemsHeader = () => {
    doc.setFillColor(248, 250, 252);
    doc.rect(margin, y, pageWidth - margin * 2, 8, "F");
    doc.setFont("helvetica", "bold");
    doc.setFontSize(8);
    doc.setTextColor(71, 85, 105);
    doc.text("MATERIAL / ITEM TITLE", col1, y + 5.5);
    doc.text("CATEGORY", col2, y + 5.5);
    doc.text("BRAND / SKU", col3, y + 5.5);
    doc.text("QTY REQ.", col4, y + 5.5);
    y += 8;
  };

  drawItemsHeader();

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42);

  reqItems.forEach((item, index) => {
    if (y > 246) {
      drawBranchPdfFooter(doc, pageWidth, margin);
      doc.addPage();
      y = 20;
      drawItemsHeader();
    }

    if (index % 2 === 1) {
      doc.setFillColor(248, 250, 252);
      doc.rect(margin, y, pageWidth - margin * 2, 7, "F");
    }

    const customTag = item?.isCustom ? "[Custom] " : "";
    const fullTitle = `${customTag}${safeText(item?.itemTitle, "Material Item")}`;
    const truncatedTitle = fullTitle.length > 42 ? fullTitle.substring(0, 39) + "..." : fullTitle;
    const categoryText = safeText(item?.category, "Misc").slice(0, 18);
    const brandSku = [safeText(item?.brand), safeText(item?.sku)].filter(Boolean).join(" / ") || safeText(item?.specs, "Standard");
    const truncatedBrandSku = brandSku.length > 20 ? brandSku.substring(0, 18) + ".." : brandSku;
    const qtyNum = Number(item?.requestedQuantity) || 1;
    const unitLabel = item?.unit ? `${qtyNum} ${safeText(item.unit)}` : `${qtyNum} units`;

    doc.setTextColor(15, 23, 42);
    doc.setFont("helvetica", "normal");
    doc.text(truncatedTitle, col1, y + 5);
    doc.text(categoryText, col2, y + 5);
    doc.text(truncatedBrandSku, col3, y + 5);
    doc.setFont("helvetica", "bold");
    doc.text(unitLabel.slice(0, 15), col4, y + 5);
    doc.setFont("helvetica", "normal");
    y += 7;
  });

  y += 6;

  if (y > 210) {
    drawBranchPdfFooter(doc, pageWidth, margin);
    doc.addPage();
    y = 20;
  }

  // Section 3: Purpose & Remarks
  doc.setFillColor(226, 232, 240);
  doc.rect(margin, y, pageWidth - margin * 2, 7, "F");
  doc.setTextColor(15, 23, 42);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(10);
  doc.text("3. PROJECT PURPOSE & BRANCH REMARKS", margin + 3, y + 5);

  y += 10;
  const purposeText = safeText(
    request?.purpose,
    "General branch inventory replenishment for upcoming client installations and local store orders."
  );
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  const splitPurpose = doc.splitTextToSize(purposeText, pageWidth - margin * 2 - 10);
  const purposeBoxHeight = Math.max(16, splitPurpose.length * 4.5 + 8);

  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(226, 232, 240);
  doc.roundedRect(margin, y, pageWidth - margin * 2, purposeBoxHeight, 2, 2, "FD");
  doc.setTextColor(51, 65, 85);
  doc.text(splitPurpose, margin + 5, y + 6);

  y += purposeBoxHeight + 6;

  if (y > 225) {
    drawBranchPdfFooter(doc, pageWidth, margin);
    doc.addPage();
    y = 20;
  }

  // HQ Signoff & Logistics Dispatch Section
  doc.setFillColor(239, 246, 255);
  doc.setDrawColor(191, 219, 254);
  doc.roundedRect(margin, y, pageWidth - margin * 2, 34, 2, 2, "FD");

  doc.setTextColor(30, 58, 138);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.text("HEADQUARTERS DISPATCH, LOGISTICS & AUDIT APPROVAL", margin + 5, y + 6);

  doc.setFontSize(8);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(71, 85, 105);
  const hqTargetsText = safeText(
    request?.dispatchedToEmail,
    getRequisitionTargetDisplay(request?.requesterEmail)
  );
  doc.text(`• HQ Recipient(s): ${hqTargetsText}`, margin + 5, y + 11.5);
  doc.text(`• HQ Status: ${reqStatus}`, margin + 5, y + 16.5);

  if (request?.shippingStatus || request?.courierName || request?.trackingNumber) {
    const courierStr = request.courierName ? `via ${safeText(request.courierName)}` : "";
    const trackStr = request.trackingNumber ? `(Tracking/Waybill: ${safeText(request.trackingNumber)})` : "";
    const etaStr = request.estimatedDeliveryDate ? `• ETA: ${safeText(request.estimatedDeliveryDate)}` : "";
    doc.setFont("helvetica", "bold");
    doc.setTextColor(30, 64, 175);
    doc.text(
      `• Shipping Status: ${safeText(request.shippingStatus, "Dispatched")} ${courierStr} ${trackStr} ${etaStr}`.slice(0, 95),
      margin + 5,
      y + 21.5
    );
    doc.setFont("helvetica", "normal");
    doc.setTextColor(71, 85, 105);
  } else {
    doc.text("• Logistics Status: Pending HQ Dispatch Schedule", margin + 5, y + 21.5);
  }

  const hqLine = request?.hqNotes
    ? `• HQ Operations Remarks: ${safeText(request.hqNotes)}`
    : `• HQ Operations Center: Official requisition copy generated for ${reqEmail}`;
  doc.text(hqLine.slice(0, 98), margin + 5, y + 27);

  drawBranchPdfFooter(doc, pageWidth, margin);

  const safeId = reqId.replace(/[^a-zA-Z0-9_-]/g, "_");
  const filename = `GELV_Branch_Requisition_${safeId}.pdf`;
  const dataUrl = doc.output("datauristring");
  const blob = doc.output("blob");

  return { doc, dataUrl, blob, filename };
}
