import { BranchRequest } from "../types";

export const JADE_HQ_EMAIL = "jade.gelv8@gmail.com";
export const ADMIN_GELV_EMAIL = "admingelv@gmail.com";

export const HQ_GMAIL_RECIPIENTS = [
  JADE_HQ_EMAIL,
  ADMIN_GELV_EMAIL,
];

export const HQ_GMAIL_RECIPIENT = HQ_GMAIL_RECIPIENTS.join(", ");

export function getRequisitionTargetEmails(
  senderEmail?: string | null,
  activeAccountEmail?: string | null
): string[] {
  const normalizedSender = (senderEmail || "").trim().toLowerCase();
  const normalizedAccount = (activeAccountEmail || "").trim().toLowerCase();
  const actor =
    normalizedSender === JADE_HQ_EMAIL || normalizedSender === ADMIN_GELV_EMAIL
      ? normalizedSender
      : normalizedAccount === JADE_HQ_EMAIL || normalizedAccount === ADMIN_GELV_EMAIL
      ? normalizedAccount
      : normalizedSender || normalizedAccount;

  if (actor === JADE_HQ_EMAIL) {
    return [ADMIN_GELV_EMAIL];
  }
  if (actor === ADMIN_GELV_EMAIL) {
    return [JADE_HQ_EMAIL];
  }
  return [...HQ_GMAIL_RECIPIENTS];
}

export function getRequisitionTargetDisplay(
  senderEmail?: string | null,
  activeAccountEmail?: string | null
): string {
  return getRequisitionTargetEmails(senderEmail, activeAccountEmail).join(", ");
}

export class GmailAuthExpiredError extends Error {
  code = "GMAIL_AUTH_EXPIRED";
  constructor(message = "Gmail session expired. Please reconnect your Google account and try again.") {
    super(message);
    this.name = "GmailAuthExpiredError";
  }
}

function encodeBase64Utf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

function toBase64UrlUtf8(str: string): string {
  return encodeBase64Utf8(str)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function encodeMimeHeaderSubject(subject: string): string {
  const hasNonAscii = /[^\x20-\x7E]/.test(subject);
  if (!hasNonAscii) return subject;
  return `=?UTF-8?B?${encodeBase64Utf8(subject)}?=`;
}

function wrapBase6476(b64: string): string {
  const clean = b64.replace(/[\r\n\s]+/g, "");
  const lines: string[] = [];
  for (let i = 0; i < clean.length; i += 76) {
    lines.push(clean.slice(i, i + 76));
  }
  return lines.join("\r\n");
}

export function buildBranchRequisitionEmailContent(
  req: BranchRequest,
  targetRecipients?: string[]
): {
  subject: string;
  body: string;
} {
  const targets =
    targetRecipients && targetRecipients.length > 0
      ? targetRecipients
      : getRequisitionTargetEmails(req.requesterEmail);
  const targetsStr = targets.join(", ");

  const subject = `[Branch Requisition] ${req.id} from ${req.branchName} (${req.priority})`;
  const itemLines = (req.items || [])
    .map((it, idx) => {
      const brandPart = it.brand ? ` [${it.brand}]` : "";
      const skuPart = it.sku ? ` (SKU: ${it.sku})` : "";
      const unitPart = it.unit ? ` ${it.unit}` : " units";
      return `  ${idx + 1}. ${it.itemTitle}${brandPart}${skuPart} — ${it.category} | Qty: ${it.requestedQuantity}${unitPart} (${it.priority || "Normal"})`;
    })
    .join("\n");

  const body = [
    `Hello GELV INC HQ Administration (${targetsStr}),`,
    "",
    `Please find attached the official PDF Requisition Slip for Branch Requisition ${req.id}.`,
    "",
    `• Requisition ID: ${req.id}`,
    `• Branch: ${req.branchName} (${req.branchCode})`,
    `• Requester: ${req.requesterName} (${req.requesterRole})`,
    `• Requester Email: ${req.requesterEmail}`,
    `• Priority: ${req.priority}`,
    `• Required By Date: ${req.requiredByDate}`,
    `• Purpose / Remarks: ${req.purpose || "Branch stock replenishment"}`,
    "",
    `Requested Materials (${req.items?.length || 0} line item(s)):`,
    itemLines || "  (None listed)",
    "",
    "Thank you,",
    req.requesterName || req.branchName,
  ].join("\n");

  return { subject, body };
}

export interface SendGmailRequisitionParams {
  accessToken: string;
  to: string;
  cc?: string;
  replyTo?: string;
  subject: string;
  body: string;
  attachment?: {
    filename: string;
    mimeType: string;
    base64Data: string;
  };
}

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, " ").trim();
}

