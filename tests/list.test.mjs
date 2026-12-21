// The email list on Resend: signup -> confirm -> sequence and broadcasts -> unsubscribe.
// Blobs and Resend are mocked; every Resend call is recorded in `sent`.
// Run: node --experimental-test-module-mocks --test tests/*.test.mjs
import { test, mock, beforeEach } from "node:test";
import assert from "node:assert/strict";

const stores = {};
function store(name) {
  stores[name] ||= new Map();
  const m = stores[name];
  return {
    get: async (k) => m.get(k) ?? null,
    set: async (k, v) => { m.set(k, v); },
    setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); },
    delete: async (k) => { m.delete(k); },
    list: async () => ({ blobs: [...m.keys()].map((key) => ({ key })) }),
  };
}
mock.module("@netlify/blobs", { namedExports: { getStore: store } });
const ENV = { RESEND_API_KEY: "k", MAGNET_SIGNING_SECRET: "s", LWYL_BROADCAST_SECRET: "b".repeat(40), SITE_ORIGIN: "https://liftwhileyoulose.com" };
globalThis.Netlify = { env: { get: (k) => ENV[k] } };

let sent = [];
let resendStatus = 200;
globalThis.fetch = async (url, init) => {
  sent.push({ url, body: JSON.parse(init.body), headers: init.headers });
  return new Response(JSON.stringify({ id: "em" }), { status: typeof resendStatus === "function" ? resendStatus() : resendStatus });
};

const { default: subscribe } = await import("../netlify/functions/subscribe.mjs");
const { default: confirm } = await import("../netlify/functions/list-confirm.mjs");
const { default: unsubscribe } = await import("../netlify/functions/list-unsubscribe.mjs");
const { default: admin } = await import("../netlify/functions/list-broadcast.mjs");
const { runSequence, runBroadcasts } = await import("../netlify/functions/subscriber-sequence.mjs");
const { dueStage, STAGES } = await import("../netlify/functions/lib/sequence.mjs");

const DAY = 86400000;
let ip = 0;
const signup = (email) => {
  ip += 1;
  return subscribe(new Request("https://x/.netlify/functions/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json", "x-nf-client-connection-ip": "10.1.0." + ip },
    body: JSON.stringify({ email, source: "calc:protein" }),
  }));
};
const rec = (email) => JSON.parse(stores["lwyl-list"].get(email));
const callAdmin = (body, auth = `Bearer ${ENV.LWYL_BROADCAST_SECRET}`) =>
  admin(new Request("https://x/.netlify/functions/list-broadcast", {
    method: "POST", headers: { authorization: auth, "content-type": "application/json" }, body: JSON.stringify(body),
  }));

beforeEach(async () => {
  for (const k of Object.keys(stores)) delete stores[k];
  sent = [];
  resendStatus = 200;
  await store("lwyl-list-config").set("sends", "on");
});

function assertListMail(mail) {
  assert.match(mail.headers["List-Unsubscribe"], /^<https:\/\/liftwhileyoulose\.com\/\.netlify\/functions\/list-unsubscribe\?u=[a-f0-9]{48}>/);
  assert.equal(mail.headers["List-Unsubscribe-Post"], "List-Unsubscribe=One-Click");
  assert.match(mail.html, /8735 Dunwoody Place/);
  assert.match(mail.text, /8735 Dunwoody Place/);
  assert.match(mail.html, /https:\/\/liftwhileyoulose\.com\/unsubscribe\/\?u=[a-f0-9]{48}/);
  assert.equal(mail.from, "Lift While You Lose <guides@purplelink.llc>");
  assert.doesNotMatch(mail.html + mail.text, /MuscleOnGLP|getmuscleonglp|—/);
}

test("signup sends one confirmation email with the Playbook link and a confirm link", async () => {
  const d = await (await signup("New@Example.com")).json();
  assert.equal(d.status, "pending");
  assert.equal(sent.length, 1);
  const mail = sent[0].body;
  assert.deepEqual(mail.to, ["new@example.com"]);
  assertListMail(mail);
  assert.ok(mail.html.includes(d.download.replace(/&/g, "&amp;")));
  assert.match(mail.html, /list-confirm\?t=[a-f0-9]{48}/);
  assert.equal(rec("new@example.com").status, "pending");
});

test("repeat signups: pending within a day sends nothing; confirmed sends nothing", async () => {
  await signup("a@example.com");
  await signup("a@example.com");
  assert.equal(sent.length, 1);
  const r = rec("a@example.com");
  await confirm(new Request(`https://x/.netlify/functions/list-confirm?t=${r.confirmToken}`));
  const d = await (await signup("a@example.com")).json();
  assert.equal(d.status, "already_subscribed");
  assert.equal(sent.length, 1);
});

