/**
 * Netlify Function — email capture -> Buttondown (Lift While You Lose).
 *
 * POST /.netlify/functions/subscribe
 *   body: { email: "you@example.com", source?: "home" | "article:slug" | ... }
 *
 * Subscribes the address to the Buttondown list so we own the audience instead
 * of renting it from social. The incentive is the Protein Playbook — a real
 * $5 guide, not a one-pager (the one-pager got zero signups in two months).
 * It lives in the private Blobs store, so on success we mint a signed,
 * expiring link (lib/products.mjs) and return it for the browser to reveal.
 * The same link is stored as subscriber metadata `magnet_url`, so the
 * Buttondown welcome email can carry it too ({{ subscriber.metadata.magnet_url }}).
 *
 * Required env var (per-site):
 *   BUTTONDOWN_API_KEY   From buttondown.email -> Settings -> API. Server-side
 *                        only; never shipped to the browser.
 *
 * Fallback (Ben 2026-12-05, while the Buttondown account is disabled): when the
 * provider fails for a reason that is not about this address (account or
 * newsletter disabled, key rejected, 5xx, network error), the address is saved to
 * the private Blobs store "signup-fallback" and the visitor still gets the
 * Playbook. Each entry is keyed by a hash of the address (repeat signups overwrite,
 * never duplicate) and holds only the address, a coarse source tag and the time.
 * There is deliberately no HTTP route that lists or reads the store. Export with
 * the authenticated Netlify CLI (`netlify blobs:list signup-fallback`, then
 * `netlify blobs:get signup-fallback <key>`), import into Buttondown or the new
 * provider, then delete each imported entry (`netlify blobs:delete ...`), as the
 * privacy page promises.
 *
 * Hardening mirrors checkout.mjs: POST-only, a daily per-IP rate limit via
 * Netlify Blobs, and a light email-shape check. An address that is already
 * subscribed is treated as success (idempotent), so re-submitting is harmless.
 */

import { createHash } from "node:crypto";
import { getStore } from "@netlify/blobs";
import { magnetToken, magnetDownloadUrl } from "./lib/products.mjs";

const BUTTONDOWN_API = "https://api.buttondown.email/v1/subscribers";
const SUBSCRIBE_DAILY_LIMIT = 40;
// Deliberately loose: reject only obvious non-emails, let Buttondown be the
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

// True when the provider's refusal is about this address (blocked, invalid),
// so saving it for later would not help. Everything else falls back.
export function addressSpecific(status, code) {
  return status === 400 && /blocked|denied|spam|invalid|malformed|format/i.test(code)
    && !/disabled|not_accepting/i.test(code);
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

async function rateLimited(clientIp) {
  const day = new Date().toISOString().slice(0, 10);
  const digest = createHash("sha256").update(clientIp).digest("hex").slice(0, 16);
  const key = `rl:subscribe:${day}:${digest}`;
  const store = getStore("rate-limits");
  const raw = await store.get(key);
  const current = raw ? parseInt(raw, 10) || 0 : 0;
  if (current >= SUBSCRIBE_DAILY_LIMIT) return true;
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

  if (await rateLimited(clientIp)) {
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

  const secret = Netlify.env.get("MAGNET_SIGNING_SECRET");
  if (!secret) {
    return jsonResponse(500, { error: "misconfigured", detail: "Set MAGNET_SIGNING_SECRET on this site." });
  }
  const magnetUrl = magnetDownloadUrl(magnetToken(email, secret));

  const apiKey = Netlify.env.get("BUTTONDOWN_API_KEY");
  if (!apiKey) {
    const saved = await fallbackResponse(email, source, magnetUrl, "no_api_key");
    return saved || jsonResponse(500, { error: "misconfigured", detail: "Set BUTTONDOWN_API_KEY on this site." });
  }

  let resp, data;
  try {
    resp = await fetch(BUTTONDOWN_API, {
      method: "POST",
      headers: {
        Authorization: `Token ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email_address: email,
        tags: ["protein-playbook", source],
        referrer_url: "https://liftwhileyoulose.com/",
        metadata: { magnet_url: magnetUrl },
      }),
    });
    data = await resp.json().catch(() => ({}));
  } catch (err) {
    const saved = await fallbackResponse(email, source, magnetUrl, "provider_unreachable");
    return saved || jsonResponse(502, { error: "provider_unreachable", detail: "Something went wrong on our side. Please try again in a moment." });
  }

  // 200/201 = created. Buttondown returns 400 with an "already subscribed"
  // style code when the address exists; that is a success from the visitor's
  // point of view, so we don't surface it as an error.
  if (resp.ok) {
    return jsonResponse(200, { ok: true, status: "subscribed", download: magnetUrl });
  }
  const code = (data && (data.code || data.detail || "")) + "";
  if (resp.status === 400 && /exist|already|subscribed|duplicate/i.test(JSON.stringify(data))) {
    // Already on the list: still hand over the guide — they asked for it.
    return jsonResponse(200, { ok: true, status: "already_subscribed", download: magnetUrl });
  }

  // Never surface the provider's raw code to a visitor. subscribe.js renders
  // `detail` verbatim, so passing `code` through put strings like
  // "subscriber_blocked" in front of real people, which reads as broken and
  // gives them nothing to act on. Map what we know, stay vague otherwise, and
  // keep the raw code server-side for debugging.
  console.warn("subscribe: provider rejected", { status: resp.status, code });

  if (!addressSpecific(resp.status, code)) {
    const saved = await fallbackResponse(email, source, magnetUrl, `provider_${resp.status}`);
    if (saved) return saved;
  }

  let detail = "Something went wrong on our side. Please try again in a moment.";
  if (/blocked|denied|spam/i.test(code)) {
    detail = "We could not accept that address. If it is a work or forwarding address, try a personal one.";
  } else if (/invalid|malformed|format/i.test(code)) {
    detail = "That email address does not look right. Please check it and try again.";
  } else if (/limit|throttl|rate/i.test(code)) {
    detail = "Too many attempts just now. Please try again in a few minutes.";
  }
  return jsonResponse(502, { error: "provider_error", detail });
}
