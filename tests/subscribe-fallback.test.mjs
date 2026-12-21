// subscribe.mjs fallback: while list sends are off, or when Resend fails for a reason that
// is not about the address, the signup is saved to the private "signup-fallback" Blobs
// store and the visitor still gets the Playbook link. An invalid address still errors.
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
globalThis.Netlify = { env: { get: (k) => ({ RESEND_API_KEY: "test-key", MAGNET_SIGNING_SECRET: "test-secret" })[k] } };

const { default: handler, coarseSource } = await import("../netlify/functions/subscribe.mjs");

let ip = 0;
function post(email, source) {
  ip += 1; // a fresh address per call keeps the rate limit out of the way
  return handler(new Request("https://x/.netlify/functions/subscribe", {
    method: "POST",
    headers: { "content-type": "application/json", "x-nf-client-connection-ip": "10.0.0." + ip },
    body: JSON.stringify({ email, source }),
  }));
}
function provider(status, body) {
  globalThis.fetch = async () => new Response(JSON.stringify(body), { status });
}
const saved = () => [...(stores["signup-fallback"] || new Map()).values()].map((v) => JSON.parse(v));
const listed = (email) => (stores["lwyl-list"] || new Map()).get(email);
const sendsOn = () => store("lwyl-list-config").set("sends", "on");

beforeEach(() => { delete stores["lwyl-list-config"]; });

test("sends switched off (the default): saved, Playbook link returned, coarse source only, no email", async () => {
  let called = 0;
  globalThis.fetch = async () => { called++; return new Response("{}", { status: 200 }); };
  const r = await post("A@Example.com", "quiz:stopping_soon");
  const d = await r.json();
  assert.equal(r.status, 200);
  assert.equal(d.status, "saved");
  assert.match(d.download, /^https?:\/\//);
  assert.equal(called, 0);
  const rows = saved();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, "a@example.com");
  assert.equal(rows[0].source, "quiz");
});

test("same address again overwrites, never duplicates", async () => {
  await post("a@example.com", "home");
  assert.equal(saved().length, 1);
});

test("Resend key rejected, network error and 5xx fall back, and leave no list record", async () => {
  await sendsOn();
  provider(401, { name: "restricted_api_key" });
  assert.equal((await (await post("b@example.com", "calc:protein")).json()).status, "saved");
  globalThis.fetch = async () => { throw new Error("ECONNRESET"); };
  assert.equal((await (await post("c@example.com", "article:x")).json()).status, "saved");
  provider(503, {});
  assert.equal((await (await post("f@example.com", "home")).json()).status, "saved");
  provider(429, { name: "daily_quota_exceeded" });
  assert.equal((await (await post("g@example.com", "home")).json()).status, "saved");
  assert.equal(saved().length, 5);
  for (const e of ["b@example.com", "c@example.com", "f@example.com", "g@example.com"]) assert.equal(listed(e), undefined);
});

test("a Resend 422 is not blamed on the visitor: saved, Playbook returned, no list record", async () => {
  await sendsOn();
  provider(422, { name: "validation_error" });
  const r = await post("d@example.com", "home");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).status, "saved");
  assert.equal(saved().some((x) => x.email === "d@example.com"), true);
  assert.equal(listed("d@example.com"), undefined);
});

test("normal success: pending record, no fallback entry", async () => {
  await sendsOn();
  provider(200, { id: "em_1" });
  const d = await (await post("e@example.com", "home")).json();
  assert.equal(d.status, "pending");
  assert.equal(saved().some((x) => x.email === "e@example.com"), false);
  assert.equal(JSON.parse(listed("e@example.com")).status, "pending");
});

test("coarse source map", () => {
  assert.deepEqual(
    ["home", "calc:protein", "quiz:x", "tools", "store", "guide:protein-playbook", "inline:a", "app-waitlist", "weird"].map(coarseSource),
    ["home", "calc", "quiz", "tools", "store", "guide", "article", "app-waitlist", "other"]
  );
});
