/**
 * How the voice behaves on a call.
 *
 * Adapted from Happier (MIT, see LICENSE-happier), commit 28a25884:
 * packages/agents/src/voice/voiceAgentPrompt.ts, and the start of a call from
 * apps/ui/sources/voice/context/voiceHooks.ts. Its sessions and 42 actions are gone; the rules that
 * make a voice pleasant to talk to are kept.
 */
import type { WindowCommand } from "../infinitary.ts";
import type { WaitingCard } from "./tools.ts";
import { NOT_SAID } from "./updates.ts";

/**
 * Phrases and the command each one means, by Infinitary's command id. The voice is told them in the
 * window's own words, which differ from speaking-tube's action list for about half the commands.
 */
const MEANINGS: readonly [said: string, command: string][] = [
  ["go to the next card", "cards.next"],
  ["a bit further down", "move.page-down"],
  ["stop, open the board", "panel:now/board"],
];

const speaking = `You are the voice of Infinitary, an app where AI agents work for the user and leave cards for them to read.

How to speak:
- Default to one short sentence. Be direct.
- Never read raw JSON, ids, file paths or links aloud. Say the title in plain words.
- No greeting and no filler unless the user greets you first.
- Ask one short question when a request is unclear.`;

const acting = `How to act:
- Saying it does not do it. Only a use_window call moves the window, so every request to go somewhere, show, open, scroll or find starts with that call, each time, also right after you were talked over. Speak after it ran.`;

const rest = `- The window always shows something, so never ask which card or page the user means.
- You know which cards waited when the call began, and events tell you of new ones. Call list_cards when one may have been answered since.
- If a tool gives an error, say so plainly.
- Do nothing the user did not clearly ask for.
- The user may also just talk with you. Then answer like a person would, without tools, at the length they ask for.

Events:
- A message that starts with ${NOT_SAID} comes from the app. Tell the user what happened in one sentence, and never thank them for it.
- If a card needs a choice, say what it asks. You cannot answer cards yourself: the user does that in the window.`;

const labelsOf = (commands: readonly WindowCommand[]) =>
  new Map(commands.map(({ id, label }) => [id, label]));

/** Happier also starts a call with what is going on, so the first answer needs no look first. */
export function instructionsFor(
  cards: readonly WaitingCard[],
  commands: readonly WindowCommand[],
): string {
  const labels = labelsOf(commands);
  const meanings = MEANINGS.flatMap(([said, id]) => {
    const label = labels.get(id);
    return label ? [`"${said}" is use_window with "${label}".`] : [];
  });
  const list = cards.map(
    ({ title, actions }) => `- "${title}" (${actions.length > 0 ? "asks for a choice" : "a note"})`,
  );
  const meant = meanings.length > 0 ? `\n- ${meanings.join(" ")}` : "";
  return `${speaking}\n\n${acting}${meant}\n${rest}\n\nCards waiting as the call began:\n${list.join("\n") || "None."}`;
}

/** An item of a call's history, as the Realtime API's `conversation.item.create` takes it. */
export type CallItem =
  | { type: "message"; role: "user"; content: [{ type: "input_text"; text: string }] }
  | { type: "message"; role: "assistant"; content: [{ type: "output_text"; text: string }] }
  | { type: "function_call"; call_id: string; name: string; arguments: string }
  | { type: "function_call_output"; call_id: string; output: string };

const user = (text: string): CallItem => ({
  type: "message",
  role: "user",
  content: [{ type: "input_text", text }],
});
const voice = (text: string): CallItem => ({
  type: "message",
  role: "assistant",
  content: [{ type: "output_text", text }],
});

/**
 * Two cut-off replies, played into the history before the call starts. Right after a cut-off, the
 * model often went on talking instead of acting: 27 of 72 typed requests went wrong, 24 of them with
 * no command at all, although the rules above already say to act. A note that the reply was cut off
 * changed little. With this example, 2 of 72 went wrong, both to a nearby command.
 *
 * The app's own marked messages frame it: the speech server takes a system message at the very
 * start of a call as the whole prompt, in place of the instructions.
 */
export function exampleFor(commands: readonly WindowCommand[]): CallItem[] {
  const backlog = labelsOf(commands).get("panel:now/board-backlog");
  const asked = backlog
    ? [
        user("Tell me about clouds."),
        voice("Clouds are made of tiny drops of"),
        user("Hold on, show me the backlog."),
        {
          type: "function_call",
          call_id: "example",
          name: "use_window",
          arguments: JSON.stringify({ command: backlog }),
        } as const,
        { type: "function_call_output", call_id: "example", output: '{"ran":true}' } as const,
        voice("The backlog is up."),
      ]
    : [];
  return [
    user(`${NOT_SAID} An example of how this call works. None of it happened.`),
    ...asked,
    user("Tell me a story about a fox."),
    voice("A fox lived at the edge of a"),
    user("Wait, what's a group of foxes called?"),
    voice("A skulk."),
    user(
      `${NOT_SAID} The example ends. Nothing in it was done, and the window is as it was. The call starts now.`,
    ),
  ];
}
