/**
 * The name under which a per-day limit is counted (sign-up, checkout, survey).
 *
 * The address or email is mixed with the site's secret key and the day, so nobody holding the records can find it by
 * trying every address, and one person's names do not match from day to day. prune.mjs deletes each name after its day.
 */
import { createHmac } from "node:crypto";

/** "rl:<kind>:<day>:<code>", or null when the site has no key. Callers then skip the limit; they never store a plain hash. */
export function limitKey(kind, value) {
  const secret = Netlify.env.get("MAGNET_SIGNING_SECRET");
  if (!secret) return null;
  const day = new Date().toISOString().slice(0, 10);
  return `rl:${kind}:${day}:${createHmac("sha256", secret).update(`${kind}|${day}|${value}`).digest("hex").slice(0, 16)}`;
}
