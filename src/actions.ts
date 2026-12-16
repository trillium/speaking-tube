import { readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { root } from "./models.ts";

export const screens = ["cards", "tasks", "chat", "navigation", "settings"] as const;
export type Screen = (typeof screens)[number];

const actionSchema = z.strictObject({
  id: z.string(),
  /** What the model reads as the option, so it says what a person would see happen. */
  label: z.string(),
  /** contract: a channel in Infinitary's contract. window: the window only. desktop: the desktop app only. */
  reach: z.enum(["contract", "window", "desktop"]),
  channel: z.string().optional(),
  operation: z.string().optional(),
  /** Infinitary's own command id, which `inf:window:run` runs as its key would. */
  command: z.string().optional(),
});

export type Action = z.infer<typeof actionSchema> & { screen: Screen };

export const actions: readonly Action[] = screens.flatMap((screen) =>
  z
    .array(actionSchema)
    .parse(JSON.parse(readFileSync(join(root, "actions", `${screen}.json`), "utf8")))
    .map((action) => ({ ...action, screen })),
);

const byId = new Map(actions.map((action) => [action.id, action]));

export function findAction(id: string): Action | undefined {
  return byId.get(id);
}

/**
 * The actions on one screen, without those whose command the window refuses now. An action the
 * window says nothing about stays: Infinitary lists only the commands that move or show something,
 * so a card's own buttons are never among them.
 */
export function offeredOn(screen: Screen, refused: ReadonlySet<string> = new Set()): Action[] {
  return actions.filter(
    (action) => action.screen === screen && !(action.command && refused.has(action.command)),
  );
}
