/**
 * Netlify Scheduled Function (hourly): sends list mail through Resend.
 *
 * 1. Queued broadcasts (the weekly research digest, queued by list-broadcast.mjs):
 *    once an item's sendAfter has passed, it goes to every confirmed, not-suppressed
 *    address, a slice per run, until all are done.
 * 2. The follow-up sequence (lib/sequence.mjs): once a day, at SEQUENCE_HOUR_UTC,
 *    each confirmed subscriber gets at most one due stage (day 3, 7, 12 after confirming).
 *
 * Off by default: unless "lwyl-list-config" / "sends" is "on" (lib/list.mjs), a run
 * only logs how many emails it would send. Every send is marked in Blobs before it
 * goes out and carries an Idempotency-Key, so a crash mid-run cannot send one twice;
 * a definite refusal (429, 5xx) clears the mark so a later run retries. Sends share Resend's 100-a-day free quota with buyer
 * delivery, so a run sends at most RUN_CAP and stops at the first 429.
 *
 * Replaces the Buttondown version (drafts + tags), retired 2026-12-05.
 */
import { getStore } from "@netlify/blobs";
import {
  STORE, QUEUE_STORE, SENT_STORE, hashEmail, parseRecord, sendMail, listMail, confirmedRecords, sendsEnabled,
} from "./lib/list.mjs";
import { STAGES, dueStage } from "./lib/sequence.mjs";

export const RUN_CAP = 20;
// Scheduled functions get about 30 s; stop starting new sends after this.
export const RUN_TIME_MS = 20000;
// A queued broadcast more than this long past its sendAfter is dropped unsent, so
// roundups queued while sends were off do not all go out together later.
export const BROADCAST_EXPIRY_MS = 3 * 24 * 3600000;

/** A definite refusal (4xx/5xx answer) means Resend did not send: the marker is
 *  cleared so a later run retries. A timeout or network error may have sent, so the
 *  marker stays and the Idempotency-Key covers any retry by hand. */
const refused = (failure) => /^resend_\d+$/.test(failure) || failure === "no_api_key";
export const SEQUENCE_HOUR_UTC = 14; // 9 or 10 am US Eastern

/** Send queued broadcasts. Returns { sent, wouldSend, stopped }. */
export async function runBroadcasts({ live, budget, now = Date.now(), deadline = Infinity }) {
  const queue = getStore(QUEUE_STORE);
  const sentStore = getStore(SENT_STORE);
  let sent = 0, wouldSend = 0, stopped = false;
  const { blobs = [] } = await queue.list();
  for (const { key } of blobs) {
    const item = parseRecord(await queue.get(key));
    if (!item || item.done || Date.parse(item.sendAfter) > now) continue;
    if (now - Date.parse(item.sendAfter) > BROADCAST_EXPIRY_MS) {
      item.done = new Date(now).toISOString();
      item.expired = true;
      await queue.set(key, JSON.stringify(item));
      console.warn(`list-mailer: broadcast ${item.id} expired unsent`);
      continue;
    }
    const records = await confirmedRecords();
    let remaining = 0;
    for (const rec of records) {
      const marker = `${item.id}:${hashEmail(rec.email)}`;
      if ((await sentStore.get(marker)) !== null) continue;
      remaining++;
      if (!live) { wouldSend++; continue; }
      if (stopped || sent >= budget || Date.now() > deadline) continue;
      await sentStore.set(marker, new Date().toISOString());
      const failure = await sendMail(
        listMail({ to: rec.email, subject: item.subject, html: item.html, text: item.text, unsubscribeToken: rec.unsubscribeToken }),
        `lwyl-bc-${item.id}-${hashEmail(rec.email).slice(0, 24)}`,
      );
      if (failure) {
        console.error("list-mailer: broadcast send failed", item.id, failure);
        if (refused(failure)) await sentStore.delete(marker);
        if (failure === "resend_429") stopped = true;
        continue;
      }
      sent++;
      remaining--;
    }
    if (live && remaining === 0) {
      item.done = new Date(now).toISOString();
      await queue.set(key, JSON.stringify(item));
      console.log(`list-mailer: broadcast ${item.id} finished`);
    }
  }
  return { sent, wouldSend, stopped };
}

/** Send at most one due sequence stage per subscriber. Returns { sent, wouldSend, stopped }. */
export async function runSequence({ live, budget, now = Date.now(), deadline = Infinity }) {
  const store = getStore(STORE);
  let sent = 0, wouldSend = 0, stopped = false;
  for (const rec of await confirmedRecords()) {
    const { stage, skip } = dueStage(rec, now);
    if (!stage && skip.length === 0) continue;
    if (!live) { if (stage) wouldSend++; continue; }
    if (stopped || sent >= budget || Date.now() > deadline) break;
    // Re-read so a signup or unsubscribe since the list was read is respected.
    const fresh = parseRecord(await store.get(rec.email));
    if (!fresh || fresh.status !== "confirmed") continue;
    fresh.seq = fresh.seq || {};
    for (const d of skip) fresh.seq[d] = "skipped";
    if (stage) fresh.seq[stage.days] = new Date(now).toISOString();
    await store.set(fresh.email, JSON.stringify(fresh));
    const unmark = async () => {
      const again = parseRecord(await store.get(fresh.email));
      if (!again) return;
      delete again.seq?.[stage.days];
      await store.set(fresh.email, JSON.stringify(again));
    };
    if (!stage) continue;
    const failure = await sendMail(
      listMail({ to: fresh.email, subject: stage.subject, html: stage.html(), text: stage.text(), unsubscribeToken: fresh.unsubscribeToken }),
      `lwyl-seq${stage.days}-${hashEmail(fresh.email).slice(0, 24)}`,
    );
    if (failure) {
      console.error("list-mailer: sequence send failed", `day ${stage.days}`, failure);
      if (refused(failure)) await unmark();
      if (failure === "resend_429") stopped = true;
      continue;
    }
    sent++;
  }
  return { sent, wouldSend, stopped };
}

export default async () => {
  const live = await sendsEnabled();
  const now = Date.now();
  const deadline = now + RUN_TIME_MS;
  try {
    const b = await runBroadcasts({ live, budget: RUN_CAP, now, deadline });
    let s = { sent: 0, wouldSend: 0, stopped: false };
    if (new Date(now).getUTCHours() === SEQUENCE_HOUR_UTC && !b.stopped) {
      s = await runSequence({ live, budget: RUN_CAP - b.sent, now, deadline });
    }
    if (live) console.log(`list-mailer: sent ${b.sent} broadcast, ${s.sent} sequence`);
    else if (b.wouldSend || s.wouldSend) console.log(`list-mailer: sends are off; would send ${b.wouldSend} broadcast, ${s.wouldSend} sequence`);
  } catch (err) {
    console.error("list-mailer: run failed", String(err));
  }
};

export const config = { schedule: "@hourly" };
