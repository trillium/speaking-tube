/**
 * When the voice brings up what an agent did, and in which words.
 *
 * Adapted from Happier (MIT, see LICENSE-happier), commit 28a25884, under apps/ui/sources/voice:
 * context/voiceHooks.ts, runtime/voiceUpdatePolicy.ts, context/contextFormatters.ts and
 * shared/redactVoicePathLikeData.ts. Its sessions and permission requests are Infinitary's cards here.
 */
import { z } from "zod";

export const updateSchema = z.object({
  /** needs-you: waiting for an answer. finished: a result. reply: the first mate answered. session: a working session waits for the user at the voice desk. activity: anything else. */
  kind: z.enum(["needs-you", "finished", "reply", "session", "activity"]),
  title: z.string(),
  /** Words for the voice to say as they are, made by the local model. Without it the voice sums up the title. */
  summary: z.string().optional(),
});
export type Update = z.infer<typeof updateSchema>;

/** What the voice says unasked: everything that matters, only questions, or nothing. */
export type Speaks = "results" | "questions" | "never";

export type Told = {
  /** Aloud: the voice says it now. Otherwise it only knows it, and can answer when asked. */
  aloud: boolean;
  text: string;
  /** Says an offer to send was not sent; it means nothing once a newer offer has started. */
  unsent?: true;
};

/** The speech server has no message of the app's own, so one in the person's name is marked. */
export const NOT_SAID = "[background event, not said by the user]";

const PATHS = /(?:~|\.{1,2})?(?:\/[\w.@~-]+){2,}\/?|[A-Za-z]:\\[^\s"'<>]+/g;

/** A path read aloud is noise, and may name a person's folders. */
export function withoutPaths(text: string): string {
  return text.replace(/\bhttps?:\/\/\S+/g, "a link").replace(PATHS, "a file");
}

export function tell(update: Update, speaks: Speaks = "results"): Told {
  const title = withoutPaths(update.title);
  const aloud =
    update.kind === "needs-you" || update.kind === "reply" || update.kind === "session"
      ? speaks !== "never"
      : update.kind === "finished" && speaks === "results";
  if (update.summary)
    return {
      aloud,
      text: `${NOT_SAID} Say exactly this to the user, word for word, and nothing else: "${withoutPaths(update.summary)}"`,
    };
  if (update.kind === "reply")
    return {
      aloud,
      text: `${NOT_SAID} The first mate replied: "${title}". Tell the user in one short sentence.`,
    };
  if (update.kind === "session")
    return {
      aloud,
      text: `${NOT_SAID} A working session finished a turn and waits for the user: "${title}". Tell the user in one short sentence.`,
    };
  if (update.kind === "needs-you")
    return {
      aloud,
      text: `${NOT_SAID} A card now waits for the user's choice: "${title}". Tell the user in one short sentence.`,
    };
  if (update.kind === "finished")
    return {
      aloud,
      text: `${NOT_SAID} An agent finished and left this result: "${title}". Tell the user in one short sentence.`,
    };
  return { aloud, text: `${NOT_SAID} For your information only: ${title}` };
}
