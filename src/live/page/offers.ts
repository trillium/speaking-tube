/**
 * Counts the offers a call has made, so a silent "not sent" note about an offer that a newer one
 * has replaced is dropped: said again at once, the same words would make the note read as being
 * about the offer that really waits for its yes.
 */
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
