import type { AdItem, BranchRequest, NotebookSource, StockAuditLog } from "../types";
import { OFFICIAL_BRANCHES } from "../data/branches";
import { getItemStockCondition } from "./stockThresholds";

export interface StaticPortalContext {
  items: AdItem[];
  branchRequests: BranchRequest[];
  auditLogs: StockAuditLog[];
}

export interface StaticAudioTurn {
  speaker: "Host A" | "Host B";
  line: string;
}

const STOP_WORDS = new Set([
  "a", "an", "the", "is", "are", "was", "were", "be", "been", "being",
  "have", "has", "had", "do", "does", "did", "will", "would", "shall",
  "should", "can", "could", "may", "might", "must", "to", "of", "in",
  "for", "on", "with", "at", "by", "from", "about", "as", "into", "like",
  "through", "after", "over", "between", "out", "against", "during",
  "without", "before", "under", "around", "among", "what", "which", "who",
  "whom", "this", "that", "these", "those", "am", "and", "but", "if", "or",
  "because", "until", "while", "how", "when", "where", "why", "any", "all",
  "me", "my", "our", "your", "give", "show", "tell", "list", "quick", "find",
]);

function tokenizeQuery(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\-_]+/g, " ")
    .split(/\s+/)
    .filter((tok) => tok.length >= 2 && !STOP_WORDS.has(tok));
}

export function resolveLiveSourceText(
  src: NotebookSource,
  ctx: StaticPortalContext
): string {
  if (src.type === "portal_inventory") {
    const items = ctx.items || [];
    const totalUnits = items.reduce((s, i) => s + Number(i.stock || 0), 0);
    const critical = items.filter((i) => getItemStockCondition(i).isCritical);
    const needsOrder = items.filter((i) => {
      const c = getItemStockCondition(i);
      return c.needsOrdering && !c.isCritical;
    });

    const lines = [
      `Total Items: ${items.length} | Total Active Units: ${totalUnits}`,
      `Critical / Sold-Out: ${critical.length} | Needs Ordering: ${needsOrder.length}`,
      "",
      ...items.map((item) => {
        const cond = getItemStockCondition(item);
        return `- [${item.sku || "NO-SKU"}] ${item.title} | Category: ${item.category} | Brand: ${item.brand || "N/A"} | Stock: ${item.stock} ${item.unit || "units"} | Low ≤ ${cond.lowThreshold} | Crit ≤ ${cond.criticalThreshold} | Status: ${cond.label} | Location: ${item.location || "HQ"}`;
      }),
    ];
    return lines.join("\n");
  }

  if (src.type === "portal_requests") {
    const reqs = ctx.branchRequests || [];
    if (reqs.length === 0) {
      return "No branch requisitions currently cached locally. Sign in or connect the live server to sync requisitions.";
    }
    return [
      `Branch Requisitions: ${reqs.length}`,
      "",
      ...reqs.slice(0, 60).map((req) => {
        const itemList = (req.items || [])
          .map((i) => `${i.itemTitle} x${i.requestedQuantity}`)
          .join(", ");
        return `- ${req.id} | ${req.branchName} (${req.branchCode}) | Status: ${req.status} | Priority: ${req.priority} | Needed By: ${req.requiredByDate} | Items: ${itemList} | Purpose: ${req.purpose}`;
      }),
    ].join("\n");
  }

  if (src.type === "portal_logs") {
    const logs = ctx.auditLogs || [];
    if (logs.length === 0) {
      return "No audit logs currently loaded in static mode. Stock changes and duplicate-SKU deletions made on the live server appear here when connected.";
    }
    return [
      `Recent Audit Logs: ${logs.length}`,
      "",
      ...logs.slice(0, 60).map(
        (log) =>
          `- ${log.timestamp} | ${log.itemTitle} | ${log.previousStock} -> ${log.newStock} | By: ${log.updatedBy} | Reason: ${log.reason}`
      ),
    ].join("\n");
  }

  if (src.type === "portal_branches") {
    return [
      `Official GELV INC Branches: ${OFFICIAL_BRANCHES.length}`,
      "",
      ...OFFICIAL_BRANCHES.map((b) => `- ${b.name} (${b.code}) — ${b.location}`),
    ].join("\n");
  }

  return String(src.content || "");
}

