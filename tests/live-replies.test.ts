import { expect, test, vi } from "vitest";
import { NewReplies, recentReplies } from "../src/live/replies.ts";
import { plainText } from "../src/live/summaries.ts";
import { summarized } from "../src/live/tools.ts";
import { tell } from "../src/live/updates.ts";

// Intent, from the captain: the call speaks a short summary, made by the local model, of the first
// mate's replies and new cards, and says whether a card asks something.
const reply = (id: string, text: string) => ({ id, text });

test("a reply is spoken once when first seen, old ones never, and a replaced line is a new reply", () => {
  const replies = new NewReplies();
  expect(replies.look([reply("r1", "Old answer.")])).toEqual([]);
  expect(replies.look([reply("r2", "Kept your message."), reply("r1", "Old answer.")])).toEqual([
    reply("r2", "Kept your message."),
  ]);
  expect(replies.look([reply("r2", "Kept your message."), reply("r1", "Old answer.")])).toEqual([]);
  // The seat was paused: the round's receipt is later replaced by the real reply.
  expect(replies.look([reply("r2", "Holding the release."), reply("r1", "Old answer.")])).toEqual([
    reply("r2", "Holding the release."),
  ]);
});

test("replies are read from the conversation's newest rounds, skipping rounds without a reply", async () => {
  const invoke = vi.fn(async () => ({
    rounds: [
      { id: "b", kind: "message", you: "hold it", reply: { text: " Holding it. " } },
      { id: "a", kind: "message", you: "hi", reply: null },
      { id: "c", kind: "choice", label: "Merge" },
    ],
    more: false,
  }));
  const found = await recentReplies({ invoke } as never);
  expect(found).toEqual([{ id: "b", text: "Holding it." }]);
  expect(invoke).toHaveBeenCalledWith("inf:conversation:thread", { limit: 5 });
});

const card = (actions: { label: string }[]) => ({
  id: "c",
  title: "Pick a name",
  body: "<p>Two <b>names</b> are left &amp; the logo waits.</p><script>x()</script>",
  actions,
});

test("a card with buttons is spoken with the model's summary and says it asks", async () => {
  const summarize = vi.fn(async (_about: string) => "Two names are left for the logo.");
  const update = await summarized(card([{ label: "Use Maple" }]), summarize);
  expect(update.summary).toBe("It asks you to choose something. Two names are left for the logo.");
  expect(summarize.mock.calls[0]?.[0]).toBe(
    'Card title: Pick a name\nCard text: Two names are left & the logo waits.\nIts buttons: "Use Maple"',
  );
  expect(tell(update).text).toContain(
    'word for word, and nothing else: "It asks you to choose something. Two names are left for the logo."',
  );
});

test("a note says it asks nothing, and a failing model leaves only the title", async () => {
  const note = await summarized(card([]), async () => "All done.");
  expect(note.summary).toBe("It asks nothing of you. All done.");
  const broken = await summarized(card([]), async () => {
    throw new Error("down");
  });
  expect(broken).toEqual({ kind: "finished", title: "Pick a name" });
});

test("a card's HTML reaches the model as words", () => {
  expect(plainText("<h1>Hi</h1><style>p{}</style><p>a&nbsp;b &lt;3</p>")).toBe("Hi a b <3");
});
