/**
 * The three follow-up emails a confirmed subscriber gets (day 3, 7 and 12 after
 * confirming). The copy lived in Buttondown drafts until 2026-12-05 and moved here
 * with the switch to Resend; this file is now the only copy. Links carry the hub's
 * utm tags (scripts/hub/hub.py utm in the purplelink repo). The pack price comes from
 * PRODUCTS so it cannot drift from checkout.
 */
import { PRODUCTS } from "./products.mjs";

const LINK = "color:#2f6f5e;font-weight:600";
const BUTTON = "background:#2f6f5e;color:#ffffff;padding:12px 24px;border-radius:100px;text-decoration:none;font-weight:600;display:inline-block";
const p = (s) => `<p>${s}</p>`;

const LEARN_D7 = "https://liftwhileyoulose.com/learn/?utm_source=email&utm_medium=email&utm_campaign=hub-lwyl-welcome-seq7-learn&utm_content=lwyl-welcome-seq7-learn-email-261205";
const PACK_D7 = "https://liftwhileyoulose.com/?utm_source=email&utm_medium=email&utm_campaign=hub-lwyl-welcome-seq7-pack&utm_content=lwyl-welcome-seq7-pack-email-261205#pricing";
const PACK_D12 = "https://liftwhileyoulose.com/?utm_source=email&utm_medium=email&utm_campaign=hub-lwyl-welcome-seq12-pack&utm_content=lwyl-welcome-seq12-pack-email-261205#pricing";

const packPrice = () => `$${PRODUCTS["complete-pack"].displayPrice}`;

export const STAGES = [
  {
    days: 3,
    subject: "The protein target isn't the hard part",
    html: () =>
      p("A quick follow-up on the Protein Playbook.") +
      p("Working out your daily protein number takes a minute. Eating it on a GLP-1 is the hard part: your appetite drops, and three full meals stop being realistic.") +
      p("That is what the four-meal system in the Playbook is for. Smaller meals, each built around protein, spread through the day. If you have not tried spacing your meals out yet, it is the one thing worth testing this week.") +
      p("Lift While You Lose"),
    text: () =>
      "A quick follow-up on the Protein Playbook.\n\n" +
      "Working out your daily protein number takes a minute. Eating it on a GLP-1 is the hard part: your appetite drops, and three full meals stop being realistic.\n\n" +
      "That is what the four-meal system in the Playbook is for. Smaller meals, each built around protein, spread through the day. If you have not tried spacing your meals out yet, it is the one thing worth testing this week.\n\n" +
      "Lift While You Lose",
  },
  {
    days: 7,
    subject: "Weight coming off isn't the same as fat coming off",
    html: () =>
      p("Something most people don't hear from their prescriber: the scale doesn't tell you what you are losing.") +
      p("Fast weight loss on a GLP-1 can take muscle along with fat, especially without resistance training. Eating enough protein is half of keeping it. Training is the other half.") +
      p(`<a href="${LEARN_D7}" style="${LINK}">The free articles</a> cover the training side. If you would rather have everything in one place, <a href="${PACK_D7}" style="${LINK}">the Complete Pack</a> has the full handbook, training plan included, and four mini-guides.`) +
      p("Lift While You Lose"),
    text: () =>
      "Something most people don't hear from their prescriber: the scale doesn't tell you what you are losing.\n\n" +
      "Fast weight loss on a GLP-1 can take muscle along with fat, especially without resistance training. Eating enough protein is half of keeping it. Training is the other half.\n\n" +
      `The free articles cover the training side: ${LEARN_D7}\n\n` +
      `If you would rather have everything in one place, the Complete Pack has the full handbook, training plan included, and four mini-guides: ${PACK_D7}\n\n` +
      "Lift While You Lose",
  },
  {
    days: 12,
    subject: "Everything, in one file",
    html: () =>
      p("You have had the Protein Playbook for about two weeks. If it has been useful, the rest may be too.") +
      p(`<strong>The Complete Pack</strong> is the 33-page handbook plus four mini-guides (the Protein Playbook, creatine, the no-gym plan and the off-ramp), 78 pages in one PDF, for ${packPrice()}. One payment, no subscription.`) +
      p("Every claim in it cites a linked study, the same as the Playbook.") +
      `<p style="margin:22px 0"><a href="${PACK_D12}" style="${BUTTON}">Get the Complete Pack</a></p>` +
      p("Not the right time? You will keep getting the weekly research digest either way.") +
      p("Lift While You Lose"),
    text: () =>
      "You have had the Protein Playbook for about two weeks. If it has been useful, the rest may be too.\n\n" +
      `The Complete Pack is the 33-page handbook plus four mini-guides (the Protein Playbook, creatine, the no-gym plan and the off-ramp), 78 pages in one PDF, for ${packPrice()}. One payment, no subscription.\n\n` +
      "Every claim in it cites a linked study, the same as the Playbook.\n\n" +
      `Get the Complete Pack: ${PACK_D12}\n\n` +
      "Not the right time? You will keep getting the weekly research digest either way.\n\n" +
      "Lift While You Lose",
  },
];

// A stage is sent only inside this many days after it falls due. Later than that
// (a long outage, sends switched off for a while, an imported address) it is marked
// "skipped" instead, so nobody gets a pile of stale follow-ups at once.
export const STAGE_WINDOW_DAYS = 4;

/**
 * The one stage to send this person now, or null. Also returns the stages to mark
 * "skipped" because their window has passed. At most one stage per run.
 */
export function dueStage(record, now = Date.now()) {
  const base = Date.parse(record.confirmedAt || "");
  const skip = [];
  if (!Number.isFinite(base)) return { stage: null, skip };
  const ageDays = (now - base) / 86400000;
  const seq = record.seq || {};
  for (const stage of STAGES) {
    if (seq[stage.days]) continue;
    if (ageDays < stage.days) break;
    if (ageDays > stage.days + STAGE_WINDOW_DAYS) { skip.push(stage.days); continue; }
    return { stage, skip };
  }
  return { stage: null, skip };
}
