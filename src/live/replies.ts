import { z } from "zod";
import type { Window } from "./tools.ts";

const threadSchema = z.object({
  rounds: z.array(
    z.object({
      id: z.string(),
      reply: z.object({ text: z.string(), problem: z.boolean().optional() }).nullish(),
    }),
  ),
});

/** A reply of the first mate to something the person said. */
export type Reply = { id: string; text: string; problem: boolean };

const ROUNDS_READ = 5;

export async function recentReplies(window: Window): Promise<Reply[]> {
  const thread = threadSchema.parse(
    await window.invoke("inf:conversation:thread", { limit: ROUNDS_READ }),
  );
  return thread.rounds.flatMap(({ id, reply }) =>
    reply?.text.trim() ? [{ id, text: reply.text.trim(), problem: reply.problem === true }] : [],
  );
}

/**
 * Finds the replies that are new and whole. The first look only learns what is already there. A
 * reply is spoken once its words held still for two looks, since the first mate writes it as it goes.
 */
export class NewReplies {
  #seen = new Map<string, string>();
  #told = new Set<string>();
  #first = true;

  look(replies: readonly Reply[]): Reply[] {
    const fresh: Reply[] = [];
    for (const reply of replies) {
      if (this.#first) this.#told.add(reply.id);
      else if (!this.#told.has(reply.id) && this.#seen.get(reply.id) === reply.text) {
        this.#told.add(reply.id);
        fresh.push(reply);
      }
    }
    this.#seen = new Map(replies.map(({ id, text }) => [id, text]));
    this.#first = false;
    return fresh;
  }
}