function parseEmailList(raw?: string): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[,;]+/)) {
    const cleaned = sanitizeHeaderValue(part);
    if (!cleaned || !cleaned.includes("@")) continue;
    const key = cleaned.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(cleaned);
    }
  }
  return out;
}

function normalizeBase64Payload(raw: string): string {
  let cleaned = raw.trim();
  const marker = "base64,";
  const markerIdx = cleaned.indexOf(marker);
  if (markerIdx !== -1) {
    cleaned = cleaned.slice(markerIdx + marker.length);
  }
  return cleaned.replace(/-/g, "+").replace(/_/g, "/").replace(/[\r\n\s]+/g, "");
}

export function buildGmailWebComposeUrl(params: {
  to: string;
  cc?: string;
  subject: string;
  body: string;
}): string {
  const qs = new URLSearchParams({
    view: "cm",
    fs: "1",
    to: parseEmailList(params.to).join(","),
    su: params.subject,
    body: params.body,
  });
  const ccList = parseEmailList(params.cc);
  if (ccList.length > 0) {
    qs.set("cc", ccList.join(","));
  }
  return `https://mail.google.com/mail/?${qs.toString()}`;
}

export function formatGmailConnectError(err: any): string {
  const code = String(err?.code || "");
  const message = String(err?.message || "");
  const currentHost =
    typeof window !== "undefined" && window.location.hostname
      ? window.location.hostname
      : "this domain";
  if (code === "auth/popup-blocked") {
    return "Your browser blocked the Google sign-in popup. Allow pop-ups for this site and click again, or use 'Open in Gmail Web' below.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "Google sign-in was closed before finishing. Click 'Connect & Send' again and approve Gmail send permission.";
  }
  if (code === "auth/unauthorized-domain") {
    return `Domain '${currentHost}' is not authorized in Firebase Console -> Authentication -> Settings -> Authorized domains. Add '${currentHost}' (no https:// or path), or use 'Open in Gmail Web' below.`;
  }
  if (code === "auth/account-exists-with-different-credential") {
    return "This email uses a different sign-in method. Sign in with your Google account directly or use 'Open in Gmail Web' below.";
  }
  if (message) {
    return code && !message.includes(code) ? `${message} (${code})` : message;
  }
  return `Could not connect to Google Gmail${code ? ` (${code})` : ""}. Allow pop-ups and try again, or use 'Open in Gmail Web' below.`;
}

