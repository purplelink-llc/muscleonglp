// Since 2026-12-28 the site sells one product and gives the short guides away.
// Checks that nobody can be charged for a retired or free guide, that free files need
// nothing, that paid files stay closed, and that past buyers keep their downloads.
// Run: node --experimental-test-module-mocks --test tests/*.test.mjs
import { test, mock } from "node:test";
import assert from "node:assert/strict";

const stores = { "guide-files": new Map(), "tos-acceptances": new Map() };
mock.module("@netlify/blobs", {
  namedExports: {
    getStore: (o) => {
      const m = (stores[typeof o === "string" ? o : o.name] ||= new Map());
      return {
        get: async (k) => m.get(k) ?? null,
        set: async (k, v) => { m.set(k, v); },
        setJSON: async (k, v) => { m.set(k, v); },
        list: async () => ({ blobs: [...m.keys()].map((key) => ({ key })) }),
      };
    },
  },
});
const ENV = { STRIPE_SECRET_KEY: "sk_test_x", MAGNET_SIGNING_SECRET: "s", SITE_ORIGIN: "https://liftwhileyoulose.com", STRIPE_PRICE_COMPLETE_PACK: "price_pack" };
globalThis.Netlify = { env: { get: (k) => ENV[k] } };

let session = null;
const calls = [];
globalThis.fetch = async (url, init = {}) => {
  calls.push({ url: String(url), body: String(init.body || "") });
  return new Response(JSON.stringify(session), { status: 200 });
};

const { PRODUCTS } = await import("../netlify/functions/lib/products.mjs");
const { default: checkout } = await import("../netlify/functions/checkout.mjs");
const { default: download } = await import("../netlify/functions/download.mjs");
for (const p of Object.values(PRODUCTS)) stores["guide-files"].set(p.file, new TextEncoder().encode(p.file).buffer);

const buy = (product) => checkout(new Request("https://liftwhileyoulose.com/.netlify/functions/checkout", {
  method: "POST",
  headers: { "content-type": "application/json", origin: "https://liftwhileyoulose.com" },
  body: JSON.stringify({ product, accept_terms: true }),
}));
const get = (q) => download(new Request(`https://liftwhileyoulose.com/.netlify/functions/download?${q}`));

test("only the Complete Pack is for sale", async () => {
  assert.deepEqual(Object.keys(PRODUCTS).filter((k) => PRODUCTS[k].sold), ["complete-pack"]);
  for (const key of Object.keys(PRODUCTS).filter((k) => k !== "complete-pack")) {
    calls.length = 0;
    const r = await buy(key);
    assert.equal(r.status, 410, key);
    assert.equal(calls.length, 0, `${key} must not reach Stripe`);
  }
});

test("the Complete Pack still opens a Stripe page", async () => {
  calls.length = 0;
  session = { id: "cs_test_1234567890abc", url: "https://checkout.stripe.com/c/pay/x" };
  const r = await buy("complete-pack");
  assert.equal(r.status, 200);
  assert.ok(calls.some((c) => new URL(c.url).hostname === "api.stripe.com" && c.body.includes("price_pack")));
});

test("free files download with no email and no order", async () => {
  for (const [key, p] of Object.entries(PRODUCTS).filter(([, v]) => v.free)) {
    const r = await get(`free=${key}`);
    assert.equal(r.status, 200, key);
    assert.equal(await r.text(), p.file);
    assert.ok(r.headers.get("content-disposition").includes(p.file), key);
  }
});

test("paid, gated and made-up names are not free", async () => {
  for (const key of ["complete-pack", "muscleonglp-guide", "protein-playbook", "workbook", "everything-bundle", "constructor", "__proto__", ""]) {
    assert.equal((await get(`free=${key}`)).status, 404, key);
  }
});

test("a past buyer of a retired guide still gets the file", async () => {
  const id = "cs_live_pastbuyer1234567890";
  session = { id, payment_status: "paid", status: "complete", metadata: { product: "workbook" } };
  stores["tos-acceptances"].set(`tos:${id}`, JSON.stringify({ accepted: true }));
  const r = await get(`session_id=${id}`);
  assert.equal(r.status, 200);
  assert.equal(await r.text(), PRODUCTS.workbook.file);
});

test("checkout keeps no address: none in the Terms record, and a keyed limit name", async () => {
  const { createHash } = await import("node:crypto");
  const IP = "203.0.113.9", plain = createHash("sha256").update(IP).digest("hex").slice(0, 16);
  stores["tos-acceptances"].clear(); stores["rate-limits"]?.clear();
  session = { id: "cs_test_noaddress12345", url: "https://checkout.stripe.com/c/pay/y" };
  const r = await checkout(new Request("https://liftwhileyoulose.com/.netlify/functions/checkout", {
    method: "POST",
    headers: { "content-type": "application/json", origin: "https://liftwhileyoulose.com", "x-nf-client-connection-ip": IP },
    body: JSON.stringify({ product: "complete-pack", accept_terms: true }),
  }));
  assert.equal(r.status, 200);
  const rec = [...stores["tos-acceptances"].values()][0];
  assert.deepEqual(Object.keys(rec).sort(), ["acceptedAt", "product", "sessionId", "termsVersion", "userAgent"]);
  assert.ok(!JSON.stringify(rec).includes(IP) && !JSON.stringify(rec).includes(plain));
  const name = [...stores["rate-limits"].keys()][0];
  assert.match(name, /^rl:checkout:\d{4}-\d\d-\d\d:[0-9a-f]{16}$/);
  assert.ok(!name.includes(plain));
});
