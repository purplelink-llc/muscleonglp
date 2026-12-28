/**
 * Weekly totals (store "weekly", one JSON record per ISO week, key w/2026-W53): a flat map of allowlisted names to whole
 * numbers. No record of a single event, no visitor code, address, page address, country, device or time of day.
 *
 * Two sources, both from /analytics.js:
 *   namesFor()  one event such as "calc_use protein" or "session_finish full|first|0|5" becomes one or two names
 *   useNames()  how the home page, the guides pages and the articles are used. All articles share one total, because a
 *               week of one quiet article could be a single reader.
 *
 * Every name is built from the lists below, so a forged request can add to a total but cannot store text.
 */

export const STORE = "weekly";
export const KEEP_WEEKS = 57;             // about 13 months
export const RAW_KEEP_DAYS = 90;          // single page-view records in the "analytics" store
export const REGIONS = ["us", "europe", "other"];

const TOOLS = ["protein", "home-protein", "protein-food", "strength-check", "weight-loss", "off-ramp"];
const KINDS = ["full", "short"];
const CLICKS = ["menu", "link", "button", "buy", "other"];
const PRICE_BANDS = ["lt5s", "5to15s", "15to60s", "gt60s"];
const SCROLL = [25, 50, 75, 100];
const EUROPE = new Set("AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GB CH AL AD BA BY FO GG GI IM JE MC MD ME MK RS SM UA VA XK".split(" "));
const CAMPAIGNS = new Set("youtube instagram facebook linkedin bluesky threads mastodon tiktok pinterest reddit x email newsletter outreach purplelink".split(" "));

/** The ISO week of a date (UTC), e.g. "2026-W53", moved back by `ago` weeks. */
export function weekOf(date, ago = 0) {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() - 7 * ago));
  d.setUTCDate(d.getUTCDate() + 4 - (d.getUTCDay() || 7));      // the Thursday of that week names its year
  const n = Math.ceil(((d - Date.UTC(d.getUTCFullYear(), 0, 1)) / 864e5 + 1) / 7);
  return `${d.getUTCFullYear()}-W${String(n).padStart(2, "0")}`;
}
/** The Monday (YYYY-MM-DD) a week starts on. */
export function mondayOf(week) {
  const [y, w] = week.split("-W").map(Number);
  const jan4 = new Date(Date.UTC(y, 0, 4));
  return new Date(Date.UTC(y, 0, 4 - ((jan4.getUTCDay() || 7) - 1) + 7 * (w - 1))).toISOString().slice(0, 10);
}

