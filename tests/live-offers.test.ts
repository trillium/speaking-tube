import { expect, test } from "vitest";
import { Offers } from "../src/live/page/offers.ts";

// Intent, from the review: a "not sent" note about an offer must not be said once the person has
// said the same words again and a newer offer waits for its yes.
test("a note queued before a new offer is dropped, one queued after it is kept", () => {
  const offers = new Offers();
  offers.started();
  const cutOffer = offers.replacedSince();
  expect(cutOffer()).toBe(false);
  offers.started();
  expect(cutOffer()).toBe(true);
  expect(offers.replacedSince()()).toBe(false);
});
