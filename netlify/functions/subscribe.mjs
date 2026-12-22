/**
 * Netlify Function: email capture for Lift While You Lose (double opt-in, on Resend).
 *
 * POST /.netlify/functions/subscribe
 *   body: { email: "you@example.com", source?: "home" | "article:slug" | ... }
 *   200 { ok, status, download }   status: "pending" (confirmation email sent),
 *                                  "already_subscribed", or "saved" (kept for later)
 *
 * The incentive is the Protein Playbook. It lives in the private Blobs store, so on
 * success we mint a signed, expiring link (lib/products.mjs) and return it for the
 * browser to reveal. The same link goes out at once in the confirmation email, with a
 * second link that puts the address on the list (list-confirm.mjs). Nothing else is
 * ever sent to an address that has not clicked it. List design: lib/list.mjs.
 *
 * Buttondown was the provider until its account was disabled on 2026-12-05.
 *
 * Fallback (Ben 2026-12-05): while list mail is switched off (lib/list.mjs,
 * "lwyl-list-config"), or when Resend fails for a reason that is not about this
 * address (no key, key rejected, 429, 5xx, network error), the address is saved to
 * the private Blobs store "signup-fallback" and the visitor still gets the Playbook.
 * Each entry is keyed by a hash of the address (repeat signups overwrite, never
 * duplicate) and holds only the address, a coarse source tag and the time. There is
 * deliberately no HTTP route that lists or reads the store. Export with the
 * authenticated Netlify CLI (`netlify blobs:list signup-fallback`, then
 * `netlify blobs:get signup-fallback <key>`), then delete each imported entry
 * (`netlify blobs:delete ...`), as the privacy page promises.
 *
 * Hardening mirrors checkout.mjs: POST-only, daily per-IP and per-address rate
 * limits via Netlify Blobs, and a light email-shape check. Re-submitting is harmless:
 * a confirmed address gets no email, a pending one gets at most one a day.
 * Env: RESEND_API_KEY, MAGNET_SIGNING_SECRET. Never logs an address.
 */

import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { magnetToken, magnetDownloadUrl } from "./lib/products.mjs";
import {
  DAY_MS, STORE, TOKEN_STORE, newToken, parseRecord, isExpiredPending, removeRecord,
  sendMail, confirmationEmail, sendsEnabled,
} from "./lib/list.mjs";
import { humanOk } from "./lib/turnstile.mjs";

const SUBSCRIBE_DAILY_LIMIT = 40;
const PER_EMAIL_DAILY = 3;
// Deliberately loose: reject only obvious non-emails, let Resend be the
// real validator. Anchored, no catastrophic backtracking.
const EMAIL_RE = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const FALLBACK_STORE = "signup-fallback";

// The stored copy keeps only a coarse source, never a quiz answer or tool name.
export function coarseSource(source) {
  const s = String(source || "");
  if (s.startsWith("home")) return "home";
  if (s.startsWith("calc")) return "calc";
  if (s.startsWith("quiz")) return "quiz";
  if (s === "tools" || s === "store" || s === "app-waitlist") return s;
  if (s.startsWith("guide:")) return "guide";
  if (s.startsWith("article:") || s.startsWith("inline:")) return "article";
  return "other";
}

// Resend's 422 can mean a bad "to" address or a bad payload, and the status alone
// cannot tell which, so no refusal is blamed on the visitor: every failure keeps the
// address in signup-fallback (EMAIL_RE already turns away obvious non-addresses).
export function addressSpecific(_failure) {
  return false;
}

async function saveFallback(email, source) {
  const key = "s:" + createHash("sha256").update(email).digest("hex");
  await getStore(FALLBACK_STORE).setJSON(key, {
    email, source: coarseSource(source), saved_at: new Date().toISOString(),
  });
}

async function fallbackResponse(email, source, magnetUrl, why) {
  try {
    await saveFallback(email, source);
  } catch (err) {
    console.error("subscribe: fallback save failed", { why, err: String(err) });
    return null;
  }
  console.warn("subscribe: saved to fallback store", { why });
  return jsonResponse(200, { ok: true, status: "saved", download: magnetUrl });
}

