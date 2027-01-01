/**
 * `xmd test` diagnostics from the compiled binary (#1169, #1170).
 *
 * The runtime shards launch the source entrypoint. What a CI job and a person
 * running a release actually launch is `dist/xmd`, so this runs a failing
 * Markdown test there and reads what it left: a failed exit, progress on stderr
 * apart from the rendered report on stdout, and the failed root and child
 * journals as parseable JSONL beneath the artifact root it was given.
 *
 * It runs against `dist/xmd`, so `deno task build` has to have happened. A
 * missing binary is reported as the setup it is rather than as a failed assertion.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { exists } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { timebox } from "@effectionx/timebox";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { failingTestDiagnostics } from "./support/compiled-test-diagnostics.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const BINARY = path.join(ROOT, "dist", "xmd");
const TIMEOUT = 60_000;

describe("compiled xmd test diagnostics", () => {
  it("reports progress on stderr and saves the failed root and child journals", function* () {
    if (!(yield* exists(BINARY))) {
      throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
    }
    yield* failingTestDiagnostics(function* (args, { cwd, env }) {
      const environment: Record<string, string> = {};
      for (const [name, value] of Object.entries(process.env)) {
        if (value !== undefined) {
          environment[name] = value;
        }
      }
      const run = yield* timebox(TIMEOUT, () =>
        exec(BINARY, { arguments: [...args], cwd, env: { ...environment, ...env } }).join(),
      );
      if (run.timeout) {
        throw new Error(`dist/xmd test did not finish within ${TIMEOUT}ms`);
      }
      return run.value;
    });
  });
});
