/** Long enough for a reply to begin after the person stops, so an update never takes its place. */
const SETTLE_MS = 2000;

export type Sound = "person" | "reply" | "playback" | "tool";

/**
 * Holds what the voice should bring up until nobody is talking. Happier has no such wait because
 * ElevenLabs' service does it. The speech server here leaves the moment to the page.
 */
export class Quiet {
  readonly #busy = new Set<Sound>();
  readonly #held: (() => void)[] = [];
  #timer: ReturnType<typeof setTimeout> | undefined;

  set(sound: Sound, on: boolean): void {
    if (on) this.#busy.add(sound);
    else this.#busy.delete(sound);
    this.#settle();
  }

  /** Runs each in turn. One that makes the voice speak holds back the next until it is done. */
  whenQuiet(run: () => void): void {
    this.#held.push(run);
    if (this.#timer === undefined) this.#settle();
  }

  clear(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#held.length = 0;
    this.#busy.clear();
  }

  #settle(): void {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    if (this.#busy.size > 0 || this.#held.length === 0) return;
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#held.shift()?.();
      this.#settle();
    }, SETTLE_MS);
  }
}
