import { z } from "zod";
import type { Window } from "./tools.ts";

const threadSchema = z.object({
  rounds: z.array(
    z.object({
      id: z.string(),
      reply: z.object({ text: z.string() }).nullish(),
    }),
  ),
});

/** A reply of the first mate to something the person said. */
export type Reply = { id: string; text: string };

const ROUNDS_READ = 5;

export async function recentReplies(window: Window): Promise<Reply[]> {
  const thread = threadSchema.parse(
    await window.invoke("inf:conversation:thread", { limit: ROUNDS_READ }),
  );
  return thread.rounds.flatMap(({ id, reply }) =>
    reply?.text.trim() ? [{ id, text: reply.text.trim() }] : [],
  );
}

/**
 * Finds the replies that are new. The first look only learns what is already there. A reply is told
 * by its id and words together: Infinitary writes a round's line once, at the end of its turn, and a
 * receipt or failure line for a message can later be replaced by the real reply.
 */
export class NewReplies {
  #told = new Set<string>();
  #first = true;

  look(replies: readonly Reply[]): Reply[] {
    const fresh = replies.filter(({ id, text }) => !this.#told.has(`${id}\n${text}`));
    for (const { id, text } of replies) this.#told.add(`${id}\n${text}`);
    const found = this.#first ? [] : fresh;
    this.#first = false;
    return found;
  }
}
