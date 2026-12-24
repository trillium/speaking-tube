import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import type { AddressInfo } from "node:net";
import { dirname, join } from "node:path";
import { text as text_ } from "node:stream/consumers";
import { fileURLToPath } from "node:url";
import { z } from "zod";
import { type Desk, Sessions, type SessionTurn } from "./desk.ts";
import { type CallItem, exampleFor, instructionsFor } from "./instructions.ts";
import { type Counts, Outgoing, type Target } from "./outgoing.ts";
import { NewReplies, type Reply, recentReplies } from "./replies.ts";
import type { Summarize } from "./summaries.ts";
import {
  type Done,
  summarized,
  type ToolCard,
  toolCards,
  tools,
  type WaitingCard,
  type Window,
  waitingCards,
} from "./tools.ts";
import { type Speaks, tell, type Update } from "./updates.ts";

const CARDS_EVERY_MS = 3000;
/** How long one look at the voice desk may wait for news. */
const DESK_WAIT_S = 25;
/** After an offer ends, so that what it leaves to say is said before the updates it held back. */
const RELEASE_HELD_MS = 1000;
const heardSchema = z.object({ text: z.string() });
const readBackSchema = z.object({ status: z.enum(["spoken", "cut"]), said: z.string() });
const here = import.meta.dirname;
const kit = join(dirname(fileURLToPath(import.meta.resolve("@openai/agents-realtime"))), "bundle");

const toolCallSchema = z.object({ name: z.string(), input: z.unknown() });

export type LiveOptions = {
  window: Window;
  /** The speech server: anything that answers calls the way OpenAI's Realtime API does. */
  speech: string;
  port?: number;
  speaks?: Speaks;
  /** Writes the short spoken summaries. Without it the voice sums up a title itself. */
  summarize?: Summarize;
  /** The voice desk. With it, a session's finished turn is said on the call and the answer goes back. */
  desk?: Desk;
};

/** What the page starts each call with. */
export type Setup = { instructions: string; tools: ToolCard[]; example: CallItem[] };

export type Live = {
  address: string;
  update(update: Update): void;
  /** What happened so far: read-backs said whole, messages sent, summaries made. */
  counts(): Counts & { summaries: number };
  close(): Promise<void>;
};

/** Serves the call page to this computer only, and stands between it, the voice and Infinitary. */
export async function serveLive(options: LiveOptions): Promise<Live> {
  const { window, speech, port = 0, speaks, summarize, desk } = options;
  const listeners = new Set<ServerResponse>();
  let summaries = 0;
  /** Nobody is told of cards and replies, nor are they summarized, unless a call is open. */
  let inCall = false;
  /** What arrived while a message waits for its yes: the voice would come between the two. */
  const held: Update[] = [];

  const push = (news: Update) => {
    const line = `data: ${JSON.stringify(tell(news, speaks))}\n\n`;
    for (const listener of listeners) listener.write(line);
  };
  const update = (news: Update) => (outgoing.pending ? held.push(news) : push(news));
  const sessions = desk && new Sessions(desk);
  const outgoing: Outgoing = new Outgoing(
    (words, target) => deliver(window, sessions, words, target),
    () => setTimeout(() => !outgoing.pending && held.splice(0).forEach(push), RELEASE_HELD_MS),
    (note) => {
      const line = `data: ${JSON.stringify(note)}\n\n`;
      for (const listener of listeners) listener.write(line);
    },
  );
  const announce = async (news: () => Promise<Update>) => {
    if (!inCall) return;
    const made = await news();
    if (made.summary) summaries++;
    update(made);
  };

  async function answer(request: IncomingMessage, response: ServerResponse): Promise<void> {
    const { pathname } = new URL(request.url ?? "/", "http://localhost");
    const send = (status: number, type: string, body: string | Buffer) =>
      void response.writeHead(status, { "content-type": type }).end(body);

    if (request.method === "POST") {
      // A page from elsewhere cannot send these two types without asking first, and is never let.
      const type = request.headers["content-type"];
      if (pathname === "/call" && type === "application/sdp") {
        const call = await fetch(new URL("/v1/realtime/calls", speech), {
          method: "POST",
          headers: { "content-type": type },
          body: await text_(request),
        });
        return send(call.status, call.headers.get("content-type") ?? "", await call.text());
      }
      if (pathname === "/tool" && type === "application/json") {
        const { name, input } = toolCallSchema.parse(JSON.parse(await text_(request)));
        return send(
          200,
          "application/json",
          JSON.stringify(await runTool(window, outgoing, sessions, name, input)),
        );
      }
      if (pathname === "/hangup" && type === "application/json") {
        inCall = false;
        outgoing.reset();
        held.length = 0;
        return send(200, "application/json", "{}");
      }
      if (pathname === "/heard" && type === "application/json") {
        const { text } = heardSchema.parse(JSON.parse(await text_(request)));
        return send(200, "application/json", JSON.stringify(await outgoing.heard(text)));
      }
      if (pathname === "/readback" && type === "application/json") {
        const { status, said } = readBackSchema.parse(JSON.parse(await text_(request)));
        return send(200, "application/json", JSON.stringify(outgoing.readBack(status, said)));
      }
      return send(404, "text/plain", "Not found");
    }
    if (pathname === "/")
      return send(200, "text/html", await readFile(join(here, "page/index.html")));
    if (pathname === "/setup") {
      // A call reads this as it starts. Nothing from an earlier one carries over.
      inCall = true;
      outgoing.reset();
      const [cards, commands] = await Promise.all([waitingCards(window), window.commands()]);
      const setup: Setup = {
        instructions: instructionsFor(cards, commands),
        tools: toolCards(commands),
        example: exampleFor(commands),
      };
      return send(200, "application/json", JSON.stringify(setup));
    }
    if (pathname === "/updates") {
      response.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-store" });
      response.write(":\n\n");
      listeners.add(response);
      request.once("close", () => listeners.delete(response));
      return;
    }
    const script = /^\/live\/((?:page\/)?\w+\.ts)$/.exec(pathname)?.[1];
    if (script) {
      const source = await readFile(join(here, script), "utf8");
      return send(200, "text/javascript", stripTypeScriptTypes(source));
    }
    const bundle = /^\/kit\/([\w-]+\.mjs)$/.exec(pathname)?.[1];
    if (bundle) return send(200, "text/javascript", await readFile(join(kit, bundle)));
    send(404, "text/plain", "Not found");
  }

  const server: Server = createServer((request, response) => {
    // Another name for this address is a page elsewhere trying to pass as this one.
    const { port } = server.address() as AddressInfo;
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(request.headers.host ?? ""))
      return void response.writeHead(403).end();
    answer(request, response).catch((error) => {
      console.error(error);
      if (!response.headersSent) response.writeHead(502, { "content-type": "text/plain" });
      response.end("The speech server did not answer.");
    });
  });
  server.listen(port, "127.0.0.1");
  await once(server, "listening");

  const stopCards = watchCards(
    window,
    (card) => void announce(() => summarized(card, summarize)).catch(console.error),
  );
  const stopReplies = watchReplies(
    window,
    (reply) =>
      void announce(async () => {
        const update: Update = { kind: "reply", title: reply.text };
        if (!summarize) return update;
        try {
          const gist = await summarize(`The first mate wrote to the user:\n${reply.text}`);
          return { ...update, summary: `The first mate replied. ${gist}` };
        } catch (error) {
          console.error("Could not summarize the reply:", error);
          return update;
        }
      }).catch(console.error),
  );
  const stopDesk =
    desk && sessions
      ? watchDesk(
          desk,
          sessions,
          () => inCall,
          (turn) =>
            update({
              kind: "session",
              title: `${turn.speaker} is waiting for you`,
              summary: `The ${turn.speaker} session says: ${turn.summary}`,
            }),
        )
      : () => {};
  return {
    address: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    update,
    counts: () => ({ ...outgoing.counts, summaries }),
    async close() {
      stopCards();
      stopReplies();
      stopDesk();
      server.closeAllConnections();
      server.close();
      await once(server, "close");
    },
  };
}

