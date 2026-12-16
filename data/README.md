# Rows

One JSON object a line:

| Field | What it holds |
| --- | --- |
| `tree` | The card's accessibility tree as text, as Playwright's `ariaSnapshot({ mode: "ai" })` writes it |
| `utterance` | What the person said |
| `action` | The id of the action the agent took, from [`actions/`](../actions) |
| `correct` | Whether that was what the person meant |
| `meant` | The action that was meant, when `correct` is false and it is known |
| `screen` | `cards`, `tasks`, `chat`, `navigation` or `settings` |
| `offered` | The actions the window could run then. Left out, every action on the screen |
| `by` | The agent's model, or `hand` for a row a person wrote |

A row where the agent was wrong and nobody said what was meant is kept and teaches nothing.

- `examples/train.jsonl`: 89 rows over six cards.
- `examples/test.jsonl`: 28 rows over two other cards, with no phrase from the first file. Never train
  on it.
- `runs/`: what `pnpm record` writes. Git ignores it, because a tree holds the words on your screen.

The example trees were read from a real Infinitary window showing cards made up for this project. The
phrases and their actions were written by hand.
