const WAIT_MS = 2000;

/**
 * Passes what the person said to the page's server, in order, and lets a tool call wait for the
 * words it is about. The speech server writes a turn down while the voice already answers it, so a
 * tool call can come before the words it needs.
 */
export class Outbox {
  readonly #post: (text: string) => Promise<unknown>;
  #turns = 0;
  #written = 0;
  #chain: Promise<unknown> = Promise.resolve();
  #woken = new Set<() => void>();

  constructor(post: (text: string) => Promise<unknown>) {
    this.#post = post;
  }

  /** A new call: turns of an earlier one that were never written down no longer count. */
  reset(): void {
    this.#turns = 0;
    this.#written = 0;
  }

  /** The person finished a turn; its words follow. */
  turn(): void {
    this.#turns++;
  }

  written(text: string): void {
    this.#written++;
    this.#chain = this.#chain.then(() => this.#post(text)).catch(console.error);
    for (const wake of this.#woken) wake();
  }

  /** Waits until every turn so far is written down and passed on, or a moment passes. */
  async settled(): Promise<void> {
    if (this.#written < this.#turns) {
      await new Promise<void>((resolve) => {
        const done = () => {
          if (this.#written < this.#turns) return;
          this.#woken.delete(done);
          clearTimeout(timer);
          resolve();
        };
        const timer = setTimeout(() => {
          this.#woken.delete(done);
          resolve();
        }, WAIT_MS);
        this.#woken.add(done);
      });
    }
    await this.#chain;
  }
}
