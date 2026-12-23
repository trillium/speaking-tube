import { expect, test } from "vitest";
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
  expect(hold.refusesTool()).toBe(true);
  expect(hold.refusesTool()).toBe(true);
  hold.release();
  expect(hold.mustCancelReply()).toBe(true);
  expect(hold.mustCancelReply()).toBe(false);
});

test("a tool call with nothing held runs", () => {
  const hold = new Hold();
  expect(hold.refusesTool()).toBe(false);
  expect(hold.mustCancelReply()).toBe(false);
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