test("confirm: good token confirms and redirects, bad token goes to the error page", async () => {
  await signup("c@example.com");
  const t = rec("c@example.com").confirmToken;
  const ok = await confirm(new Request(`https://x/.netlify/functions/list-confirm?t=${t}`));
  assert.equal(ok.status, 302);
  assert.equal(ok.headers.get("location"), "https://liftwhileyoulose.com/confirmed/");
  assert.equal(rec("c@example.com").status, "confirmed");
  const bad = await confirm(new Request(`https://x/.netlify/functions/list-confirm?t=${"f".repeat(48)}`));
  assert.equal(bad.headers.get("location"), "https://liftwhileyoulose.com/confirmed/?error=1");
});

test("unsubscribe: GET changes nothing, POST removes the record and suppresses", async () => {
  await signup("u@example.com");
  const r = rec("u@example.com");
  await confirm(new Request(`https://x/.netlify/functions/list-confirm?t=${r.confirmToken}`));
  const g = await unsubscribe(new Request(`https://x/.netlify/functions/list-unsubscribe?u=${r.unsubscribeToken}`));
  assert.equal(g.status, 302);
  assert.equal(g.headers.get("location"), `https://liftwhileyoulose.com/unsubscribe/?u=${r.unsubscribeToken}`);
  assert.equal(rec("u@example.com").status, "confirmed");
  const p = await unsubscribe(new Request(`https://x/.netlify/functions/list-unsubscribe?u=${r.unsubscribeToken}`, { method: "POST", body: "List-Unsubscribe=One-Click" }));
  assert.equal(p.status, 200);
  assert.equal(stores["lwyl-list"].has("u@example.com"), false);
  assert.equal(stores["lwyl-list-suppressed"].size, 1);
});

test("dueStage: one stage at a time, stale stages skipped, unconfirmed never due", () => {
  const now = Date.parse("2026-12-20T14:00:00Z");
  const at = (daysAgo) => new Date(now - daysAgo * DAY).toISOString();
  assert.equal(dueStage({ confirmedAt: at(1) }, now).stage, null);
  assert.equal(dueStage({ confirmedAt: at(3.2) }, now).stage.days, 3);
  // Day 8 with nothing sent: day 3 is 5 days late (> 4) so skipped; day 7 is due.
  const r = dueStage({ confirmedAt: at(8) }, now);
  assert.deepEqual(r.skip, [3]);
  assert.equal(r.stage.days, 7);
  // An October signup imported today: everything is stale, nothing sent.
  const old = dueStage({ confirmedAt: at(48) }, now);
  assert.equal(old.stage, null);
  assert.deepEqual(old.skip, [3, 7, 12]);
  assert.equal(dueStage({}, now).stage, null);
});

async function confirmedAt(email, daysAgo, now) {
  await signup(email);
  const r = rec(email);
  r.status = "confirmed";
  r.confirmedAt = new Date(now - daysAgo * DAY).toISOString();
  stores["lwyl-list"].set(email, JSON.stringify(r));
}

test("runSequence: dark run sends nothing; live run sends due stages once, with list headers", async () => {
  const now = Date.now();
  await confirmedAt("s1@example.com", 3.5, now);
  await confirmedAt("s2@example.com", 50, now);
  await confirmedAt("s3@example.com", 1, now);
  sent = [];
  const dark = await runSequence({ live: false, budget: 40, now });
  assert.equal(dark.wouldSend, 1);
  assert.equal(sent.length, 0);
  const live = await runSequence({ live: true, budget: 40, now });
  assert.equal(live.sent, 1);
  assert.equal(sent.length, 1);
  assert.equal(sent[0].body.subject, STAGES[0].subject);
  assertListMail(sent[0].body);
  assert.match(sent[0].headers["Idempotency-Key"], /^lwyl-seq3-/);
  assert.deepEqual(rec("s2@example.com").seq, { 3: "skipped", 7: "skipped", 12: "skipped" });
  await runSequence({ live: true, budget: 40, now });
  assert.equal(sent.length, 1, "never sent twice");
});

test("runSequence stops at the first 429 and retries that person on a later run", async () => {
  const now = Date.now();
  await confirmedAt("q1@example.com", 3.5, now);
  await confirmedAt("q2@example.com", 3.5, now);
  sent = [];
  resendStatus = 429;
  const r = await runSequence({ live: true, budget: 40, now });
  assert.equal(r.stopped, true);
  assert.equal(sent.length, 1);
  assert.equal(rec("q1@example.com").seq[3], undefined, "refused send is unmarked");
  resendStatus = 200;
  const again = await runSequence({ live: true, budget: 40, now: now + 3600000 });
  assert.equal(again.sent, 2);
});

