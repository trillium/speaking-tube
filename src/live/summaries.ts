/**
 * Short spoken summaries, written by the model already running on this computer. Nothing here
 * reaches a cloud model: the address is Ollama's own, on this computer unless the person names another.
 */
export type Summarize = (about: string) => Promise<string>;

const MAX_ABOUT = 4000;

const SYSTEM = `You write what a voice says aloud to one person. Summarize the text in one or two short plain sentences, as spoken words.
- No lists, no markdown, no ids, no file paths, no links, no numbers beyond what matters.
- Start with the point, not with "The text says".
- Do not say whether something asks the person to choose: that is added after.`;

export function ollamaSummary(options: { api?: string; model?: string } = {}): Summarize {
  const api = options.api ?? "http://127.0.0.1:11434";
  const model = options.model ?? "qwen4:35b-a3b-q4_K_M";
  return async (about) => {
    const answer = await fetch(new URL("/api/chat", api), {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        model,
        stream: false,
        think: false,
        keep_alive: "30m",
        options: { temperature: 0.2, num_predict: 120 },
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: about.slice(0, MAX_ABOUT) },
        ],
      }),
      signal: AbortSignal.timeout(20_000),
    });
    if (!answer.ok) throw new Error(`The summary model answered ${answer.status}.`);
    const { message } = (await answer.json()) as { message?: { content?: unknown } };
    const said = typeof message?.content === "string" ? message.content.trim() : "";
    if (said === "") throw new Error("The summary model said nothing.");
    return said.replace(/\s+/g, " ");
  };
}

/** Card bodies are HTML for a window. The model needs only their words. */
export function plainText(html: string): string {
  return html
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}
