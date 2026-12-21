import { z } from "zod";
import type { Infinitary, WindowCommand } from "../infinitary.ts";
import type { Update } from "./updates.ts";

const cardsSchema = z.array(
  z.object({
    id: z.string(),
    title: z.string(),
    actions: z.array(z.unknown()).default([]),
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
export type Window = Pick<Infinitary, "invoke" | "commands" | "run">;

export async function waitingCards(window: Window): Promise<WaitingCard[]> {
  return cardsSchema.parse(await window.invoke("inf:cards:list"));
}

/** A card with buttons asks something. One without tells something. */
export function updateOf(card: WaitingCard): Update {
  return { kind: card.actions.length > 0 ? "needs-you" : "finished", title: card.title };
}

/** `answer` goes to the voice. `shown` is what the page says happened, whatever the voice says. */
export type Done = { answer: unknown; shown?: string };

type Tool = {
  name: string;
  description: string;
  /** Given the names of the window's commands. */
  parameters(commands: string[]): object;
  run(window: Window, input: unknown): Promise<Done>;
};

const inputSchema = z.object({ command: z.string() });

/**
 * What the voice can do. Infinitary refuses commands that answer a card when they come from outside
 * its window, so nothing here can approve, merge or send for the person.
 */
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
      const match = named.find(({ refusal }) => !refusal) ?? named[0];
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
 * The tools as the page hands them to the voice. Every command goes in by name, also those refused
 * right now: a call outlasts what is on screen, and a small model chooses well from names.
 */
export function toolCards(commands: readonly WindowCommand[]): ToolCard[] {
  const labels = [...new Set(commands.map(({ label }) => label))];
  return tools.map(({ name, description, parameters }) => ({
    name,
    description,
    parameters: parameters(labels),
  }));
}
