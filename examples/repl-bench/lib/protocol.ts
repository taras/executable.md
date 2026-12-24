import { z } from "zod";
import { join } from "node:path";

export function privateDataEnvironment(home: string) {
  return { XDG_DATA_HOME: join(home, ".local", "share") };
}

export const size = z.object({ columns: z.int().min(1).max(500), rows: z.int().min(1).max(200) });
export const point = z.object({ column: z.int().nonnegative(), row: z.int().nonnegative() });
export const composerReading = z.object({
  top: z.int().nonnegative(),
  bottom: z.int().nonnegative(),
  rows: z.array(z.string()),
  caret: point.nullable(),
});
export const region = z.enum(["sidekick-composer", "transcript", "history"]);
export const screenshotName = z
  .string()
  .max(64)
  .regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/);
export const waitOptions = z.object({
  text: z.string().min(1),
  region: region.optional(),
  timeout: z.int().positive().optional(),
  at: point.optional(),
  row: z.int().nonnegative().optional(),
  column: z.int().nonnegative().optional(),
  count: z.int().nonnegative().optional(),
  present: z.boolean().optional(),
  unique: z.boolean().optional(),
  bold: z.boolean().optional(),
  endOfLine: z.boolean().optional(),
  /** Whether the text must be, or must not be, in the control drawn as holding focus. */
  holdsFocus: z.boolean().optional(),
  /** Whether the sidekick-composer region must show keyboard focus on its edge. */
  focused: z.boolean().optional(),
});
export const command = z.discriminatedUnion("action", [
  z.object({ action: z.literal("ready") }),
  z.object({ action: z.literal("attachment-ready"), path: z.string() }),
  z.object({ action: z.literal("focus") }),
  z.object({ action: z.literal("read-composer") }),
  z.object({
    action: z.literal("read-round-pane"),
    text: z.string(),
    brackets: z.int().optional(),
    timeout: z.int().positive().optional(),
  }),
  z.object({
    action: z.literal("focus-shortcut"),
    digit: z.string().regex(/^[1-6]$/),
    draft: z.boolean().optional(),
    read: z.boolean().optional(),
    tab: z.enum(["Sidekick", "Todo", "Bindings"]).optional(),
    timeout: z.int().positive().optional(),
  }),
  z.object({ action: z.literal("activate-sidekick"), timeout: z.int().positive().optional() }),
  z.object({ action: z.literal("open-sidekick-answer"), timeout: z.int().positive().optional() }),
  z.object({ action: z.literal("type"), text: z.string() }),
  z.object({ action: z.literal("key"), key: z.string().min(1) }),
  z.object({ action: z.literal("click"), at: point }),
  z.object({ action: z.literal("hover"), at: point }),
  z.object({
    action: z.literal("scroll"),
    delta: z.int(),
    region: region.optional(),
    at: point.optional(),
  }),
  z.object({ action: z.literal("pause"), ticks: z.int().positive(), tick: z.int().positive() }),
  z.object({ action: z.literal("wait"), ...waitOptions.shape }),
  z.object({ action: z.literal("resize"), ...size.shape }),
  z.object({
    action: z.literal("screenshot"),
    name: screenshotName,
    format: z.enum(["svg", "png"]).optional(),
  }),
  z.object({ action: z.literal("exit") }),
  z.object({ action: z.literal("stop") }),
]);
export const response = z.object({ error: z.string() }).or(z.object({ value: z.unknown() }));
export const exitResult = z.object({
  exitCode: z.int().nullable(),
  location: z.string().nullable(),
});
export const launch = z.object({
  directory: z.string(),
  cwd: z.string(),
  home: z.string(),
  scenario: z.string().optional(),
  attachment: z.string().optional(),
  noColor: z.boolean().optional(),
  entry: z.string().optional(),
  worktree: z.string().optional(),
  command: z.array(z.string()).min(1),
  denoDir: z.string().optional(),
  ...size.shape,
  args: z.array(z.string()),
});
export const defaultSize = { columns: 160, rows: 36 };
export const worktree = new URL("../../../", import.meta.url);
export type Command = z.infer<typeof command>;
export type DriverCommand = Exclude<Command, { action: "stop" }>;
export type Launch = z.infer<typeof launch>;
export type Point = z.infer<typeof point>;
export type Size = z.infer<typeof size>;
export type Region = z.infer<typeof region>;
export type WaitOptions = z.infer<typeof waitOptions>;
