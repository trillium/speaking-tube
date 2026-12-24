# speaking-tube

Control [Infinitary](https://github.com/infinitary-labs/infinitary-apps) by voice or text in your own words.

Voice control such as Talon Voice works from a fixed grammar: you learn its commands and say them
exactly. speaking-tube has no grammar. You say "take option one", "scroll down" or "go down a bit",
and a small decision model that runs on your own computer picks the matching action from a fixed list
of what the window can do.

A ship's speaking tube carried spoken orders from the bridge to the crew, hence the name.

## How it works

1. The **tree**: the accessibility tree of the one card on screen, as text.
2. The **words**: what you said, from any speech-to-text or typed.
3. The **actions**: the [201 things a person can do](actions) in Infinitary's window, cut to the
   current screen and, when a window is open, to what it can do right now.
4. [Laya](https://huggingface.co/convaiinnovations/laya), an open model of about 0.4B parameters,
   reads all three and picks one action. It writes no text, so it cannot answer with anything else.

A bigger agent that clicks through the window records training rows: the tree, the words, the action
it took and whether that was right. Laya is fine-tuned on those rows on a Mac's GPU.

## Where it stands

This is the scaffold, with every script run for real. Fine-tuned on 89 example rows, Laya picked
the right one of 51 card actions for 24 of 28 held-out phrases. As published it got 11.

| Model | Right, of 28 | Median time, M1 Ultra GPU |
| --- | --- | --- |
| Laya as published | 11 (39%) | 0.36 s |
| Laya fine-tuned on 89 rows | 24 (86%) | 0.37 s |

The held-out rows use two cards and 28 phrases that training never saw. They are few and were written
by hand, so read this as "training works", not as how good it will be. Its mistakes were also made
with high confidence, so the probability it reports cannot be used as a warning yet.

Not built yet:

- **The live loop.** Infinitary's typed channels do not give out the accessibility tree, so reading it
  from the open window needs a source of its own.
- **Pressing a card's buttons.** Infinitary runs commands that move or show something when asked from
  outside, and refuses ones that answer a card. Those need its `inf:cards:act` channel.

## Get started

You need Node 24 or newer and [pnpm](https://pnpm.io). Training also needs
[uv](https://docs.astral.sh/uv) and an Apple Silicon Mac.

```sh
pnpm install
pnpm run setup   # fetches Laya, 1.7 GB, into models/
pnpm eval        # scores it on the held-out example rows
pnpm train       # fine-tunes it, about 2.5 minutes for the example rows
pnpm eval        # now scores both
```

### Talk to it

`pnpm live` serves a page for a live call: you talk, it answers aloud, and you can talk over it. It
moves around the window in your own words, reads out which cards wait, and speaks up when a new one
arrives. It never presses a card's buttons, so only you answer a card, in the window. Everything runs
on your own computer. Set it up once. The model that thinks runs in
[Ollama](https://ollama.com) and takes 36 GB of disk and 22 GB of memory. The models that hear and
speak take about 5 GB more of each, and the first start downloads them:

```sh
uv tool install --python 3.12 --with "cryptography<51" \
  "speech-to-speech[webrtc] @ git+https://github.com/huggingface/speech-to-speech@8e6fb8fe92672a1f7c6ea99d24733280990fc844"
ollama pull qwen4:35b-a3b-q4_K_M
```

Then start the speech server, and the page in a second terminal:

```sh
SPEECH_TO_SPEECH_ICE_SERVERS="[]" speech-to-speech serve --port 8766 --stream_batch_sentences 1 \
  --llm_backend chat-completions --model_name qwen4:35b-a3b-q4_K_M \
  --responses_api_base_url http://127.0.0.1:11434/v1 --responses_api_api_key none \
  --responses_api_reasoning_effort none
pnpm live   # then open the address it prints
```

[speech-to-speech](https://github.com/huggingface/speech-to-speech) hears when you start and stop
talking, writes down your words, asks the model for a reply and says it.

- `--port 8766` keeps it off 8765, which the voice desk uses. The speech server's own default is 8765,
  so without the flag the two collide and the second one to start fails.
- Release 1.1.0 forgets a reply you cut off and then answers the old question again. The commit above
  does not.
- `cryptography` 51 stops its calls from connecting.
- The `ICE_SERVERS` setting keeps a call on your own network, so it starts at once.
- Without the model flags it thinks with a 4B model of its own, which needs no Ollama. In spoken
  calls that one wrote commands the server could not read, so they ran late or not at all.
- The first call after a start answers slowly, while the models warm up.

#### Speak to the first mate, and hear it answer

Say "tell the first mate to hold the release until Monday" and the call reads back what you said:
"I'll send: hold the release until Monday. Send it?" Only a spoken yes sends it, as your own message
to the first mate through Infinitary's local door (`inf:converse`), with your words exactly as the
speech server wrote them down: the voice picks which of your words to send and cannot change one, and
the app refuses words you did not say. Anything but a plain yes after the read-back sends nothing: no,
"change it", another request, or a yes before the read-back ended. Talking over the read-back cancels
it too, so say it again. Say the whole message in one breath: only the last thing you said before
the read-back counts, so after a pause the voice reads back only the last part, or asks you to say
the whole message again. A changed message said right after a read-back is read back at once. After any read-back, whole or cut, the voice stays quiet until the app has decided what your
answer did, so the outcome, "Sent." or "Nothing was sent", is the first thing heard. When the first mate replies, or a new card arrives, the voice says a short
summary and whether the card asks you to choose. The summary is written by the model already running
in Ollama on your computer (`SUMMARY_MODEL` and `SUMMARY_API` name another local one), never a cloud
model. The call still never presses a card's buttons.

#### Answer your working sessions

Claude Code and pi sessions leave each finished turn at the voice desk
(`bin/voice-desk` in the `speak` repository), which writes a short spoken summary and waits for your
answer. With a call open, `pnpm live` says that summary on the call, for example "The claude session
says: the migration is done, and it asks whether to run it on production." You answer in your own
words, and the voice reads back what you said: "I'll send to the claude session: go ahead, but take a
backup first. Send it?" A spoken yes sends exactly those words to that session through the desk. A
no, a cut-off read-back or anything else sends nothing, as for a message to the first mate. If the
session stopped waiting before your yes, nothing reaches it and the voice says so; the desk keeps
your words in its inbox.

A turn that arrives while no call is open stays at the desk, and is said when the next call starts.
`VOICE_DESK` names a desk at another address (it defaults to `http://127.0.0.1:8765`, the desk on the
same computer), and `VOICE_DESK=off` leaves sessions out of the call.

The desk's summary model is set in the desk's own file, `~/.config/voice-desk/config.json` (or the file
`VOICE_DESK_CONFIG` names). Without a model listening where the file says, the desk speaks only the
first 40 words of each turn. [config/voice-desk.json](config/voice-desk.json) points it at the same
Ollama model the call uses:

```sh
mkdir -p ~/.config/voice-desk && cp config/voice-desk.json ~/.config/voice-desk/config.json
# then restart the desk
```

#### Open the call on another computer

The page listens on the loopback of the computer that runs `pnpm live`, and a browser allows the
microphone only on `localhost` or HTTPS. From the computer whose microphone you will talk into, in
this repository:

```sh
pnpm open <computer>   # an SSH tunnel to that computer's page, then the browser opens on it
```

`<computer>` is anything `ssh` reaches, such as a Tailscale name. Press Ctrl-C to close the tunnel.
`PORT` is the page's port on both computers, 8300 unless you changed it: the page accepts no other
address than its own port on `localhost`.

#### Keep Talon out of a call

Talon Voice on the same computer, or one that hears the same microphone, acts on what you say to the
call: "tell the first mate to close the task" would also reach Talon's own commands. Before a call,
put Talon to sleep (say "talon sleep" and "talon wake" afterwards, or use its sleep key), or run it
in push-to-talk so it listens only while its key is held. Talon on another computer that hears the
same room needs the same.

`SPEECH_SERVER` names a speech server at another address (it defaults to `http://127.0.0.1:8766`), and `PORT` another port for the page. A
phone's browser allows the microphone only on an HTTPS address, which this page does not have.

### Record rows

An agent records each thing it did for a person:

```sh
pnpm record --list   # every action and what it does
pnpm record --tree tree.txt --said "go down a bit" \
            --action move.page-down --correct yes --by "the agent's model"
```

`--live` asks the Infinitary window open on the same computer which commands it refuses now, and
leaves those out of the row. [data/README.md](data/README.md) describes the rows.

### Train

`pnpm train` uses the example rows and everything in `data/runs/`. The `Train` workflow does the same
on a self-hosted Apple Silicon runner with the rows in the repository. It is started by hand only,
since the job runs on the Mac itself. Set the repository variable `TRAINING_RUNNER` to the runner's
label as JSON, such as `"my-mac"`.

### Compare

`pnpm eval` scores Laya as published, the fine-tuned one, and the agent by its own record.
`--misses` prints each wrong pick. `--jev` adds [Jev](https://docs.typesafe.ai), TypeSafe AI's hosted
decision model, and needs `TYPESAFE_API_KEY`. It sends every row's words and tree to TypeSafe. Jev is
a yardstick for testing and nothing outside `eval/` uses it.

## Folders

| Folder | What it holds |
| --- | --- |
| `actions/` | The action list, one file a screen |
| `data/` | Example rows, and your recorded runs, which git ignores |
| `models/` | Downloaded and fine-tuned weights, which git ignores |
| `src/` | The question Laya is asked, the rows, and the client for Infinitary's channels |
| `src/live/` | The live call: its page, its small server, the voice's rules and tools |
| `scripts/` | `setup`, `record`, `train`, `live` and `open` |
| `training/` | The Python that fine-tunes on Metal and exports to ONNX |
| `eval/` | The comparison |

## Choices made, and why

- **One wide question instead of two steps.** Laya as published reads 512 tokens, 192 of them for the
  options. The 51 card actions need 355. Its encoder reads up to 8,192, so this project asks with a
  2,048-token window, 768 of them for options, and trains with the same numbers.
- **The English model.** It is the only one with a published ONNX export. The multilingual one reads
  1,024 tokens as published and is the one to try for other languages.
- **[`@receptron/laya`](https://www.npmjs.com/package/@receptron/laya)** runs the model in Node over
  `onnxruntime-node`. On a Mac it uses the GPU through WebGPU: 0.36 s an answer, against 0.84 s on the
  CPU and about 2 s through CoreML, with the same picks.
- **Kev stays the fallback.** [Kev](https://huggingface.co/jaredpalmer/kev-4b) (4B and 9B, Apache-2.0)
  reads up to 65,536 tokens and answers the same kind of question. A card and its actions take at
  most 900 tokens here, so it is not needed yet.
- **Recorded runs stay out of git.** Their trees hold whatever was on your screen.
- **Model files are pinned by commit**, so a change upstream never arrives unread.
- **pnpm, Biome, Vitest and TypeScript** at the versions Infinitary uses. Node runs the TypeScript
  directly, so there is no build step.

## License

MIT. Laya's weights are Apache-2.0 and are downloaded, not included.
`training/export_onnx.py` is adapted from [receptron/laya](https://github.com/receptron/laya) (MIT).
Parts of `src/live/` are adapted from [Happier](https://github.com/happier-dev/happier) (MIT). Each
file names its source, and its notice is in [src/live/LICENSE-happier](src/live/LICENSE-happier).
