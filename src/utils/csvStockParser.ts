import { AdCategory, AdItem } from "../types";
import {
  computeItemStatusFromStock,
  getCriticalStockThreshold,
  getItemStockCondition,
  StockConditionLevel,
} from "./stockThresholds";

export interface ParsedCsvStockRow {
  rowNumber: number;
  productName: string;
  sku?: string;
  category: AdCategory;
  dimensions?: string;
  thickness?: string;
  brand?: string;
  location?: string;
  unit?: string;
  description?: string;
  dailyPrice?: number;
  stock: number;
  lowStockThreshold: number;
  criticalStockThreshold?: number;
  csvConditionText?: string;
  stockCondition: AdItem["stockCondition"];
  conditionLevel: StockConditionLevel;
  conditionLabel: string;
  needsOrdering: boolean;
  isCritical: boolean;
  matchedItemId?: string;
  matchedItemTitle?: string;
  previousStock?: number;
  isNewItem: boolean;
  error?: string;
}

export interface CsvParseSummary {
  rows: ParsedCsvStockRow[];
  validRows: ParsedCsvStockRow[];
  invalidRows: ParsedCsvStockRow[];
  detectedColumns: string[];
  updateCount: number;
  newCount: number;
  needsOrderingCount: number;
  criticalCount: number;
}

const VALID_CATEGORIES: AdCategory[] = [
  "Tarpaulin",
  "Panaflex",
  "Stickers",
  "Photopapers",
  "Paperstocks",
  "Inks",
  "Films",
  "Tape",
  "Miscellaneous",
];

function parseCsvMatrix(csvText: string): string[][] {
  const cleaned = csvText.replace(/^\uFEFF/, "");
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = "";
  let inQuotes = false;

  for (let i = 0; i < cleaned.length; i++) {
    const ch = cleaned[i];
    const next = cleaned[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        currentField += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        currentField += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        currentRow.push(currentField.trim());
        currentField = "";
      } else if (ch === "\r" && next === "\n") {
        currentRow.push(currentField.trim());
        if (currentRow.some((cell) => cell !== "")) rows.push(currentRow);
        currentRow = [];
        currentField = "";
        i++;
      } else if (ch === "\n" || ch === "\r") {
        currentRow.push(currentField.trim());
        if (currentRow.some((cell) => cell !== "")) rows.push(currentRow);
        currentRow = [];
        currentField = "";
      } else {
        currentField += ch;
      }
    }
  }

  currentRow.push(currentField.trim());
  if (currentRow.some((cell) => cell !== "")) {
    rows.push(currentRow);
  }

  return rows;
}

function normalizeHeader(h: string): string {
  return h.toLowerCase().replace(/[^a-z0-9]/g, "");
}

function findColumnIndex(headers: string[], aliases: string[]): number {
  const normalizedHeaders = headers.map(normalizeHeader);
  for (const alias of aliases) {
    const target = normalizeHeader(alias);
    const exactIdx = normalizedHeaders.indexOf(target);
    if (exactIdx !== -1) return exactIdx;
  }
  for (const alias of aliases) {
    const target = normalizeHeader(alias);
    const partialIdx = normalizedHeaders.findIndex((h) => h.includes(target));
    if (partialIdx !== -1) return partialIdx;
  }
  return -1;
}

function normalizeCategory(raw?: string, productName?: string): AdCategory {
  const check = `${raw || ""} ${productName || ""}`.toLowerCase();
  for (const cat of VALID_CATEGORIES) {
    if (raw && raw.trim().toLowerCase() === cat.toLowerCase()) return cat;
  }
  if (check.includes("tarp")) return "Tarpaulin";
  if (check.includes("pana")) return "Panaflex";
  if (check.includes("sticker") || check.includes("vinyl") || check.includes("decal")) return "Stickers";
  if (check.includes("photo")) return "Photopapers";
  if (check.includes("paper") || check.includes("card") || check.includes("stock")) return "Paperstocks";
  if (check.includes("ink") || check.includes("toner") || check.includes("solvent")) return "Inks";
  if (check.includes("film") || check.includes("lamina") || check.includes("backlit")) return "Films";
  if (check.includes("tape") || check.includes("adhesive")) return "Tape";
  return "Miscellaneous";
}

