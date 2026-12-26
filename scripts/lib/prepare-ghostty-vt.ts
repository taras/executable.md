/**
 * Prepare the pinned Ghostty terminal module for the CLI.
 *
 * `deno task deps` downloads the official release the recipe pins, holds it to
 * the recipe's length and digest, and publishes the generated base64 module
 * through a staged replacement. Builds, checks and Round Output read that
 * module and never download it.
 */

import { createContext, until, useAbortSignal } from "effection";
import type { Context, Operation } from "effection";
import { readTextFile } from "@effectionx/fs";
import { fileURLToPath } from "node:url";
import {
  GHOSTTY_VT_OUTPUT,
  GHOSTTY_VT_RECIPE,
  ghosttyModule,
  parseGhosttyRecipe,
  verifyGhosttyModule,
  verifyGhosttyWasm,
} from "./ghostty-vt-recipe.ts";
import { ensureDirectory } from "./prepare-claude.ts";
import { replaceThroughStaging } from "./staged-write.ts";

type DownloadGhostty = (url: string) => Operation<Uint8Array>;

function* download(url: string): Operation<Uint8Array> {
  const signal = yield* useAbortSignal();
  const response = yield* until(fetch(url, { signal }));
  if (!response.ok) {
    throw new Error(`${url}: HTTP ${response.status}`);
  }
  return new Uint8Array(yield* until(response.arrayBuffer()));
}

/** How preparation obtains the pinned bytes. Tests supply their own. */
export const GhosttyDownloads: Context<DownloadGhostty> = createContext<DownloadGhostty>(
  "prepare-ghostty-vt.downloads",
  download,
);

export function* prepareGhosttyVt(
  root: URL,
  output: URL = new URL(GHOSTTY_VT_OUTPUT, root),
): Operation<void> {
  const recipe = parseGhosttyRecipe(yield* readTextFile(new URL(GHOSTTY_VT_RECIPE, root)));
  const obtain = yield* GhosttyDownloads.expect();
  const wasm = yield* obtain(recipe.url);
  verifyGhosttyWasm(recipe.url, wasm, recipe);
  const module = ghosttyModule(wasm);
  verifyGhosttyModule("Ghostty module", new TextEncoder().encode(module), recipe);
  yield* ensureDirectory(fileURLToPath(new URL("./", output)));
  yield* replaceThroughStaging(output, module);
  console.log(`prepared ${fileURLToPath(output)} (${wasm.length} bytes of WASM)`);
}
