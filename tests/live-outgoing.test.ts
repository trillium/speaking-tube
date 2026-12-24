import { afterEach, expect, test, vi } from "vitest";
import { isYes, OFFER_MS, Outgoing, verbatim } from "../src/live/outgoing.ts";

// Intent, from the captain: his exact transcribed words go to the first mate after a spoken yes,
// never paraphrased, summarized or added to; "no" or a cut-off read-back sends nothing.
const said = "Tell the first mate to hold the release until Monday.";
const words = "hold the release until Monday";
const readOut = `I'll send: ${words}. Send it?`;

function call() {
  const send = vi.fn(async (_words: string) => {});
  const outgoing = new Outgoing(send);
  return { send, outgoing };
}

async function offered(outgoing: Outgoing, heard = said, offer = words) {
  await outgoing.heard(heard);
  return outgoing.propose(offer);
}

test("the words sent are cut out of what was heard, as they were said", () => {
  expect(verbatim(words, said)).toBe(words);
  // The voice may pass the words in other case or punctuation; what goes keeps the person's own.
  expect(verbatim("hold the release until monday", "Okay, Hold the release until Monday!")).toBe(
    "Hold the release until Monday",
  );
  expect(
    verbatim("hold the release until Monday", "Tell them: Hold the release, until Monday."),
  ).toBe("Hold the release, until Monday");
});

test("words the person did not say are refused, so a paraphrase cannot go", () => {
  expect(verbatim("hold the release until Tuesday", said)).toBeUndefined();
  expect(verbatim("hold off on the release until Monday", said)).toBeUndefined();
  expect(verbatim("", said)).toBeUndefined();
  const { outgoing } = call();
  return outgoing.heard(said).then(() => {
    expect(outgoing.propose("please hold the release till Monday")).toEqual({
      answer: expect.objectContaining({ error: expect.any(String) }),
    });
    expect(outgoing.pending).toBe(false);
  });
});

test("it reads the words back, and sends them word for word only after a spoken yes", async () => {
  const { send, outgoing } = call();
  const { answer } = await offered(outgoing);
  expect(answer).toMatchObject({ say: readOut });
  expect(outgoing.readBack("spoken", readOut)).toEqual({});
  expect(send).not.toHaveBeenCalled();
  const done = await outgoing.heard("Yes.");
  expect(send.mock.calls).toEqual([[words, { to: "first-mate" }]]);
  expect(done.line).toBe(`Sent to the first mate: ${words}`);
  expect(outgoing.counts).toEqual({ readBacks: 1, sends: 1 });
  expect(outgoing.pending).toBe(false);
});

test.each(["No.", "No, change it.", "Change it", "Hold on", "Yes, but make it Tuesday."])(
  "%s after the read-back sends nothing and lets the person say it again",
  async (answer) => {
    const { send, outgoing } = call();
    await offered(outgoing);
    outgoing.readBack("spoken", readOut);
    const heard = await outgoing.heard(answer);
    expect(heard.line).toBe("Not sent.");
    // Intent, from the captain's changed-message choice: the page keeps holding the next turn.
    expect(heard.unsent).toBe(true);
    expect(outgoing.pending).toBe(false);
    // A yes now has nothing to send.
    await outgoing.heard("Yes.");
    expect(send).not.toHaveBeenCalled();
  },
);

test("after a no, the words said again are what goes", async () => {
  const { send, outgoing } = call();
  await offered(outgoing);
  outgoing.readBack("spoken", readOut);
  await outgoing.heard("No.");
  const again = await offered(
    outgoing,
    "Tell the first mate to hold the release until Tuesday.",
    "hold the release until Tuesday",
  );
  expect(again.answer).toMatchObject({
    say: "I'll send: hold the release until Tuesday. Send it?",
  });
  outgoing.readBack("spoken", "I'll send: hold the release until Tuesday. Send it?");
  await outgoing.heard("Yes");
  expect(send.mock.calls).toEqual([["hold the release until Tuesday", { to: "first-mate" }]]);
});

