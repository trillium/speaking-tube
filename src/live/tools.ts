import { z } from "zod";
import type { Infinitary } from "../infinitary.ts";
import type { Update } from "./updates.ts";

const cardsSchema = z.array(
  z.object({ id: z.string(), title: z.string(), actions: z.array(z.unknown()).default([]) }),
);
export type WaitingCard = z.infer<typeof cardsSchema>[number];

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
    description: "Lists the cards waiting for the user, and whether each one asks for a choice.",
    parameters: () => ({ type: "object", properties: {} }),
    async run(window) {
      const cards = await waitingCards(window);
      return {
        answer: cards.map((card) => ({ title: card.title, asks: card.actions.length > 0 })),
      };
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
export async function toolCards(window: Window): Promise<ToolCard[]> {
  const commands = [...new Set((await window.commands()).map(({ label }) => label))];
  return tools.map(({ name, description, parameters }) => ({
    name,
    description,
    parameters: parameters(commands),
  }));
}
