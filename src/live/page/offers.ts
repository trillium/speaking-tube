/**
 * Whether the server's answer ends the hold's wait for a yes. The answer to a cut or refused
 * read-back does not: the person's next turn, which may be that yes, is still its answer.
 */
export function endsAnswerWait(
  from: "readback" | "heard",
  answer: { line?: string; note?: unknown },
): boolean {
  return from === "heard" && Boolean(answer.line || answer.note);
}

/**
 * Counts the offers a call has made, so a silent "not sent" note about an offer that a newer one
 * has replaced is dropped: said again at once, the same words would make the note read as being
 * about the offer that really waits for its yes.
 */
/**
 * What to tell the voice once the server has answered. A cut read-back's note arrives while the
 * person is still talking: queued then, it would sit ahead of the voice's answer to the turn that
 * cut it, so it waits for the next answer and is told after the voice has been released.
 */
export function afterAnswer<T>(
  from: "readback" | "heard",
  note: T | undefined,
  waiting: T | undefined,
): { tellNow: T[]; waiting: T | undefined } {
  if (from === "readback") return { tellNow: [], waiting: note ?? waiting };
  return {
    tellNow: [note, waiting].filter((item): item is T => item !== undefined),
    waiting: undefined,
  };
}

export class Offers {
  #started = 0;

  /** The voice offered words to send. */
  started(): void {
    this.#started++;
  }

  /** For a note queued now: true once a newer offer has started. */
  replacedSince(): () => boolean {
    const then = this.#started;
    return () => this.#started !== then;
  }
}
