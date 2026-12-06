/**
 * Email list admin endpoint. Never public: every call needs
 *   Authorization: Bearer <LWYL_BROADCAST_SECRET>
 * The weekly research digest job (purplelink repo, backend/research_digest) calls
 * "queue"; the other actions are for checks by hand.
 *
 * POST /.netlify/functions/list-broadcast
 *   { action: "count" }
 *       -> { confirmed, sends }        a number, never addresses; sends = "on" | "off"
 *   { action: "queue", id, subject, html, text, delayHours? }
 *       -> { ok, sendAfter }           stores the broadcast; subscriber-sequence.mjs sends it
 *                                      once sendAfter passes (default 24 h, the review window)
 *   { action: "cancel", id }
 *       -> { ok, cancelled }           removes a queued broadcast that has not finished
 *   { action: "test", to, stage: 3|7|12 | "confirmation" | "broadcast", id? }
 *       -> { ok }                      one copy to one address, subject prefixed [TEST];
 *                                      its unsubscribe and confirm links are inert
 *
 * Test copies are sent even while list sends are switched off: they go only to the
 * address in the call. Addresses are never logged or returned.
 */
import { getStore } from "@netlify/blobs";
import { timingSafeEqual } from "node:crypto";
import { QUEUE_STORE, listMail, confirmationEmail, confirmedRecords, sendMail, sendsEnabled, parseRecord } from "./lib/list.mjs";
import { STAGES } from "./lib/sequence.mjs";
import { magnetDownloadUrl } from "./lib/products.mjs";

const ID_PATTERN = /^[a-z0-9-]{6,64}$/;
const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const INERT = "0".repeat(48);

const reply = (status, body) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json", "Cache-Control": "no-store" } });

function authorized(request) {
  const secret = Netlify.env.get("LWYL_BROADCAST_SECRET");
  if (!secret) return false;
  const a = Buffer.from(request.headers.get("authorization") ?? "");
  const b = Buffer.from(`Bearer ${secret}`);
  return a.length === b.length && timingSafeEqual(a, b);
}

export default async function handler(request) {
  if (request.method !== "POST") return reply(405, { error: "method_not_allowed" });
  if (!authorized(request)) return reply(401, { error: "unauthorized" });
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") return reply(400, { error: "invalid_json" });
  const queue = getStore(QUEUE_STORE);

  try {
    if (body.action === "count") {
      return reply(200, { confirmed: (await confirmedRecords()).length, sends: (await sendsEnabled()) ? "on" : "off" });
    }

    if (body.action === "queue") {
      const id = typeof body.id === "string" ? body.id : "";
      const subject = typeof body.subject === "string" ? body.subject.trim() : "";
      const html = typeof body.html === "string" ? body.html : "";
      const text = typeof body.text === "string" ? body.text : "";
      if (!ID_PATTERN.test(id)) return reply(400, { error: "invalid_id" });
      if (!subject || subject.length > 200 || !html || !text) return reply(400, { error: "invalid_message" });
      if (parseRecord(await queue.get(id))) return reply(409, { error: "already_queued" });
      const hours = Number.isFinite(body.delayHours) ? Math.min(Math.max(body.delayHours, 0), 168) : 24;
      const sendAfter = new Date(Date.now() + hours * 3600000).toISOString();
      await queue.set(id, JSON.stringify({ id, subject, html, text, sendAfter, queuedAt: new Date().toISOString() }));
      return reply(200, { ok: true, sendAfter });
    }

    if (body.action === "cancel") {
      const id = typeof body.id === "string" ? body.id : "";
      const item = ID_PATTERN.test(id) ? parseRecord(await queue.get(id)) : null;
      if (!item || item.done) return reply(200, { ok: true, cancelled: false });
      await queue.delete(id);
      return reply(200, { ok: true, cancelled: true });
    }

    if (body.action === "test") {
      const to = typeof body.to === "string" ? body.to.trim().toLowerCase() : "";
      if (!EMAIL_PATTERN.test(to)) return reply(400, { error: "invalid_email" });
      let mail;
      if (body.stage === "confirmation") {
        mail = confirmationEmail(to, { confirmToken: INERT, unsubscribeToken: INERT }, magnetDownloadUrl("test-link-inert"));
      } else if (body.stage === "broadcast") {
        const item = parseRecord(await queue.get(String(body.id || "")));
        if (!item) return reply(404, { error: "not_queued" });
        mail = listMail({ to, subject: item.subject, html: item.html, text: item.text, unsubscribeToken: INERT });
      } else {
        const stage = STAGES.find((s) => s.days === body.stage);
        if (!stage) return reply(400, { error: "invalid_stage" });
        mail = listMail({ to, subject: stage.subject, html: stage.html(), text: stage.text(), unsubscribeToken: INERT });
      }
      mail.subject = `[TEST] ${mail.subject}`;
      const failure = await sendMail(mail);
      if (failure) { console.error("list-broadcast: test failed", failure); return reply(502, { error: "send_failed" }); }
      return reply(200, { ok: true });
    }

    return reply(400, { error: "unknown_action" });
  } catch (_) {
    console.error("list-broadcast: storage failed");
    return reply(500, { error: "server_error" });
  }
}
