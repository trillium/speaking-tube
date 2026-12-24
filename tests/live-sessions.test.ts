import { afterAll, beforeAll, expect, test, vi } from "vitest";
import type { Desk, DeskState } from "../src/live/desk.ts";
import { type Live, serveLive } from "../src/live/server.ts";

// Intent, from the captain: "a voice agent that very clearly talks to me and very clearly takes my
// words back and transfers them to you or whatever I'm working on". A working session's finished
// turn is said on the call, and the answer goes back to that session only after a read-back and a
// spoken yes, word for word.

/** Answers as the voice desk does: `/state` blocks until it changes, a reply goes to its turn only. */
class FakeDesk implements Desk {
  rev = 1;
  turn: DeskState["turn"] = null;
  spokenFor: string[] = [];
  replies: [turn: string, text: string][] = [];
  /** Whether the turn is still open when its answer comes. */
  open = true;

  show(turn: DeskState["turn"]): void {
    this.turn = turn;
    this.rev++;
  }
  async state(since?: number, waitS = 0): Promise<DeskState> {
    // Real waits last up to 25 s. This one gives up after 50 ms so the test needs no long calls.
    if (since === this.rev && waitS > 0) await new Promise((resolve) => setTimeout(resolve, 50));
    return {
      rev: this.rev,
      state: this.turn ? "speaking" : "idle",
      turn: this.turn,
      queued: 0,
    };
  }
  async spoken(turn: string): Promise<void> {
    this.spokenFor.push(turn);
  }
  async reply(turn: string, text: string): Promise<boolean> {
    this.replies.push([turn, text]);
    return this.open && this.turn?.id === turn;
  }
}

const desk = new FakeDesk();
const converse = vi.fn(async (_words: string) => {});
let live: Live;
let updates: ReadableStreamDefaultReader<string> | undefined;

beforeAll(async () => {
  live = await serveLive({
    speech: "http://127.0.0.1:1",
    desk,
    window: {
      invoke: async (channel) => (channel === "inf:cards:list" ? [] : { rounds: [], more: false }),
      commands: async () => [],
      run: async () => ({ ran: true, message: "ran" }),
      converse,
    },
  });
  const stream = (await fetch(`${live.address}/updates`)).body?.pipeThrough(
    new TextDecoderStream(),
  );
  updates = stream?.getReader();
  await updates?.read();
});
afterAll(async () => {
  await updates?.cancel();
  await live.close();
});

const post = async (path: string, body: unknown) =>
  (
    await fetch(live.address + path, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  ).json();
const next = async () => JSON.parse(((await updates?.read())?.value ?? "").slice("data: ".length));
const turn = (id: string, speaker = "claude") => ({
  id,
  session: "s1",
  speaker,
  summary: "Finished the migration and asks whether to run it on production.",
});
const answerWith = (words: string) => post("/tool", { name: "answer_session", input: { words } });

test("a turn that arrives before any call is spoken when a call starts, once", async () => {
  desk.show(turn("a1-1"));
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(desk.spokenFor).toEqual([]);
  await fetch(`${live.address}/setup`);
  expect(await next()).toEqual({
    aloud: true,
    text: expect.stringContaining(
      '"The claude session says: Finished the migration and asks whether to run it on production."',
    ),
  });
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(desk.spokenFor).toEqual(["a1-1"]);
});

test("the answer goes to the session's turn only after a read-back and a yes, as said", async () => {
  await post("/heard", { text: "Tell it to go ahead, but take a backup first." });
  const { answer } = await answerWith("Go ahead, but take a backup first");
  expect(answer.say).toBe(
    "I'll send to the claude session: go ahead, but take a backup first. Send it?",
  );
  expect(desk.replies).toEqual([]);
  await post("/readback", { status: "spoken", said: answer.say });
  const done = await post("/heard", { text: "Yes." });
  expect(desk.replies).toEqual([["a1-1", "go ahead, but take a backup first"]]);
  expect(done.line).toBe("Sent to the claude session: go ahead, but take a backup first");
  expect(converse).not.toHaveBeenCalled();
});

test("a no, or a read-back cut off, sends the session nothing", async () => {
  desk.replies.length = 0;
  for (const ending of ["no", "cut"] as const) {
    await post("/heard", { text: "Tell it to drop the table." });
    const { answer } = await answerWith("drop the table");
    if (ending === "cut") await post("/readback", { status: "cut", said: "I'll send to the" });
    else await post("/readback", { status: "spoken", said: answer.say });
    await post("/heard", { text: ending === "no" ? "No." : "Yes." });
  }
  expect(desk.replies).toEqual([]);
});

test("the voice cannot give a session words the person did not say", async () => {
  await post("/heard", { text: "Tell it to drop the table." });
  const { answer } = await answerWith("drop every table");
  expect(answer).toHaveProperty("error");
});

test("a session that stopped waiting before the yes never gets the words, and the person is told", async () => {
  desk.replies.length = 0;
  await post("/heard", { text: "Tell it to wait." });
  const { answer } = await answerWith("wait");
  await post("/readback", { status: "spoken", said: answer.say });
  desk.show(null);
  const done = await post("/heard", { text: "Yes." });
  expect(done.line).toMatch(/^Not sent: The session had stopped waiting/);
  expect(desk.replies).toEqual([["a1-1", "wait"]]);
});

test("with no session waiting, there is nothing to answer", async () => {
  await new Promise((resolve) => setTimeout(resolve, 200));
  await post("/heard", { text: "Tell it to wait." });
  const { answer } = await answerWith("wait");
  expect(answer).toHaveProperty("error");
});

test("a turn still being summarized is not spoken until it has its summary", async () => {
  desk.show({ id: "a1-2", session: "s2", speaker: "pi", summary: null });
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(desk.spokenFor).toEqual(["a1-1"]);
  desk.show(turn("a1-2", "pi"));
  expect(await next()).toMatchObject({ text: expect.stringContaining("The pi session says") });
});