function parseInteger(raw: string | undefined): number | undefined {
  if (raw === undefined || raw === null) return undefined;
  const cleaned = raw.replace(/[^0-9.-]/g, "").trim();
  if (!cleaned) return undefined;
  const num = Number(cleaned);
  if (!Number.isFinite(num)) return undefined;
  return Math.max(0, Math.floor(num));
}

function parseConditionOverride(raw?: string): AdItem["stockCondition"] | undefined {
  if (!raw || !raw.trim()) return undefined;
  const lower = raw.trim().toLowerCase();
  if (lower.includes("sold out") || lower.includes("out of stock") || lower.includes("depleted")) {
    return "Sold Out";
  }
  if (lower.includes("critical") || lower.includes("urgent") || lower.includes("emergency")) {
    return "Critical Condition";
  }
  if (
    lower.includes("order") ||
    lower.includes("reorder") ||
    lower.includes("low") ||
    lower.includes("restock")
  ) {
    return "Needs Ordering";
  }
  if (lower.includes("avail") || lower.includes("ok") || lower.includes("good") || lower.includes("normal")) {
    return "Available";
  }
  return undefined;
}

export function parseInventoryCsv(
  csvText: string,
  existingItems: AdItem[]
): CsvParseSummary {
  const matrix = parseCsvMatrix(csvText);
  if (matrix.length < 2) {
    return {
      rows: [],
      validRows: [],
      invalidRows: [
        {
          rowNumber: 1,
          productName: "",
          category: "Miscellaneous",
          stock: 0,
          lowStockThreshold: 2,
          stockCondition: "Sold Out",
          conditionLevel: "sold-out",
          conditionLabel: "Invalid CSV",
          needsOrdering: false,
          isCritical: false,
          isNewItem: false,
          error: "CSV must include a header row and at least one product data row.",
        },
      ],
      detectedColumns: matrix[0] || [],
      updateCount: 0,
      newCount: 0,
      needsOrderingCount: 0,
      criticalCount: 0,
    };
  }

  const headers = matrix[0];
  const idxName = findColumnIndex(headers, [
    "productname",
    "product",
    "itemname",
    "materialname",
    "material",
    "title",
    "name",
  ]);
  const idxSku = findColumnIndex(headers, ["sku", "itemcode", "productcode", "code"]);
  const idxStock = findColumnIndex(headers, [
    "stock",
    "currentstock",
    "availablestock",
    "quantity",
    "qty",
    "count",
    "units",
    "onhand",
  ]);
  const idxLowThreshold = findColumnIndex(headers, [
    "lowstockthreshold",
    "lowthreshold",
    "reorderthreshold",
    "reorderpoint",
    "reorderlevel",
    "minstock",
    "minimumstock",
    "lowstockcount",
    "lowstock",
    "threshold",
    "orderat",
  ]);
  const idxCriticalThreshold = findColumnIndex(headers, [
    "criticalthreshold",
    "criticalstockthreshold",
    "criticallevel",
    "criticalcount",
    "critical",
  ]);
  const idxCondition = findColumnIndex(headers, [
    "condition",
    "stockcondition",
    "stockstatus",
    "orderstatus",
    "needsordering",
    "status",
  ]);
  const idxCategory = findColumnIndex(headers, ["category", "type", "materialline"]);
  const idxDimensions = findColumnIndex(headers, ["dimensions", "dimension", "size", "specs"]);
  const idxThickness = findColumnIndex(headers, ["thickness", "weight", "gsm"]);
  const idxBrand = findColumnIndex(headers, ["brand", "manufacturer", "supplier"]);
  const idxLocation = findColumnIndex(headers, ["location", "branch", "warehouse"]);
  const idxUnit = findColumnIndex(headers, ["unit", "uom"]);
  const idxDescription = findColumnIndex(headers, ["description", "desc", "notes", "details", "materialdescription"]);
  const idxPrice = findColumnIndex(headers, ["price", "unitprice", "dailyprice"]);

  const parsedRows: ParsedCsvStockRow[] = [];

  for (let r = 1; r < matrix.length; r++) {
    const cols = matrix[r];
    const rowNumber = r + 1;

    const rawName = idxName !== -1 ? cols[idxName] || "" : cols[0] || "";
    const rawSku = idxSku !== -1 ? (cols[idxSku] || "").trim().toUpperCase() : undefined;
    const rawStockStr = idxStock !== -1 ? cols[idxStock] : cols[1];
    const parsedStock = parseInteger(rawStockStr);

    const matched = existingItems.find((item) => {
      if (rawSku && item.sku && item.sku.trim().toLowerCase() === rawSku.toLowerCase()) {
        return true;
      }
      return rawName.trim() !== "" && item.title.trim().toLowerCase() === rawName.trim().toLowerCase();
    });

    const parsedLowThresh =
      idxLowThreshold !== -1 ? parseInteger(cols[idxLowThreshold]) : undefined;
    const parsedCriticalThresh =
      idxCriticalThreshold !== -1 ? parseInteger(cols[idxCriticalThreshold]) : undefined;
    const rawCondition = idxCondition !== -1 ? cols[idxCondition] : undefined;
    const explicitCondition = parseConditionOverride(rawCondition);

    if (!rawName.trim()) {
      parsedRows.push({
        rowNumber,
        productName: "(Missing Product Name)",
        sku: rawSku || undefined,
        category: "Miscellaneous",
        stock: parsedStock ?? 0,
        lowStockThreshold: parsedLowThresh ?? 2,
        criticalStockThreshold: parsedCriticalThresh,
        csvConditionText: rawCondition,
        stockCondition: "Sold Out",
        conditionLevel: "sold-out",
        conditionLabel: "Invalid Row",
        needsOrdering: false,
        isCritical: false,
        isNewItem: true,
        error: "Product Name is missing.",
      });
      continue;
    }

    if (parsedStock === undefined) {
      parsedRows.push({
        rowNumber,
        productName: rawName.trim(),
        sku: rawSku || matched?.sku,
        category: matched?.category || normalizeCategory(idxCategory !== -1 ? cols[idxCategory] : undefined, rawName),
        stock: matched?.stock ?? 0,
        lowStockThreshold: parsedLowThresh ?? matched?.lowStockThreshold ?? 2,
        criticalStockThreshold: parsedCriticalThresh ?? matched?.criticalStockThreshold,
        csvConditionText: rawCondition,
        stockCondition: "Available",
        conditionLevel: "available",
        conditionLabel: "Invalid Stock",
        needsOrdering: false,
        isCritical: false,
        matchedItemId: matched?.id,
        matchedItemTitle: matched?.title,
        previousStock: matched?.stock,
        isNewItem: !matched,
        error: `Invalid or missing Stock quantity ('${rawStockStr || ""}').`,
      });
      continue;
    }

    const lowThreshold = parsedLowThresh ?? matched?.lowStockThreshold ?? 2;
    const criticalThreshold =
      parsedCriticalThresh !== undefined
        ? Math.min(lowThreshold, parsedCriticalThresh)
        : matched?.criticalStockThreshold !== undefined
        ? Math.min(lowThreshold, matched.criticalStockThreshold)
        : getCriticalStockThreshold({ lowStockThreshold: lowThreshold });

    const evaluated = getItemStockCondition({
      stock: parsedStock,
      lowStockThreshold: lowThreshold,
      criticalStockThreshold: criticalThreshold,
      stockCondition: explicitCondition,
    });

    const resolvedStockCondition: AdItem["stockCondition"] =
      evaluated.level === "sold-out"
        ? "Sold Out"
        : evaluated.level === "critical"
        ? "Critical Condition"
        : evaluated.level === "needs-ordering"
        ? "Needs Ordering"
        : "Available";

    parsedRows.push({
      rowNumber,
      productName: rawName.trim(),
      sku: rawSku || matched?.sku,
      category:
        idxCategory !== -1 && cols[idxCategory]
          ? normalizeCategory(cols[idxCategory], rawName)
          : matched?.category || normalizeCategory(undefined, rawName),
      dimensions: idxDimensions !== -1 && cols[idxDimensions] ? cols[idxDimensions] : matched?.dimensions,
      thickness: idxThickness !== -1 && cols[idxThickness] ? cols[idxThickness] : matched?.thickness,
      brand: idxBrand !== -1 && cols[idxBrand] ? cols[idxBrand] : matched?.brand,
      location: idxLocation !== -1 && cols[idxLocation] ? cols[idxLocation] : matched?.location,
      unit: idxUnit !== -1 && cols[idxUnit] ? cols[idxUnit] : matched?.unit,
      description: idxDescription !== -1 && cols[idxDescription] ? cols[idxDescription] : matched?.description,
      dailyPrice:
        idxPrice !== -1 && parseInteger(cols[idxPrice]) !== undefined
          ? parseInteger(cols[idxPrice])
          : matched?.dailyPrice,
      stock: parsedStock,
      lowStockThreshold: lowThreshold,
      criticalStockThreshold: criticalThreshold,
      csvConditionText: rawCondition,
      stockCondition: resolvedStockCondition,
      conditionLevel: evaluated.level,
      conditionLabel: evaluated.label,
      needsOrdering: evaluated.needsOrdering,
      isCritical: evaluated.isCritical,
      matchedItemId: matched?.id,
      matchedItemTitle: matched?.title,
      previousStock: matched?.stock,
      isNewItem: !matched,
    });
  }

  const validRows = parsedRows.filter((r) => !r.error);
  const invalidRows = parsedRows.filter((r) => Boolean(r.error));

  return {
    rows: parsedRows,
    validRows,
    invalidRows,
    detectedColumns: headers,
    updateCount: validRows.filter((r) => !r.isNewItem).length,
    newCount: validRows.filter((r) => r.isNewItem).length,
    needsOrderingCount: validRows.filter((r) => r.needsOrdering && !r.isCritical).length,
    criticalCount: validRows.filter((r) => r.isCritical).length,
  };
}