test("a read-back that was cut off sends nothing, even when a yes follows", async () => {
  const { send, outgoing } = call();
  await offered(outgoing);
  expect(outgoing.readBack("cut", "I'll send: hold the")).toMatchObject({
    line: "Not sent: the read-back was cut off.",
  });
  await outgoing.heard("Yes.");
  expect(send).not.toHaveBeenCalled();
  expect(outgoing.counts).toEqual({ readBacks: 0, sends: 0 });
});

test("a yes before the read-back was said whole sends nothing", async () => {
  const { send, outgoing } = call();
  await offered(outgoing);
  await outgoing.heard("Yes.");
  expect(send).not.toHaveBeenCalled();
});

test("a read-back that does not repeat the words sends nothing and tells the voice", async () => {
  const { send, outgoing } = call();
  await offered(outgoing);
  const result = outgoing.readBack("spoken", "I'll tell them to hold off until Monday. Send it?");
  // Intent, from the captain's voice-outcome choice: the first thing heard is these exact words.
  expect(result.note?.text).toContain('Say "Nothing was sent. Say it again." and nothing else.');
  await outgoing.heard("Yes.");
  expect(send).not.toHaveBeenCalled();
});

test("a yes with nothing offered sends nothing", async () => {
  const { send, outgoing } = call();
  await outgoing.heard("Yes.");
  expect(send).not.toHaveBeenCalled();
});

test("one yes sends once", async () => {
  const { send, outgoing } = call();
  await offered(outgoing);
  outgoing.readBack("spoken", readOut);
  await outgoing.heard("Yes.");
  await outgoing.heard("Yes.");
  expect(send).toHaveBeenCalledOnce();
});

test("a send that fails is said as a failure and counted as not sent", async () => {
  const outgoing = new Outgoing(async () => {
    throw new Error("Infinitary did not answer.");
  });
  await offered(outgoing);
  outgoing.readBack("spoken", readOut);
  const result = await outgoing.heard("Yes.");
  expect(result.line).toBe("Not sent: Infinitary did not answer.");
  expect(result.unsent).toBe(true);
  expect(result.note?.text).toContain(
    'Say "Nothing was sent. Infinitary did not answer." and nothing else.',
  );
  expect(outgoing.counts.sends).toBe(0);
});

test("only a plain yes counts as one", () => {
  for (const yes of ["Yes.", "yeah", "Yes, send it.", "Okay!", "Go ahead", "Yep yep"])
    expect(isYes(yes), yes).toBe(true);
  for (const no of ["No", "Yes but", "Yes, and tell them Monday", "Maybe", "Not yet", ""])
    expect(isYes(no), no).toBe(false);
});

test("the owner is told when an offer ends, so held updates can go", async () => {
  const cleared = vi.fn();
  const outgoing = new Outgoing(async () => {}, cleared);
  await offered(outgoing);
  expect(outgoing.pending).toBe(true);
  outgoing.readBack("cut", "");
  expect(cleared).toHaveBeenCalled();
});

afterEach(() => vi.useRealTimers());

// The captain hangs up on an offer; a yes minutes later, or in the next call, must not send it.
test("an offer nobody answers ends by itself, and one never carries into the next call", async () => {
  vi.useFakeTimers();
  const { send, outgoing } = call();
  await offered(outgoing);
  outgoing.readBack("spoken", readOut);
  vi.advanceTimersByTime(OFFER_MS + 1);
  expect(outgoing.pending).toBe(false);
  const late = await outgoing.heard("Yes.");
  expect(send).not.toHaveBeenCalled();
  expect(late.note?.text).toContain('Say "Nothing was sent. Say it again." and nothing else.');

  await offered(outgoing);
  outgoing.readBack("spoken", readOut);
  outgoing.reset();
  await outgoing.heard("Okay");
  expect(send).not.toHaveBeenCalled();
  // And what was heard before the call is not words to offer in it.
  expect(outgoing.propose(words).answer).toHaveProperty("error");
});

// The captain said yes and must hear that nothing went, not silence.
test.each([
  ["a yes after a cut-off read-back", "Yes."],
  ["a yes with a filler", "Um, yes."],
  ["a yes that adds words", "Sounds good, make it Tuesday."],
])("%s that sends nothing is said aloud", async (_name, answer) => {
  const { send, outgoing } = call();
  await offered(outgoing);
  const cut = answer === "Yes.";
  if (cut) outgoing.readBack("cut", "I'll send: hold");
  else outgoing.readBack("spoken", readOut);
  const result = await outgoing.heard(answer);
  expect(send).not.toHaveBeenCalled();
  expect(result.note).toMatchObject({
    aloud: true,
    text: expect.stringContaining("Nothing was sent"),
  });
});

