import { test, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { humanOk, SITE_KEY } from "../netlify/functions/lib/turnstile.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const read = (p) => readFileSync(join(ROOT, p), "utf8");
const KEY = "test-site-key";
const opts = { action: "subscribe", siteKey: KEY, ip: "203.0.113.9" };
const answer = (body, status = 200) => mock.method(globalThis, "fetch", async () => new Response(JSON.stringify(body), { status }));
const good = { success: true, hostname: "liftwhileyoulose.com", action: "subscribe" };

afterEach(() => { mock.restoreAll(); delete process.env.TURNSTILE_SECRET_KEY; });

test("off, with no call to Cloudflare, unless the secret and the site key are both there", async () => {
  const f = answer(good);
  assert.equal(await humanOk("", opts), true);
  process.env.TURNSTILE_SECRET_KEY = "s";
  assert.equal(await humanOk("", { ...opts, siteKey: "" }), true);
  assert.equal(f.mock.callCount(), 0);
});

test("a missing token is refused while Cloudflare answers, and let through while it is down", async () => {
  process.env.TURNSTILE_SECRET_KEY = "s";
  answer({ success: false, "error-codes": ["missing-input-response"] });
  for (const t of [undefined, "", 5, {}]) assert.equal(await humanOk(t, opts), false);
  mock.restoreAll();
  mock.method(console, "error", () => {});
  answer({}, 503);
  assert.equal(await humanOk("", opts), true);
});

test("an oversized token is refused without asking Cloudflare", async () => {
  process.env.TURNSTILE_SECRET_KEY = "s";
  const f = answer(good);
  assert.equal(await humanOk("x".repeat(2049), opts), false);
  assert.equal(f.mock.callCount(), 0);
});

test("a good token passes, and the secret, token and IP are what is sent", async () => {
  process.env.TURNSTILE_SECRET_KEY = "s";
  const f = answer(good);
  assert.equal(await humanOk("tok", opts), true);
  assert.deepEqual(JSON.parse(f.mock.calls[0].arguments[1].body), { secret: "s", response: "tok", remoteip: "203.0.113.9" });
});

test("a token from another site or another form is refused", async () => {
  process.env.TURNSTILE_SECRET_KEY = "s";
  answer({ ...good, hostname: "evil.example" });
  assert.equal(await humanOk("tok", opts), false);
  mock.restoreAll();
  answer({ ...good, action: "other" });
  assert.equal(await humanOk("tok", opts), false);
});

test("invalid and reused tokens are refused", async () => {
  process.env.TURNSTILE_SECRET_KEY = "s";
  for (const code of ["invalid-input-response", "timeout-or-duplicate", "bad-request"]) {
    answer({ success: false, "error-codes": [code] });
    assert.equal(await humanOk("tok", opts), false);
    mock.restoreAll();
  }
});

test("an outage at Cloudflare or a wrong secret does not close the forms", async () => {
  process.env.TURNSTILE_SECRET_KEY = "s";
  mock.method(console, "error", () => {});
  mock.method(globalThis, "fetch", async () => { throw new Error("timeout"); });
  assert.equal(await humanOk("tok", opts), true);
  for (const [body, status] of [[{}, 503], [{ success: false, "error-codes": ["internal-error"] }, 200], [{ success: false, "error-codes": ["invalid-input-secret"] }, 200]]) {
    mock.restoreAll();
    mock.method(console, "error", () => {});
    answer(body, status);
    assert.equal(await humanOk("tok", opts), true);
  }
});

test("the page and the server hold the same site key, and never a Cloudflare test key", () => {
  const client = read("subscribe.js").match(/var SITE_KEY = "([^"]*)"/)[1];
  assert.equal(client, SITE_KEY);
  assert.doesNotMatch(client, /^[123]x0000/);
});

test("the CSP lets the widget load", () => {
  const csp = read("netlify.toml").match(/Content-Security-Policy = "([^"]*)"/)[1];
  for (const d of ["script-src", "frame-src"]) {
    assert.match(csp.split(";").find((x) => x.trim().startsWith(d)), /https:\/\/challenges\.cloudflare\.com/);
  }
});

test("the page and the function name the same action", () => {
  assert.ok(read("subscribe.js").includes('plHuman(form, "subscribe")'));
  assert.ok(read("netlify/functions/subscribe.mjs").includes('humanOk(body?.human, { action: "subscribe"'));
});
