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

export async function sendGmailMessageWithAttachment(
  params: SendGmailRequisitionParams
): Promise<{ messageId: string; threadId?: string }> {
  const { accessToken, to, cc, replyTo, subject, body, attachment } = params;
  if (!accessToken) {
    throw new GmailAuthExpiredError("Gmail access token is missing.");
  }

  const boundary = `gelv_boundary_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
  const headers: string[] = [
    `To: ${to.trim()}`,
  ];
  if (cc && cc.trim()) {
    headers.push(`Cc: ${cc.trim()}`);
  }
  if (replyTo && replyTo.trim()) {
    headers.push(`Reply-To: ${replyTo.trim()}`);
  }
  headers.push(`Subject: ${encodeMimeHeaderSubject(subject)}`);
  headers.push("MIME-Version: 1.0");

  let mimePayload = "";

  if (attachment && attachment.base64Data) {
    const safeFilename = attachment.filename.replace(/["\r\n]/g, "_");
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
      wrapBase6476(attachment.base64Data),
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
    throw new GmailAuthExpiredError("Gmail authorization expired (401). Please reconnect Gmail and try again.");
  }

  const resultJson = await response.json().catch(() => ({}));
  if (!response.ok) {
    const apiErrMsg =
      resultJson?.error?.message ||
      `Gmail API request failed with status ${response.status}`;
    throw new Error(apiErrMsg);
  }

  return {
    messageId: resultJson.id || "sent",
    threadId: resultJson.threadId,
  };
}
