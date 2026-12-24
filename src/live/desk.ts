/**
 * The voice desk's side of a call. The desk (speak's bin/voice-desk) takes each finished turn of a
 * Claude Code or pi session, writes a spoken summary of it, and waits for the answer. Its page is
 * one surface for that; the call is another: it says the summary, and the person's answer goes
 * back to the session that asked.
 */
import { z } from "zod";

const turnSchema = z.object({
  id: z.string(),
  session: z.string(),
  speaker: z.string(),
  /** Null while the desk is still writing it. */
  summary: z.string().nullable(),
});
const stateSchema = z.object({
  rev: z.number(),
  state: z.enum(["idle", "speaking", "listening"]),
  turn: turnSchema.nullable(),
  queued: z.number().default(0),
});
export type DeskState = z.infer<typeof stateSchema>;

/** A turn the desk has summarized and a session waits on. */
export type SessionTurn = { id: string; speaker: string; summary: string };

/** What the call uses of the desk, so a test can stand in for it. */
export type Desk = {
  /** The desk's state; with `since`, waits up to `waitS` seconds for a newer one. */
  state(since?: number, waitS?: number): Promise<DeskState>;
  /** The call said the summary: the desk opens the reply window. */
  spoken(turn: string): Promise<void>;
  /** The answer, to this turn only. False when the turn had already ended. */
  reply(turn: string, text: string): Promise<boolean>;
};

/** Where the desk listens unless told otherwise. */
export const DESK_ADDRESS = "http://127.0.0.1:8765";

export function httpDesk(base: string = DESK_ADDRESS): Desk {
  const post = async (path: string, body: unknown) => {
    const answer = await fetch(new URL(path, base), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!answer.ok) throw new Error(`The voice desk answered ${answer.status}.`);
    return answer.json() as Promise<Record<string, unknown>>;
  };
  return {
    async state(since, waitS = 0) {
      const url = new URL("/state", base);
      if (since !== undefined)
        url.search = new URLSearchParams({ since: `${since}`, wait: `${waitS}` }).toString();
      const answer = await fetch(url, { signal: AbortSignal.timeout(waitS * 1000 + 10_000) });
      if (!answer.ok) throw new Error(`The voice desk answered ${answer.status}.`);
      return stateSchema.parse(await answer.json());
    },
    async spoken(turn) {
      await post("/spoken", { turn });
    },
    async reply(turn, text) {
      return (await post("/reply", { turn, text })).delivered === true;
    },
  };
}

/** What the call knows of the session that waits for the person. */
export class Sessions {
  readonly #desk: Desk;
  #waiting: SessionTurn | undefined;

  constructor(desk: Desk) {
    this.#desk = desk;
  }

  /** The turn the call last spoke, while the desk still holds it open. */
  get waiting(): SessionTurn | undefined {
    return this.#waiting;
  }

  /** Delivers words to the turn the person was read back. False: the session had stopped waiting. */
  async answer(turn: string, text: string): Promise<boolean> {
    return this.#desk.reply(turn, text);
  }

  /**
   * Looks once. A turn with a summary that the call has not spoken is handed to `speak` when
   * `ready` says a call is open, and then the desk is told it was spoken. Returns whether a turn is
   * still unspoken, so a call that starts later still finds it.
   */
  async look(
    state: DeskState,
    told: Set<string>,
    ready: () => boolean,
    speak: (turn: SessionTurn) => void,
  ): Promise<boolean> {
    const turn = state.turn;
    if (!turn || state.state === "idle") {
      this.#waiting = undefined;
      return false;
    }
    if (this.#waiting && this.#waiting.id !== turn.id) this.#waiting = undefined;
    if (told.has(turn.id) || turn.summary === null) return false;
    if (!ready()) return true;
    told.add(turn.id);
    this.#waiting = { id: turn.id, speaker: turn.speaker, summary: turn.summary };
    speak(this.#waiting);
    await this.#desk.spoken(turn.id);
    return false;
  }
}
