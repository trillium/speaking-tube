/**
 * One live call: the microphone, the voice, and what was said.
 *
 * Adapted from Happier (MIT, see ../LICENSE-happier), commit 28a25884:
 * apps/ui/sources/realtime/RealtimeVoiceSession.web.tsx and the web half of
 * apps/ui/sources/utils/platform/microphonePermissions.ts.
 * ElevenLabs' client is replaced by OpenAI's, which speaks to any server with the Realtime API.
 */
import {
  OpenAIRealtimeWebRTC,
  RealtimeAgent,
  RealtimeSession,
  tool,
} from "@openai/agents-realtime";
import type { CallItem } from "../instructions.ts";
import { OFFER_MS } from "../limits.ts";
import type { Done, ToolCard } from "../tools.ts";
import type { Told } from "../updates.ts";
import { Hold } from "./hold.ts";
import { Quiet } from "./quiet.ts";
import { endOfReadBack } from "./readback.ts";
import type { Call } from "./session.ts";
import { type Line, Transcript } from "./transcript.ts";

/** How long the voice is held for the app's verdict before it answers the turn itself. */
const HOLD_MS = 4000;

/** Sound that must stay away from the end of a read-back before it counts as heard whole. */
const READ_BACK_QUIET_MS = 700;

export type CallOptions = {
  instructions: string;
  tools: ToolCard[];
  /** Put into the history before the person says anything. */
  example: CallItem[];
  /**
   * `proceed` is asked once the person's words have reached the app, or the wait for them ran out,
   * just before an offer to send words is made; false refuses it.
   */
  runTool(name: string, input: unknown, proceed: () => boolean): Promise<Done>;
  /** A turn of the person's ended (`onTurn`), and its words were written down some time later. */
  onTurn(): void;
  onHeard(text: string): void;
  /** How the read-back of words to send went: said whole, or cut off. `said` is its words. */
  onReadBack(status: "spoken" | "cut", said: string): void;
  audio: HTMLAudioElement;
  onLines(lines: Line[]): void;
  onSpeaking(speaking: boolean): void;
  /** The server or the network ended the call. */
  onDropped(): void;
  onError(message: string): void;
};

async function openMicrophone(): Promise<MediaStream> {
  try {
    // Without echo cancellation the voice hears itself and stops its own replies.
    return await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true } });
  } catch (cause) {
    const denied = cause instanceof DOMException && cause.name === "NotAllowedError";
    const why = denied ? "This page may not use the microphone." : "No microphone was found.";
    throw new Error(why, { cause });
  }
}

/** Says when sound is coming out, which no event of the speech server's tells. */
function watchPlayback(audio: HTMLAudioElement, onChange: (playing: boolean) => void): () => void {
  const context = new AudioContext();
  const meter = context.createAnalyser();
  const samples = new Float32Array(meter.fftSize);
  let source: MediaStreamAudioSourceNode | undefined;
  let heardAt = 0;
  let playing = false;
  const timer = setInterval(() => {
    if (!source && audio.srcObject instanceof MediaStream) {
      source = context.createMediaStreamSource(audio.srcObject);
      source.connect(meter);
    }
    meter.getFloatTimeDomainData(samples);
    if (samples.some((sample) => Math.abs(sample) > 0.005)) heardAt = performance.now();
    const now = heardAt > 0 && performance.now() - heardAt < 300;
    if (now !== playing) onChange(now);
    playing = now;
  }, 50);
  return () => {
    clearInterval(timer);
    void context.close();
  };
}

export class LiveCall implements Call {
  readonly #session: RealtimeSession;
  readonly #microphone: MediaStream;
  readonly #quiet = new Quiet();
  readonly #hold: Hold;
  #audio!: HTMLAudioElement;
  #holdTimer: ReturnType<typeof setTimeout> | undefined;
  #yesTimer: ReturnType<typeof setTimeout> | undefined;
  readonly #transcript: Transcript;
  readonly #onLines: (lines: Line[]) => void;
  #stopWatching: () => void = () => {};
  #ended = false;

  private constructor(
    session: RealtimeSession,
    microphone: MediaStream,
    transcript: Transcript,
    onLines: (lines: Line[]) => void,
    hold: Hold,
  ) {
    this.#hold = hold;
    this.#session = session;
    this.#microphone = microphone;
    this.#transcript = transcript;
    this.#onLines = onLines;
  }

