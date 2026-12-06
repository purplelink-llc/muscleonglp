/**
 * Email list unsubscribe: /.netlify/functions/list-unsubscribe?u=<token>
 *   GET  -> changes nothing. 302 to /unsubscribe/?u=<token>, a page with one button,
 *           so a mail scanner that follows the link cannot unsubscribe anyone.
 *   POST -> unsubscribes: deletes the record and its tokens, keeps only a hashed
 *           suppression marker, answers 200. Used by RFC 8058 one-click
 *           (List-Unsubscribe=One-Click, sent by the mail client) and by that page's
 *           button (same origin).
 * An unknown or used token gets the same answers, so nothing is revealed.
 */
import { getStore } from "@netlify/blobs";
import { STORE, TOKEN_STORE, SUPPRESS_STORE, TOKEN_PATTERN, hashEmail, parseRecord, removeRecord } from "./lib/list.mjs";
import { siteOrigin } from "./lib/products.mjs";

export default async function handler(request) {
  if (request.method !== "GET" && request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  const token = new URL(request.url).searchParams.get("u") || "";

  if (request.method === "GET") {
    const dest = TOKEN_PATTERN.test(token) ? `/unsubscribe/?u=${token}` : "/unsubscribe/";
    return new Response(null, {
      status: 302,
      headers: { Location: `${siteOrigin()}${dest}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
    });
  }

  if (TOKEN_PATTERN.test(token)) {
    try {
      const email = await getStore(TOKEN_STORE).get(`u:${token}`);
      if (email) {
        const record = parseRecord(await getStore(STORE).get(email)) || { email, unsubscribeToken: token };
        await getStore(SUPPRESS_STORE).set(hashEmail(email), new Date().toISOString());
        await removeRecord(record);
        await getStore(TOKEN_STORE).delete(`u:${token}`);
      }
    } catch (_) {
      console.error("list-unsubscribe: storage failed");
      return new Response("Try again later", { status: 500 });
    }
  }
  return new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });
}
