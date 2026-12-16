import { execFileSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { once } from "node:events";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, type Server } from "node:https";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, test } from "vitest";
import { type WebSocket, WebSocketServer } from "ws";
import { Infinitary } from "../src/infinitary.ts";

const KEY = "the-door-key";

let server: Server;
let pin: string;
/** Every request that reached the server past TLS, with the door key it carried. */
const reached: (string | undefined)[] = [];

/** As Infinitary sends any message longer than one piece: a header with its length, then pieces. */
function sendInPieces(socket: WebSocket, message: unknown, size: number): void {
  const bytes = Buffer.from(JSON.stringify(message));
  socket.send(JSON.stringify({ t: "parts", bytes: bytes.length }));
  for (let at = 0; at < bytes.length; at += size)
    socket.send(bytes.subarray(at, at + size), { binary: false });
}

/** What Infinitary's window answered for a note with no buttons, cut to four commands. */
const commands = [
  { id: "move.page-down", label: "Scroll down a page" },
  { id: "cards.next", label: "Next card" },
  {
    id: "cards.next-question",
    label: "Go to the next question",
    refusal: "This card asks no questions",
  },
  {
    id: "cards.sound",
    label: "Play or pause the card's sound",
    refusal: "This card is not playing a sound",
  },
];

beforeAll(async () => {
  const folder = mkdtempSync(join(tmpdir(), "speaking-tube-"));
  const [keyFile, certFile] = [join(folder, "key.pem"), join(folder, "cert.pem")];
  execFileSync(
    "openssl",
    [
      ...["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:prime256v1", "-nodes"],
      ...["-days", "1", "-subj", "/CN=infinitary", "-keyout", keyFile, "-out", certFile],
    ],
    { stdio: "ignore" },
  );
  const cert = readFileSync(certFile);
  server = createServer({ key: readFileSync(keyFile), cert });
  rmSync(folder, { recursive: true });
  pin = createHash("sha256")
    .update(new X509Certificate(cert).publicKey.export({ type: "spki", format: "der" }))
    .digest("base64url");

  const sockets = new WebSocketServer({ server, path: "/connection" });
  server.on("upgrade", (request) =>
    reached.push(request.headers["x-infinitary-local-key"] as string | undefined),
  );
  sockets.on("connection", (socket) =>
    socket.on("message", (data) => {
      const frame = JSON.parse(String(data));
      if (frame.t === "hello")
        sendInPieces(socket, { t: "welcome", protocolVersion: "16.0.0", access: "full" }, 40);
      else if (frame.channel === "inf:window:commands")
        sendInPieces(socket, { t: "result", id: frame.id, ok: true, value: { commands } }, 64);
      else if (frame.args[0] === "move.page-down")
        socket.send(
          JSON.stringify({
            t: "result",
            id: frame.id,
            ok: true,
            value: { ran: true, message: "ran" },
          }),
        );
      else socket.send(JSON.stringify({ t: "result", id: frame.id, ok: false, error: "not now" }));
    }),
  );
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

const address = () => `127.0.0.1:${(server.address() as AddressInfo).port}`;

// The door key lets its holder act as the person, so it must never reach a program that only
// took Infinitary's port.
test("a server with another key behind it is sent nothing", async () => {
  reached.length = 0;
  const other = createHash("sha256").update("another key").digest("base64url");
  await expect(Infinitary.open({ address: address(), pin: other, key: KEY })).rejects.toThrow(
    "Nothing was sent to it.",
  );
  expect(reached).toEqual([]);
});

// Infinitary's first message is already longer than one piece, so a client that reads each piece as
// a message never connects.
test("messages sent in pieces are joined, and a refused request says why", async () => {
  reached.length = 0;
  const app = await Infinitary.open({ address: address(), pin, key: KEY });
  try {
    expect(reached).toEqual([KEY]);
    expect(await app.commands()).toEqual(commands);
    expect(await app.run("move.page-down")).toEqual({ ran: true, message: "ran" });
    await expect(app.run("cards.next")).rejects.toThrow("not now");
  } finally {
    await app.close();
  }
});
