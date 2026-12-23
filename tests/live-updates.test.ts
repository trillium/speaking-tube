import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { Quiet } from "../src/live/page/quiet.ts";
import { Transcript } from "../src/live/page/transcript.ts";
import { tell, withoutPaths } from "../src/live/updates.ts";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

test("the voice brings up questions and results, and only knows the rest", () => {
  const aloud = (kind: "needs-you" | "finished" | "activity", speaks?: "questions" | "never") =>
    tell({ kind, title: "x" }, speaks).aloud;
  expect([aloud("needs-you"), aloud("finished"), aloud("activity")]).toEqual([true, true, false]);
  expect([aloud("needs-you", "questions"), aloud("finished", "questions")]).toEqual([true, false]);
  expect([aloud("needs-you", "never"), aloud("finished", "never")]).toEqual([false, false]);
});

test("paths and links are not read aloud, and ordinary words are left alone", () => {
  expect(withoutPaths("Tests passed in /Users/sam/code/garden/tests, see https://a.b/c")).toBe(
    "Tests passed in a file, see a link",
  );
  expect(withoutPaths("Read and/or write at 9/10 speed")).toBe("Read and/or write at 9/10 speed");
});

test("an update waits until the person and the voice are both done", () => {
  const quiet = new Quiet();
  const say = vi.fn();
  quiet.set("person", true);
  quiet.whenQuiet(say);
  vi.advanceTimersByTime(10_000);
  quiet.set("person", false);
  vi.advanceTimersByTime(1000);
  quiet.set("reply", true);
  vi.advanceTimersByTime(10_000);
  expect(say).not.toHaveBeenCalled();
  quiet.set("reply", false);
  vi.advanceTimersByTime(2000);
  expect(say).toHaveBeenCalledOnce();
});

test("two updates are brought up one after the other", () => {
  const quiet = new Quiet();
  const second = vi.fn();
  quiet.whenQuiet(() => quiet.set("reply", true));
  quiet.whenQuiet(second);
  vi.advanceTimersByTime(10_000);
  expect(second).not.toHaveBeenCalled();
  quiet.set("reply", false);
  vi.advanceTimersByTime(2000);
  expect(second).toHaveBeenCalledOnce();
});

test("lines stay in the order they were said when the words arrive late", () => {
  const transcript = new Transcript();
  const seen = [
    { type: "input_audio_buffer.committed", item_id: "q" },
    { type: "response.output_audio_transcript.delta", item_id: "a", delta: "Two " },
    {
      type: "conversation.item.input_audio_transcription.completed",
      item_id: "q",
      transcript: "How many?",
    },
    { type: "response.output_audio_transcript.delta", item_id: "a", delta: "cards." },
    { type: "response.done" },
  ].map((event) => transcript.add(event));
  expect(seen).toEqual([false, true, true, true, false]);
  transcript.note("Next card");
  expect(transcript.lines).toEqual([
    { who: "you", text: "How many?" },
    { who: "voice", text: "Two cards." },
    { who: "window", text: "Next card" },
  ]);
});

test("a reply the person talked over keeps only the words that were heard", () => {
  const transcript = new Transcript();
  transcript.add({
    type: "response.output_audio_transcript.done",
    item_id: "story",
    transcript: "Once upon a time there was a lighthouse.",
  });
  // The speech server's own copy of the reply, once it was cut after four words.
  const heard = {
    type: "conversation.item.retrieved",
    item: {
      id: "story",
      type: "message",
      role: "assistant",
      status: "incomplete",
      content: [{ type: "output_audio", transcript: "Once upon a time" }],
    },
  };
  expect(transcript.add(heard)).toBe(true);
  expect(transcript.lines).toEqual([{ who: "voice", text: "Once upon a time" }]);
});

// Intent, from the review: a reply the hold cancelled is never shown from its own text; the page
// puts back only the words the speech server's copy says were heard.
test("a retrieved reply with no line yet shows its heard words, and a retrieved person's item shows nothing", () => {
  const transcript = new Transcript();
  const item = (role: string, text: string) => ({
    type: "conversation.item.retrieved",
    item: { id: "x", type: "message", role, content: [{ type: "output_audio", transcript: text }] },
  });
  expect(transcript.add(item("user", "hold the release"))).toBe(false);
  expect(transcript.add(item("assistant", "I've sent"))).toBe(true);
  expect(transcript.lines).toEqual([{ who: "voice", text: "I've sent" }]);
});
