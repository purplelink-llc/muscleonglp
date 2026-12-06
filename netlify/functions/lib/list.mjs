/**
 * The Lift While You Lose email list (double opt-in), on Resend's send API.
 * Replaces Buttondown (account disabled 2026-12-05). Same design as the RubbleFront
 * list in the purplelink repo (netlify/lib/rubblefront-list.mjs): the list lives in
 * Netlify Blobs, every email goes through POST /emails with the site's existing
 * RESEND_API_KEY (send-only is enough), and links carry random tokens, never an address.
 *
 * Blobs:
 *   "lwyl-list"            key: lowercase email
 *                          value: { email, status: "pending"|"confirmed", source, createdAt,
 *                                   confirmedAt?, confirmToken, unsubscribeToken,
 *                                   seq: { "3": iso|"skipped", "7": ..., "12": ... } }
 *   "lwyl-list-tokens"     key: "c:<token>" | "u:<token>", value: email
 *   "lwyl-list-suppressed" key: sha256(email), value: ISO time (written on unsubscribe)
 *   "lwyl-broadcast-queue" key: broadcast id, value: { id, subject, html, text, sendAfter, done? }
 *   "lwyl-broadcast-sent"  key: "<id>:<sha256(email)>", value: ISO time
 *   "lwyl-list-config"     key: "sends", value: "on" to allow list mail. Anything else
 *                          (or missing) keeps every list send off. Read at run time, so it
 *                          is switched with `netlify blobs:set lwyl-list-config sends on`
 *                          and needs no deploy.
 *
 * Quota note: these sends share Resend's free 100-a-day quota with buyer delivery in
 * stripe-webhook.mjs. Callers cap their own volume and stop on a 429.
 *
 * Every top-level file in netlify/functions is an endpoint, so this lives in lib/.
 * Never logs an address.
 */
import { createHash, randomBytes } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { siteOrigin } from "./products.mjs";

export const RESEND_API_URL = "https://api.resend.com/emails";
const RESEND_TIMEOUT_MS = 8000;
// The verified Resend domain is purplelink.llc (see stripe-webhook.mjs).
export const FROM_ADDRESS = "Lift While You Lose <guides@purplelink.llc>";
export const REPLY_TO = "ben@purplelink.llc";
// CAN-SPAM postal line: Purplelink's registered office, the same line the RubbleFront list uses.
export const POSTAL_ADDRESS = "Purplelink LLC, 8735 Dunwoody Place STE N, Atlanta, GA 30350, USA";
export const TOKEN_PATTERN = /^[a-f0-9]{48}$/;
export const DAY_MS = 24 * 60 * 60 * 1000;
export const PENDING_EXPIRY_DAYS = 14;
export const STORE = "lwyl-list";
export const TOKEN_STORE = "lwyl-list-tokens";
export const SUPPRESS_STORE = "lwyl-list-suppressed";
export const CONFIG_STORE = "lwyl-list-config";
// Broadcasts waiting to go out (list-broadcast.mjs queues, subscriber-sequence.mjs sends),
// and "<broadcastId>:<sha256(email)>" markers for who already got one.
export const QUEUE_STORE = "lwyl-broadcast-queue";
export const SENT_STORE = "lwyl-broadcast-sent";

export const newToken = () => randomBytes(24).toString("hex");
export const hashEmail = (email) => createHash("sha256").update(email).digest("hex");
export const confirmUrlFor = (t) => `${siteOrigin()}/.netlify/functions/list-confirm?t=${t}`;
// The link a person clicks is a page with one button; a GET on the function changes
// nothing, so a mail scanner that follows links cannot unsubscribe anyone. The
// List-Unsubscribe header keeps the function URL for RFC 8058 one-click POSTs.
export const unsubscribePageFor = (t) => `${siteOrigin()}/unsubscribe/?u=${t}`;
export const unsubscribeUrlFor = (t) => `${siteOrigin()}/.netlify/functions/list-unsubscribe?u=${t}`;

export function parseRecord(raw) {
  try { return raw ? JSON.parse(raw) : null; } catch (_) { return null; }
}

export function isExpiredPending(record, now = Date.now()) {
  return record?.status === "pending" && now - Date.parse(record.createdAt) > PENDING_EXPIRY_DAYS * DAY_MS;
}

/** True only when the owner has switched list mail on (see CONFIG_STORE above). */
export async function sendsEnabled() {
  try {
    return (await getStore(CONFIG_STORE).get("sends")) === "on";
  } catch (_) {
    return false;
  }
}

export async function removeRecord(record) {
  if (!record) return;
  const tokens = getStore(TOKEN_STORE);
  await getStore(STORE).delete(record.email);
  if (record.confirmToken) await tokens.delete(`c:${record.confirmToken}`);
  if (record.unsubscribeToken) await tokens.delete(`u:${record.unsubscribeToken}`);
}

export async function isSuppressed(email) {
  return (await getStore(SUPPRESS_STORE).get(hashEmail(email))) !== null;
}

