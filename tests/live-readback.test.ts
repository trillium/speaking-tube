import { expect, test } from "vitest";
import { endOfReadBack } from "../src/live/page/readback.ts";

// Intent, from the captain's words and the review: a plain yes said at normal speed after "Send it?"
// sends, and speech over the read-back, early or late, sends nothing. The recorded call found that a
// yes begun right after the voice stopped was counted as talking over it.
test("speech after the voice has finished and gone quiet leaves the read-back heard whole", () => {
  expect(endOfReadBack({ generated: true }, false)).toBe("spoken");
});

test("speech while the voice is still heard, or before it finished writing, cuts it off", () => {
  expect(endOfReadBack({ generated: true }, true)).toBe("cut");
  expect(endOfReadBack({ generated: false }, false)).toBe("cut");
  expect(endOfReadBack({ generated: false }, true)).toBe("cut");
});
