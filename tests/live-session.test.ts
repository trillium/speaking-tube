import { expect, test, vi } from "vitest";
import { LiveSession } from "../src/live/page/session.ts";

function slowStart() {
  const opened = Promise.withResolvers<{ end(): void }>();
  const open = vi.fn((_signal: AbortSignal) => opened.promise);
  return { open, opened, call: { end: vi.fn() } };
}

test("a second start joins the one under way, so there is only ever one call", async () => {
  const { open, opened, call } = slowStart();
  const session = new LiveSession(open);
  const starts = [session.start(), session.start()];
  opened.resolve(call);
  expect(await Promise.all(starts)).toEqual([call, call]);
  expect(await session.start()).toBe(call);
  expect(open).toHaveBeenCalledOnce();
});

test("stopping does not wait for a stuck start, and a call that connects later is ended", async () => {
  vi.useFakeTimers();
  const { open, opened, call } = slowStart();
  const session = new LiveSession(open);
  const start = session.start();
  const stop = session.stop();
  await vi.advanceTimersByTimeAsync(1000);
  await stop;
  expect(open.mock.calls[0]?.[0].aborted).toBe(true);

  const next = { end: vi.fn() };
  open.mockResolvedValueOnce(next);
  expect(await session.start()).toBe(next);

  opened.resolve(call);
  expect(await start).toBeUndefined();
  expect(call.end).toHaveBeenCalledOnce();
  expect(session.call).toBe(next);
  expect(next.end).not.toHaveBeenCalled();
  vi.useRealTimers();
});

test("a start that fails is told, and the next one is tried afresh", async () => {
  const call = { end: vi.fn() };
  const open = vi
    .fn()
    .mockRejectedValueOnce(new Error("No microphone"))
    .mockResolvedValueOnce(call);
  const session = new LiveSession(open);
  await expect(session.start()).rejects.toThrow("No microphone");
  expect(await session.start()).toBe(call);
});
