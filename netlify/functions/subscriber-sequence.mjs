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
 * goes out and carries an Idempotency-Key, so a crash mid-run can lose an email but
 * never send one twice. Sends share Resend's 100-a-day free quota with buyer
 * delivery, so a run sends at most RUN_CAP and stops at the first 429.
 *
 * Replaces the Buttondown version (drafts + tags), retired 2026-12-05.
 */
import { getStore } from "@netlify/blobs";
import {
  STORE, QUEUE_STORE, SENT_STORE, hashEmail, parseRecord, sendMail, listMail, confirmedRecords, sendsEnabled,
} from "./lib/list.mjs";
import { STAGES, dueStage } from "./lib/sequence.mjs";

export const RUN_CAP = 40;
export const SEQUENCE_HOUR_UTC = 14; // 9 or 10 am US Eastern

/** Send queued broadcasts. Returns { sent, wouldSend, stopped }. */
export async function runBroadcasts({ live, budget, now = Date.now() }) {
  const queue = getStore(QUEUE_STORE);
  const sentStore = getStore(SENT_STORE);
  let sent = 0, wouldSend = 0, stopped = false;
  const { blobs = [] } = await queue.list();
  for (const { key } of blobs) {
    const item = parseRecord(await queue.get(key));
    if (!item || item.done || Date.parse(item.sendAfter) > now) continue;
    const records = await confirmedRecords();
    let remaining = 0;
    for (const rec of records) {
      const marker = `${item.id}:${hashEmail(rec.email)}`;
      if ((await sentStore.get(marker)) !== null) continue;
      remaining++;
      if (!live) { wouldSend++; continue; }
      if (stopped || sent >= budget) continue;
      await sentStore.set(marker, new Date().toISOString());
      const failure = await sendMail(
        listMail({ to: rec.email, subject: item.subject, html: item.html, text: item.text, unsubscribeToken: rec.unsubscribeToken }),
        `lwyl-bc-${item.id}-${hashEmail(rec.email).slice(0, 24)}`,
      );
      if (failure) {
        console.error("list-mailer: broadcast send failed", item.id, failure);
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
export async function runSequence({ live, budget, now = Date.now() }) {
  const store = getStore(STORE);
  let sent = 0, wouldSend = 0, stopped = false;
  for (const rec of await confirmedRecords()) {
    const { stage, skip } = dueStage(rec, now);
    if (!stage && skip.length === 0) continue;
    if (!live) { if (stage) wouldSend++; continue; }
    if (stopped || sent >= budget) break;
    // Re-read so a signup or unsubscribe since the list was read is respected.
    const fresh = parseRecord(await store.get(rec.email));
    if (!fresh || fresh.status !== "confirmed") continue;
    fresh.seq = fresh.seq || {};
    for (const d of skip) fresh.seq[d] = "skipped";
    if (stage) fresh.seq[stage.days] = new Date(now).toISOString();
    await store.set(fresh.email, JSON.stringify(fresh));
    if (!stage) continue;
    const failure = await sendMail(
      listMail({ to: fresh.email, subject: stage.subject, html: stage.html(), text: stage.text(), unsubscribeToken: fresh.unsubscribeToken }),
      `lwyl-seq${stage.days}-${hashEmail(fresh.email).slice(0, 24)}`,
    );
    if (failure) {
      console.error("list-mailer: sequence send failed", `day ${stage.days}`, failure);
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
  try {
    const b = await runBroadcasts({ live, budget: RUN_CAP, now });
    let s = { sent: 0, wouldSend: 0, stopped: false };
    if (new Date(now).getUTCHours() === SEQUENCE_HOUR_UTC && !b.stopped) {
      s = await runSequence({ live, budget: RUN_CAP - b.sent, now });
    }
    if (live) console.log(`list-mailer: sent ${b.sent} broadcast, ${s.sent} sequence`);
    else if (b.wouldSend || s.wouldSend) console.log(`list-mailer: sends are off; would send ${b.wouldSend} broadcast, ${s.wouldSend} sequence`);
  } catch (err) {
    console.error("list-mailer: run failed", String(err));
  }
};

export const config = { schedule: "@hourly" };
