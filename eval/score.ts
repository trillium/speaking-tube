import type { Chooser } from "../src/laya.ts";
import { askOf } from "../src/question.ts";
import { type Row, rightAction } from "../src/rows.ts";

export type Miss = { utterance: string; picked: string; meant: string; probability: number };
export type Score = { name: string; rows: number; right: number; medianMs: number; misses: Miss[] };

/** Asks one model about every row whose right action is known. */
export async function score(chooser: Chooser, rows: readonly Row[]): Promise<Score> {
  const misses: Miss[] = [];
  const times: number[] = [];
  for (const row of rows) {
    const meant = rightAction(row);
    if (!meant) continue;
    const start = performance.now();
    const { action, probability } = await chooser.choose(askOf(row));
    times.push(performance.now() - start);
    if (action.id !== meant)
      misses.push({ utterance: row.utterance, picked: action.id, meant, probability });
  }
  times.sort((a, b) => a - b);
  return {
    name: chooser.name,
    rows: times.length,
    right: times.length - misses.length,
    medianMs: times[Math.floor(times.length / 2)] ?? 0,
    misses,
  };
}

/** How often each agent that recorded rows was right, by its own record. Written rows are no run. */
export function agentScores(rows: readonly Row[]): { name: string; rows: number; right: number }[] {
  const agents = new Map<string, { name: string; rows: number; right: number }>();
  for (const { by, correct } of rows) {
    if (by === "hand") continue;
    const agent = agents.get(by) ?? { name: by, rows: 0, right: 0 };
    agent.rows += 1;
    if (correct) agent.right += 1;
    agents.set(by, agent);
  }
  return [...agents.values()];
}
