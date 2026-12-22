import { expect, test } from "vitest";
import { Hold } from "../src/live/page/hold.ts";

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
