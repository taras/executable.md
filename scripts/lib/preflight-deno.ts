import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import {
  MARKDOWN_BOUNDARY_OUTPUT,
  MARKDOWN_BOUNDARY_SOURCE,
  PREPARED_INPUTS,
  PREPARED_MARKER,
  recordedCopy,
} from "./prepared.ts";
import { GHOSTTY_VT_OUTPUT, GHOSTTY_VT_RECIPE } from "./ghostty-vt-recipe.ts";

function read(root: URL, path: string): string | undefined {
  try {
    // A cold-cache refusal must run before any third-party graph is resolved.
    // oxlint-disable-next-line local/no-sync-filesystem
    return readFileSync(new URL(path, root), "utf8");
  } catch {
    return undefined;
  }
}

function names(root: URL, path: string): string[] | undefined {
  try {
    // A cold-cache refusal must run before any third-party graph is resolved.
    // oxlint-disable-next-line local/no-sync-filesystem
    return readdirSync(new URL(path, root));
  } catch {
    return undefined;
  }
}

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

function unpreparedTty(root: URL): string | undefined {
  const path = "packages/cli/generated/tty";
  let runtime: Record<string, unknown>;
  try {
    const recipe: unknown = JSON.parse(read(root, "packages/cli/vendor/tty/recipe.json") ?? "");
    const expected: unknown = Reflect.get(
      Object(Reflect.get(Object(recipe), "expected")),
      "runtime",
    );
    if (typeof expected !== "object" || expected === null || Array.isArray(expected)) {
      return "the tty preparation recipe is invalid";
    }
    runtime = Object.fromEntries(Object.entries(expected));
  } catch {
    return "the tty preparation recipe is invalid";
  }
  const present = names(root, path);
  if (present === undefined) {
    return `${path} is missing`;
  }
  for (const name of new Set([...present, ...Object.keys(runtime)])) {
    const output = read(root, `${path}/${name}`);
    if (
      output === undefined ||
      typeof runtime[name] !== "string" ||
      sha256(output) !== runtime[name]
    ) {
      return `${path}/${name} does not match the prepared recipe`;
    }
  }
  return undefined;
}

export function unpreparedMarkdownBoundary(root: URL): string | undefined {
  const output = read(root, MARKDOWN_BOUNDARY_OUTPUT);
  if (output === undefined) {
    return `${MARKDOWN_BOUNDARY_OUTPUT} is missing`;
  }
  try {
    const recipe: unknown = JSON.parse(read(root, MARKDOWN_BOUNDARY_SOURCE + "recipe.json") ?? "");
    const hash: unknown = Reflect.get(Object(recipe), "moduleSha256");
    if (typeof hash === "string" && sha256(output) === hash) {
      return undefined;
    }
  } catch {
    return "the Markdown boundary preparation recipe is invalid";
  }
  return `${MARKDOWN_BOUNDARY_OUTPUT} does not match the prepared recipe`;
}

/** The prepared Ghostty module is the recipe's, by its digest. */
export function unpreparedGhosttyVt(root: URL): string | undefined {
  const output = read(root, GHOSTTY_VT_OUTPUT);
  if (output === undefined) {
    return `${GHOSTTY_VT_OUTPUT} is missing`;
  }
  try {
    const recipe: unknown = JSON.parse(read(root, GHOSTTY_VT_RECIPE) ?? "");
    const hash: unknown = Reflect.get(Object(recipe), "moduleSha256");
    if (typeof hash === "string" && sha256(output) === hash) {
      return undefined;
    }
  } catch {
    return "the Ghostty preparation recipe is invalid";
  }
  return `${GHOSTTY_VT_OUTPUT} does not match the prepared recipe`;
}

export function unprepared(root: URL): string | undefined {
  for (const input of PREPARED_INPUTS) {
    const recorded = read(root, recordedCopy(input));
    if (recorded === undefined) {
      return `${PREPARED_MARKER} has no record of ${input}`;
    }
    const current = read(root, input);
    if (current === undefined) {
      return `${input} is missing`;
    }
    if (current !== recorded) {
      return `${input} changed since dependencies were installed`;
    }
  }
  const path = "packages/acp/generated/claude-snapshot.ts";
  const output = read(root, path);
  if (output === undefined) {
    return `${path} is missing`;
  }
  try {
    const recipe: unknown = JSON.parse(
      read(root, "packages/acp/vendor/adapters/claude/recipe.json") ?? "",
    );
    const expected = Reflect.get(Object(recipe), "expected");
    const hash: unknown = Reflect.get(Object(expected), "moduleSha256");
    if (typeof hash !== "string" || sha256(output) !== hash) {
      return `${path} does not match the prepared recipe`;
    }
  } catch {
    return "the Claude preparation recipe is invalid";
  }
  return unpreparedMarkdownBoundary(root) ?? unpreparedTty(root) ?? unpreparedGhosttyVt(root);
}

export function assertPrepared(root: URL): void {
  const missing = unprepared(root);
  if (missing) {
    throw new Error(`${missing} — run \`deno task setup\``);
  }
}
