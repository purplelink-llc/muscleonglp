// Run: node --experimental-test-module-mocks --test tests/*.test.mjs
import { test, mock } from "node:test";
import assert from "node:assert/strict";

const stores = {};
const store = (o) => {
  const name = typeof o === "string" ? o : o.name, m = (stores[name] ||= new Map());
  return {
    get: async (k, opt) => (m.has(k) ? (opt?.type === "json" ? JSON.parse(m.get(k)) : m.get(k)) : null),
    set: async (k, v) => void m.set(k, v), setJSON: async (k, v) => void m.set(k, JSON.stringify(v)),
    delete: async (k) => void m.delete(k),
    list: async ({ prefix = "" } = {}) => ({ blobs: [...m.keys()].filter((k) => k.startsWith(prefix)).map((key) => ({ key })) }),
  };
};
mock.module("@netlify/blobs", { namedExports: { getStore: store } });
const env = { STATS_TOKEN: "t", MAGNET_SIGNING_SECRET: "s" };
globalThis.Netlify = { env: { get: (k) => env[k] } };
const C = await import("../netlify/functions/lib/counts.mjs");
const { default: track } = await import("../netlify/functions/track.mjs");
const { default: stats } = await import("../netlify/functions/stats.mjs");
const { default: prune, expired } = await import("../netlify/functions/prune.mjs");
const { default: survey } = await import("../netlify/functions/survey.mjs");

const IP = "203.0.113.9", UA = "Mozilla/5.0 (Macintosh) Safari/605";
const send = (body, headers = {}, cc = "DE") => track(new Request("https://x/.netlify/functions/track", {
  method: "POST", headers: { "user-agent": UA, "x-nf-client-connection-ip": IP, ...headers }, body: typeof body === "string" ? body : JSON.stringify(body),
}), { geo: { country: { code: cc } } });
const reset = () => Object.values(stores).forEach((m) => m.clear());
const week = () => JSON.parse(stores.weekly?.get(`w/${C.weekOf(new Date())}`) || "{}");
const records = () => [...(stores.analytics || new Map()).values()].map((x) => JSON.parse(x));

test("ISO weeks: year ends, Sundays and going back", () => {
  assert.equal(C.weekOf(new Date("2026-12-28T00:00:00Z")), "2026-W53");
  assert.equal(C.weekOf(new Date("2027-01-03T23:59:00Z")), "2026-W53");
  assert.equal(C.weekOf(new Date("2027-01-04T00:00:00Z")), "2027-W01");
  assert.equal(C.weekOf(new Date("2027-01-04T00:00:00Z"), 2), "2026-W52");
  assert.equal(C.mondayOf("2026-W53"), "2026-12-28");
  assert.equal(C.mondayOf("2027-W01"), "2027-01-04");
});

test("a page view keeps the page, host, tag, region and day, and nothing about the person", async () => {
  reset();
  await send({ t: "pageview", p: "/learn/how-much-protein/?email=a@b.c", r: "www.google.com", u: "youtube-promo", m: "", e: 1 });
  assert.deepEqual(records(), [{ type: "pageview", path: "/learn/how-much-protein/", refHost: "www.google.com", utm: "youtube", meta: "", region: "europe", entry: 1 }]);
  const all = JSON.stringify([...stores.analytics]);
  assert.ok(!all.includes(IP) && !all.includes("Safari"));
  assert.match([...stores.analytics.keys()][0], /^ev\/\d{4}-\d\d-\d\d\/[0-9a-f-]{36}$/);
});

test("the survey and strength check pages keep no host, tag or region", async () => {
  reset();
  for (const p of ["/survey/", "/muscle-strength-check/"]) await send({ t: "pageview", p, r: "forum.example", u: "youtube", e: 1 });
  for (const r of records()) assert.deepEqual([r.refHost, r.utm, r.region], ["", "", ""]);
});

test("Do Not Track, Global Privacy Control, bots, unknown types, bad paths and big bodies store nothing", async () => {
  reset();
  const pv = { t: "pageview", p: "/" };
  await send(pv, { dnt: "1" }); await send(pv, { "sec-gpc": "1" }); await send(pv, { "user-agent": "Googlebot" });
  await send({ t: "free text", p: "/" }); await send({ t: "pageview", p: "/x y/<script>" }); await send("{"); await send("null");
  await send({ ...pv, m: "x".repeat(3000) });
  assert.equal(records().length, 0);
  assert.deepEqual(week(), {});
});

test("a page on another site cannot add to the counts", async () => {
  reset();
  await send({ t: "pageview", p: "/" }, { "sec-fetch-site": "cross-site" });
  await send({ t: "pageview", p: "/" }, { origin: "https://elsewhere.example" });
  assert.equal(stores.analytics?.size || 0, 0);
  await send({ t: "pageview", p: "/" }, { "sec-fetch-site": "same-origin", origin: "https://x" });
  assert.equal(stores.analytics.size, 1);
});

test("calculators and sessions only raise weekly totals", async () => {
  reset();
  await send({ t: "calc_use", m: "protein", p: "/protein-calculator/" });
  await send({ t: "calc_run", m: "protein" });
  await send({ t: "calc_use", m: "82 kg" });
  await send({ t: "session_start", m: "full" });
  await send({ t: "session_leave", m: "full|3" });
  await send({ t: "session_finish", m: "short|first|0|5" });
  await send({ t: "session_finish", m: "full|again|1|5" });
  await send({ t: "session_finish", m: "my knee hurts|first|0|5" });
  assert.equal(records().length, 0);
  assert.deepEqual(week(), { "calc.start.protein": 1, "calc.run.protein": 1, "session.start.full": 1, "session.left.full.3": 1,
    "session.finish.short": 1, "session.far.short.5": 1, "cohort.first": 1, "session.finish.full": 1, "session.far.full.5": 1 });
});

