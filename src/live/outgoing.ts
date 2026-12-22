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

export type Heard = {
  /** Shown on the page as what the window did. */
  line?: string;
  /** For the voice to say. */
  note?: Told;
};

type Pending = { words: string; readOut: string; spoken: boolean };

export type Counts = { readBacks: number; sends: number };

/**
 * A message to the first mate, from the person's words to Infinitary. Everything that decides
 * whether it goes is here and not in the model: the words are cut from what was heard, the read-back
 * must have been said whole and as written, and only the very next thing the person says, if it is a
 * yes, sends it.
 */
export class Outgoing {
  readonly #send: (words: string) => Promise<unknown>;
  readonly #onClear: () => void;
  #lastHeard = "";
  #pending: Pending | undefined;
  readonly counts: Counts = { readBacks: 0, sends: 0 };

  constructor(send: (words: string) => Promise<unknown>, onClear: () => void = () => {}) {
    this.#send = send;
    this.#onClear = onClear;
  }

  /** Something waits for a yes, so nothing else should be said meanwhile. */
  get pending(): boolean {
    return this.#pending !== undefined;
  }

  /** The voice offers words to send. It is told what to read back, and nothing is sent yet. */
  propose(words: unknown): { answer: unknown; shown?: string } {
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
    const readOut = `I'll send: ${exact}. Send it?`;
    this.#pending = { words: exact, readOut, spoken: false };
    return {
      answer: {
        say: readOut,
        rule: "Say exactly that, word for word, and nothing else. Then wait. The app sends it only after the user says yes, and tells you then. If they say no or change it, ask them to say it again.",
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
      this.#clear();
      return { line: "Not sent: the read-back was cut off." };
    }
    if (verbatim(pending.words, said) === undefined) {
      this.#clear();
      return {
        line: "Not sent: the read-back did not repeat your words.",
        note: {
          aloud: true,
          text: `${NOT_SAID} Nothing was sent: you did not read back the user's exact words. Ask them to say it again.`,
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
    if (!pending) {
      this.#lastHeard = text;
      return {};
    }
    // Whatever comes next ends the offer. Only a yes after a whole read-back sends it.
    this.#clear();
    this.#lastHeard = text;
    if (!pending.spoken || !isYes(text)) return { line: "Not sent." };
    try {
      await this.#send(pending.words);
      this.counts.sends++;
    } catch (error) {
      const why = error instanceof Error ? error.message : "It failed.";
      return {
        line: `Not sent: ${why}`,
        note: {
          aloud: true,
          text: `${NOT_SAID} The message was not sent: ${why} Tell the user in one short sentence.`,
        },
      };
    }
    return {
      line: `Sent to the first mate: ${pending.words}`,
      note: {
        aloud: true,
        text: `${NOT_SAID} The message was sent. Say "Sent." and nothing else.`,
      },
    };
  }

  #clear(): void {
    this.#pending = undefined;
    this.#onClear();
  }
}
