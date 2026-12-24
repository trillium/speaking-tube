import { z } from "zod";
import type { Infinitary, WindowCommand } from "../infinitary.ts";
import type { Sessions } from "./desk.ts";
import type { Outgoing } from "./outgoing.ts";
import { plainText, type Summarize } from "./summaries.ts";
import type { Update } from "./updates.ts";

const cardsSchema = z.array(
  z.object({
    id: z.string(),
    title: z.string(),
    actions: z.array(z.object({ label: z.string().optional() })).default([]),
    /** The card's words as HTML, which the summary reads. */
    body: z.string().optional(),
    /** The person put it aside, off the stack the window shows. */
    minimized: z.boolean().optional(),
  }),
);
export type WaitingCard = z.infer<typeof cardsSchema>[number];

/**
 * How many titles the voice is given at once. A real window held 232 cards, 190 of them put aside:
 * with every title in its prompt, the model took 11 s to start an answer, and the caller had moved on.
 */
export const TITLES_TOLD = 10;

/** What the voice knows of the waiting cards: how many, and the first titles the window shows. */
export type CardsTold = {
  shown: number;
  asking: number;
  putAside: number;
  first: { title: string; asks: boolean }[];
};

export function cardsTold(cards: readonly WaitingCard[]): CardsTold {
  const shown = cards.filter(({ minimized }) => !minimized);
  return {
    shown: shown.length,
    asking: shown.filter(({ actions }) => actions.length > 0).length,
    putAside: cards.length - shown.length,
    first: shown
      .slice(0, TITLES_TOLD)
      .map(({ title, actions }) => ({ title, asks: actions.length > 0 })),
  };
}

/** What the live voice uses of Infinitary, so a test can stand in for the window. */
export type Window = Pick<Infinitary, "invoke" | "commands" | "run" | "converse">;

export async function waitingCards(window: Window): Promise<WaitingCard[]> {
  return cardsSchema.parse(await window.invoke("inf:cards:list"));
}

/** A card with buttons asks something. One without tells something. */
export function updateOf(card: WaitingCard): Update {
  return { kind: card.actions.length > 0 ? "needs-you" : "finished", title: card.title };
}

/**
 * What the voice says of a card that arrives: a short summary from the local model that ends by
 * saying whether the card asks for a choice, which the card's buttons decide and the model does not.
 * Without a model, or when it fails, the voice gets the title alone.
 */
export async function summarized(card: WaitingCard, summarize?: Summarize): Promise<Update> {
  const update = updateOf(card);
  if (!summarize) return update;
  const buttons = card.actions.flatMap(({ label }) => (label ? [`"${label}"`] : []));
  try {
    const gist = await summarize(
      [
        `Card title: ${card.title}`,
        `Card text: ${plainText(card.body ?? "")}`,
        buttons.length > 0 ? `Its buttons: ${buttons.join(", ")}` : "",
      ].join("\n"),
    );
    const asks =
      card.actions.length > 0 ? "It asks you to choose something." : "It asks nothing of you.";
    return { ...update, summary: `${asks} ${gist}` };
  } catch (error) {
    console.error("Could not summarize the card:", error);
    return update;
  }
}

/** `answer` goes to the voice. `shown` is what the page says happened, whatever the voice says. */
export type Done = { answer: unknown; shown?: string };

type Tool = {
  name: string;
  description: string;
  /** Given the names of the window's commands. */
  parameters(commands: string[]): object;
  run(window: Window, input: unknown, outgoing: Outgoing, sessions?: Sessions): Promise<Done>;
};

const inputSchema = z.object({ command: z.string() });
const wordsSchema = z.object({ words: z.string() });

/**
 * The window's commands that press a card's buttons: its choices, a note's Done and Decline, which
 * Infinitary lists as WINDOW_PRESS_COMMANDS. The window runs them from outside as their keys would,
 * and this program's door has full access, so a choice such as Merge is one command away. A call
 * also hears the room: sounds nobody meant as requests have reached the voice as words. So the voice
 * never gets them, and only the person answers a card, in the window.
 */
