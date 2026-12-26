/**
 * Prepare a worktree for the verification battery.
 *
 * Usage:
 *   deno task setup
 *
 * The battery runs its checks concurrently in one worktree (AGENTS.md), so no
 * check may install, relink, patch, or clean anything they share. Setup is
 * where all of that happens, and it happens on its own.
 *
 * The order is load-bearing. `deno install` writes its own store and the links
 * that reach it; `pnpm install` adds a second store beside it without pruning
 * the first, so the tree that results resolves for Deno, for `tsc` and the Node
 * suite, for Bun, for oxlint, and for the site. Running them the other way
 * around leaves Deno's layout on top and the Node suite unable to resolve
 * `@effectionx/*`. Bun needs no install of its own: it resolves through the
 * same tree.
 */

import { main } from "effection";
import { exec } from "@effectionx/process";
import { fileURLToPath } from "node:url";

import { installDependencies } from "./deps.ts";

const repoRoot = new URL("../", import.meta.url);

main(function* () {
  console.log("▸ install dependencies");
  yield* installDependencies();

  console.log("\n▸ pnpm install");
  yield* exec("pnpm", { arguments: ["install"], cwd: fileURLToPath(repoRoot) }).expect();

  // `deno task` syncs `node_modules/.bin` from pnpm's shims back to Deno's
  // symlinks before running any task. Performing that sync here keeps
  // `node_modules` settled so later `deno task` invocations (such as
  // `deps:target`, `build`, and `verify`) leave the tree untouched.
  console.log("\n▸ sync Deno workspace links");
  yield* exec(Deno.execPath(), {
    arguments: ["task", "--frozen", "--eval", "true"],
    cwd: fileURLToPath(repoRoot),
  }).expect();

  console.log("\nready");
});
