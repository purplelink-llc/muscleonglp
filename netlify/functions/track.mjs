/**
 * Netlify Function: first-party counting for Lift While You Lose, with no visitor identifier of any kind.
 *
 * POST /.netlify/functions/track   { t: type, p: path, r: referring host, u: utm_source, m: detail, e: 1 on arrival }
 *
 * Three kinds of request:
 *   1. Weekly totals (lib/counts.mjs): calculators, home sessions and survey sends. Only a number goes up. No record of
 *      the event is kept, and nothing about a result, a set, a repetition or an answer is ever sent.
 *   2. Page use ("use"): reading depth and kinds of click, added to weekly totals per group of pages.
 *   3. Page views, sign-ups, downloads and buy clicks: one record with the page, the referring host, our own campaign tag,
 *      a region (US, Europe or other) and the day. No IP address or anything made from one, no cookie, no user agent and
 *      no time of day. Kept 90 days (prune.mjs).
 *
 * Until 2026-12-29 each record also had a hash of the IP address and the date. The code for it was public, so an address
 * could have been found by trying them all. It is gone; do not add it back. A visit is now a page view whose visitor
 * came from outside this site (e).
 *
 * Do Not Track, Global Privacy Control and the "Do not count my visits" button are honoured in the browser, and the two
 * signals again here. Always answers 204, so counting never breaks a page. STATS_TOKEN gates reading (stats.mjs).
 */

import { getStore } from "@netlify/blobs";
import { randomUUID } from "node:crypto";
import { STORE, COUNTED, PLAIN_PAGES, addTo, campaign, namesFor, refHost, region, sitePath, useNames, weekOf } from "./lib/counts.mjs";

const BOT_RE = /bot|spider|crawl|slurp|bingpreview|headless|lighthouse|preview|facebookexternalhit|embedly/i;
const RECORDED = new Set(["pageview", "subscribe", "checkout_click", "checkout_confirm", "free_download", "affiliate_click"]);
const MAX_BYTES = 2048;
const done = () => new Response(null, { status: 204 });

export default async function handler(request, context) {
  if (request.method !== "POST") return new Response("", { status: 405 });
  if (request.headers.get("dnt") === "1" || request.headers.get("sec-gpc") === "1") return done();
  if (BOT_RE.test(request.headers.get("user-agent") || "")) return done();

  // Browsers say where a request came from. Another site's page cannot add to our counts.
  const site = request.headers.get("sec-fetch-site"), origin = request.headers.get("origin");
  if (site && site !== "same-origin") return done();
  try { if (origin && new URL(origin).host !== new URL(request.url).host) return done(); } catch (_) { return done(); }

  let b;
  try {
    const text = await request.text();
    if (text.length > MAX_BYTES) return done();
    b = JSON.parse(text);
  } catch (_) { return done(); }
  if (!b || typeof b !== "object") return done();

  const type = String(b.t || ""), now = new Date();
  try {
    if (COUNTED.has(type)) {
      const weekly = getStore({ name: STORE, consistency: "strong" }), byWeek = {};
      for (const [name, ago] of namesFor(type, b.m)) (byWeek[weekOf(now, ago)] ||= {})[name] = 1;
      for (const [week, add] of Object.entries(byWeek)) await addTo(weekly, week, add);
    } else if (type === "use") {
      await addTo(getStore({ name: STORE, consistency: "strong" }), weekOf(now), useNames(sitePath(b.p), b.v));
    } else if (RECORDED.has(type)) {
      const path = sitePath(b.p);
      if (!path) return done();
      const meta = type !== "pageview" && /^[a-z0-9:_-]{1,80}$/i.test(b.m || "") ? b.m : "";
      const rec = { type, path, refHost: refHost(b.r), utm: campaign(b.u), meta, region: region(context?.geo?.country?.code), entry: b.e === 1 ? 1 : 0 };
      if (PLAIN_PAGES.has(path)) rec.refHost = rec.utm = rec.region = "";
      await getStore("analytics").setJSON(`ev/${now.toISOString().slice(0, 10)}/${randomUUID()}`, rec);
    }
  } catch (_) { /* never let counting reach the visitor */ }
  return done();
}
