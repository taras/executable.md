/**
 * The packaged component documentation, through the compiled binary.
 *
 * Every `components.md` is located from its own module's URL, so a compiled
 * `xmd` has whatever `--include` embedded and no checkout to fall back on. A
 * build that dropped one still lists every component and still prints each
 * one's metadata from the registry — what it cannot do is document any of them,
 * and it says so with an error naming a path inside a binary. That was the
 * state of every published release before the compile inputs were made
 * canonical, which is why this runs before a release attests anything.
 *
 * The typo is the half that makes it evidence. A binary missing its assets
 * fails *both* lookups the same way, so a passing `xmd syntax TempDir` alone
 * would not distinguish a working build from one whose error happened to
 * contain the word. Asking for a name that does not exist and getting the
 * ordinary refusal is what proves the documentation was read rather than
 * skipped.
 *
 * Usage:
 *   deno run --allow-all --frozen scripts/smoke-documentation.ts [binary]
 */

import { exit, main } from "effection";
import { exec } from "@effectionx/process";
import { exists } from "@effectionx/fs";
import * as path from "node:path";
import process from "node:process";

import { documentationProbe } from "./lib/documentation-probe.ts";

main(function* (args) {
  const binary = path.resolve(args[0] ?? path.join(process.cwd(), "dist", "xmd"));
  // exec parses the command as shell words even when it starts the binary directly.
  const command = '"' + binary.replace(/[\\"]/g, "\\$&") + '"';
  try {
    if (!(yield* exists(binary))) {
      throw new Error(`no compiled binary at ${binary} — run \`deno task build\` first`);
    }
    yield* documentationProbe((args, cwd) => exec(command, { arguments: args, cwd }).join());
  } catch (error) {
    console.error(`documentation smoke: ${error instanceof Error ? error.message : String(error)}`);
    // Effection's `exit` unwinds this scope, where `Deno.exit` would not.
    yield* exit(1);
  }
  console.log(
    "documentation smoke: core's and the Agent package's components documented, an unknown one refused, two rendered " +
      "from a directory that is not the checkout",
  );
});
