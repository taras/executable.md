/**
 * What a compiled `xmd` answers about its packaged component documentation.
 *
 * `scripts/smoke-documentation.ts` asks a built file, in the `smoke` job and
 * before a release keeps a candidate. `bun-standalone.test.ts` asks the Bun
 * executable it builds, on every pull request. A failed check is thrown, because
 * the script also runs where no test library is loaded.
 */

import type { Operation } from "effection";
import type { ProcessResult } from "@effectionx/process";
import { ensureDir, writeTextFile } from "@effectionx/fs";
import * as path from "node:path";

import { useTempDirectory } from "./temp-directory.ts";

/** What a build with no packaged documentation says instead of documenting. */
const MISSING_ASSET = "packaged component documentation is missing";

function fail(reason: string): never {
  throw new Error(reason);
}

/** Every phrase `text` does not contain, so one run reports all of them. */
function absent(text: string, expected: string[]): string[] {
  return expected.filter((phrase) => !text.includes(phrase));
}

/** Ask an executable, through `ask`, for documentation only its own assets hold. */
export function* documentationProbe(
  ask: (args: string[], cwd: string) => Operation<ProcessResult>,
): Operation<void> {
  // Somewhere that is not the checkout, with a search path of its own: neither
  // the working directory nor `--include` may decide what this product's own
  // components are documented as, and a lookup that reached for either would
  // find nothing here.
  const elsewhere = yield* useTempDirectory("xmd-smoke-documentation-");
  const include = path.join(elsewhere, "components");
  yield* ensureDir(include);
  yield* writeTextFile(path.join(include, "Badge.md"), "verified\n");

  const documented = yield* ask(["syntax", "TempDir", "--include", include], elsewhere);
  if (documented.code !== 0) {
    fail(
      documented.stderr.includes(MISSING_ASSET)
        ? `the binary carries no packaged documentation: ${documented.stderr.trim()}`
        : `xmd syntax TempDir exited ${documented.code}: ${documented.stderr.trim()}`,
    );
  }
  // The metadata comes from the registry and the prose comes from the packaged
  // asset, so both halves are named: a binary that shipped the module graph and
  // none of its documents renders the first and not the second.
  const missing = absent(documented.stdout, [
    "### `<TempDir>`",
    "**Forms:** `<TempDir />`, `<TempDir>…</TempDir>`",
    "**Origin:** `@executablemd/core`",
    "Runs work in a temporary working directory.",
    '<TempDir as="workspace" />',
  ]);
  if (missing.length > 0) {
    fail(`xmd syntax TempDir rendered no ${JSON.stringify(missing)}`);
  }

  // The Agent components are documented by a second asset, the Agent
  // package's own, and their metadata still names the origin they kept. A
  // binary that embedded core's documentation and not that one documents
  // `<TempDir>` and fails here.
  const prompt = yield* ask(["syntax", "Prompt", "--include", include], elsewhere);
  if (prompt.code !== 0) {
    fail(
      prompt.stderr.includes(MISSING_ASSET)
        ? `the binary carries no Agent documentation: ${prompt.stderr.trim()}`
        : `xmd syntax Prompt exited ${prompt.code}: ${prompt.stderr.trim()}`,
    );
  }
  const missingPrompt = absent(prompt.stdout, [
    "### `<Prompt>`",
    "**Origin:** `@executablemd/core`",
    "Sends a prompt and renders the reply",
  ]);
  if (missingPrompt.length > 0) {
    fail(`xmd syntax Prompt rendered no ${JSON.stringify(missingPrompt)}`);
  }

  const typo = yield* ask(["syntax", "TemdDir", "--include", include], elsewhere);
  if (typo.code === 0) {
    fail("xmd syntax TemdDir succeeded, so the name lookup admits anything");
  }
  if (typo.stderr.includes(MISSING_ASSET)) {
    fail(`an unknown name reported a missing asset instead of refusing: ${typo.stderr.trim()}`);
  }
  if (!typo.stderr.includes("is not a component available here")) {
    fail(`xmd syntax TemdDir did not make the ordinary refusal: ${typo.stderr.trim()}`);
  }
  // A refusal that printed a healthy subset would read as a complete answer.
  if (typo.stdout !== "") {
    fail(`xmd syntax TemdDir wrote to stdout: ${JSON.stringify(typo.stdout)}`);
  }

  const rendered = yield* ask(
    ["-e", '<Syntax names={["Elicit", "File"]} />', "--include", include, "--raw"],
    elsewhere,
  );
  if (rendered.code !== 0) {
    fail(`<Syntax names={…} /> exited ${rendered.code}: ${rendered.stderr.trim()}`);
  }
  const unrendered = absent(rendered.stdout, [
    "### `<Elicit>`",
    "Asks a person a structured question and returns their answer.",
    "### `<File>`",
    "Reads or writes a file, relative to the working directory.",
  ]);
  if (unrendered.length > 0) {
    fail(`<Syntax names={…} /> rendered no ${JSON.stringify(unrendered)}`);
  }
}
