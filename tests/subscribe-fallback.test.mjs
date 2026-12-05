// subscribe.mjs fallback: when Buttondown fails for a reason that is not about the
// address, the signup is saved to the private "signup-fallback" Blobs store and the
// visitor still gets the Playbook link. Address-specific refusals still return an error.
// Run: node --experimental-test-module-mocks --test tests/*.test.mjs
import { test, mock } from "node:test";
import assert from "node:assert/strict";

const stores = {};
function store(name) {
  stores[name] ||= new Map();
  const m = stores[name];
  return {
    get: async (k) => m.get(k) ?? null,
    set: async (k, v) => { m.set(k, v); },
    setJSON: async (k, v) => { m.set(k, JSON.stringify(v)); },
  };
}
mock.module("@netlify/blobs", { namedExports: { getStore: store } });
globalThis.Netlify = { env: { get: (k) => ({ BUTTONDOWN_API_KEY: "test-key", MAGNET_SIGNING_SECRET: "test-secret" })[k] } };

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

test("disabled newsletter: saved, Playbook link returned, coarse source only", async () => {
  provider(400, { code: "newsletter_not_accepting_subscribers", detail: "This newsletter is disabled" });
  const r = await post("A@Example.com", "quiz:stopping_soon");
  const d = await r.json();
  assert.equal(r.status, 200);
  assert.equal(d.status, "saved");
  assert.match(d.download, /^https?:\/\//);
  const rows = saved();
  assert.equal(rows.length, 1);
  assert.equal(rows[0].email, "a@example.com");
  assert.equal(rows[0].source, "quiz");
});

test("same address again overwrites, never duplicates", async () => {
  provider(400, { detail: "Your account has been disabled!" });
  await post("a@example.com", "home");
  assert.equal(saved().length, 1);
});

test("network error and 5xx fall back too", async () => {
  globalThis.fetch = async () => { throw new Error("ECONNRESET"); };
  assert.equal((await (await post("b@example.com", "calc:protein")).json()).status, "saved");
  provider(503, {});
  assert.equal((await (await post("c@example.com", "article:x")).json()).status, "saved");
  assert.equal(saved().length, 3);
});

test("a blocked address is not saved and still errors", async () => {
  provider(400, { code: "subscriber_blocked" });
  const r = await post("d@example.com", "home");
  assert.equal(r.status, 502);
  assert.equal(saved().some((x) => x.email === "d@example.com"), false);
});

test("normal success does not touch the fallback store", async () => {
  provider(201, { id: "sub_1" });
  const d = await (await post("e@example.com", "home")).json();
  assert.equal(d.status, "subscribed");
  assert.equal(saved().some((x) => x.email === "e@example.com"), false);
});

test("coarse source map", () => {
  assert.deepEqual(
    ["home", "calc:protein", "quiz:x", "tools", "store", "guide:protein-playbook", "inline:a", "app-waitlist", "weird"].map(coarseSource),
    ["home", "calc", "quiz", "tools", "store", "guide", "article", "app-waitlist", "other"]
  );
});
