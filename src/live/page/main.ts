import type { Setup } from "../server.ts";
import type { Done } from "../tools.ts";
import type { Told } from "../updates.ts";
import { LiveCall } from "./call.ts";
import { afterAnswer, endsAnswerWait, Offers } from "./offers.ts";
import { Outbox } from "./outbox.ts";
import { LiveSession } from "./session.ts";
import type { Line } from "./transcript.ts";
import { offersWords } from "./words.ts";

const button = document.querySelector("button") as HTMLButtonElement;
const state = document.querySelector("output") as HTMLOutputElement;
const said = document.querySelector("ol") as HTMLOListElement;
const audio = new Audio();

function show(text: string, inCall: boolean): void {
  state.textContent = text;
  button.textContent = inCall ? "End call" : "Start call";
}

function showLines(lines: Line[]): void {
  said.replaceChildren(
    ...lines.map(({ who, text }) => {
      const line = document.createElement("li");
      line.className = who;
      line.textContent = text;
      return line;
    }),
  );
  said.lastElementChild?.scrollIntoView({ block: "end" });
}

/** Read for each call, since an update of Infinitary can change its commands. */
async function readSetup(): Promise<Setup> {
  outbox.reset();
  const answer = await fetch("/setup");
  if (!answer.ok) throw new Error("Infinitary did not answer.");
  return answer.json();
}

const postJson = (path: string, body: unknown) =>
  fetch(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

/** What the page's server decided about words to send, as the page shows it and the voice hears it. */
async function applyHeard(answer: Response, from: "readback" | "heard"): Promise<void> {
  const body = (await answer.json()) as { line?: string; note?: Told; unsent?: true };
  const { line, note } = body;
  if (line) session.call?.note(line);
  if (endsAnswerWait(from, body)) session.call?.offerEnded();
  // First, so the voice answers the person before it is told of a note about the offer.
  session.call?.release(note?.aloud === true);
  const next = afterAnswer(
    from,
    note && { note, skip: note.unsent ? offers.replacedSince() : undefined },
    waiting,
    note?.aloud === true,
  );
  waiting = next.waiting;
  if (from === "heard" && body.unsent) session.call?.awaitYes();
  for (const { note: told, skip } of next.tellNow) session.call?.tell(told, skip);
}

const offers = new Offers();
let waiting: { note: Told; skip: (() => boolean) | undefined } | undefined;

const outbox = new Outbox(async (text) => applyHeard(await postJson("/heard", { text }), "heard"));

async function runTool(name: string, input: unknown, proceed: () => boolean): Promise<Done> {
  // The words a message is cut from must have reached the server first.
  if (offersWords(name)) {
    await outbox.settled();
    if (!proceed()) return { answer: { ignored: "The app answers this turn." } };
    // After the wait, so a note from the words just before this offer is queued first.
    offers.started();
  }
  const answer = await fetch("/tool", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ name, input }),
  });
  return answer.json();
}

const session = new LiveSession(async (signal) =>
  LiveCall.open(
    {
      ...(await readSetup()),
      runTool,
      onTurn: () => outbox.turn(),
      onHeard: (text) => outbox.written(text),
      onReadBack: async (status, said) =>
        applyHeard(await postJson("/readback", { status, said }), "readback"),
      audio,
      onLines: showLines,
      onSpeaking: (speaking) => show(speaking ? "Speaking" : "Listening", true),
      onDropped: () => void hangUp("The call dropped"),
      onError: (message) => show(message, true),
    },
    signal,
  ),
);

let wanted = false;

async function hangUp(why: string): Promise<void> {
  wanted = false;
  waiting = undefined;
  await session.stop();
  await postJson("/hangup", {}).catch(console.error);
  show(why, false);
}

button.addEventListener("click", async () => {
  if (wanted) return hangUp("Not in a call");
  wanted = true;
  show("Connecting", true);
  try {
    if (await session.start()) show("Listening", true);
  } catch (error) {
    wanted = false;
    // The server counts the call from its setup read, before the microphone and voice connect.
    postJson("/hangup", {}).catch(console.error);
    show(error instanceof Error ? error.message : "The call did not start", false);
  }
});

// A closed tab hangs up too, so the server stops summarizing for nobody.
addEventListener("pagehide", () =>
  navigator.sendBeacon("/hangup", new Blob(["{}"], { type: "application/json" })),
);

new EventSource("/updates").addEventListener("message", ({ data }) => {
  const told = JSON.parse(data) as Told;
  // The offer expired: the app still answers a yes with "Nothing was sent" for another while.
  if (told.unsent) session.call?.awaitYes(true);
  session.call?.tell(told, told.unsent ? offers.replacedSince() : undefined);
});
