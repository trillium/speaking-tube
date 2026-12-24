import { once } from "node:events";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { instructionsFor } from "../src/live/instructions.ts";
import { Outgoing } from "../src/live/outgoing.ts";
import { type Live, serveLive } from "../src/live/server.ts";
import { tools } from "../src/live/tools.ts";

const cards: { id: string; title: string; actions: { label: string }[]; body?: string }[] = [
  { id: "c1", title: "Pick a name", actions: [{ label: "Use Maple" }] },
];
/** The commands Infinitary's window gives for pressing a card's buttons, in its own words. */
const pressCard = [
  { id: "cards.choice-1", label: "Press the recommended choice" },
  { id: "cards.choice-2", label: "Press the second choice" },
  { id: "cards.choice-3", label: "Press the third choice" },
  { id: "cards.choice-4", label: "Press the fourth choice" },
  { id: "cards.done", label: "Press the note's Done or Got it" },
  { id: "cards.decline", label: "End the card with none of its choices" },
];
const run = vi.fn(async (_command: string) => ({ ran: true, message: "ran" }));
const converse = vi.fn(async (_words: string) => {});
const offers: string[] = [];

/** Answers a call as the speech server does. */
const speech = createServer(async (request, response) => {
  offers.push(await text(request));
  response.writeHead(201, { "content-type": "application/sdp" }).end("the answer");
});
let live: Live;

beforeAll(async () => {
  speech.listen(0, "127.0.0.1");
  await once(speech, "listening");
  live = await serveLive({
    speech: `http://127.0.0.1:${(speech.address() as AddressInfo).port}`,
    window: {
      invoke: async (channel) => (channel === "inf:cards:list" ? cards : { rounds: [] }),
      converse,
      commands: async () => [
        { id: "cards.next", label: "Next card" },
        { id: "cards.sound", label: "Play the sound", refusal: "There is none" },
        { id: "panel:now/board-backlog", label: "Backlog" },
        ...pressCard,
      ],
      run,
    },
  });
});
afterAll(async () => {
  await live.close();
  speech.close();
});

const post = (path: string, type: string, body: string) =>
  fetch(live.address + path, { method: "POST", headers: { "content-type": type }, body });
const use = async (name: string, input: unknown = {}) =>
  (await post("/tool", "application/json", JSON.stringify({ name, input }))).json();

test("the page, its scripts and the voice kit are served as a browser can run them", async () => {
  const page = await (await fetch(live.address)).text();
  const scripts = [...page.matchAll(/"(\/(?:live|kit)\/[^"]+)"/g)].map(([, path]) => path);
  expect(scripts).toHaveLength(2);
  for (const path of [...scripts, "/live/page/call.ts"]) {
    const script = await fetch(live.address + path);
    expect(script.headers.get("content-type")).toBe("text/javascript");
    expect(await script.text()).not.toContain("import type");
  }
});

test("a call is passed to the speech server and its answer passed back", async () => {
  const answer = await post("/call", "application/sdp", "the offer");
  expect([answer.status, await answer.text()]).toEqual([201, "the answer"]);
  expect(offers).toEqual(["the offer"]);
});

test("a call starts with the waiting cards and the window's commands by name", async () => {
  const { instructions, tools } = await (await fetch(`${live.address}/setup`)).json();
  expect(instructions).toContain('"Pick a name" (asks for a choice)');
  expect(
    tools.find((each: { name: string }) => each.name === "use_window").parameters.properties.command
      .enum,
  ).toEqual(["Next card", "Play the sound", "Backlog"]);
});

// Infinitary's window names about half its commands otherwise than speaking-tube's action list.
test("the voice is taught with the names this window gives its commands", async () => {
  const { instructions, example } = await (await fetch(`${live.address}/setup`)).json();
  expect(instructions).toContain('"go to the next card" is use_window with "Next card".');
  // Intent, from the captain: a voice that clearly takes his words back, so it says nothing of a
  // send until the app reports one.
  // Intent, from review: a person who says stop gets a stop, not the card's ask again.
  expect(instructions).toContain(
    'When the user only tells you to stop, such as "Okay, stop.", say "Okay." and nothing else.',
  );
  expect(instructions).toContain("A request that also says stop is still that request.");
  expect(instructions).toContain("holds your reply to the user's answer");
  // Intent, from the live proof: a changed message after a read-back is a new request, not "say it again".
  expect(instructions).toContain("treat it as a new request: call message_first_mate");
  // The window here has no task board, so the voice is not taught a name for it.
  expect(instructions).not.toContain("open the board");
  const calls = example.filter(({ type }: { type: string }) => type === "function_call");
  expect(calls).toEqual([
    {
      type: "function_call",
      call_id: "example",
      name: "use_window",
      arguments: '{"command":"Backlog"}',
    },
  ]);
});

