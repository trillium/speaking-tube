import { OFFER_MS } from "./limits.ts";
import type { Told } from "./updates.ts";
import { NOT_SAID } from "./updates.ts";

/** What a spoken yes can be. Anything longer or different is not one, and sends nothing. */
const YES =
  /^(?:(?:yes|yeah|yep|yup|sure|ok|okay|correct|right|affirmative|send it|send|go ahead|do it|please do|that's right|that is right|please)[\s,.!]*)+$/i;

export const isYes = (heard: string): boolean => YES.test(heard.trim());

const WORD = /[\p{L}\p{N}]+(?:'[\p{L}]+)?/gu;

const wordsOf = (text: string) =>
  [...text.matchAll(WORD)].map((match) => ({
    word: match[0].toLowerCase(),
    from: match.index,
    to: match.index + match[0].length,
  }));

/**
 * The stretch of what the person said that holds `words`, as they said it. The voice model picks
 * the words, so it can only choose a stretch, never change one: what is sent is cut from the
 * transcript itself, with its own capitals and inner punctuation.
 */
export function verbatim(words: string, heard: string): string | undefined {
  const wanted = wordsOf(words).map(({ word }) => word);
  const spoken = wordsOf(heard);
  if (wanted.length === 0) return undefined;
  for (let start = 0; start + wanted.length <= spoken.length; start++) {
    if (wanted.every((word, offset) => spoken[start + offset]?.word === word)) {
      const first = spoken[start];
      const last = spoken[start + wanted.length - 1];
      if (first && last) return heard.slice(first.from, last.to);
    }
  }
  return undefined;
}

export { OFFER_MS };

/** A yes, with or without more, that came to nothing: the person must be told, since they said yes. */
const YES_FIRST =
  /^(?:(?:um+|uh+|well|so)[\s,]+)*(?:yes|yeah|yep|yup|sure|ok|okay|correct|right|send|go ahead|do it|sounds good)\b/i;
const NO = /^(?:no|nope|nah|cancel|change it|don't|do not|never mind)\b/i;
const saysYes = (heard: string): boolean => YES_FIRST.test(heard.trim());
const NOTHING_SENT: Heard = {
  unsent: true,
  line: "Not sent.",
  note: {
    aloud: true,
    text: `${NOT_SAID} Say "Nothing was sent. Say it again." and nothing else.`,
  },
};

/** Said to the voice without being said aloud, so a yes that follows is not met with a false "sent". */
const unsentNote = (words: string): Told => ({
  aloud: false,
  unsent: true,
  text: `${NOT_SAID} The message "${words}" was not sent, and a yes to it sends nothing: do not say it was. Say nothing of it unless the user asks.`,
});

export type Heard = {
  /** Shown on the page as what the window did. */
  line?: string;
  /** For the voice to say. */
  note?: Told;
  /** The offer ended without a send, so a yes that follows is still answered "nothing was sent". */
  unsent?: true;
};

/**
 * Where words go: the first mate, or the working session whose turn the voice desk holds open.
 * A session's answer is bound to that turn, so one read back for a turn that has since ended is
 * refused by the desk and never reaches the session that asks next.
 */
export type Target = { to: "first-mate" } | { to: "session"; turn: string; who: string };
export const FIRST_MATE: Target = { to: "first-mate" };

type Pending = { words: string; spoken: boolean; target: Target };

export type Counts = { readBacks: number; sends: number };

/**
 * A message to the first mate, from the person's words to Infinitary. Everything that decides
 * whether it goes is here and not in the model: the words are cut from what was heard, the read-back
 * must have been said whole and hold the words, and only the very next thing the person says, if it is a
 * yes, sends it.
 */
export class Outgoing {
  readonly #send: (words: string, target: Target) => Promise<unknown>;
  readonly #onClear: () => void;
  readonly #onExpired: (note: Told) => void;
  #lastHeard = "";
  #pending: Pending | undefined;
  /** The last offer ended without a send, so a yes that follows has nothing to send. */
  #unsent = false;
  #expiry: ReturnType<typeof setTimeout> | undefined;
  #unsentEnds: ReturnType<typeof setTimeout> | undefined;
  readonly counts: Counts = { readBacks: 0, sends: 0 };

  constructor(
    send: (words: string, target: Target) => Promise<unknown>,
    onClear: () => void = () => {},
    onExpired: (note: Told) => void = () => {},
  ) {
    this.#send = send;
    this.#onClear = onClear;
    this.#onExpired = onExpired;
  }

  /** Something waits for a yes, so nothing else should be said meanwhile. */
  get pending(): boolean {
    return this.#pending !== undefined;
  }

  /** The voice offers words to send. It is told what to read back, and nothing is sent yet. */
  propose(words: unknown, target: Target = FIRST_MATE): { answer: unknown; shown?: string } {
    const wanted = typeof words === "string" ? words : "";
    const exact = verbatim(wanted, this.#lastHeard);
    if (!exact) {
      this.#clear();
      return {
        answer: {
          error:
            "Those are not the user's exact words. Ask them to say it again, and offer only what they said.",
        },
      };
    }
    const readOut =
      target.to === "session"
        ? `I'll send to ${target.who}: ${exact}. Send it?`
        : `I'll send: ${exact}. Send it?`;
    this.#pending = { words: exact, spoken: false, target };
    this.#forgetUnsent();
    this.#expire();
    return {
      answer: {
        say: readOut,
        rule: "Say exactly that, word for word, and nothing else. Then wait. The app sends it only after the user says yes, and tells you then: until it does, never say it was sent. If they say no or change it, ask them to say it again.",
      },
    };
  }

  /**
   * The page reports how the read-back went: said whole, or cut off by the person talking.
   * `said` is what the voice's words came to as they were heard.
   */
  readBack(status: "spoken" | "cut", said: string): Heard {
    const pending = this.#pending;
    if (!pending) return {};
    if (status === "cut") {
      this.#clear(true);
      return { line: "Not sent: the read-back was cut off.", note: unsentNote(pending.words) };
    }
    if (verbatim(pending.words, said) === undefined) {
      this.#clear(true);
      return {
        line: "Not sent: the read-back did not repeat your words.",
        note: {
          aloud: true,
          text: `${NOT_SAID} Say "Nothing was sent. Say it again." and nothing else.`,
        },
      };
    }
    pending.spoken = true;
    this.counts.readBacks++;
    return {};
  }

  /** What the person said, in full, as it was heard. */
  async heard(text: string): Promise<Heard> {
    const pending = this.#pending;
    this.#lastHeard = text;
    if (!pending) {
      if (!this.#unsent) return {};
      // Still unsent: a yes said after other words, such as "Wait", must also get "Nothing was sent" first.
      return saysYes(text) ? NOTHING_SENT : { unsent: true };
    }
    // Whatever comes next ends the offer. Only a yes after a whole read-back sends it.
    const sends = pending.spoken && isYes(text);
    this.#clear(!sends);
    if (!sends) {
      if (saysYes(text)) return NOTHING_SENT;
      // A no needs no correction; anything else leaves the voice unsure whether the offer still stands.
      return NO.test(text.trim())
        ? { line: "Not sent.", unsent: true }
        : { line: "Not sent.", note: unsentNote(pending.words), unsent: true };
    }
    try {
      await this.#send(pending.words, pending.target);
      this.counts.sends++;
      this.#forgetUnsent();
    } catch (error) {
      const why = error instanceof Error ? error.message : "It failed.";
      return {
        line: `Not sent: ${why}`,
        unsent: true,
        note: {
          aloud: true,
          text: `${NOT_SAID} Say "Nothing was sent. ${why}" and nothing else.`,
        },
      };
    }
    return {
      line: `Sent to ${pending.target.to === "session" ? pending.target.who : "the first mate"}: ${pending.words}`,
      note: {
        aloud: true,
        text: `${NOT_SAID} The message was sent. Say "Sent." and nothing else.`,
      },
    };
  }

  /** A new call starts with nothing offered and nothing heard. */
  reset(): void {
    this.#clear();
    this.#forgetUnsent();
    this.#lastHeard = "";
  }

  /** An offer nobody answers ends by itself, so a yes much later sends nothing. */
  #expire(): void {
    clearTimeout(this.#expiry);
    this.#expiry = setTimeout(() => {
      const pending = this.#pending;
      if (!pending) return;
      this.#clear(true);
      this.#onExpired(unsentNote(pending.words));
    }, OFFER_MS);
    this.#expiry.unref();
  }

  #forgetUnsent(): void {
    clearTimeout(this.#unsentEnds);
    this.#unsent = false;
  }

  #clear(unsent = false): void {
    clearTimeout(this.#expiry);
    if (unsent) {
      // A yes keeps meeting "nothing was sent" until a new offer, a send, or the offer's own time.
      this.#unsent = true;
      clearTimeout(this.#unsentEnds);
      this.#unsentEnds = setTimeout(() => (this.#unsent = false), OFFER_MS);
      this.#unsentEnds.unref();
    }
    this.#pending = undefined;
    this.#onClear();
  }
}