function getInventoryBreakdown(items: AdItem[]) {
  const totalUnits = items.reduce((sum, i) => sum + Number(i.stock || 0), 0);
  const critical = items.filter((i) => getItemStockCondition(i).isCritical);
  const needsOrdering = items.filter((i) => {
    const c = getItemStockCondition(i);
    return c.needsOrdering && !c.isCritical;
  });
  const healthy = items.filter((i) => !getItemStockCondition(i).needsOrdering);

  const byCategory = new Map<string, { items: number; units: number; alerts: number }>();
  for (const item of items) {
    const cur = byCategory.get(item.category) || { items: 0, units: 0, alerts: 0 };
    cur.items += 1;
    cur.units += Number(item.stock || 0);
    if (getItemStockCondition(item).needsOrdering) cur.alerts += 1;
    byCategory.set(item.category, cur);
  }

  return { totalUnits, critical, needsOrdering, healthy, byCategory };
}

export function answerFromLocalSources(
  question: string,
  sources: NotebookSource[],
  ctx: StaticPortalContext
): { answer: string; citations: string[] } {
  const enabled = sources.filter((s) => s.enabled !== false);
  if (enabled.length === 0) {
    return {
      answer: "Please enable at least one source on the left before searching your notebook.",
      citations: [],
    };
  }

  const qLower = question.toLowerCase();
  const invSrc = enabled.find((s) => s.type === "portal_inventory");
  const reqSrc = enabled.find((s) => s.type === "portal_requests");
  const logSrc = enabled.find((s) => s.type === "portal_logs");
  const branchSrc = enabled.find((s) => s.type === "portal_branches");

  const stats = getInventoryBreakdown(ctx.items);
  const citations: string[] = [];
  const sections: string[] = [];

  // Intent 1: Critical / sold out / low stock / restock
  if (
    invSrc &&
    /(critical|sold\s*out|out of stock|low\s*stock|restock|urgent|needs ordering|alert|shortage)/i.test(
      qLower
    )
  ) {
    citations.push(invSrc.title);
    const critLines =
      stats.critical.length > 0
        ? stats.critical
            .slice(0, 12)
            .map(
              (i) =>
                `• ${i.title} (${i.sku || "NO-SKU"}): ${i.stock} ${i.unit || "units"} — ${getItemStockCondition(i).label}`
            )
            .join("\n")
        : "• None currently at critical or sold-out levels.";

    const orderLines =
      stats.needsOrdering.length > 0
        ? stats.needsOrdering
            .slice(0, 10)
            .map(
              (i) =>
                `• ${i.title} (${i.sku || "NO-SKU"}): ${i.stock} ${i.unit || "units"} (reorder ≤ ${getItemStockCondition(i).lowThreshold})`
            )
            .join("\n")
        : "• None currently marked Needs Ordering.";

    sections.push(
      `Critical / Sold-Out Items (${stats.critical.length}) [Source: ${invSrc.title}]:\n${critLines}\n\nNeeds Ordering (${stats.needsOrdering.length}):\n${orderLines}`
    );
  }

  // Intent 2: Category breakdown / total stock overview
  if (
    invSrc &&
    /(category|categories|total|overview|summary|how many|inventory count|active stock)/i.test(
      qLower
    )
  ) {
    if (!citations.includes(invSrc.title)) citations.push(invSrc.title);
    const catLines = Array.from(stats.byCategory.entries())
      .sort((a, b) => b[1].units - a[1].units)
      .map(
        ([cat, val]) =>
          `• ${cat}: ${val.units} units across ${val.items} item${val.items === 1 ? "" : "s"}${val.alerts ? ` (${val.alerts} alert${val.alerts === 1 ? "" : "s"})` : ""}`
      )
      .join("\n");

    sections.push(
      `Inventory Totals: ${ctx.items.length} items, ${stats.totalUnits} total active units [Source: ${invSrc.title}].\n${catLines}`
    );
  }

  // Intent 3: Branch requisitions
  if (
    reqSrc &&
    /(request|requisition|branch|pending|approved|dispatch|shipment|hq)/i.test(qLower)
  ) {
    citations.push(reqSrc.title);
    if (ctx.branchRequests.length === 0) {
      sections.push(
        `No branch requisitions are currently cached in this static browser session [Source: ${reqSrc.title}].`
      );
    } else {
      const pending = ctx.branchRequests.filter((r) => r.status === "Pending HQ Review");
      const reqLines = ctx.branchRequests
        .slice(0, 8)
        .map(
          (r) =>
            `• ${r.id} (${r.branchName}) — ${r.status} | Priority: ${r.priority} | Items: ${r.items.length}`
        )
        .join("\n");
      sections.push(
        `Branch Requisitions: ${ctx.branchRequests.length} total (${pending.length} pending HQ review) [Source: ${reqSrc.title}].\n${reqLines}`
      );
    }
  }

  // Intent 4: Audit logs & duplicate SKU guard
  if (logSrc && /(audit|log|duplicate|sku|deleted|history|changed)/i.test(qLower)) {
    citations.push(logSrc.title);
    if (ctx.auditLogs.length === 0) {
      sections.push(
        `No server audit logs are loaded in this static session [Source: ${logSrc.title}]. New entries with duplicate SKUs are automatically discarded by the client & server guards.`
      );
    } else {
      const dupLogs = ctx.auditLogs.filter((l) =>
        `${l.itemTitle} ${l.reason}`.toLowerCase().includes("duplicate")
      );
      const shown = (dupLogs.length > 0 ? dupLogs : ctx.auditLogs).slice(0, 8);
      sections.push(
        `Audit Logs (${ctx.auditLogs.length} loaded, ${dupLogs.length} duplicate-SKU entries) [Source: ${logSrc.title}]:\n${shown
          .map((l) => `• ${l.itemTitle} — ${l.reason}`)
          .join("\n")}`
      );
    }
  }

  // Intent 5: Branches directory
  if (branchSrc && /(branch|location|address|directory|office|where)/i.test(qLower)) {
    citations.push(branchSrc.title);
    sections.push(
      `Official Branches (${OFFICIAL_BRANCHES.length}) [Source: ${branchSrc.title}]:\n${OFFICIAL_BRANCHES.map(
        (b) => `• ${b.name} (${b.code}) — ${b.location}`
      ).join("\n")}`
    );
  }

  // Keyword retrieval across all enabled sources (especially custom notes & uploaded files)
  const tokens = tokenizeQuery(question);
  if (tokens.length > 0) {
    const scored: Array<{ score: number; sourceTitle: string; line: string }> = [];
    for (const src of enabled) {
      const text = resolveLiveSourceText(src, ctx);
      const rawLines = text
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l.length > 4);
      for (const line of rawLines) {
        const lower = line.toLowerCase();
        let score = 0;
        for (const tok of tokens) {
          if (lower.includes(tok)) {
            score += tok.length >= 4 ? 2 : 1;
          }
        }
        if (score > 0) {
          scored.push({ score, sourceTitle: src.title, line });
        }
      }
    }

    scored.sort((a, b) => b.score - a.score);
    const topMatches = scored.slice(0, 8);
    if (topMatches.length > 0 && (sections.length === 0 || topMatches.some((m) => !citations.includes(m.sourceTitle)))) {
      for (const m of topMatches) {
        if (!citations.includes(m.sourceTitle)) citations.push(m.sourceTitle);
      }
      sections.push(
        `Matching Source Passages:\n${topMatches
          .map((m) => `• ${m.line.slice(0, 220)} [Source: ${m.sourceTitle}]`)
          .join("\n")}`
      );
    }
  }

  if (sections.length === 0) {
    return {
      answer: `I didn't find an exact keyword match across your ${enabled.length} active source${enabled.length === 1 ? "" : "s"} in static browser mode. Try asking about a specific SKU, product title, category, "critical stock", "branch requisitions", or click "Export .md" to open the full bundle in Google NotebookLM.`,
      citations: enabled.map((s) => s.title),
    };
  }

  return {
    answer: `${sections.join("\n\n")}\n\n(Answered locally from active static sources. Connect a live Gemini backend or click "Export .md" + "Open NotebookLM" for full AI synthesis.)`,
    citations,
  };
}

