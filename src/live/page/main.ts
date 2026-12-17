import type { Done, ToolCard } from "../tools.ts";
import type { Told } from "../updates.ts";
import { LiveCall } from "./call.ts";
import { LiveSession } from "./session.ts";
import type { Line } from "./transcript.ts";

const button = document.querySelector("button") as HTMLButtonElement;
const state = document.querySelector("output") as HTMLOutputElement;
const said = document.querySelector("ol") as HTMLOListElement;
const audio = new Audio();

type Setup = { instructions: string; tools: ToolCard[] };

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
  const answer = await fetch("/setup");
  if (!answer.ok) throw new Error("Infinitary did not answer.");
  return answer.json();
}

async function runTool(name: string, input: unknown): Promise<Done> {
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
  await session.stop();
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
    show(error instanceof Error ? error.message : "The call did not start", false);
  }
});

new EventSource("/updates").addEventListener("message", ({ data }) =>
  session.call?.tell(JSON.parse(data) as Told),
);