function escapeCsvCell(value: string | number | undefined): string {
  const str = value === undefined || value === null ? "" : String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function generateInventoryCsv(items: AdItem[]): string {
  const headers = [
    "Brand",
    "Product Name",
    "SKU",
    "Category",
    "Dimensions",
    "Thickness",
    "Stock",
    "Low Stock Threshold",
    "Critical Threshold",
    "Condition",
    "Unit",
    "Description",
  ];

  const sampleOrRows =
    items.length > 0
      ? items.map((item) => {
          const cond = getItemStockCondition(item);
          return [
            item.brand || "",
            item.title,
            item.sku || "",
            item.category,
            item.dimensions || "Standard Specs",
            item.thickness || "Standard",
            item.stock,
            cond.lowThreshold,
            cond.criticalThreshold,
            cond.label,
            item.unit || "rolls",
            item.description || "",
          ];
        })
      : [
          [
            "Starflex",
            "Heavy-Duty Frontlit Gloss Tarpaulin 13oz",
            "TARP-13OZ-10X164",
            "Tarpaulin",
            "10ft x 164ft",
            "13oz Gloss",
            12,
            5,
            2,
            "In Stock",
            "rolls",
            "Outdoor solvent/UV weather-resistant frontlit billboard tarpaulin.",
          ],
          [
            "Avery Dennison",
            "Matte Vinyl Adhesive Sticker Roll",
            "STK-MAT-4X150",
            "Stickers",
            "4ft x 150ft",
            "80 microns",
            4,
            5,
            2,
            "Needs Ordering",
            "rolls",
            "High-tack matte polymeric vinyl film for signage and decals.",
          ],
          [
            "Roland",
            "Eco-Solvent Cyan Ink 1L Bottle",
            "INK-ES-CY1L",
            "Inks",
            "1 Liter Bottle",
            "Eco-Solvent",
            1,
            4,
            2,
            "Critical Condition",
            "bottles",
            "High-gamut eco-solvent cyan ink cartridge/bottle for wide-format printers.",
          ],
        ];

  return [headers, ...sampleOrRows]
    .map((row) => row.map(escapeCsvCell).join(","))
    .join("\r\n");
}

export function buildUpdatedStatus(stock: number, lowStockThreshold?: number): AdItem["status"] {
  return computeItemStatusFromStock(stock, lowStockThreshold);
}