export function generateStaticStudioArtifact(
  mode: "briefing" | "faq" | "restock_plan",
  sources: NotebookSource[],
  ctx: StaticPortalContext
): { title: string; mode: "briefing" | "faq" | "restock_plan"; content: string; citations: string[] } {
  const enabled = sources.filter((s) => s.enabled !== false);
  const citations = enabled.map((s) => s.title);
  const stats = getInventoryBreakdown(ctx.items);
  const pendingReqs = ctx.branchRequests.filter((r) => r.status === "Pending HQ Review");
  const customSources = enabled.filter((s) => s.type === "note" || s.type === "file");

  if (mode === "faq") {
    const qa = [
      `Q: How many total materials and units are currently tracked?\nA: ${ctx.items.length} inventory entries holding ${stats.totalUnits} total active units across ${stats.byCategory.size} categories [Source: Live Inventory Catalog & Thresholds].`,
      `Q: Which items require immediate attention?\nA: ${stats.critical.length} critical/sold-out items and ${stats.needsOrdering.length} items marked Needs Ordering.${stats.critical.length > 0 ? " Top urgent items: " + stats.critical.slice(0, 5).map((i) => `${i.title} (${i.sku || "NO-SKU"}: ${i.stock})`).join(", ") + "." : ""}`,
      `Q: Are duplicate SKUs allowed in the catalog?\nA: No. Any new manual or CSV entry with an existing SKU is automatically discarded/deleted while keeping the original entry intact.`,
      `Q: How many branch requisitions are pending HQ review?\nA: ${pendingReqs.length} pending out of ${ctx.branchRequests.length} currently loaded requisitions.`,
      `Q: How many GELV INC branches are in the directory?\nA: ${OFFICIAL_BRANCHES.length} official locations starting with ${OFFICIAL_BRANCHES.slice(0, 3).map((b) => `${b.name} (${b.code})`).join(", ")}.`,
      `Q: How can I run full AI NotebookLM chat from GitHub Pages?\nA: Click "Copy Sources" or "Export .md" and upload the bundle into notebooklm.google.com, or link a hosted backend via VITE_API_BASE_URL.`,
    ];
    return {
      title: "Operations FAQ Guide (Static)",
      mode,
      content: qa.join("\n\n"),
      citations,
    };
  }

  if (mode === "restock_plan") {
    const immediate =
      stats.critical.length > 0
        ? stats.critical
            .map((i) => `• [${i.sku || "NO-SKU"}] ${i.title} — Current: ${i.stock} ${i.unit || "units"} (Crit ≤ ${getItemStockCondition(i).criticalThreshold})`)
            .join("\n")
        : "• No critical or sold-out items right now.";

    const shortTerm =
      stats.needsOrdering.length > 0
        ? stats.needsOrdering
            .map((i) => `• [${i.sku || "NO-SKU"}] ${i.title} — Current: ${i.stock} ${i.unit || "units"} (Low ≤ ${getItemStockCondition(i).lowThreshold})`)
            .join("\n")
        : "• No additional items currently below reorder threshold.";

    const reqCheck =
      pendingReqs.length > 0
        ? pendingReqs
            .slice(0, 10)
            .map((r) => `• Review ${r.id} from ${r.branchName} (${r.priority}, needed by ${r.requiredByDate})`)
            .join("\n")
        : "• No pending branch requisitions loaded locally.";

    return {
      title: "Restock & Procurement Action Plan (Static)",
      mode,
      content: [
        `1. IMMEDIATE — Critical & Sold-Out (${stats.critical.length})`,
        immediate,
        "",
        `2. SHORT-TERM — Needs Ordering (${stats.needsOrdering.length})`,
        shortTerm,
        "",
        `3. OPERATIONAL CHECKS — Pending Branch Requisitions (${pendingReqs.length})`,
        reqCheck,
      ].join("\n"),
      citations,
    };
  }

  // Default: Executive Briefing Doc
  const catSummary = Array.from(stats.byCategory.entries())
    .sort((a, b) => b[1].units - a[1].units)
    .map(([cat, v]) => `• ${cat}: ${v.units} units (${v.items} SKUs${v.alerts ? `, ${v.alerts} low/critical` : ""})`)
    .join("\n");

  const customNoteLine =
    customSources.length > 0
      ? `\n4. Custom Notes & Uploaded Sources (${customSources.length})\n${customSources
          .map((s) => `• ${s.title} (${s.content.length} chars)`)
          .join("\n")}`
      : "";

  return {
    title: "Executive Briefing Doc (Static)",
    mode: "briefing",
    content: [
      `Generated from ${enabled.length} active static source${enabled.length === 1 ? "" : "s"} on ${new Date().toLocaleString()}.`,
      "",
      `1. Key Snapshot`,
      `• Total Inventory Entries: ${ctx.items.length}`,
      `• Total Active Units: ${stats.totalUnits}`,
      `• Healthy Items: ${stats.healthy.length} | Needs Ordering: ${stats.needsOrdering.length} | Critical/Sold-Out: ${stats.critical.length}`,
      `• Loaded Branch Requisitions: ${ctx.branchRequests.length} (${pendingReqs.length} pending HQ review)`,
      "",
      `2. Category Breakdown`,
      catSummary || "• No inventory items loaded.",
      "",
      `3. Urgent Stock Highlights`,
      stats.critical.length > 0
        ? stats.critical
            .slice(0, 8)
            .map((i) => `• ${i.title} (${i.sku || "NO-SKU"}): ${i.stock} ${i.unit || "units"}`)
            .join("\n")
        : "• All items are currently above critical stock levels.",
      customNoteLine,
    ]
      .filter(Boolean)
      .join("\n"),
    citations,
  };
}

