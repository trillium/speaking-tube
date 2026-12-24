import { Infinitary } from "../src/infinitary.ts";
import { serveLive } from "../src/live/server.ts";
import { ollamaSummary } from "../src/live/summaries.ts";

const live = await serveLive({
  window: await Infinitary.open(),
  speech: process.env.SPEECH_SERVER ?? "http://127.0.0.1:8765",
  port: Number(process.env.PORT ?? 8300),
  summarize: ollamaSummary({ api: process.env.SUMMARY_API, model: process.env.SUMMARY_MODEL }),
});
console.log(`Open ${live.address} and press Start call.`);