export async function sendGmailMessageWithAttachment(
  params: SendGmailRequisitionParams
): Promise<{ messageId: string; threadId?: string }> {
  const { accessToken, to, cc, replyTo, subject, body, attachment } = params;
  if (!accessToken) {
    throw new GmailAuthExpiredError("Gmail access token is missing. Click 'Connect & Send' to authorize Gmail.");
  }

  const toList = parseEmailList(to);
  if (toList.length === 0) {
    throw new Error("Please enter at least one valid recipient Gmail address in the 'To' field.");
  }
  const toSet = new Set(toList.map((e) => e.toLowerCase()));
  const ccList = parseEmailList(cc).filter((e) => !toSet.has(e.toLowerCase()));
  const replyToList = parseEmailList(replyTo);

  const safeSubject = sanitizeHeaderValue(subject);
  const boundary = `gelv_boundary_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const headers: string[] = [
    `To: ${toList.join(", ")}`,
  ];
  if (ccList.length > 0) {
    headers.push(`Cc: ${ccList.join(", ")}`);
  }
  if (replyToList.length > 0) {
    headers.push(`Reply-To: ${replyToList[0]}`);
  }
  headers.push(`Subject: ${encodeMimeHeaderSubject(safeSubject)}`);
  headers.push("MIME-Version: 1.0");

  let mimePayload = "";
  const normalizedAttachmentData = attachment?.base64Data
    ? normalizeBase64Payload(attachment.base64Data)
    : "";

  if (attachment && normalizedAttachmentData) {
    const safeFilename = sanitizeHeaderValue(attachment.filename).replace(/["\\]/g, "_") || "requisition.pdf";
    headers.push(`Content-Type: multipart/mixed; boundary="${boundary}"`);

    mimePayload = [
      ...headers,
      "",
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      "Content-Transfer-Encoding: base64",
      "",
      wrapBase6476(encodeBase64Utf8(body)),
      "",
      `--${boundary}`,
      `Content-Type: ${attachment.mimeType || "application/pdf"}; name="${safeFilename}"`,
      `Content-Disposition: attachment; filename="${safeFilename}"`,
      "Content-Transfer-Encoding: base64",
      "",
      wrapBase6476(normalizedAttachmentData),
      "",
      `--${boundary}--`,
    ].join("\r\n");
  } else {
    headers.push('Content-Type: text/plain; charset="UTF-8"');
    headers.push("Content-Transfer-Encoding: base64");
    mimePayload = [...headers, "", wrapBase6476(encodeBase64Utf8(body))].join("\r\n");
  }

  const raw = toBase64UrlUtf8(mimePayload);

  const response = await fetch("https://gmail.googleapis.com/gmail/v1/users/me/messages/send", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${accessToken}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ raw }),
  });

  if (response.status === 401) {
    throw new GmailAuthExpiredError(
      "Gmail authorization expired. Click 'Reconnect Gmail & Send' to sign in again and send this requisition."
    );
  }

  const resultJson = await response.json().catch(() => ({}));
  if (!response.ok) {
    const apiErrMsg = String(
      resultJson?.error?.message ||
        `Gmail API request failed with status ${response.status}`
    );
    const errStatus = String(resultJson?.error?.status || "");
    const firstReason = String(resultJson?.error?.errors?.[0]?.reason || "");
    const detailsText = JSON.stringify(resultJson?.error?.details || "");
    const combined = `${apiErrMsg} ${errStatus} ${firstReason} ${detailsText}`.toLowerCase();

    if (
      response.status === 403 &&
      (combined.includes("insufficient") ||
        combined.includes("scope") ||
        combined.includes("autherror") ||
        combined.includes("unauthenticated") ||
        combined.includes("invalid_token") ||
        combined.includes("access_token_scope_insufficient"))
    ) {
      throw new GmailAuthExpiredError(
        "Gmail send permission is missing on your current Google session. Click 'Reconnect Gmail & Send' and make sure the Gmail permission checkbox is allowed."
      );
    }

    if (
      response.status === 403 &&
      (combined.includes("has not been used") ||
        combined.includes("is disabled") ||
        combined.includes("accessnotconfigured") ||
        combined.includes("service_disabled"))
    ) {
      throw new Error(
        "The Gmail API is disabled for this Google Cloud project. Enable Gmail API in Google Cloud Console, or use 'Open in Gmail Web' below to send immediately."
      );
    }

    throw new Error(apiErrMsg);
  }

  return {
    messageId: resultJson.id || "sent",
    threadId: resultJson.threadId,
  };
}