test("a timeout keeps the mark (it may have sent); the Idempotency-Key covers a retry", async () => {
  const now = Date.now();
  await confirmedAt("t1@example.com", 3.5, now);
  sent = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("timeout"); };
  await runSequence({ live: true, budget: 40, now });
  globalThis.fetch = realFetch;
  assert.ok(rec("t1@example.com").seq[3]);
});

test("broadcast: a refused send retries next run; an item long past sendAfter expires unsent", async () => {
  const now = Date.now();
  await confirmedAt("r1@example.com", 20, now);
  sent = [];
  await callAdmin({ action: "queue", id: "roundup-retry", subject: "R", html: "<p>x</p>", text: "x", delayHours: 0 });
  resendStatus = 503;
  assert.equal((await runBroadcasts({ live: true, budget: 40, now: now + 1000 })).sent, 0);
  resendStatus = 200;
  assert.equal((await runBroadcasts({ live: true, budget: 40, now: now + 2000 })).sent, 1);
  sent = [];
  await callAdmin({ action: "queue", id: "roundup-stale", subject: "S", html: "<p>x</p>", text: "x", delayHours: 0 });
  const r = await runBroadcasts({ live: true, budget: 40, now: now + 4 * DAY });
  assert.equal(r.sent, 0);
  assert.equal(sent.length, 0);
  assert.equal(JSON.parse(stores["lwyl-broadcast-queue"].get("roundup-stale")).expired, true);
});

test("broadcasts: queued via the admin endpoint, sent after the delay to confirmed people only", async () => {
  const now = Date.now();
  await confirmedAt("b1@example.com", 20, now);
  await confirmedAt("b2@example.com", 20, now);
  await signup("pending@example.com");
  sent = [];
  assert.equal((await callAdmin({ action: "count" }, "Bearer wrong")).status, 401);
  const q = await callAdmin({ action: "queue", id: "roundup-2026-12-07", subject: "Roundup", html: "<p>Hi</p>", text: "Hi" });
  assert.equal(q.status, 200);
  assert.equal((await callAdmin({ action: "queue", id: "roundup-2026-12-07", subject: "R", html: "<p>x</p>", text: "x" })).status, 409);
  assert.equal((await runBroadcasts({ live: true, budget: 40, now })).sent, 0, "not before sendAfter");
  const later = now + 25 * 3600000;
  const r = await runBroadcasts({ live: true, budget: 40, now: later });
  assert.equal(r.sent, 2);
  assert.deepEqual(sent.map((s) => s.body.to[0]).sort(), ["b1@example.com", "b2@example.com"]);
  assertListMail(sent[0].body);
  assert.ok(JSON.parse(stores["lwyl-broadcast-queue"].get("roundup-2026-12-07")).done);
  await runBroadcasts({ live: true, budget: 40, now: later });
  assert.equal(sent.length, 2, "never sent twice");
});

test("broadcast budget: a capped run leaves the rest for the next run", async () => {
  const now = Date.now();
  for (const n of [1, 2, 3]) await confirmedAt(`c${n}@example.com`, 20, now);
  sent = [];
  await callAdmin({ action: "queue", id: "roundup-cap", subject: "R", html: "<p>x</p>", text: "x", delayHours: 0 });
  assert.equal((await runBroadcasts({ live: true, budget: 2, now: now + 1000 })).sent, 2);
  assert.equal(JSON.parse(stores["lwyl-broadcast-queue"].get("roundup-cap")).done, undefined);
  assert.equal((await runBroadcasts({ live: true, budget: 2, now: now + 2000 })).sent, 1);
  assert.equal(sent.length, 3);
});

test("cancel removes a queued broadcast; test sends one [TEST] copy with inert links", async () => {
  await callAdmin({ action: "queue", id: "roundup-x1", subject: "R", html: "<p>x</p>", text: "x" });
  const c = await (await callAdmin({ action: "cancel", id: "roundup-x1" })).json();
  assert.equal(c.cancelled, true);
  sent = [];
  for (const stage of ["confirmation", 3, 7, 12]) {
    assert.equal((await callAdmin({ action: "test", to: "ben@example.com", stage })).status, 200);
  }
  assert.equal(sent.length, 4);
  for (const s of sent) {
    assert.match(s.body.subject, /^\[TEST\] /);
    assert.match(s.body.html, /u=0{48}/);
    assert.doesNotMatch(s.body.html + s.body.text, /MuscleOnGLP|getmuscleonglp|—/);
  }
});
