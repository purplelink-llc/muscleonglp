/**
 * Netlify Function — gated PDF download.
 *
 * GET /.netlify/functions/download?session_id=cs_live_…
 *
 * GET /.netlify/functions/download?free=creatine-glp1 streams a file marked `free`
 * in lib/products.mjs to anyone. Everything below is about the paid ones.
 *
 * This is the ONLY way to obtain a purchased PDF. The files are not part of
 * the deployed site at all: they live in the `guide-files` Netlify Blobs
 * store, so no public URL for them exists. Before streaming one we require
 * that the Stripe Checkout Session:
 *
 *   1. exists on our account,
 *   2. is actually paid, and
 *   3. has a Terms-of-Service acceptance record, written by checkout.mjs
 *      before the buyer was ever shown a payment page.
 *
 * (3) is the point of the exercise. Because the PDFs are unreachable any other
 * way, nobody downloads one without having agreed to the medical disclaimer
 * and limitation of liability first.
 *
 * A session id is a bearer token for the file the buyer paid for. It is not a
 * secret in the credential sense (Stripe puts it in the success_url), but we
 * still send no-store so it is not retained by shared caches.
 */

import { getStore } from "@netlify/blobs";
import { PRODUCTS, TOS_STORE, FILE_STORE, tosKey, MAGNET_PRODUCT, verifyMagnetToken } from "./lib/products.mjs";
import { lookupKeys } from "./lib/stripe-keys.mjs";

const STRIPE_API = "https://api.stripe.com/v1";

function fail(status, code, detail) {
  return new Response(JSON.stringify({ error: code, detail }), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "private, no-store" },
  });
}

export default async function handler(request) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return fail(405, "method_not_allowed");
  }

  const params = new URL(request.url).searchParams;

  // Email lead magnet: a signed, expiring token instead of a paid session.
  // Nothing was bought, so there is no Stripe or terms record to check — the
  // token IS the authorisation. Same private store, same headers.
  const magnet = params.get("magnet");
  if (magnet !== null) {
    const secret = Netlify.env.get("MAGNET_SIGNING_SECRET");
    if (!secret) return fail(500, "misconfigured", "MAGNET_SIGNING_SECRET not set.");
    if (!verifyMagnetToken(magnet, secret)) {
      return fail(403, "magnet_invalid",
        "That download link is invalid or has expired. Enter your email again on liftwhileyoulose.com for a fresh one.");
    }
    const entry = PRODUCTS[MAGNET_PRODUCT];
    let mbytes;
    try {
      const blob = await getStore(FILE_STORE).get(entry.file, { type: "arrayBuffer" });
      if (!blob) throw new Error(`missing blob ${entry.file}`);
      mbytes = new Uint8Array(blob);
    } catch (_) {
      return fail(500, "file_unavailable", "The file is temporarily unavailable. Contact ben@purplelink.llc.");
    }
    return new Response(mbytes, {
      status: 200,
      headers: {
        "Content-Type": entry.type || "application/pdf",
        "Content-Disposition": `attachment; filename="${entry.file}"`,
        "Content-Length": String(mbytes.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  // Free guides: nothing to check except that the file is marked free.
  const freeKey = params.get("free");
  if (freeKey !== null) {
    const entry = Object.hasOwn(PRODUCTS, freeKey) ? PRODUCTS[freeKey] : null;
    if (!entry || !entry.free) return fail(404, "not_free", "No free guide has that name. See liftwhileyoulose.com/guides/.");
    let fbytes;
    try {
      const blob = await getStore(FILE_STORE).get(entry.file, { type: "arrayBuffer" });
      if (!blob) throw new Error(`missing blob ${entry.file}`);
      fbytes = new Uint8Array(blob);
    } catch (_) {
      return fail(500, "file_unavailable", "The file is temporarily unavailable. Contact ben@purplelink.llc.");
    }
    return new Response(fbytes, {
      status: 200,
      headers: {
        "Content-Type": entry.type || "application/pdf",
        "Content-Disposition": `attachment; filename="${entry.file}"`,
        "Content-Length": String(fbytes.length),
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
        "X-Robots-Tag": "noindex",
      },
    });
  }

  const sessionId = params.get("session_id") || "";
  // Guard the path we interpolate into the Stripe URL.
  if (!/^cs_[A-Za-z0-9_]{10,200}$/.test(sessionId)) {
    return fail(400, "bad_session_id", "Missing or malformed session_id.");
  }

  // Try the new account first, then the old one: orders before the 2026-11 move only exist on the old account,
  // and a session id unknown to an account is a 404 there.
  const keys = lookupKeys();
  if (!keys.length) return fail(500, "misconfigured", "STRIPE_SECRET_KEY not set.");

  let session = null;
  let unreachable = null;
  for (const secretKey of keys) {
    try {
      const resp = await fetch(`${STRIPE_API}/checkout/sessions/${sessionId}`, {
        headers: { Authorization: `Bearer ${secretKey}` },
      });
      if (resp.ok) {
        session = await resp.json();
        break;
      }
      // 404 (or another account's 4xx): try the next key. A 5xx is Stripe trouble, not "no such order".
      if (resp.status >= 500) unreachable = `stripe_http_${resp.status}`;
    } catch (err) {
      unreachable = String(err);
    }
  }
  if (!session) {
    if (unreachable) return fail(502, "stripe_unreachable", unreachable);
    return fail(403, "session_not_found", "That download link is not valid for this store.");
  }

  let acceptance = null;
  try {
    acceptance = await getStore(TOS_STORE).get(tosKey(sessionId), { type: "json" });
  } catch (_) {
    return fail(503, "terms_lookup_failed", "Please try again in a moment.");
  }
  if (!acceptance) {
    return fail(403, "terms_not_accepted",
      "This order has no recorded acceptance of the Terms of Service. Contact ben@purplelink.llc and we will help.");
  }

  if (session.payment_status !== "paid") {
    return fail(403, "not_paid", "This order has not been paid.");
  }

  const key = session.metadata?.product;
  const product = key ? PRODUCTS[key] : null;
  if (!product) {
    return fail(404, "unknown_product", "We could not identify which guide this order is for. Contact ben@purplelink.llc.");
  }

  // ?bonus=1 asks for the order's free gift instead of the main file. It is
  // still gated by the same paid + terms-accepted checks above — a bonus
  // isn't reachable without having actually bought something.
  const wantsBonus = params.get("bonus") === "1";
  let file = product;
  if (wantsBonus) {
    const bonus = product.bonus ? PRODUCTS[product.bonus] : null;
    if (!bonus) {
      return fail(404, "no_bonus", "This order does not include a bonus download.");
    }
    file = bonus;
  }

  let bytes;
  try {
    const blob = await getStore(FILE_STORE).get(file.file, { type: "arrayBuffer" });
    if (!blob) throw new Error(`missing blob ${file.file}`);
    bytes = new Uint8Array(blob);
  } catch (err) {
    return fail(500, "file_unavailable", "The file is temporarily unavailable. Contact ben@purplelink.llc.");
  }

  return new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": file.type || "application/pdf",
      "Content-Disposition": `attachment; filename="${file.file}"`,
      "Content-Length": String(bytes.length),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
