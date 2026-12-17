/**
 * Starts and ends one call at a time.
 *
 * Adapted from Happier (MIT, see ../LICENSE-happier), commit 28a25884:
 * apps/ui/sources/realtime/RealtimeSession.ts and RealtimeVoiceSession.web.tsx.
 * Kept: one start at a time, a stop that never waits for a stuck start, and ending a call that
 * connects after it was stopped. Left out: billing, tokens, time limits and the settings store.
 */
export type Call = { end(): void | Promise<void> };

const STUCK_START_MS = 1000;

export class LiveSession<T extends Call> {
  readonly #open: (signal: AbortSignal) => Promise<T>;
  #starting: Promise<T | undefined> | undefined;
  #abort: AbortController | undefined;
  #call: T | undefined;

  constructor(open: (signal: AbortSignal) => Promise<T>) {
    this.#open = open;
  }

  get call(): T | undefined {
    return this.#call;
  }

  /** Answers the open call, or undefined when a stop came first. A second start joins the first. */
  start(): Promise<T | undefined> {
    if (this.#call) return Promise.resolve(this.#call);
    if (this.#starting) return this.#starting;
    const abort = new AbortController();
    const starting = this.#begin(abort.signal).finally(() => {
      if (this.#starting === starting) this.#starting = undefined;
    });
    this.#abort = abort;
    this.#starting = starting;
    return starting;
  }

  async #begin(signal: AbortSignal): Promise<T | undefined> {
    try {
      const call = await this.#open(signal);
      if (signal.aborted) {
        await call.end();
        return undefined;
      }
      this.#call = call;
      return call;
    } catch (error) {
      // A start that was stopped has nothing to report.
      if (signal.aborted) return undefined;
      throw error;
    }
  }

  async stop(): Promise<void> {
    this.#abort?.abort();
    const starting = this.#starting;
    if (starting) {
      const waited = new Promise((resolve) => setTimeout(resolve, STUCK_START_MS));
      await Promise.race([starting, waited]);
      // Still stuck: forget it, so the next start is a new one. It ends itself if it ever connects.
      if (this.#starting === starting) this.#starting = undefined;
    }
    const call = this.#call;
    this.#call = undefined;
    await call?.end();
  }
}
