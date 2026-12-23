/**
 * How this provider reads the paths, digests and bodies it retains, and the
 * three refusals it raises.
 */

import { GitOperationInfrastructureError } from "@executablemd/git";
import type { GitObjectFormat } from "@executablemd/git";
import {
  CompositionRefusal,
  refusalReason,
  repositoryRefusal,
  restoredGitRefusal,
  worktreeRefusal,
} from "@executablemd/git/deno";

/** The element a GitHub search is written as. */
export const SEARCH_ELEMENT = "<GitHub.Search>";

/** The compositions a refusal can come from. */
export type RefusalKind = Parameters<typeof refusalReason>[1];

/** An absolute Workspace path with no empty, `.` or `..` segment. */
export function canonicalWorkspacePath(value: unknown): string | undefined {
  if (typeof value !== "string" || !value.startsWith("/")) {
    return undefined;
  }
  const segments = value.slice(1).split("/");
  return segments.some((segment) => segment === "" || segment === "." || segment === "..")
    ? undefined
    : value;
}

/** Whether `path` is `root` itself or one place beneath it, by whole segments. */
export function beneath(root: string, path: string): boolean {
  return path === root || path.startsWith(`${root}/`);
}

export function parseObjectFormat(value: unknown): GitObjectFormat | undefined {
  return value === "sha1" || value === "sha256" ? value : undefined;
}

/** A 64-character lowercase hex digest. */
export function parseFingerprint(value: unknown): string | undefined {
  return typeof value === "string" && /^[0-9a-f]{64}$/.test(value) ? value : undefined;
}

export function parseCheckoutPath(value: unknown): string | undefined {
  return typeof value === "string" && value.startsWith("/") ? value : undefined;
}

export function repositoryRefused(name: string, reason: string): never {
  throw new CompositionRefusal("repository", reason, repositoryRefusal(name, reason).message);
}

export function worktreeRefused(name: string, reason: string): never {
  throw new CompositionRefusal("worktree", reason, worktreeRefusal(name, reason).message);
}

/** Refuse a Git operation under one word from the closed set, and no other. */
export function gitRefused(operation: string, word: string): never {
  const refusal = restoredGitRefusal(operation, word);
  if (refusal === undefined) {
    throw new GitOperationInfrastructureError(
      operation,
      "native Git reported a condition this provider has no word for",
    );
  }
  throw new CompositionRefusal("git", word, refusal.message);
}

/** The JSON this text holds, or `undefined` when it holds none. */
export function readJson(body: string): unknown {
  try {
    return JSON.parse(body);
  } catch {
    return undefined;
  }
}

/** One own or inherited member, or `undefined` where the value has none. */
export function member(value: unknown, name: string): unknown {
  return typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;
}
