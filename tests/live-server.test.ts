import { once } from "node:events";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import { text } from "node:stream/consumers";
import { afterAll, beforeAll, expect, test, vi } from "vitest";
import { type Live, serveLive } from "../src/live/server.ts";

const cards = [{ id: "c1", title: "Pick a name", actions: [{ id: "a" }] }];
const run = vi.fn(async (_command: string) => ({ ran: true, message: "ran" }));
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
      invoke: async () => cards,
      commands: async () => [
        { id: "cards.next", label: "Next card" },
        { id: "cards.sound", label: "Play the sound", refusal: "There is none" },
        { id: "panel:now/board-backlog", label: "Backlog" },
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
  expect(tools[1].parameters.properties.command.enum).toEqual([
    "Next card",
    "Play the sound",
    "Backlog",
  ]);
});

// Infinitary's window names about half its commands otherwise than speaking-tube's action list.
test("the voice is taught with the names this window gives its commands", async () => {
  const { instructions, example } = await (await fetch(`${live.address}/setup`)).json();
  expect(instructions).toContain('"go to the next card" is use_window with "Next card".');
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
  expect(await use("list_cards")).toEqual({ answer: [{ title: "Pick a name", asks: true }] });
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
