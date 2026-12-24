import { expect, test, vi } from "vitest";
import { Outbox } from "../src/live/page/outbox.ts";

// A call that ended mid-turn must not make the next call's messages wait for words that never come.
test("a new call does not wait for a turn of the last one that was never written down", async () => {
  vi.useFakeTimers();
  const posted: string[] = [];
  const outbox = new Outbox(async (text) => void posted.push(text));
  outbox.turn();
  outbox.reset();
  outbox.turn();
  outbox.written("Tell the first mate to hold the release");
  let settled = false;
  void outbox.settled().then(() => {
    settled = true;
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(settled).toBe(true);
  expect(posted).toEqual(["Tell the first mate to hold the release"]);
  vi.useRealTimers();
});
