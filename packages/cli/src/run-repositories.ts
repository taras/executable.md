/**
 * Where an ordinary `xmd run` keeps the repositories it manages, and what it is
 * allowed to reach.
 *
 * This is the only module in the CLI that names the managed root. What a document
 * writes decides which repository it wants; this decides where a clone of it
 * lands, which issue trackers and pull requests this deployment authorizes, and
 * how the host writes its own credential helper.
 *
 * Managed checkouts live beneath `~/.xmd/repositories` and survive every
 * execution: what is in one is somebody's work — a branch, a worktree an agent
 * is still editing, an uncommitted change — and nothing deletes one. There is
 * no environment variable naming a different root, because the only caller that
 * needs one is a test, and a test is handed the root directly.
 *
 * Node configures none of this and selects the provider-neutral bundled Plugin.
 * Bun selects the configured provider for ordinary `xmd run`; its retained
 * REPL host keeps its existing selection. Every runtime describes the same
 * language, and an execution without a provider reaches a clear
 * provider-absence error before anything local or remote is touched.
 *
 * Nothing here imports the native adapter. This module is on the shared command
 * path; configured providers live beside runtime entrypoints in
 * `deno-repositories.ts`.
 */

import { homedir } from "node:os";
import { join } from "node:path";

/** Where managed repositories and worktrees live. */
export const DEFAULT_REPOSITORY_ROOT: string = join(homedir(), ".xmd", "repositories");
