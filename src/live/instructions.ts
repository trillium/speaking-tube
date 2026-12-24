/**
 * How the voice behaves on a call.
 *
 * Adapted from Happier (MIT, see LICENSE-happier), commit 28a25884:
 * packages/agents/src/voice/voiceAgentPrompt.ts, and the start of a call from
 * apps/ui/sources/voice/context/voiceHooks.ts. Its sessions and 42 actions are gone; the rules that
 * make a voice pleasant to talk to are kept.
 */
import type { WindowCommand } from "../infinitary.ts";
import { type CardsTold, cardsTold, type WaitingCard } from "./tools.ts";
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
- Ask one short question when a request is unclear.
- When the user only tells you to stop, such as "Okay, stop.", say "Okay." and nothing else. A request that also says stop is still that request.`;

const acting = `How to act:
- Saying it does not do it. Only a use_window call moves the window, so every request to go somewhere, show, open, scroll or find starts with that call, each time, also right after you were talked over. Speak after it ran.`;

const tellingTheFirstMate = `Speaking to the first mate:
- When the user tells, asks or messages the first mate something ("tell the first mate to hold the release until Monday"), call message_first_mate with their words as they said them, left of the part that addresses the first mate ("hold the release until Monday"). Then say exactly the read-back it gives you, word for word, and nothing else.
- The app sends it only after the user says yes, and then tells you. The app holds your reply to the user's answer to the read-back and says the outcome itself. Never say it was sent, on its way or done unless the app's message says so. If the user says only no or change it, say "Okay, say it again." If they instead say a new or changed message to the first mate, treat it as a new request: call message_first_mate with those words.
- Never reword, shorten or add to the user's words in what you pass on.`;

const answeringSessions = `Working sessions:
- Agents such as Claude Code and pi leave their finished turns at the voice desk. When one waits for the user, an event gives its summary and you say it as told. The user's answer to it goes to that session, not to the first mate.
- When the user answers it, call answer_session with their words exactly as they said them. Then say exactly the read-back it gives you, word for word, and nothing else. The app sends it only after the user says yes, and says the outcome itself, as for a message to the first mate.
- If no session waits, answer_session says so: tell the user plainly. Never say an answer reached a session unless the app's message says so.`;

const rest = `- The window always shows something, so never ask which card or page the user means.
- You know how many cards waited when the call began and the first few titles, and events tell you of new ones. Call list_cards when one may have been answered since.
- When many cards wait, say how many and name the first two or three.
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
  const meant = meanings.length > 0 ? `\n- ${meanings.join(" ")}` : "";
  return `${speaking}\n\n${acting}${meant}\n${rest}\n\n${tellingTheFirstMate}\n\n${answeringSessions}\n\nCards waiting as the call began: ${cardsText(cardsTold(cards))}`;
}

function cardsText({ shown, asking, putAside, first }: CardsTold): string {
  if (shown + putAside === 0) return "None.";
  const aside = putAside > 0 ? `, and ${putAside} more the user put aside` : "";
  const counts = `${shown} in the window, ${asking} of them asking for a choice${aside}.`;
  if (first.length === 0) return counts;
  const which =
    first.length < shown ? `The first ${first.length}, as the window shows them:` : "They are:";
  const list = first.map(
    ({ title, asks }) => `- "${title}" (${asks ? "asks for a choice" : "a note"})`,
  );
  return [counts, which, ...list].join("\n");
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