test("the voice sees the cards, runs a command, and hears why one is refused", async () => {
  expect(await use("list_cards")).toEqual({
    answer: { shown: 1, asking: 1, putAside: 0, first: [{ title: "Pick a name", asks: true }] },
  });
  expect(await use("use_window", { command: "Next card" })).toEqual({
    answer: { ran: true, message: "ran" },
    shown: "Ran: Next card",
  });
  expect(run).toHaveBeenCalledWith("cards.next");
  expect(await use("use_window", { command: "Play the sound" })).toEqual({
    answer: { ran: false, message: "There is none" },
    shown: "Did not run: Play the sound. There is none",
  });
  expect(await use("use_window", { command: "Fly" })).toHaveProperty("answer.error");
  expect(await use("merge")).toEqual({ answer: { error: "There is no tool named merge." } });
  expect(run).toHaveBeenCalledOnce();
});

// The window presses a card's buttons when asked from outside, and a call hears the whole room: a
// stray sound must never answer a card, such as one asking to merge.
test("the voice cannot press a card's buttons, so only the person answers a card", async () => {
  const { tools } = await (await fetch(`${live.address}/setup`)).json();
  const offered: string[] = tools.find((each: { name: string }) => each.name === "use_window")
    .parameters.properties.command.enum;
  expect(offered.filter((label) => pressCard.some((press) => press.label === label))).toEqual([]);
  const before = run.mock.calls.length;
  for (const { label } of pressCard)
    expect(await use("use_window", { command: label })).toEqual({
      answer: { ran: false, message: "Only the user answers a card, in the window." },
      shown: `Did not run: ${label}. Only the user answers a card, in the window.`,
    });
  expect(run.mock.calls.length).toBe(before);
});

// A real window held 232 cards, 190 of them put aside. With every title in the voice's prompt, it
// took 11 s to start answering "What cards are waiting for me?", and the caller had moved on.
test("a long backlog reaches the voice as counts and the first titles the window shows", async () => {
  const shown = [
    "Pick a name for the photo backup project",
    "The bakery website is live",
    "Merge the login timeout fix?",
    "The garden planner tests passed",
    "Choose a colour for the invoice header",
    "Nightly backup finished with 2 warnings",
    "Approve the new Spanish wording",
    "Release notes for 1.4 are drafted",
    "Which printer should the receipts use?",
    "The search index was rebuilt",
    "Keep the old export format?",
    "Weekly report sent to the team",
    "Allow the calendar sync to read events?",
    "Disk cleanup freed 18 GB",
  ];
  const aside = ["Rename the garden repo", "Old: try the dark theme", "Pick a font for the menu"];
  const backlog = [
    ...shown.map((title, i) => ({
      id: `s${i}`,
      title,
      actions: i % 2 === 0 ? [{ label: "Yes" }] : [],
    })),
    ...aside.map((title, i) => ({ id: `a${i}`, title, actions: [], minimized: true })),
  ];
  const instructions = instructionsFor(backlog, []);
  expect(instructions).toContain(
    "14 in the window, 7 of them asking for a choice, and 3 more the user put aside.",
  );
  expect(instructions).toContain('- "The search index was rebuilt" (a note)');
  expect(instructions).not.toContain("Keep the old export format?");
  expect(instructions).not.toContain("Rename the garden repo");

  const listCards = tools.find(({ name }) => name === "list_cards");
  const window = { invoke: async () => backlog, commands: async () => [], run, converse };
  const { answer } = (await listCards?.run(window, {}, new Outgoing(converse))) ?? {};
  expect(answer).toMatchObject({ shown: 14, asking: 7, putAside: 3 });
  expect(answer).toHaveProperty("first.length", 10);
  expect(answer).toHaveProperty("first.0", {
    title: "Pick a name for the photo backup project",
    asks: true,
  });
});

test("a page from elsewhere cannot use the tools", async () => {
  run.mockClear();
  const body = JSON.stringify({ name: "use_window", input: { command: "Next card" } });
  expect((await post("/tool", "text/plain", body)).status).toBe(404);
  const { port } = new URL(live.address);
  const renamed = request({
    port,
    path: "/setup",
    headers: { host: `evil.example:${port}` },
  }).end();
  const [answer] = await once(renamed, "response");
  expect(answer.statusCode).toBe(403);
  expect(run).not.toHaveBeenCalled();
});

test("a card that arrives during a call reaches the voice, and those already there do not", async () => {
  await fetch(`${live.address}/setup`);
  const updates = await fetch(`${live.address}/updates`);
  const reader = updates.body?.pipeThrough(new TextDecoderStream()).getReader();
  expect((await reader?.read())?.value).toBe(":\n\n");
  cards.push({ id: "c2", title: "The site is live", actions: [] });
  const news = (await reader?.read())?.value ?? "";
  expect(JSON.parse(news.slice("data: ".length))).toMatchObject({
    aloud: true,
    text: expect.stringContaining("The site is live"),
  });
  await reader?.cancel();
}, 10_000);
