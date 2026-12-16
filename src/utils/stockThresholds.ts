import { AdItem } from "../types";

export type StockConditionLevel = "available" | "needs-ordering" | "critical" | "sold-out";

export interface StockConditionInfo {
  level: StockConditionLevel;
  label: string;
  needsOrdering: boolean;
  isCritical: boolean;
  lowThreshold: number;
  criticalThreshold: number;
}

export function getLowStockThreshold(
  item: Pick<AdItem, "lowStockThreshold"> | { lowStockThreshold?: number }
): number {
  if (
    typeof item.lowStockThreshold === "number" &&
    Number.isFinite(item.lowStockThreshold) &&
    item.lowStockThreshold >= 0
  ) {
    return Math.floor(item.lowStockThreshold);
  }
  return 2;
}

export function getCriticalStockThreshold(
  item: Pick<AdItem, "lowStockThreshold" | "criticalStockThreshold"> | {
    lowStockThreshold?: number;
    criticalStockThreshold?: number;
  }
): number {
  const low = getLowStockThreshold(item);
  if (
    typeof item.criticalStockThreshold === "number" &&
    Number.isFinite(item.criticalStockThreshold) &&
    item.criticalStockThreshold >= 0
  ) {
    return Math.min(low, Math.floor(item.criticalStockThreshold));
  }
  if (low <= 0) return 0;
  if (low <= 2) return 1;
  return Math.max(1, Math.floor(low / 2));
}

export function computeItemStatusFromStock(
  stock: number,
  lowStockThreshold?: number
): AdItem["status"] {
  if (stock <= 0) return "Sold Out";
  const low = getLowStockThreshold({ lowStockThreshold });
  if (low > 0 && stock <= low) return "Low Stock";
  return "Available";
}

export function getItemStockCondition(
  item: Pick<AdItem, "stock" | "lowStockThreshold" | "criticalStockThreshold" | "stockCondition">
): StockConditionInfo {
  const lowThreshold = getLowStockThreshold(item);
  const criticalThreshold = getCriticalStockThreshold(item);
  const stock = Math.max(0, Number(item.stock) || 0);

  if (stock === 0) {
    return {
      level: "sold-out",
      label: "Critical — Sold Out",
      needsOrdering: true,
      isCritical: true,
      lowThreshold,
      criticalThreshold,
    };
  }

  // Honor explicit CSV override if item stock still sits within or near warning range, or explicit Critical Condition
  if (item.stockCondition === "Critical Condition" && (lowThreshold === 0 || stock <= lowThreshold)) {
    return {
      level: "critical",
      label: "Critical Condition",
      needsOrdering: true,
      isCritical: true,
      lowThreshold,
      criticalThreshold,
    };
  }

  if (lowThreshold > 0 && stock <= criticalThreshold) {
    return {
      level: "critical",
      label: "Critical Condition",
      needsOrdering: true,
      isCritical: true,
      lowThreshold,
      criticalThreshold,
    };
  }

  if (lowThreshold > 0 && stock <= lowThreshold) {
    return {
      level: "needs-ordering",
      label: "Needs Ordering",
      needsOrdering: true,
      isCritical: false,
      lowThreshold,
      criticalThreshold,
    };
  }

  if (item.stockCondition === "Needs Ordering" && stock <= Math.max(lowThreshold, 1)) {
    return {
      level: "needs-ordering",
      label: "Needs Ordering",
      needsOrdering: true,
      isCritical: false,
      lowThreshold,
      criticalThreshold,
    };
  }

  return {
    level: "available",
    label: "In Stock",
    needsOrdering: false,
    isCritical: false,
    lowThreshold,
    criticalThreshold,
  };
}

export function getStockConditionEnum(
  item: Pick<AdItem, "stock" | "lowStockThreshold" | "criticalStockThreshold" | "stockCondition">
): NonNullable<AdItem["stockCondition"]> {
  const { level } = getItemStockCondition(item);
  if (level === "sold-out") return "Sold Out";
  if (level === "critical") return "Critical Condition";
  if (level === "needs-ordering") return "Needs Ordering";
  return "Available";
}

