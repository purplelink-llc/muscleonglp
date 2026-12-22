// Run: node --experimental-test-module-mocks --test tests/*.test.mjs
import { test, mock } from "node:test";
import assert from "node:assert/strict";

let ok = false;
const asked = [], writes = [], sent = [];
const turnstile = { humanOk: async (token, opts) => { asked.push([token, opts]); return ok; } };
mock.module("../netlify/functions/lib/turnstile.mjs", { namedExports: turnstile });
const blob = { get: async (k) => (k === "sends" ? "on" : null), set: async (k) => void writes.push(k), setJSON: async (k) => void writes.push(k), delete: async () => {}, list: async () => ({ blobs: [] }) };
mock.module("@netlify/blobs", { namedExports: { getStore: () => blob } });
globalThis.Netlify = { env: { get: (k) => ({ RESEND_API_KEY: "k", MAGNET_SIGNING_SECRET: "s" })[k] } };
globalThis.fetch = async (url) => { sent.push(url); return new Response("{}", { status: 200 }); };
const { default: subscribe } = await import("../netlify/functions/subscribe.mjs");

const post = () => subscribe(new Request("https://x/.netlify/functions/subscribe", {
  method: "POST", headers: { "content-type": "application/json", "x-nf-client-connection-ip": "203.0.113.9" },
  body: JSON.stringify({ email: "a@example.com", source: "home", human: "tok" }),
}));

test("a refused spam check answers 403 with a sentence and sends no email; a good one goes on", async () => {
  const refused = await post();
  assert.equal(refused.status, 403);
  const body = await refused.json();
  assert.equal(body.error, "human_check");
  assert.match(body.detail, /Reload the page/);
  assert.deepEqual(sent, []);
  assert.equal(writes.length, 1);  // only the per-visitor count, nothing about the address
  assert.match(writes[0], /^rl:subscribe:\d{4}-\d\d-\d\d:[0-9a-f]{16}$/);
  assert.deepEqual(asked[0], ["tok", { action: "subscribe", ip: "203.0.113.9" }]);
  ok = true;
  assert.equal((await post()).status, 200);
  assert.equal(sent.length, 1);
});