/** Words go to the first mate through the window's door, or to the session whose turn was read back. */
async function deliver(
  window: Window,
  sessions: Sessions | undefined,
  words: string,
  target: Target,
): Promise<void> {
  if (target.to === "first-mate") return window.converse(words);
  if (!sessions || !(await sessions.answer(target.turn, words)))
    throw new Error(
      "The session had stopped waiting, so it never got your words. They are in the desk's inbox.",
    );
}

/** A failure goes back to the voice as words, so it can say what went wrong. */
async function runTool(
  window: Window,
  outgoing: Outgoing,
  sessions: Sessions | undefined,
  name: string,
  input: unknown,
): Promise<Done> {
  try {
    const tool = tools.find((each) => each.name === name);
    if (!tool) throw new Error(`There is no tool named ${name}.`);
    return await tool.run(window, input, outgoing, sessions);
  } catch (error) {
    return { answer: { error: error instanceof Error ? error.message : "It failed." } };
  }
}

/** Reports each card that appears after the first look. */
function watchCards(window: Window, onNew: (card: WaitingCard) => void): () => void {
  let known: Set<string> | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  const look = async () => {
    try {
      const cards = await waitingCards(window);
      if (stopped) return;
      if (known) for (const card of cards) if (!known.has(card.id)) onNew(card);
      known = new Set(cards.map(({ id }) => id));
    } catch (error) {
      console.error("Could not read the waiting cards:", error);
    }
    if (!stopped) timer = setTimeout(look, CARDS_EVERY_MS);
  };
  void look();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/** Reports each reply of the first mate that comes after the first look. */
function watchReplies(window: Window, onReply: (reply: Reply) => void): () => void {
  const replies = new NewReplies();
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  const look = async () => {
    try {
      const found = replies.look(await recentReplies(window));
      if (!stopped) for (const reply of found) onReply(reply);
    } catch (error) {
      console.error("Could not read the first mate's replies:", error);
    }
    if (!stopped) timer = setTimeout(look, CARDS_EVERY_MS);
  };
  void look();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}

/**
 * Hands each turn the voice desk holds to the call, once, while a call is open. A turn that comes
 * while nobody is on a call stays with the desk, and is handed over when the next call starts.
 */
function watchDesk(
  desk: Desk,
  sessions: Sessions,
  inCall: () => boolean,
  speak: (turn: SessionTurn) => void,
): () => void {
  const told = new Set<string>();
  let timer: ReturnType<typeof setTimeout>;
  let stopped = false;
  let failing = false;
  let rev: number | undefined;
  /** A turn waits for a call: look without waiting for news, since a call may open at any moment. */
  let unspoken = false;
  const look = async () => {
    try {
      const wait = rev === undefined || unspoken;
      const state = await desk.state(wait ? undefined : rev, wait ? 0 : DESK_WAIT_S);
      if (stopped) return;
      rev = state.rev;
      failing = false;
      unspoken = await sessions.look(state, told, inCall, speak);
    } catch (error) {
      if (!failing) console.error("Could not read the voice desk:", error);
      failing = true;
      unspoken = true;
    }
    // Short waits only while something needs a look; the desk wakes a long wait itself.
    if (!stopped) timer = setTimeout(look, unspoken ? CARDS_EVERY_MS : 0);
  };
  void look();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
