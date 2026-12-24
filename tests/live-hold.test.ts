import { expect, test } from "vitest";
import { OFFER_MS } from "../src/live/limits.ts";
import { Hold } from "../src/live/page/hold.ts";
import { afterAnswer, endsAnswerWait } from "../src/live/page/offers.ts";

// Intent, from the captain's choice on the review: after a whole read-back, the voice does not
// answer the person's reply itself, so the app's "Sent." or "Nothing was sent." is said first.
test("the reply to a whole read-back is held until the app has decided", () => {
  const hold = new Hold();
  hold.readBackSpoken();
  expect(hold.mustCancelReply()).toBe(false);
  hold.turnEnded();
  expect(hold.mustCancelReply()).toBe(true);
  expect(hold.release()).toBe(true);
  expect(hold.mustCancelReply()).toBe(false);
});

test("a turn with no whole read-back before it is answered by the voice as usual", () => {
  const hold = new Hold();
  hold.turnEnded();
  expect(hold.mustCancelReply()).toBe(false);
  expect(hold.release()).toBe(false);
});

test("only the first turn after a read-back is held", () => {
  const hold = new Hold();
  hold.readBackSpoken();
  hold.turnEnded();
  hold.release();
  hold.turnEnded();
  expect(hold.mustCancelReply()).toBe(false);
});

test("an offer that ended before the person answered holds nothing", () => {
  const hold = new Hold();
  hold.readBackSpoken();
  hold.offerEnded();
  hold.turnEnded();
  expect(hold.mustCancelReply()).toBe(false);
});

// Intent, from the review of the hold: a tool call in the reply the hold cancels must not run, and
// the reply that follows it must not be spoken before the app's words.
test("a tool call during the hold is refused and the reply after it is cancelled", () => {
  const hold = new Hold();
  hold.readBackSpoken();
  hold.turnEnded();
  expect(hold.mustCancelReply()).toBe(true);
  expect(hold.fromHeldReply()).toBe(true);
  hold.refuseTool();
  hold.refuseTool();
  hold.release();
  expect(hold.mustCancelReply()).toBe(true);
  expect(hold.mustCancelReply()).toBe(false);
});

test("a tool call with nothing held runs", () => {
  const hold = new Hold();
  expect(hold.fromHeldReply()).toBe(false);
  expect(hold.refuseOffer(false)).toBe(false);
  expect(hold.mustCancelReply()).toBe(false);
});

// Intent, from the captain's choice on the changed-message card: a changed message said right
// after a read-back is read back at once, but an offer the cancelled reply makes after a yes is stale.
test("an offer made while the app answered with no words of its own runs", () => {
  const hold = new Hold();
  hold.readBackSpoken();
  hold.turnEnded();
  const fromHeld = hold.fromHeldReply();
  hold.release(false);
  expect(hold.refuseOffer(fromHeld)).toBe(false);
  expect(hold.mustCancelReply()).toBe(false);
});

test("an offer made after the app told the outcome of a yes is refused, once", () => {
  const hold = new Hold();
  hold.readBackSpoken();
  hold.turnEnded();
  const fromHeld = hold.fromHeldReply();
  hold.release(true);
  expect(hold.refuseOffer(fromHeld)).toBe(true);
  expect(hold.mustCancelReply()).toBe(true);
  expect(hold.mustCancelReply()).toBe(false);
});

// Intent, from the review: a slow app answers a yes after the hold's timer released it. The cancelled
// reply's offer is still stale, and an offer asked while the app has not answered yet is too.
test("words the app tells after the hold timed out still refuse the held reply's offer", () => {
  const hold = new Hold();
  hold.readBackSpoken();
  hold.turnEnded();
  const fromHeld = hold.fromHeldReply();
  hold.release(false);
  hold.release(true);
  expect(hold.refuseOffer(fromHeld)).toBe(true);
});

test("an offer asked while the app has not answered yet is refused", () => {
  const hold = new Hold();
  hold.readBackSpoken();
  hold.turnEnded();
  expect(hold.refuseOffer(hold.fromHeldReply())).toBe(true);
});

// Intent, from the captain's choice on the changed-message card: after a not-sent outcome the next
// turn waits for the app, until the app would stop answering a yes with "Nothing was sent".
test("an offer that ended unsent holds the next turn until the wait ends", () => {
  const hold = new Hold();
  hold.awaitYes();
  hold.turnEnded();
  expect(hold.mustCancelReply()).toBe(true);
  const later = new Hold();
  later.awaitYes();
  later.offerEnded();
  later.turnEnded();
  expect(later.mustCancelReply()).toBe(false);
});

