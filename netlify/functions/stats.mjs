/**
 * Netlify Function — analytics reader/aggregator (Lift While You Lose), owner-only.
 *
 * GET /.netlify/functions/stats?token=SECRET&days=14
 *
 * Aggregates the per-event records that track.mjs wrote to the `analytics`
 * Blobs store into a JSON summary: pageviews + rough uniques per day, top paths,
 * top referrers, UTM sources, and conversion events (subscribe, checkout_click)
 * broken down by product/meta. The /stats/ dashboard page renders this.
 *
 * Since 2026-12-29 no record carries a visitor code. "uniques" is now visits: page views that arrived from outside the
 * site (entry). Older records keep the old meaning until they pass 90 days. Calculators, home sessions and page use are
 * weekly totals (lib/counts.mjs), returned as `weekly`; for the day table a week's calculator starts sit on its Monday.
 *
 * Gated by STATS_TOKEN (set it on the Netlify site). Without a matching token
 * the endpoint 401s, so the data is not public.
 *
 * Scale note: this lists+reads one blob per event, which is fine at early-stage
 * volume. If daily events reach the thousands, switch track.mjs to pre-aggregated
 * daily counters (accepting read-modify-write races) or an external sink.
 */

import { getStore } from "@netlify/blobs";
import { STORE, clean, mondayOf, report, weekOf } from "./lib/counts.mjs";

function json(status, body) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}

// Fallback label for a calc_use event that arrived without a meta tag, so an
// older cached calc.js still lands in a named bucket rather than "unknown".
function pathToTool(path) {
  const m = /\/([a-z0-9-]+)-calculator\//i.exec(path || "");
  return m ? m[1] : "unknown";
}

function bump(obj, key, n = 1) {
  if (!key) return;
  obj[key] = (obj[key] || 0) + n;
}

function topN(obj, n = 15) {
  return Object.entries(obj)
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([k, v]) => ({ key: k, count: v }));
}