/** Returns null on success, else a short code ("resend_429", "resend_unreachable", ...). */
export async function sendMail(mail, idempotencyKey) {
  const apiKey = Netlify.env.get("RESEND_API_KEY");
  if (!apiKey) return "no_api_key";
  const headers = { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` };
  if (idempotencyKey) headers["Idempotency-Key"] = idempotencyKey;
  try {
    const resp = await fetch(RESEND_API_URL, {
      method: "POST",
      signal: AbortSignal.timeout(RESEND_TIMEOUT_MS),
      headers,
      body: JSON.stringify(mail),
    });
    return resp.ok ? null : `resend_${resp.status}`;
  } catch (_) {
    return "resend_unreachable";
  }
}

export const unsubscribeHeaders = (url) => ({
  "List-Unsubscribe": `<${url}>, <mailto:${REPLY_TO}?subject=unsubscribe>`,
  "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
});

export const escapeHtml = (s) =>
  String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const WRAP_OPEN = '<div style="font-family:-apple-system,BlinkMacSystemFont,\'Segoe UI\',sans-serif;max-width:520px;margin:0 auto;color:#1b2420;line-height:1.55">';
const LINK_STYLE = "color:#2f6f5e;font-weight:600";
const FOOT_STYLE = "color:#5b6b64;font-size:13px";

/** Wrap a message body (HTML paragraphs + plain text) with the unsubscribe link,
 *  both List-Unsubscribe headers and the postal line. Every list email goes through this. */
export function listMail({ to, subject, html, text, unsubscribeToken, why }) {
  const page = unsubscribePageFor(unsubscribeToken);
  const reason = why || "You are getting this because you joined the Lift While You Lose list.";
  return {
    from: FROM_ADDRESS,
    reply_to: REPLY_TO,
    to: [to],
    subject,
    html:
      `${WRAP_OPEN}${html}` +
      `<hr style="border:none;border-top:1px solid #dfe5e2;margin:28px 0 14px">` +
      `<p style="${FOOT_STYLE}">${escapeHtml(reason)} <a href="${page}" style="color:#5b6b64">Unsubscribe</a></p>` +
      `<p style="${FOOT_STYLE}">${escapeHtml(POSTAL_ADDRESS)}</p></div>`,
    text: `${text}\n\n--\n${reason}\nUnsubscribe: ${page}\n${POSTAL_ADDRESS}`,
    headers: unsubscribeHeaders(unsubscribeUrlFor(unsubscribeToken)),
  };
}

/** The one email a signup gets at once: the Playbook link they asked for, and the
 *  link that puts them on the list. Without that click they get nothing else. */
export function confirmationEmail(to, record, magnetUrl) {
  const confirm = confirmUrlFor(record.confirmToken);
  const p = (s) => `<p>${s}</p>`;
  return listMail({
    to,
    subject: "Your Protein Playbook, and one click for the weekly digest",
    unsubscribeToken: record.unsubscribeToken,
    why: "You are getting this because this address was entered on liftwhileyoulose.com.",
    html:
      p("Here is the Protein Playbook you asked for. The link works for 14 days, so save the PDF somewhere you will find it again.") +
      p(`<a href="${escapeHtml(magnetUrl)}" style="${LINK_STYLE}">Download the Protein Playbook</a>`) +
      p("If you also want the weekly research digest (new studies on keeping muscle on a GLP-1, in a few lines each) and three short follow-up emails over the next two weeks, confirm here:") +
      p(`<a href="${confirm}" style="${LINK_STYLE}">Yes, send me the digest</a>`) +
      p("If you do not click it, this is the only email you will get from us. If you did not ask for this, ignore it.") +
      p("Lift While You Lose"),
    text:
      `Here is the Protein Playbook you asked for. The link works for 14 days, so save the PDF somewhere you will find it again.\n\n${magnetUrl}\n\n` +
      `If you also want the weekly research digest (new studies on keeping muscle on a GLP-1, in a few lines each) and three short follow-up emails over the next two weeks, confirm here:\n\n${confirm}\n\n` +
      `If you do not click it, this is the only email you will get from us. If you did not ask for this, ignore it.\n\nLift While You Lose`,
  });
}

/** Every confirmed, not-suppressed record. Pages through the store. */
export async function confirmedRecords() {
  const store = getStore(STORE);
  const out = [];
  let unreadable = 0;
  let cursor;
  do {
    const page = await store.list({ cursor });
    for (const { key } of page.blobs ?? []) {
      const raw = await store.get(key);
      const rec = parseRecord(raw);
      if (raw !== null && raw !== undefined && !rec) unreadable++;
      if (rec && rec.status === "confirmed" && rec.email && rec.unsubscribeToken && !(await isSuppressed(rec.email))) out.push(rec);
    }
    cursor = page.cursor;
  } while (cursor);
  if (unreadable) console.error(`lwyl-list: ${unreadable} record(s) could not be parsed and were left out`);
  out.sort((a, b) => (a.email < b.email ? -1 : 1));
  return out;
}