export const region = (cc) => (!cc ? "" : cc === "US" ? "us" : EUROPE.has(cc) ? "europe" : "other");
/** Our own link tags only, by their first word ("youtube-promo" is "youtube"). Anything else is dropped. */
export function campaign(utm) {
  const first = String(utm || "").toLowerCase().split(/[-_.]/)[0];
  return CAMPAIGNS.has(first) ? first : "";
}
/** A plain site path without query or fragment, or "" when it is anything else. */
export function sitePath(p) {
  const s = String(p || "").split(/[?#]/)[0].toLowerCase().replace(/\/index\.html$/, "/");
  return /^\/(?:[a-z0-9][a-z0-9-]{0,80}\/){0,4}(?:[a-z0-9][a-z0-9.-]{0,60})?$/.test(s) ? s : "";
}
export const refHost = (h) => (/^[a-z0-9][a-z0-9.-]{1,100}$/.test(String(h || "").toLowerCase()) ? String(h).toLowerCase() : "");

/** Events that are only ever added to a weekly total. */
export const COUNTED = new Set(["calc_use", "calc_run", "calc_timer", "calc_share", "calc_print", "calc_email",
  "session_start", "session_leave", "session_finish", "session_rest", "count_saved", "survey_submit"]);

/** [[name, weeks ago]] for one counted event; [] when its details are not on the lists. */
export function namesFor(type, meta) {
  const [a, b, c, d] = String(meta || "").split("|");
  if (type === "calc_use") return TOOLS.includes(a) ? [[`calc.start.${a}`, 0]] : [];
  if (type === "calc_run") return TOOLS.includes(a) ? [[`calc.run.${a}`, 0]] : [];
  if (/^calc_(timer|share|print|email)$/.test(type)) return [[`calc.${type.slice(5)}`, 0]];
  if (type === "survey_submit") return [["survey.sent", 0]];
  if (type === "session_rest") return [["session.rest", 0]];
  if (type === "count_saved") return a === "first" || a === "repeat" ? [[`count.${a}`, 0]] : [];
  if (!KINDS.includes(a)) return [];
  if (type === "session_start") return [[`session.start.${a}`, 0]];
  // Left without finishing: the furthest move with a set ticked, 1 to 5.
  if (type === "session_leave") return /^[1-5]$/.test(b) ? [[`session.left.${a}.${b}`, 0]] : [];
  if (type !== "session_finish") return [];
  const out = [[`session.finish.${a}`, 0]];
  if (/^[1-5]$/.test(d)) out.push([`session.far.${a}.${d}`, 0]);
  if (b === "first") out.push(["cohort.first", 0]);
  // A first return on another day within 14 days goes to the week of the FIRST finish, which the browser gives as 0, 1 or
  // 2 weeks ago, so the rate has a proper denominator. Later returns by the same browser send "again" and add nothing.
  if (b === "back-14" && /^[0-2]$/.test(c)) out.push(["cohort.back14", Number(c)]);
  return out;
}

/** Pages whose page views are kept without the referring site, campaign or region: opening them says more than reading does. */
export const PLAIN_PAGES = new Set(["/survey/", "/muscle-strength-check/"]);

/** Which total a page belongs to, or "" for the pages where nothing about use is ever counted. */
export function groupOf(path) {
  if (path === "/") return "home";
  if (path === "/guides/" || /^\/guides\/[a-z0-9-]+\/$/.test(path)) return "guides";
  if (/^\/(learn|research|evidence)\/(?:[a-z0-9-]+\/)*$/.test(path)) return "articles";
  return "";
}

const n = (v, hi) => (Number.isInteger(v) && v > 0 ? Math.min(v, hi) : 0);
/** {name: count} for one page view's batch. Articles give reading depth only. */
export function useNames(path, v) {
  const g = groupOf(path), out = {};
  if (!g || !v || typeof v !== "object" || Array.isArray(v)) return out;
  const add = (k, by) => { if (by) out[`use.${g}.${k}`] = by; };
  add("views", v.n === 1 ? 1 : 0);
  if (Array.isArray(v.s)) for (const m of SCROLL) add(`depth${m}`, v.s.includes(m) ? 1 : 0);
  if (g === "articles") return out;
  if (v.k && typeof v.k === "object") for (const c of CLICKS) add(`click.${c}`, n(v.k[c], 20));
  add("dead", n(v.d, 20));                // clicks on a picture or heading that does nothing
  add("rage", n(v.r, 20));                // three quick clicks on one spot
  if (g === "guides") {
    if (PRICE_BANDS.includes(v.p)) add(`price.${v.p}`, 1);
    add("buy.seen", v.b === 1 ? 1 : 0);
  }
  return out;
}

const NAME = /^(use|calc|session|cohort|count|survey)\.[a-z0-9.-]{1,50}$/;
/** A stored week read defensively. */
export function clean(rec) {
  const out = {};
  if (rec && typeof rec === "object") for (const [k, v] of Object.entries(rec)) if (NAME.test(k) && Number.isInteger(v) && v > 0) out[k] = v;
  return out;
}

/** Read, add, write. Blobs has no atomic add, so two requests in the same instant can count once. */
export async function addTo(store, week, add) {
  if (!Object.keys(add).length) return;
  const cur = clean(await store.get(`w/${week}`, { type: "json" }));
  for (const [k, v] of Object.entries(add)) cur[k] = (cur[k] || 0) + v;
  await store.setJSON(`w/${week}`, cur);
}

/**
 * Weekly totals added up for a person to read. A number under 5 is shown as "under 5", because it can describe one
 * reader. When a group has only one such number, the next smallest is hidden too, or it could be worked out from the rest.
 */
export function report(weekly, least = 5) {
  const sum = {}, groups = {}, out = {};
  for (const rec of Object.values(weekly)) for (const [k, v] of Object.entries(clean(rec))) sum[k] = (sum[k] || 0) + v;
  for (const k of Object.keys(sum)) (groups[k.slice(0, k.lastIndexOf("."))] ||= []).push(k);
  for (const keys of Object.values(groups)) {
    keys.sort((a, b) => sum[a] - sum[b]);
    let hide = keys.filter((k) => sum[k] < least).length;
    if (hide === 1 && keys.length > 1) hide = 2;
    keys.forEach((k, i) => { out[k] = i < hide ? (sum[k] < least ? `under ${least}` : "hidden") : sum[k]; });
  }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => (a < b ? -1 : 1)));
}