function jsonResponse(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

async function overLimit(kind, value, limit) {
  const day = new Date().toISOString().slice(0, 10);
  const digest = createHash("sha256").update(value).digest("hex").slice(0, 16);
  const key = `rl:${kind}:${day}:${digest}`;
  const store = getStore("rate-limits");
  const raw = await store.get(key);
  const current = raw ? parseInt(raw, 10) || 0 : 0;
  if (current >= limit) return true;
  await store.set(key, String(current + 1));
  return false;
}

export default async function handler(request) {
  if (request.method !== "POST") {
    return jsonResponse(405, { error: "method_not_allowed" });
  }

  const clientIp =
    request.headers.get("x-nf-client-connection-ip") ||
    request.headers.get("x-forwarded-for") ||
    "unknown";

  if (await overLimit("subscribe", clientIp, SUBSCRIBE_DAILY_LIMIT)) {
    return jsonResponse(429, { error: "rate_limited", detail: "Too many attempts today. Try again tomorrow." });
  }

  let body;
  try {
    body = await request.json();
  } catch (_) {
    body = {};
  }
  const email = String(body?.email || "").trim().toLowerCase();
  const source = String(body?.source || "site").slice(0, 60);
  if (!EMAIL_RE.test(email) || email.length > 254) {
    return jsonResponse(400, { error: "invalid_email", detail: "Please enter a valid email address." });
  }

  if (!(await humanOk(body?.human, { action: "subscribe", ip: clientIp }))) {
    return jsonResponse(403, { error: "human_check", detail: "The spam check did not go through. Reload the page and try again." });
  }

  const secret = Netlify.env.get("MAGNET_SIGNING_SECRET");
  if (!secret) {
    return jsonResponse(500, { error: "misconfigured", detail: "Set MAGNET_SIGNING_SECRET on this site." });
  }
  const magnetUrl = magnetDownloadUrl(magnetToken(email, secret));

  if (await overLimit("subscribe-email", email, PER_EMAIL_DAILY)) {
    return jsonResponse(429, { error: "rate_limited", detail: "Too many attempts today. Try again tomorrow." });
  }

  if (!(await sendsEnabled())) {
    const saved = await fallbackResponse(email, source, magnetUrl, "sends_off");
    return saved || jsonResponse(500, { error: "server_error", detail: "Something went wrong on our side. Please try again in a moment." });
  }

  let record;
  try {
    const store = getStore(STORE);
    const tokens = getStore(TOKEN_STORE);
    const existing = parseRecord(await store.get(email));
    const now = Date.now();
    // Already on the list: hand over the guide again, send nothing.
    if (existing?.status === "confirmed") {
      return jsonResponse(200, { ok: true, status: "already_subscribed", download: magnetUrl });
    }
    // Asked less than a day ago: the first email is still the one to use.
    if (existing?.status === "pending" && !isExpiredPending(existing, now) && now - Date.parse(existing.createdAt) < DAY_MS) {
      return jsonResponse(200, { ok: true, status: "pending", download: magnetUrl });
    }
    record = {
      email, status: "pending", source: coarseSource(source), createdAt: new Date(now).toISOString(),
      confirmToken: newToken(), unsubscribeToken: newToken(), seq: {},
    };
    // Written before the send, so a second submission arriving meanwhile sees it.
    await store.set(email, JSON.stringify(record));
    await tokens.set(`c:${record.confirmToken}`, email);
    await tokens.set(`u:${record.unsubscribeToken}`, email);
    if (existing) {
      if (existing.confirmToken) await tokens.delete(`c:${existing.confirmToken}`);
      if (existing.unsubscribeToken) await tokens.delete(`u:${existing.unsubscribeToken}`);
    }
  } catch (err) {
    const saved = await fallbackResponse(email, source, magnetUrl, "list_storage_failed");
    return saved || jsonResponse(500, { error: "server_error", detail: "Something went wrong on our side. Please try again in a moment." });
  }

  const failure = await sendMail(confirmationEmail(email, record, magnetUrl));
  if (!failure) {
    return jsonResponse(200, { ok: true, status: "pending", download: magnetUrl });
  }
  // Nobody stays on the list who got no email.
  try { await removeRecord(record); } catch (_) { /* the fallback below still keeps the address */ }
  console.warn("subscribe: confirmation email failed", { failure });
  if (addressSpecific(failure)) {
    return jsonResponse(400, { error: "invalid_email", detail: "That email address does not look right. Please check it and try again." });
  }
  const saved = await fallbackResponse(email, source, magnetUrl, failure);
  return saved || jsonResponse(502, { error: "provider_error", detail: "Something went wrong on our side. Please try again in a moment." });
}
