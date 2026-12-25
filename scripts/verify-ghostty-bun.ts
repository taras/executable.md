/**
 * Verify the prepared Ghostty terminal module with Bun.
 *
 * Usage:
 *   bun --no-install scripts/verify-ghostty-bun.ts
 *
 * This runs in a separate checkout that `scripts/setup-bun-deps.ts` installed:
 * `ci.yml`'s `standalone-bun` rows, or a disposable reproduction of one. It
 * holds the generated module delivered there to the recipe. It reads bytes,
 * evaluates nothing, downloads nothing and writes nothing.
 */

import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import process from "node:process";
import {
  GHOSTTY_VT_OUTPUT,
  GHOSTTY_VT_RECIPE,
  parseGhosttyRecipe,
  verifyGhosttyModule,
} from "./lib/ghostty-vt-recipe.ts";

const BUN_VERSION = "1.5.0";
const USAGE = "usage: bun --no-install scripts/verify-ghostty-bun.ts";

function digest(value: Uint8Array): string {
  return createHash("sha256").update(value).digest("hex");
}

export function verifyGhosttyWithBun(
  root: URL,
  args: readonly string[],
  bun: string | undefined,
): string {
  if (args.length > 0) {
    throw new Error(USAGE);
  }
  if (bun !== BUN_VERSION) {
    throw new Error(
      `this verification runs under Bun ${BUN_VERSION}, not ${bun ?? "another runtime"}`,
    );
  }
  // `bun --no-install` runs this before anything resolves a third-party filesystem package.
  // oxlint-disable-next-line local/no-sync-filesystem
  const recipe = parseGhosttyRecipe(readFileSync(new URL(GHOSTTY_VT_RECIPE, root), "utf8"));
  let bytes: Uint8Array;
  try {
    // The same built-ins-only read as the recipe above, under `bun --no-install`.
    // oxlint-disable-next-line local/no-sync-filesystem
    bytes = readFileSync(new URL(GHOSTTY_VT_OUTPUT, root));
  } catch (error) {
    const absent = Reflect.get(Object(error), "code") === "ENOENT";
    throw new Error(
      `${GHOSTTY_VT_OUTPUT} ${absent ? "is absent" : "cannot be read"}; verification needs a prepared module`,
      { cause: error },
    );
  }
  const wasm = verifyGhosttyModule(GHOSTTY_VT_OUTPUT, bytes, recipe);
  return [
    `host:   ${process.platform} ${process.arch}, Bun ${bun}`,
    `WASM:   ${wasm.length} bytes, SHA-256 ${digest(wasm)}`,
    `module: ${bytes.length} bytes, SHA-256 ${digest(bytes)}`,
    `verified ${GHOSTTY_VT_OUTPUT}`,
  ].join("\n");
}

if (import.meta.main) {
  try {
    console.log(
      verifyGhosttyWithBun(
        new URL("../", import.meta.url),
        process.argv.slice(2),
        process.versions.bun,
      ),
    );
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exitCode = 1;
  }
}
