import { once } from "node:events";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { json } from "node:stream/consumers";
import { expect, test } from "vitest";
import { jev } from "../eval/jev.ts";
import { offeredOn } from "../src/actions.ts";

// TypeSafe's documented request and answer. No key is at hand in CI, so this holds the shape
// the one live comparison depends on.
test("Jev is asked in its documented shape, and its answer is the action it names", async () => {
  let asked: unknown;
  let authorization: string | undefined;
  const server = createServer(async (request, response) => {
    asked = await json(request);
    authorization = request.headers.authorization;
    response.setHeader("content-type", "application/json");
    response.end(
      JSON.stringify({
        model: "jev-1.14.0",
        answers: {
          action: {
            type: "choice",
            choice: "cards.snooze-hour",
            confidence: 0.97,
            probabilities: { "cards.snooze-hour": 0.97, "cards.snooze": 0.03 },
          },
        },
        usage: { input_tokens: 412, output_tokens: 1 },
      }),
    );
  }).listen(0, "127.0.0.1");
  await once(server, "listening");
  try {
    const { port } = server.address() as AddressInfo;
    const offered = offeredOn("cards").filter(({ id }) => id.startsWith("cards.snooze"));
    const choice = await jev("a-key", `http://127.0.0.1:${port}/v1/systemone`).choose({
      tree: '- region "The trail map is ready to print" [ref=f1e372]:',
      utterance: "bring it back in an hour",
      offered,
    });
    expect(choice).toMatchObject({ action: { id: "cards.snooze-hour" }, probability: 0.97 });
    expect(authorization).toBe("Bearer a-key");
    expect(asked).toEqual({
      model: "jev-1.14.0",
      state:
        'The person said: "bring it back in an hour"\n\nOn screen:\n- region "The trail map is ready to print":',
      questions: {
        action: {
          type: "choice",
          instructions: "Which action did the person ask for?",
          criteria: {
            "cards.snooze-hour": "Snooze the card for 1 hour",
            "cards.snooze-tonight": "Snooze the card until tonight",
            "cards.snooze-tomorrow": "Snooze the card until tomorrow",
            "cards.snooze": "Open the snooze menu",
          },
        },
      },
    });
  } finally {
    server.close();
  }
});
