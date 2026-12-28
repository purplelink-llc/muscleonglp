/**
 * Daily clean-up, so the periods on the privacy page are kept without anyone remembering:
 *   analytics     single page-view records older than 90 days
 *   weekly        totals older than about 13 months
 *   rate-limits   the per-day limits on sign-up, checkout and the survey, once their day is over
 */
import { getStore } from "@netlify/blobs";
import { KEEP_WEEKS, RAW_KEEP_DAYS, STORE, weekOf } from "./lib/counts.mjs";

const day = (now, ago) => new Date(now - ago * 864e5).toISOString().slice(0, 10);

/** True when a key is past its period. Any key it does not recognise is kept. */
export function expired(store, key, now = Date.now()) {
  let m;
  if (store === "analytics" && (m = /^ev\/(\d{4}-\d\d-\d\d)\//.exec(key))) return m[1] < day(now, RAW_KEEP_DAYS);
  if (store === STORE && (m = /^w\/(\d{4}-W\d\d)$/.exec(key))) return m[1] < weekOf(new Date(now), KEEP_WEEKS);
  if (store === "rate-limits" && (m = /^rl:[a-z-]+:(\d{4}-\d\d-\d\d):/.exec(key))) return m[1] < day(now, 0);
  return false;
}

export default async function handler() {
  for (const name of ["analytics", STORE, "rate-limits"]) {
    try {
      const store = getStore(name), { blobs } = await store.list();
      const old = blobs.map((b) => b.key).filter((k) => expired(name, k)).slice(0, 2000);   // the rest go tomorrow
      for (let i = 0; i < old.length; i += 20) await Promise.all(old.slice(i, i + 20).map((k) => store.delete(k)));
      if (old.length) console.log(`prune: ${old.length} from ${name}`);
    } catch (e) { console.error(`prune: ${name} failed`, e?.message); }
  }
  return new Response(null, { status: 204 });
}

export const config = { schedule: "40 4 * * *" };