  static async open(options: CallOptions, signal: AbortSignal): Promise<LiveCall> {
    const microphone = await openMicrophone();
    const transcript = new Transcript();
    const hold = new Hold();
    const agent = new RealtimeAgent({
      name: "Infinitary",
      instructions: options.instructions,
      tools: options.tools.map(({ name, description, parameters }) =>
        tool({
          name,
          description,
          parameters: parameters as never,
          strict: false,
          async execute(input) {
            const refused = JSON.stringify({ ignored: "The app answers this turn." });
            const fromHeld = hold.fromHeldReply();
            if (fromHeld && name !== "message_first_mate") {
              hold.refuseTool();
              return refused;
            }
            const { answer, shown } = await options.runTool(name, input, () => {
              const refuse = hold.refuseOffer(fromHeld);
              // Counted when the call proceeds, refused by the app or not.
              if (!refuse) hold.offerMade();
              return !refuse;
            });
            if (typeof answer === "object" && answer !== null && "ignored" in answer)
              return refused;
            if (shown) {
              transcript.note(shown);
              options.onLines(transcript.lines);
            }
            return JSON.stringify(answer);
          },
        }),
      ),
    });
    const session = new RealtimeSession(agent, {
      transport: new OpenAIRealtimeWebRTC({
        baseUrl: new URL("/call", location.href).href,
        mediaStream: microphone,
        audioElement: options.audio,
        // The page's own server answers the call, so there is no key to protect.
        useInsecureApiKey: true,
      }),
      config: {
        audio: {
          input: {
            turnDetection: { type: "server_vad", createResponse: true, interruptResponse: true },
          },
        },
      },
      tracingDisabled: true,
    });
    const call = new LiveCall(session, microphone, transcript, options.onLines, hold);
    call.#audio = options.audio;
    call.#listen(options, transcript);
    const giveUp = () => call.end();
    signal.addEventListener("abort", giveUp, { once: true });
    try {
      await session.connect({ apiKey: "none" });
    } catch (error) {
      call.end();
      throw error;
    } finally {
      signal.removeEventListener("abort", giveUp);
    }
    for (const item of options.example)
      session.transport.sendEvent({ type: "conversation.item.create", item });
    session.transport.on("connection_change", (status) => {
      if (status === "disconnected" && !call.#ended) options.onDropped();
    });
    return call;
  }

  #listen(options: CallOptions, transcript: Transcript): void {
    const session = this.#session;
    const quiet = this.#quiet;
    let playing = false;
    /** The reply whose words came last, and one the person talked over. */
    let reply: string | undefined;
    let cut: string | undefined;
    /** The reply that reads back words to send: it must be said whole, holding the words, with nobody talking over it. */
    let readBack:
      | { item?: string; generated: boolean; timer?: ReturnType<typeof setTimeout> }
      | undefined;
    const endReadBack = (status: "spoken" | "cut") => {
      if (!readBack) return;
      clearTimeout(readBack.timer);
      const said = transcript.textOf(readBack.item ?? "");
      readBack = undefined;
      this.#hold.readBackSpoken();
      options.onReadBack(status, said);
    };
    const settleReadBack = () => {
      if (!readBack?.generated || playing) return;
      clearTimeout(readBack.timer);
      readBack.timer = setTimeout(() => endReadBack("spoken"), READ_BACK_QUIET_MS);
    };
    this.#stopWatching = watchPlayback(options.audio, (now) => {
      playing = now;
      if (now && readBack) clearTimeout(readBack.timer);
      else settleReadBack();
      quiet.set("playback", now);
      options.onSpeaking(now);
    });
    session.on("agent_tool_start", () => quiet.set("tool", true));
    session.on("agent_tool_end", (_context, _agent, called, result) => {
      if (called.name === "message_first_mate" && offersReadBack(result)) {
        readBack = { generated: false };
      }
      quiet.set("tool", false);
    });
    session.on("error", ({ error }) => {
      if (!this.#ended) options.onError(messageOf(error));
    });
    session.on("transport_event", (event) => {
      const { type } = event;
      if (transcript.add(event)) options.onLines(transcript.lines);
      if (type === "response.output_audio_transcript.delta") {
        reply = event.item_id;
        if (readBack && readBack.item === undefined) readBack.item = event.item_id;
      }
      if (type === "input_audio_buffer.committed") {
        clearTimeout(this.#yesTimer);
        this.#hold.turnEnded();
        options.audio.muted = this.#hold.silent;
        if (this.#hold.holding) {
          clearTimeout(this.#holdTimer);
          this.#holdTimer = setTimeout(() => this.release(false), HOLD_MS);
        }
        options.onTurn();
      }
      if (type === "conversation.item.input_audio_transcription.completed")
        options.onHeard(event.transcript);
      if (type === "input_audio_buffer.speech_started") {
        if (readBack) endReadBack(endOfReadBack(readBack, playing));
        quiet.set("person", true);
        if (playing && !this.#hold.silent) cut = reply;
      }
      if (type === "input_audio_buffer.speech_stopped") quiet.set("person", false);
      // The whole reply was written before it was said. By the end of the person's turn the speech
      // server has kept only what was heard of it, and answers with that.
      if (type === "input_audio_buffer.committed" && cut) {
        session.transport.sendEvent({ type: "conversation.item.retrieve", item_id: cut });
        cut = undefined;
      }
      if (type === "response.created") {
        quiet.set("reply", true);
        if (this.#hold.mustCancelReply()) {
          transcript.hideReplies = true;
          options.audio.muted = true;
          session.transport.sendEvent({ type: "response.cancel" });
        }
      }
      if (type === "response.done") {
        quiet.set("reply", false);
        transcript.hideReplies = false;
        this.#hold.replyDone();
        this.#unmuteIfDue();
        if (readBack?.item !== undefined) {
          readBack.generated = true;
          settleReadBack();
        }
      }
    });
  }

  /**
   * The app decided what the person's answer to a read-back did. When it gave the voice words to
   * say (`told`), they bring the voice's reply; otherwise the voice answers the turn it was held from.
   */
  release(told: boolean): void {
    clearTimeout(this.#holdTimer);
    const was = this.#hold.release(told);
    this.#unmuteIfDue();
    if (!was || told) return;
    const wanted = this.#hold.replyStillWanted();
    this.#quiet.whenQuiet(() => {
      if (wanted()) this.#session.transport.sendEvent({ type: "response.create" });
    });
  }

  #unmuteIfDue(): void {
    this.#audio.muted = this.#hold.silent;
  }

  /** The offer ended unsent, but a yes still gets "Nothing was sent": the next turn waits for the app. */
  awaitYes(): void {
    this.#hold.awaitYes();
    clearTimeout(this.#yesTimer);
    // The app answers a yes with "Nothing was sent" only for this long.
    this.#yesTimer = setTimeout(() => this.#hold.offerEnded(), OFFER_MS);
  }

  /** An offer ended without an answer, so the next turn is not the answer to one. */
  offerEnded(): void {
    this.#hold.offerEnded();
  }

  /** Puts a line on the page about what the window did. */
  note(text: string): void {
    this.#transcript.note(text);
    this.#onLines(this.#transcript.lines);
  }

  /** Passes on an update once nobody is talking. Aloud, the voice brings it up by itself. */
  tell({ aloud, text }: Told, skip: () => boolean = () => false): void {
    this.#quiet.whenQuiet(() => {
      if (!skip()) this.#session.transport.sendMessage(text, {}, { triggerResponse: aloud });
    });
  }

  end(): void {
    if (this.#ended) return;
    this.#ended = true;
    this.#quiet.clear();
    clearTimeout(this.#holdTimer);
    clearTimeout(this.#yesTimer);
    this.#stopWatching();
    // One audio element serves every call: a mute left from the hold would silence the next one.
    this.#audio.muted = false;
    this.#session.close();
    for (const track of this.#microphone.getTracks()) track.stop();
  }
}

/** A refused or failed call has no read-back for the voice to say. */
function offersReadBack(result: string): boolean {
  try {
    const answer: unknown = JSON.parse(result);
    return typeof answer === "object" && answer !== null && "say" in answer;
  } catch {
    return false;
  }
}

function messageOf(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === "object" && error !== null) {
    if ("message" in error && typeof error.message === "string") return error.message;
    if ("error" in error) return messageOf(error.error);
  }
  return "The call had a problem.";
}
