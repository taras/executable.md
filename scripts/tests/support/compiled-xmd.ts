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
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

const BINARY = fileURLToPath(new URL("../../../dist/xmd", import.meta.url));
const TIMEOUT = 120_000;

interface CompiledRunOptions {
  /** Where this run starts, when that is not `directory`. */
  readonly cwd?: string;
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

/** The variables that place a run's home in `directory`, never in this machine's profile. */
export function isolatedHome(directory: string): Record<string, string> {
  return process.platform === "win32"
    ? { USERPROFILE: directory, LOCALAPPDATA: directory, APPDATA: directory }
    : { HOME: directory };
}

/** The whole environment of a run in `directory`: its home and nothing installed. */
export function isolatedEnvironment(directory: string): Record<string, string> {
  if (process.platform !== "win32") {
    return { PATH: directory, ...isolatedHome(directory) };
  }
  const system = process.env.SystemRoot ?? "C:\\Windows";
  // Windows PowerShell finds commands through a module analysis cache, which a
  // host may keep outside the profile replaced here. Without it, a launch
  // analyses the installed modules again. It is data, and adds nothing to PATH.
  const analysisCache = process.env.PSModuleAnalysisCachePath;
  return {
    PATH: join(system, "System32"),
    SystemRoot: system,
    ...isolatedHome(directory),
    TEMP: directory,
    TMP: directory,
    ...(analysisCache === undefined ? {} : { PSModuleAnalysisCachePath: analysisCache }),
  };
}

/**
 * The prepared Deno cache, named explicitly for a run that replaces its home:
 * Deno finds its default cache under the home directory.
 */
function* preparedDenoCache(): Operation<string> {
  const { stdout } = yield* exec(shellQuote(process.execPath), {
    arguments: ["info", "--json"],
  }).expect();
  const { denoDir } = JSON.parse(stdout);
  if (typeof denoDir !== "string") {
    throw new Error("deno info supplied no prepared cache path");
  }
  return denoDir;
}

/** `dist/xmd`, which `deno task build` has to have produced. */
export function* useDistXmd(): Operation<CompiledXmd> {
  if (!(yield* exists(BINARY))) {
    throw new Error(`${BINARY} is missing — run \`deno task build\` before this case`);
  }
  const directory = yield* useTempDirectory("xmd-compiled-");
  // Where the smoke job collects the journals of failed `xmd test` runs.
  const artifacts = process.env.XMD_TEST_ARTIFACTS;
  const environment = {
    ...isolatedEnvironment(directory),
    ...(artifacts === undefined ? {} : { XMD_TEST_ARTIFACTS: artifacts }),
  };
  return {
    directory,
    binary: BINARY,
    *run(args, { cwd = directory, env, timeout = TIMEOUT } = {}) {
      const attempt = yield* timebox(timeout, () =>
        exec(shellQuote(BINARY), {
          arguments: [...args],
          cwd,
          env: { ...environment, ...env },
        }).join(),
      );
      if (attempt.timeout) {
        throw new Error(`the compiled binary timed out running ${args.join(" ")}`);
      }
      return attempt.value;
    },
    *source(args, { cwd = directory, env, timeout = TIMEOUT } = {}) {
      const cache = yield* preparedDenoCache();
      return yield* runCli([...args], {
        cwd,
        env: { ...isolatedHome(directory), DENO_DIR: cache, ...env },
        timeout,
      }).join();
    },
    line: (args) => [BINARY, ...args].map(shellQuote).join(" "),
  };
}
