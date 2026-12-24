/**
 * What was said, line by line, from the call's events.
 *
 * Adapted from Happier (MIT, see ../LICENSE-happier), commit 28a25884:
 * apps/ui/sources/realtime/realtimeVoiceTranscriptBridge.ts, with OpenAI's event names.
 */
import type { TransportEvent } from "@openai/agents-realtime";

/** A window line is what really ran: a voice can say it did something it did not. */
export type Line = { who: "you" | "voice" | "window"; text: string };

export class Transcript {
  /** In the order things were said: what the person said can arrive after the reply has begun. */
  readonly #lines = new Map<string, Line>();

  /** True while the reply being made is one the hold cancelled: it is never played, so it shows no line. */
  hideReplies = false;

  /** Answers whether the event changed a line. */
  add(event: TransportEvent): boolean {
    if (
      this.hideReplies &&
      (event.type === "response.output_audio_transcript.delta" ||
        event.type === "response.output_audio_transcript.done")
    )
      return false;
    if (event.type === "conversation.item.retrieved") return this.#heard(event.item);
    if (!("item_id" in event) || typeof event.item_id !== "string") return false;
    const id = event.item_id;
    switch (event.type) {
      case "input_audio_buffer.committed":
        this.#lines.set(id, { who: "you", text: "" });
        return false;
      case "conversation.item.input_audio_transcription.completed":
        return this.#put(id, "you", event.transcript);
      case "response.output_audio_transcript.delta":
        return this.#put(id, "voice", `${this.#lines.get(id)?.text ?? ""}${event.delta}`);
      case "response.output_audio_transcript.done":
        return this.#put(id, "voice", event.transcript);
      default:
        return false;
    }
  }

  /** Adds what happened in the window. */
  note(text: string): void {
    this.#lines.set(`window ${this.#lines.size}`, { who: "window", text });
  }

  /** The speech server's copy of a reply it cut off holds only the words that were heard. */
  #heard(item: unknown): boolean {
    const { id, content } = (item ?? {}) as { id?: unknown; content?: unknown };
    if (typeof id !== "string" || !Array.isArray(content)) return false;
    if (this.#lines.get(id)?.who !== "voice") return false;
    const words = content.map((part: { transcript?: unknown; text?: unknown }) =>
      [part.transcript, part.text].find((text) => typeof text === "string"),
    );
    return this.#put(id, "voice", words.join(" ").trim());
  }

  #put(id: string, who: Line["who"], text: unknown): boolean {
    if (typeof text !== "string") return false;
    this.#lines.set(id, { who, text });
    return true;
  }

  /** What a line says so far. */
  textOf(id: string): string {
    return this.#lines.get(id)?.text ?? "";
  }

  get lines(): Line[] {
    return [...this.#lines.values()].filter(({ text }) => text.trim() !== "");
  }
}