test("a no says nothing aloud, since the person asked for that", async () => {
  const { outgoing } = call();
  await offered(outgoing);
  outgoing.readBack("spoken", readOut);
  expect((await outgoing.heard("No.")).note).toBeUndefined();
});

// A cut read-back is told to the voice at once, silently, and a yes keeps meeting "nothing was sent"
// through anything said in between, until a new offer, a send or the offer's own time.
test("after a cut read-back, 'wait' then 'yes' is still told nothing was sent", async () => {
  vi.useFakeTimers();
  const { send, outgoing } = call();
  await offered(outgoing);
  const cut = outgoing.readBack("cut", "I'll send: hold the");
  expect(cut.note).toMatchObject({ aloud: false, text: expect.stringContaining("not sent") });
  // The page holds the turn that carries the yes, so the answer to "Wait." says a yes still waits.
  expect(await outgoing.heard("Wait.")).toEqual({ unsent: true });
  expect(await outgoing.heard("Yes.")).toMatchObject({
    note: { aloud: true, text: expect.stringContaining("Nothing was sent") },
  });
  vi.advanceTimersByTime(OFFER_MS + 1);
  expect(await outgoing.heard("Yes.")).toEqual({});
  expect(send).not.toHaveBeenCalled();
});

test("an offer that expires is told to the voice silently", async () => {
  vi.useFakeTimers();
  const told = vi.fn();
  const outgoing = new Outgoing(
    async () => {},
    () => {},
    told,
  );
  await offered(outgoing);
  outgoing.readBack("spoken", readOut);
  vi.advanceTimersByTime(OFFER_MS + 1);
  expect(told).toHaveBeenCalledWith(expect.objectContaining({ aloud: false }));
});

test("after a whole read-back, 'Hold on.' then 'Yes.' is told nothing was sent", async () => {
  const { send, outgoing } = call();
  await offered(outgoing);
  outgoing.readBack("spoken", readOut);
  const other = await outgoing.heard("Hold on.");
  expect(other.note).toMatchObject({ aloud: false, text: expect.stringContaining("not sent") });
  expect(await outgoing.heard("Yes.")).toMatchObject({
    note: { aloud: true, text: expect.stringContaining("Nothing was sent") },
  });
  expect(send).not.toHaveBeenCalled();
});

test("a plain no needs no note", async () => {
  const { outgoing } = call();
  await offered(outgoing);
  outgoing.readBack("spoken", readOut);
  expect(await outgoing.heard("No.")).toEqual({ line: "Not sent.", unsent: true });
});

// A note held until the call is quiet can land after a new read-back, so it must name its own words.
test("the silent note names the words of the offer that ended", async () => {
  const { outgoing } = call();
  await offered(outgoing);
  outgoing.readBack("spoken", readOut);
  const note = (await outgoing.heard("Actually, tell the first mate to wait until Tuesday.")).note;
  expect(note).toMatchObject({
    aloud: false,
    text: expect.stringContaining(`"${words}" was not sent`),
  });
  const cut = await offered(outgoing);
  expect(cut.answer).toHaveProperty("say");
  expect(outgoing.readBack("cut", "I'll send").note?.text).toContain(`"${words}" was not sent`);
});

test("every not-sent note, from a cut, an answer and an expiry, says it is one", async () => {
  vi.useFakeTimers();
  const expired = vi.fn();
  const outgoing = new Outgoing(
    async () => {},
    () => {},
    expired,
  );
  await offered(outgoing);
  expect(outgoing.readBack("cut", "I'll send").note?.unsent).toBe(true);
  await offered(outgoing);
  outgoing.readBack("spoken", readOut);
  expect((await outgoing.heard("Hold on.")).note?.unsent).toBe(true);
  await offered(outgoing);
  outgoing.readBack("spoken", readOut);
  vi.advanceTimersByTime(OFFER_MS + 1);
  expect(expired).toHaveBeenCalledWith(expect.objectContaining({ unsent: true }));
});