test("a first return counts in the week of the first finish", async () => {
  reset();
  await send({ t: "session_finish", m: "full|back-14|2|5" });
  await send({ t: "session_finish", m: "full|back-14|9|5" });          // impossible: ignored
  assert.equal(JSON.parse(stores.weekly.get(`w/${C.weekOf(new Date(), 2)}`))["cohort.back14"], 1);
  assert.equal(week()["cohort.back14"], undefined);
});

test("page use: articles share one total and give depth only; health pages give nothing", () => {
  const v = { n: 1, s: [25, 50, 33], k: { link: 2, buy: 1, "nausea": 3 }, d: 1, r: 999, b: 1, p: "5to15s" };
  assert.deepEqual(C.useNames("/learn/nausea-on-tirzepatide/", v), { "use.articles.views": 1, "use.articles.depth25": 1, "use.articles.depth50": 1 });
  assert.deepEqual(C.useNames("/guides/", v), { "use.guides.views": 1, "use.guides.depth25": 1, "use.guides.depth50": 1, "use.guides.click.link": 2,
    "use.guides.click.buy": 1, "use.guides.dead": 1, "use.guides.rage": 20, "use.guides.price.5to15s": 1, "use.guides.buy.seen": 1 });
  for (const p of ["/start/", "/survey/", "/muscle-strength-check/", "/protein-calculator/", "/weight-loss-calculator/", "/confirmed/", "/success/x/", "/privacy/", "/unsubscribe/"])
    assert.deepEqual(C.useNames(p, v), {}, p);
});

test("stats: visits come from entries, old visitor codes still count, weekly totals are returned", async () => {
  reset();
  const day = new Date().toISOString().slice(0, 10), an = store("analytics");
  await an.setJSON(`ev/${day}/a`, { type: "pageview", path: "/", vid: "x" });
  await an.setJSON(`ev/${day}/b`, { type: "pageview", path: "/about/", vid: "x" });
  await send({ t: "pageview", p: "/", e: 1 }); await send({ t: "pageview", p: "/start/", e: 0 });
  await send({ t: "calc_use", m: "protein" });
  const d = await (await stats(new Request("https://x/?token=t&days=30"))).json();
  assert.equal(d.byDay[day].pageviews, 4);
  assert.equal(d.byDay[day].uniques, 2);
  assert.equal(d.totals.calcRuns, 1);
  assert.equal(Object.values(d.byDay).reduce((n, x) => n + x.calcRuns, 0), 1);
  assert.equal(d.weekly[C.weekOf(new Date())]["calc.start.protein"], 1);
  assert.equal((await stats(new Request("https://x/?token=no"))).status, 401);
  assert.equal((await stats(new Request("https://x/?token=no&weekly=1"))).status, 401);
  assert.deepEqual(await (await stats(new Request("https://x/?token=t&weekly=1"))).json(), { weekly: d.weekly });
});

test("prune deletes what the privacy page says and nothing else", async () => {
  const now = Date.parse("2027-03-01T04:40:00Z");
  assert.ok(expired("analytics", "ev/2026-11-30/a", now));
  assert.ok(!expired("analytics", "ev/2026-12-01/a", now));
  assert.ok(expired("weekly", "w/2026-W01", now));
  assert.ok(!expired("weekly", "w/2026-W06", now));
  assert.ok(expired("rate-limits", "rl:survey:2027-02-28:abc", now));
  assert.ok(!expired("rate-limits", "rl:survey:2027-03-01:abc", now));
  assert.ok(!expired("analytics", "something-else", now) && !expired("orders", "ev/2020-01-01/a", now));
  reset();
  await store("analytics").setJSON("ev/2020-01-01/a", {}); await store("analytics").setJSON("keep", {});
  await prune();
  assert.deepEqual([...stores.analytics.keys()], ["keep"]);
});

test("a survey answer is stored with the day only, and its limit key is keyed and kept apart", async () => {
  reset();
  const r = await survey(new Request("https://x/.netlify/functions/survey", { method: "POST", headers: { "user-agent": UA, "x-nf-client-connection-ip": IP },
    body: JSON.stringify({ med: "semaglutide", duration: "lt3", training: "never", tracks: "no", clinician: "no", stopping: "unsure", ok: "1", share: "1" }) }));
  assert.equal(r.status, 200);
  const rec = JSON.parse([...stores.survey.values()][0]);
  assert.ok(!("vid" in rec) && !("ts" in rec) && rec.day);
  const { createHash } = await import("node:crypto");
  assert.ok(![...stores["rate-limits"].keys()][0].includes(createHash("sha256").update(IP).digest("hex").slice(0, 16)));
});

test("a survey without the tick box is refused and stores nothing", async () => {
  reset();
  const r = await survey(new Request("https://x/.netlify/functions/survey", { method: "POST", headers: { "user-agent": UA },
    body: JSON.stringify({ med: "semaglutide", duration: "lt3", training: "never", tracks: "no", clinician: "no", stopping: "unsure" }) }));
  assert.equal(r.status, 400);
  assert.ok(!stores.survey?.size);
});

test("the readable report hides small numbers, and a second one when only one would be hidden", () => {
  assert.deepEqual(C.report({ a: { "session.start.full": 9, "session.start.short": 2 }, b: { "session.start.full": 1, "calc.run.protein": 7, "calc.run.off-ramp": 6 } }),
    { "calc.run.off-ramp": 6, "calc.run.protein": 7, "session.start.full": "hidden", "session.start.short": "under 5" });
});
