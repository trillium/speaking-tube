import { Infinitary } from "../src/infinitary.ts";
import { serveLive } from "../src/live/server.ts";

const live = await serveLive({
  window: await Infinitary.open(),
  speech: process.env.SPEECH_SERVER ?? "http://127.0.0.1:8765",
  port: Number(process.env.PORT ?? 8300),
});
console.log(`Open ${live.address} and press Start call.`);
