/**
 * One request to the run host, made in a process of its own.
 *
 * The suites that use it ask what a process leaves behind: its exit code, its
 * two streams, and the store after it was killed.
 */

import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { timebox } from "@effectionx/timebox";
import type { Operation } from "effection";
import type { Json } from "@executablemd/durable-streams";
import { launchEnvironment } from "@executablemd/test-support/launch";
import process from "node:process";
import { fileURLToPath } from "node:url";

/** The example's directory, selected the way an operator selects it. */
export const PLUGIN: string = fileURLToPath(new URL("../..", import.meta.url));

const HOST = fileURLToPath(new URL("./host-process.ts", import.meta.url));

/** One request, as the argument the host process reads. */
export function workflow(
  action: string,
  props: Record<string, Json> = {},
  plugins: readonly string[] = [],
): string[] {
  return [JSON.stringify({ action, props, plugins })];
}

/** The command line one request is made with. */
export function hostCommand(args: string[]): { command: string; arguments: string[] } {
  return { command: process.execPath, arguments: ["run", "--allow-all", HOST, ...args] };
}

export function runHost(
  args: string[],
  options: { cwd?: string; env?: Record<string, string>; timeout?: number } = {},
): { join(): Operation<ProcessResult>; expect(): Operation<ProcessResult> } {
  const command = hostCommand(args);
  function* join(): Operation<ProcessResult> {
    const attempt = yield* timebox(options.timeout ?? 60_000, () =>
      exec(command.command, {
        arguments: command.arguments,
        cwd: options.cwd,
        env: launchEnvironment(options.env),
      }).join(),
    );
    if (attempt.timeout) {
      throw new Error(`the run host timed out answering ${args.join(" ")}`);
    }
    return attempt.value;
  }
  return {
    join,
    *expect(): Operation<ProcessResult> {
      const result = yield* join();
      if (result.code !== 0) {
        throw new Error(`the run host exited ${result.code}\n${result.stderr}`);
      }
      return result;
    },
  };
}