export default async function handler(request) {
  const url = new URL(request.url);
  const expected = Netlify.env.get("STATS_TOKEN");
  if (!expected) {
    return json(500, { error: "misconfigured", detail: "Set STATS_TOKEN on this site." });
  }
  if (url.searchParams.get("token") !== expected) {
    return json(401, { error: "unauthorized" });
  }

  // ?weekly=1: every weekly total we still hold and nothing else, for the return-rate model.
  if (url.searchParams.get("weekly")) {
    const store = getStore(STORE), weekly = {};
    const { blobs } = await store.list({ prefix: "w/" });
    await Promise.all(blobs.map(async (x) => { weekly[x.key.slice(2)] = clean(await store.get(x.key, { type: "json" })); }));
    return json(200, { weekly });
  }

  let days = parseInt(url.searchParams.get("days") || "14", 10);
  if (!Number.isFinite(days) || days < 1) days = 14;
  if (days > 90) days = 90;

  const store = getStore("analytics");
  const now = Date.now();
  const summary = {
    rangeDays: days,
    totals: { pageviews: 0, subscribes: 0, checkoutClicks: 0, checkoutConfirms: 0, affiliateClicks: 0, calcRuns: 0, calcShares: 0, calcPrints: 0, calcEmails: 0, events: 0 },
    affiliateByProduct: {}, affiliateByPath: {},
    byPath: {},
    byReferrer: {},
    byUtm: {},
    checkoutByProduct: {}, checkoutByPath: {}, confirmByProduct: {},
    subscribeBySource: {},
    calcByTool: {},
    shareByTool: {},
    sessions: {},
    byRegion: {},
    byDay: {},          // day -> { pageviews, uniques, subscribes, checkoutClicks, checkoutConfirms, calcRuns }
  };
  const uniquesPerDay = {}; // day -> Set(vid)

  for (let i = 0; i < days; i++) {
    const day = new Date(now - i * 86400000).toISOString().slice(0, 10);
    let listing;
    try {
      listing = await store.list({ prefix: `ev/${day}/` });
    } catch (_) {
      continue;
    }
    const blobs = (listing && listing.blobs) || [];
    if (!summary.byDay[day]) summary.byDay[day] = { pageviews: 0, uniques: 0, subscribes: 0, checkoutClicks: 0, checkoutConfirms: 0, affiliateClicks: 0, calcRuns: 0 };
    if (!uniquesPerDay[day]) uniquesPerDay[day] = new Set();

    for (const b of blobs) {
      let rec;
      try {
        rec = await store.get(b.key, { type: "json" });
      } catch (_) {
        continue;
      }
      if (!rec) continue;
      summary.totals.events++;
      if (rec.vid) uniquesPerDay[day].add(rec.vid);

      if (rec.type === "pageview") {
        summary.totals.pageviews++;
        summary.byDay[day].pageviews++;
        if (rec.entry) summary.byDay[day].uniques++;
        bump(summary.byRegion, rec.region);
        bump(summary.byPath, rec.path);
        if (rec.refHost) bump(summary.byReferrer, rec.refHost);
        if (rec.utm) bump(summary.byUtm, rec.utm);
      } else if (rec.type === "subscribe") {
        summary.totals.subscribes++;
        summary.byDay[day].subscribes++;
        bump(summary.subscribeBySource, rec.meta || rec.path);
      } else if (rec.type === "checkout_click") {
        summary.totals.checkoutClicks++;
        summary.byDay[day].checkoutClicks++;
        bump(summary.checkoutByProduct, rec.meta || "unknown");
        // See the purplelink copy of this file: the dashboard's checkout-rate
        // denominator is a hand-maintained list of pages with a buy button, and
        // recording the path is what makes that list auditable.
        bump(summary.checkoutByPath, rec.path || "unknown");
      } else if (rec.type === "checkout_confirm") {
        // The second click: terms accepted and on the way to Stripe. checkout.js
        // has sent this since the two-step assent (2026-09-10), but it was never
        // counted, so the dashboard could not tell browsing from buying intent.
        summary.totals.checkoutConfirms++;
        summary.byDay[day].checkoutConfirms++;
        bump(summary.confirmByProduct, rec.meta || "unknown");
      } else if (rec.type === "affiliate_click") {
        // A product card clicked through to Amazon (affiliate.js). meta is
        // "<kind>:<product>", so the dashboard can show which cards earn their place.
        summary.totals.affiliateClicks++;
        summary.byDay[day].affiliateClicks++;
        bump(summary.affiliateByProduct, rec.meta || "unknown");
        bump(summary.affiliateByPath, rec.path || "unknown");
      } else if (rec.type === "calc_use") {
        // A calculator was actually run, as opposed to its page being viewed.
        summary.totals.calcRuns++;
        summary.byDay[day].calcRuns++;
        bump(summary.calcByTool, rec.meta || pathToTool(rec.path));
      } else if (rec.type === "session_start" || rec.type === "session_finish" || rec.type === "session_rest" || rec.type === "count_saved") {
        // /start/ (start/start.js). meta says full or short, and for a finish whether
        // it was a first session or a return within 14 days. No reps, no health data.
        summary.totals.sessionEvents = (summary.totals.sessionEvents || 0) + 1;
        bump(summary.sessions, rec.type + ":" + (rec.meta || ""));
      } else if (rec.type === "calc_share") {
        // "Copy link to these results" (calc-ui.js): a result worth sending to someone.
        summary.totals.calcShares++;
        bump(summary.shareByTool, rec.meta || pathToTool(rec.path));
      } else if (rec.type === "calc_print") {
        // "Print for your appointment": numbers someone took to a clinician.
        summary.totals.calcPrints++;
      } else if (rec.type === "calc_email") {
        // "Email to myself" (calc-ui.js): results kept for later.
        summary.totals.calcEmails++;
      }
    }
    summary.byDay[day].uniques += uniquesPerDay[day].size;
  }

  // Weekly totals, newest first: every week that overlaps the range, and never fewer than the last nine, which the
  // return rate needs.
  const weekly = {}, first = new Date(now - (days - 1) * 86400000).toISOString().slice(0, 10);
  try {
    const store = getStore(STORE);
    for (let i = 0; i < Math.max(9, Math.ceil(days / 7) + 1); i++) {
      const week = weekOf(new Date(now), i), rec = clean(await store.get(`w/${week}`, { type: "json" })), monday = mondayOf(week);
      if (Object.keys(rec).length) weekly[week] = rec;
      if (monday < first) continue;
      for (const [k, v] of Object.entries(rec)) {
        const m = /^calc\.(start\.|share$|print$|email$)(.*)$/.exec(k);
        if (!m) continue;
        if (m[1] === "share") summary.totals.calcShares += v;
        else if (m[1] === "print") summary.totals.calcPrints += v;
        else if (m[1] === "email") summary.totals.calcEmails += v;
        else {
          summary.totals.calcRuns += v; bump(summary.calcByTool, m[2], v);
          (summary.byDay[monday] ||= { pageviews: 0, uniques: 0, subscribes: 0, checkoutClicks: 0, checkoutConfirms: 0, affiliateClicks: 0, calcRuns: 0 }).calcRuns += v;
        }
      }
    }
  } catch (_) { /* the page views above still count */ }

  return json(200, {
    weekly,
    weeklyReport: report(weekly),
    byRegion: topN(summary.byRegion),
    generatedAt: new Date().toISOString(),
    totals: summary.totals,
    // Full path list, not the default top-N. The dashboard derives its
    // checkout rate by summing views of pages that carry a buy button,
    // and truncation silently zeroed any product page outside the top
    // slice -- which is precisely the low-traffic product pages the
    // metric exists to measure. Both sites are well under 200 pages.
    topPaths: topN(summary.byPath, 200),
    topReferrers: topN(summary.byReferrer),
    topUtm: topN(summary.byUtm),
    checkoutByProduct: topN(summary.checkoutByProduct),
    checkoutByPath: topN(summary.checkoutByPath),
    confirmByProduct: topN(summary.confirmByProduct),
    affiliateByProduct: topN(summary.affiliateByProduct),
    affiliateByPath: topN(summary.affiliateByPath),
    subscribeBySource: topN(summary.subscribeBySource),
    calcByTool: topN(summary.calcByTool),
    shareByTool: topN(summary.shareByTool),
    sessions: topN(summary.sessions, 50),
    byDay: Object.fromEntries(Object.entries(summary.byDay).sort()),
  });
}
