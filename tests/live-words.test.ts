import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { type Live, serveLive } from "../src/live/server.ts";

// Intent, from the captain: spoken words reach the first mate through inf:converse only after a
// read-back and a spoken yes, and its replies and new cards come back as short local summaries.
const cards: { id: string; title: string; actions: { label: string }[]; body: string }[] = [];
let rounds: { id: string; reply: { text: string } | null }[] = [];
const converse = vi.fn(async (_words: string) => {});
const run = vi.fn(async (_command: string) => ({ ran: true, message: "ran" }));
const summarize = vi.fn(async (about: string) =>
  about.startsWith("The first mate wrote") ? "It is held until Monday." : "Names are left.",
);
let live: Live;
let updates: ReadableStreamDefaultReader<string> | undefined;

beforeAll(async () => {
  live = await serveLive({
    speech: "http://127.0.0.1:1",
    summarize,
    window: {
      invoke: async (channel) => (channel === "inf:cards:list" ? cards : { rounds, more: false }),
      commands: async () => [],
      run,
      converse,
    },
  });
  const stream = (await fetch(`${live.address}/updates`)).body?.pipeThrough(
    new TextDecoderStream(),
  );
  updates = stream?.getReader();
  await updates?.read();
  // A call starts by reading this.
  await fetch(`${live.address}/setup`);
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

test("words go to the first mate once, word for word, after the read-back and a yes", async () => {
  await post("/heard", { text: "Tell the first mate to hold the release until Monday." });
  const { answer } = await post("/tool", {
    name: "message_first_mate",
    input: { words: "Hold the release until Monday" },
  });
  expect(answer.say).toBe("I'll send: hold the release until Monday. Send it?");
  expect(converse).not.toHaveBeenCalled();
  await post("/readback", { status: "spoken", said: answer.say });
  const done = await post("/heard", { text: "Yes." });
  expect(converse.mock.calls).toEqual([["hold the release until Monday"]]);
  expect(done.line).toBe("Sent to the first mate: hold the release until Monday");
  expect(live.counts()).toMatchObject({ readBacks: 1, sends: 1 });
});

test("a no, or a read-back that was cut off, sends nothing", async () => {
  converse.mockClear();
  for (const ending of ["no", "cut"] as const) {
    await post("/heard", { text: "Tell the first mate to cancel the party." });
    const { answer } = await post("/tool", {
      name: "message_first_mate",
      input: { words: "cancel the party" },
    });
    if (ending === "cut") await post("/readback", { status: "cut", said: "I'll send: cancel" });
    else await post("/readback", { status: "spoken", said: answer.say });
    await post("/heard", { text: ending === "no" ? "No." : "Yes." });
  }
  expect(converse).not.toHaveBeenCalled();
});

test("nothing is summarized, or told, once the call has ended", async () => {
  const before = live.counts().summaries;
  await post("/hangup", {});
  rounds = [{ id: "m1", reply: { text: "A reply that nobody is on the call to hear." } }];
  await new Promise((resolve) => setTimeout(resolve, 3500));
  expect(live.counts().summaries).toBe(before);
  await fetch(`${live.address}/setup`);
}, 10_000);

test("the voice cannot offer words the person did not say", async () => {
  await post("/heard", { text: "Tell the first mate to cancel the party." });
  const { answer } = await post("/tool", {
    name: "message_first_mate",
    input: { words: "cancel the party and apologise to everyone" },
  });
  expect(answer).toHaveProperty("error");
});

test("a reply of the first mate is spoken as a short summary, once, and a card says it asks", async () => {
  rounds = [{ id: "m1", reply: null }];
  await new Promise((resolve) => setTimeout(resolve, 100));
  rounds = [{ id: "m1", reply: { text: "I will hold the release until Monday, as you said." } }];
  const spoken = await next();
  expect(spoken).toEqual({
    aloud: true,
    text: expect.stringContaining('"The first mate replied. It is held until Monday."'),
  });
  cards.push({
    id: "k1",
    title: "Pick a name",
    body: "<p>Two names are left.</p>",
    actions: [{ label: "Use Maple" }],
  });
  expect(await next()).toMatchObject({
    text: expect.stringContaining("It asks you to choose something. Names are left."),
  });
  expect(live.counts().summaries).toBe(2);
  expect(run).not.toHaveBeenCalled();
}, 15_000);
