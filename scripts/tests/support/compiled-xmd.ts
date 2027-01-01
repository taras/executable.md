/**
 * The compiled `xmd` a shared case runs, whichever build produced it.
 *
 * The Deno suites drive `dist/xmd` through `useDistXmd`, and
 * `bun-standalone.test.ts` states the same shape for the executable it builds.
 */

import { runCli, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { exists } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { timebox } from "@effectionx/timebox";
import type { Operation } from "effection";
import process from "node:process";
import { fileURLToPath } from "node:url";

const BINARY = fileURLToPath(new URL("../../../dist/xmd", import.meta.url));
const TIMEOUT = 120_000;

interface CompiledRunOptions {
  /** Variables on top of what the suite gives every run. */
  readonly env?: Record<string, string>;
  /** Milliseconds before the run is abandoned, when the suite's own bound is too short. */
  readonly timeout?: number;
}

export interface CompiledXmd {
  /** Where both installations run: a temporary directory outside the checkout. */
  readonly directory: string;
  /** The executable itself. */
  readonly binary: string;
  /** Run the executable. */
  run(args: readonly string[], options?: CompiledRunOptions): Operation<ProcessResult>;
  /** Run this checkout's source CLI under the host runtime. */
  source(args: readonly string[], options?: CompiledRunOptions): Operation<ProcessResult>;
  /** The executable with these arguments, as one shell line. */
  line(args: readonly string[]): string;
}

/** `dist/xmd`, which `deno task build` has to have produced. */
export function* useDistXmd(): Operation<CompiledXmd> {
  if (!(yield* exists(BINARY))) {
    throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
  }
  const directory = yield* useTempDirectory("xmd-compiled-");
  return {
    directory,
    binary: BINARY,
    *run(args, { env = {}, timeout = TIMEOUT } = {}) {
      const environment: Record<string, string> = {};
      for (const [name, value] of Object.entries({ ...process.env, ...env })) {
        if (value !== undefined) {
          environment[name] = value;
        }
      }
      const attempt = yield* timebox(timeout, () =>
        exec(shellQuote(BINARY), {
          arguments: [...args],
          cwd: directory,
          env: environment,
        }).join(),
      );
      if (attempt.timeout) {
        throw new Error(`the compiled binary timed out running ${args.join(" ")}`);
      }
      return attempt.value;
    },
    source: (args, { env, timeout = TIMEOUT } = {}) =>
      runCli([...args], { cwd: directory, inheritEnv: true, env, timeout }).join(),
    line: (args) => [BINARY, ...args].map(shellQuote).join(" "),
  };
}