export function generateStaticAudioScript(
  sources: NotebookSource[],
  ctx: StaticPortalContext
): { title: string; script: string; turns: StaticAudioTurn[] } {
  const stats = getInventoryBreakdown(ctx.items);
  const pendingReqs = ctx.branchRequests.filter((r) => r.status === "Pending HQ Review");
  const topCritical = stats.critical
    .slice(0, 3)
    .map((i) => `${i.title} with ${i.stock} ${i.unit || "units"}`)
    .join(", ");

  const turns: StaticAudioTurn[] = [
    {
      speaker: "Host A",
      line: `Welcome to the GELV INC supply chain briefing. We are looking at ${ctx.items.length} tracked inventory items totaling ${stats.totalUnits} active units.`,
    },
    {
      speaker: "Host B",
      line:
        stats.critical.length > 0
          ? `The headline alert right now is ${stats.critical.length} critical or sold-out items, including ${topCritical}.`
          : `Good news on stock health today: zero items are currently in critical or sold-out condition.`,
    },
    {
      speaker: "Host A",
      line: `We also have ${stats.needsOrdering.length} additional items sitting in the needs-ordering zone, ready for proactive procurement.`,
    },
    {
      speaker: "Host B",
      line:
        pendingReqs.length > 0
          ? `On the branch side, there are ${pendingReqs.length} requisitions waiting for HQ review out of ${ctx.branchRequests.length} loaded requests.`
          : `Branch requisition queues look clear in this browser session, and duplicate SKU entries are automatically blocked on import.`,
    },
    {
      speaker: "Host A",
      line: `To dive deeper with full cloud AI synthesis, export this notebook as Markdown and open it in Google NotebookLM.`,
    },
  ];

  return {
    title: "Supply Chain Audio Overview (Browser Speech)",
    script: turns.map((t) => `${t.speaker}: ${t.line}`).join("\n\n"),
    turns,
  };
}