export const ANSWERS_A_CARD: ReadonlySet<string> = new Set([
  "cards.choice-1",
  "cards.choice-2",
  "cards.choice-3",
  "cards.choice-4",
  "cards.done",
  "cards.decline",
]);
const ANSWER_REFUSAL = "Only the user answers a card, in the window.";

/** What the voice can do: read the waiting cards, move the window, offer words to the first mate or a waiting session; never answer a card. */
export const tools: readonly Tool[] = [
  {
    name: "list_cards",
    description:
      "Counts the cards waiting for the user and gives the first titles the window shows, with whether each one asks for a choice.",
    parameters: () => ({ type: "object", properties: {} }),
    async run(window) {
      return { answer: cardsTold(await waitingCards(window)) };
    },
  },
  {
    name: "message_first_mate",
    description:
      "The user is speaking to the first mate: they said tell, ask or message the first mate something. Pass what they want to say, copied exactly from their words, without the part that addresses the first mate. Nothing is sent by this: it gives you the read-back to say, and the app sends only after the user says yes.",
    parameters: () => ({
      type: "object",
      properties: { words: { type: "string" } },
      required: ["words"],
    }),
    async run(_window, input, outgoing) {
      return outgoing.propose(wordsSchema.parse(input).words);
    },
  },
  {
    name: "answer_session",
    description:
      "A working session is waiting for the user at the voice desk, and the user answers it: they said what to tell it, or answered its question. Pass their answer, copied exactly from their words. Nothing is sent by this: it gives you the read-back to say, and the app sends only after the user says yes.",
    parameters: () => ({
      type: "object",
      properties: { words: { type: "string" } },
      required: ["words"],
    }),
    async run(_window, input, outgoing, sessions) {
      const waiting = sessions?.waiting;
      if (!waiting)
        return { answer: { error: "No session is waiting for an answer. Tell the user so." } };
      return outgoing.propose(wordsSchema.parse(input).words, {
        to: "session",
        turn: waiting.id,
        who: `the ${waiting.speaker} session`,
      });
    },
  },
  {
    name: "use_window",
    description: "Does one thing in the app's window for the user.",
    parameters: (commands) => ({
      type: "object",
      properties: { command: { type: "string", enum: commands } },
      required: ["command"],
    }),
    async run(window, input) {
      const { command } = inputSchema.parse(input);
      const named = (await window.commands()).filter(({ label }) => label === command);
      const allowed = named.filter(({ id }) => !ANSWERS_A_CARD.has(id));
      if (named.length > 0 && allowed.length === 0)
        return {
          answer: { ran: false, message: ANSWER_REFUSAL },
          shown: `Did not run: ${command}. ${ANSWER_REFUSAL}`,
        };
      const match = allowed.find(({ refusal }) => !refusal) ?? allowed[0];
      if (!match) return { answer: { error: "The window has no such command." } };
      const { ran, message } = match.refusal
        ? { ran: false, message: match.refusal }
        : await window.run(match.id);
      return {
        answer: { ran, message },
        shown: ran ? `Ran: ${match.label}` : `Did not run: ${match.label}. ${message}`,
      };
    },
  },
];

export type ToolCard = Pick<Tool, "name" | "description"> & { parameters: object };

/**
 * The tools as the page hands them to the voice. Every command it may use goes in by name, also those
 * refused right now: a call outlasts what is on screen, and a small model chooses well from names.
 */
export function toolCards(commands: readonly WindowCommand[]): ToolCard[] {
  const usable = commands.filter(({ id }) => !ANSWERS_A_CARD.has(id));
  const labels = [...new Set(usable.map(({ label }) => label))];
  return tools.map(({ name, description, parameters }) => ({
    name,
    description,
    parameters: parameters(labels),
  }));
}
