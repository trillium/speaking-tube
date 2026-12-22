import { createHash } from "node:crypto";
import { once } from "node:events";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { connect, type TLSSocket } from "node:tls";
import { WebSocket } from "ws";
import { z } from "zod";

const PROTOCOL_VERSION = "16.0.0";
const ANSWER_TIMEOUT_MS = 30_000;
const CONNECT_TIMEOUT_MS = 10_000;
/** The largest frame Infinitary sends. */
const MAX_FRAME_BYTES = 64 * 1024 * 1024;

const frameSchema = z.union([
  z.object({
    t: z.literal("welcome"),
    protocolVersion: z.string(),
    access: z.enum(["full", "read"]),
  }),
  z.object({ t: z.literal("result"), id: z.number(), ok: z.literal(true), value: z.unknown() }),
  z.object({ t: z.literal("result"), id: z.number(), ok: z.literal(false), error: z.string() }),
  z.object({ t: z.string() }),
]);

const commandSchema = z.object({
  id: z.string(),
  label: z.string(),
  /** Why the window cannot run it now. Absent when it can. */
  refusal: z.string().optional(),
});
export type WindowCommand = z.infer<typeof commandSchema>;

const ranSchema = z.object({ ran: z.boolean(), message: z.string() });

export type Door = { address: string; pin: string; key: string };

/** The folder the running app keeps its data in. `INFINITARY_DATA` names another one. */
export function dataDir(): string {
  if (process.env.INFINITARY_DATA) return process.env.INFINITARY_DATA;
  return process.platform === "darwin"
    ? join(homedir(), "Library", "Application Support", "infinitary")
    : join(process.env.XDG_CONFIG_HOME ?? join(homedir(), ".config"), "infinitary");
}

export function readDoor(data = dataDir()): Door {
  const read = (name: string) => readFileSync(join(data, "local-door", name), "utf8").trim();
  try {
    return { address: read("address"), pin: read("pin"), key: read("key") };
  } catch (cause) {
    throw new Error("Infinitary is not open on this computer.", { cause });
  }
}

/** Opens TLS and checks the key behind it, so nothing is sent to a program that only took the port. */
async function pinned(door: Door): Promise<TLSSocket> {
  const [host, port] = door.address.split(":");
  // The certificate is self-signed: the pin is the trust.
  const socket = connect({
    host,
    port: Number(port),
    servername: "",
    rejectUnauthorized: false,
    minVersion: "TLSv1.3",
    timeout: CONNECT_TIMEOUT_MS,
  });
  socket.once("timeout", () => socket.destroy(new Error("Infinitary did not answer.")));
  await once(socket, "secureConnect");
  socket.setTimeout(0);
  const key = socket.getPeerX509Certificate()?.publicKey.export({ type: "spki", format: "der" });
  const pin = key && createHash("sha256").update(key).digest("base64url");
  if (pin !== door.pin) {
    socket.destroy();
    throw new Error("Another program answered at Infinitary's address. Nothing was sent to it.");
  }
  return socket;
}

const partsSchema = z.object({ t: z.literal("parts"), bytes: z.number().int().positive() });

/**
 * Infinitary sends a long message as a `parts` header naming its length, then its pieces. Nothing
 * else comes between them. Returns a reader that answers each whole message, or undefined mid-way.
 */
function messageReader(): (data: Buffer) => unknown {
  let owed = 0;
  let pieces: Buffer[] = [];
  return (data) => {
    if (owed > 0) {
      pieces.push(data);
      owed -= data.length;
      if (owed > 0) return undefined;
      const whole = Buffer.concat(pieces);
      pieces = [];
      return JSON.parse(whole.toString());
    }
    const message = JSON.parse(data.toString());
    const header = partsSchema.safeParse(message);
    if (!header.success) return message;
    owed = header.data.bytes;
    return undefined;
  };
}

/** One connection to the Infinitary running on this computer, over its typed channels. */
export class Infinitary {
  readonly #socket: WebSocket;
  readonly #waiting = new Map<number, PromiseWithResolvers<unknown>>();
  #next = 0;

  private constructor(socket: WebSocket) {
    this.#socket = socket;
    socket.on("close", () => {
      for (const { reject } of this.#waiting.values())
        reject(new Error("Infinitary closed the connection."));
      this.#waiting.clear();
    });
  }

  static async open(door: Door = readDoor()): Promise<Infinitary> {
    const tls = await pinned(door);
    const socket = new WebSocket(`wss://${door.address}/connection`, {
      createConnection: () => tls,
      headers: { "x-infinitary-local-key": door.key },
      perMessageDeflate: false,
      maxPayload: MAX_FRAME_BYTES,
    });
    const client = new Infinitary(socket);
    await once(socket, "open");
    const welcome = Promise.withResolvers<void>();
    socket.once("close", () => welcome.reject(new Error("Infinitary refused the connection.")));
    socket.on("error", welcome.reject);
    const read = messageReader();
    socket.on("message", (data: Buffer) => {
      const message = read(data);
      if (message === undefined) return;
      const frame = frameSchema.parse(message);
      if (frame.t === "welcome") welcome.resolve();
      if ("id" in frame) client.#answer(frame);
    });
    // Without `spellings`, Infinitary answers in the channel names it used under its earlier name.
    const hello = { t: "hello", protocolVersion: PROTOCOL_VERSION, as: "view", spellings: ["inf"] };
    socket.send(JSON.stringify(hello));
    await welcome.promise;
    return client;
  }

  #answer(frame: { id: number } & ({ ok: true; value: unknown } | { ok: false; error: string })) {
    const waiting = this.#waiting.get(frame.id);
    this.#waiting.delete(frame.id);
    if (frame.ok) waiting?.resolve(frame.value);
    else waiting?.reject(new Error(frame.error));
  }

  async invoke(channel: string, ...args: unknown[]): Promise<unknown> {
    const id = this.#next++;
    const answer = Promise.withResolvers<unknown>();
    this.#waiting.set(id, answer);
    this.#socket.send(JSON.stringify({ t: "invoke", id, channel, args }));
    const timer = setTimeout(() => {
      this.#waiting.delete(id);
      answer.reject(new Error(`${channel} was not answered in time.`));
    }, ANSWER_TIMEOUT_MS);
    return answer.promise.finally(() => clearTimeout(timer));
  }

  /** Every command the window knows, with why it cannot run one now. */
  async commands(): Promise<WindowCommand[]> {
    const answer = await this.invoke("inf:window:commands");
    return z.object({ commands: z.array(commandSchema) }).parse(answer).commands;
  }

  /** Runs one command as its key would. */
  async run(command: string): Promise<z.infer<typeof ranSchema>> {
    return ranSchema.parse(await this.invoke("inf:window:run", command));
  }

  /** Says words to the first mate as the person's own message, the one string `inf:converse` takes. */
  async converse(words: string): Promise<void> {
    await this.invoke("inf:converse", words);
  }

  async close(): Promise<void> {
    if (this.#socket.readyState === WebSocket.CLOSED) return;
    const closed = once(this.#socket, "close");
    this.#socket.close();
    await closed;
  }
}