// Intent, from the review: the hold after a not-sent outcome lasts only as long as the app still
// answers a yes with "Nothing was sent", counted from the first arm, and never ends a later read-back's arm.
test("re-arming each turn does not stretch the wait past the app's window", () => {
  const hold = new Hold();
  hold.awaitYes(false, 0);
  hold.turnEnded(30_000);
  expect(hold.holding).toBe(true);
  hold.release();
  hold.awaitYes(false, 30_000);
  hold.turnEnded(OFFER_MS + 1);
  expect(hold.holding).toBe(false);
});

test("an offer that just expired starts a new wait", () => {
  const hold = new Hold();
  hold.awaitYes(false, 0);
  hold.awaitYes(true, OFFER_MS + 10);
  hold.turnEnded(OFFER_MS + 20);
  expect(hold.holding).toBe(true);
});

test("a later read-back's arm is not dropped by an earlier window", () => {
  const hold = new Hold();
  hold.awaitYes(false, 0);
  hold.readBackSpoken();
  hold.turnEnded(OFFER_MS + 5);
  expect(hold.holding).toBe(true);
});

test("what the app told in one turn does not refuse the next turn's offer", () => {
  const hold = new Hold();
  hold.readBackSpoken();
  hold.turnEnded();
  hold.release(true);
  hold.turnEnded();
  expect(hold.refuseOffer(true)).toBe(false);
});

test("a reply asked for before an offer was asked is no longer wanted", () => {
  const hold = new Hold();
  const wanted = hold.replyStillWanted();
  expect(wanted()).toBe(true);
  expect(hold.offerAsked(false)).toBe(true);
  expect(wanted()).toBe(false);
  expect(hold.replyStillWanted()()).toBe(true);
});

test("an offer the hold refuses is not counted, so the reply is still wanted", () => {
  const hold = new Hold();
  hold.readBackSpoken();
  hold.turnEnded();
  const fromHeld = hold.fromHeldReply();
  const wanted = hold.replyStillWanted();
  expect(hold.offerAsked(fromHeld)).toBe(false);
  expect(wanted()).toBe(true);
});

// Intent, from the captain's choice on the voice-outcome card: after a yes, the voice stays quiet
// until the app has sent the message or refused it. The speech server makes a reply's first sound
// before it handles the cancel, so the page mutes its played audio from the turn's end.
test("the page is silent from the turn that answers a read-back until the cancelled reply is done", () => {
  const hold = new Hold();
  expect(hold.silent).toBe(false);
  hold.readBackSpoken();
  hold.turnEnded();
  expect(hold.silent).toBe(true);
  expect(hold.mustCancelReply()).toBe(true);
  hold.release();
  expect(hold.silent).toBe(true);
  hold.replyDone();
  expect(hold.silent).toBe(false);
});

// Intent, from the review: a yes said over a read-back's end cuts it, and the voice's reply to it is
// held. The page's order is: the read-back is cut, the server answers /readback at once with a line
// and a note, and only later does the person's turn end.
test("a cut read-back's own answer does not end the wait for the yes that follows", () => {
  const hold = new Hold();
  hold.readBackSpoken();
  const answer = { line: "Not sent.", note: {} };
  if (endsAnswerWait("readback", answer)) hold.offerEnded();
  hold.turnEnded();
  expect(hold.mustCancelReply()).toBe(true);
});

test("the answer to the person's own words ends the wait", () => {
  expect(endsAnswerWait("heard", { line: "Not sent." })).toBe(true);
  expect(endsAnswerWait("heard", {})).toBe(false);
});

// Intent, from the review: a cut read-back's note must not queue ahead of the voice's answer to the
// turn that cut it, so it is told only after the next answer.
test("a cut read-back's note waits for the next answer and is told after it", () => {
  const first = afterAnswer("readback", "not sent", undefined, false);
  expect(first).toEqual({ tellNow: [], waiting: "not sent" });
  expect(afterAnswer("heard", undefined, first.waiting, false)).toEqual({
    tellNow: ["not sent"],
    waiting: undefined,
  });
  expect(afterAnswer("heard", "spoken note", first.waiting, true).tellNow).toEqual([
    "spoken note",
    "not sent",
  ]);
});

// Intent, from the review: the spoken correction after a refused read-back is said at once.
test("a spoken note on a read-back's answer is told at once", () => {
  expect(afterAnswer("readback", "say it again", undefined, true)).toEqual({
    tellNow: ["say it again"],
    waiting: undefined,
  });
});
