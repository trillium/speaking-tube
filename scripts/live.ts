import { Infinitary } from "../src/infinitary.ts";
import { DESK_ADDRESS, httpDesk } from "../src/live/desk.ts";
import { serveLive } from "../src/live/server.ts";
import { ollamaSummary } from "../src/live/summaries.ts";

const live = await serveLive({
  window: await Infinitary.open(),
  speech: process.env.SPEECH_SERVER ?? "http://127.0.0.1:8766",
  port: Number(process.env.PORT ?? 8300),
  // The desk and the speech server cannot share a port: the desk has 8765.
  desk:
    process.env.VOICE_DESK === "off" ? undefined : httpDesk(process.env.VOICE_DESK ?? DESK_ADDRESS),
  summarize: ollamaSummary({ api: process.env.SUMMARY_API, model: process.env.SUMMARY_MODEL }),
});
console.log(`Open ${live.address} and press Start call.`);
