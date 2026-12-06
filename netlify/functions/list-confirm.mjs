/**
 * Email list, step 2: GET /.netlify/functions/list-confirm?t=<token>
 * Marks the pending record confirmed and sends the browser to /confirmed/.
 * A bad, unknown or expired (14 days) token goes to /confirmed/?error=1. A second
 * click on a used link still lands on the success page. Confirming is fresh consent,
 * so it clears any earlier unsubscribe marker. Shared pieces: lib/list.mjs.
 */
import { getStore } from "@netlify/blobs";
import {
  STORE, TOKEN_STORE, SUPPRESS_STORE, TOKEN_PATTERN, hashEmail, parseRecord, isExpiredPending, removeRecord,
} from "./lib/list.mjs";
import { siteOrigin } from "./lib/products.mjs";

const go = (path) =>
  new Response(null, {
    status: 302,
    headers: { Location: `${siteOrigin()}${path}`, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });

export default async function handler(request) {
  if (request.method !== "GET") return new Response("Method not allowed", { status: 405 });
  const token = new URL(request.url).searchParams.get("t") || "";
  if (!TOKEN_PATTERN.test(token)) return go("/confirmed/?error=1");
  try {
    const email = await getStore(TOKEN_STORE).get(`c:${token}`);
    const record = email ? parseRecord(await getStore(STORE).get(email)) : null;
    if (!record || record.confirmToken !== token) return go("/confirmed/?error=1");
    if (record.status === "confirmed") return go("/confirmed/");
    if (isExpiredPending(record)) {
      await removeRecord(record);
      return go("/confirmed/?error=1");
    }
    record.status = "confirmed";
    record.confirmedAt = new Date().toISOString();
    await getStore(STORE).set(record.email, JSON.stringify(record));
    await getStore(SUPPRESS_STORE).delete(hashEmail(record.email));
    return go("/confirmed/");
  } catch (_) {
    console.error("list-confirm: storage failed");
    return go("/confirmed/?error=1");
  }
}
