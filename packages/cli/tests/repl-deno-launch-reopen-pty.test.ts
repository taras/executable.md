import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { runCli, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { readTextFile } from "@effectionx/fs";
import { scoped, until } from "effection";
import type { Operation } from "effection";
import { realpath } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { allocate, replOpened } from "./support/pty.ts";
import { ended } from "./support/repl-files-journey.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const ENTRY = join(ROOT, "packages/cli/src/deno.ts");
const REACH_MS = 180_000;

function* exitAndRead(line: string, home: string): Operation<string> {
  return yield* scoped(function* () {
    const pty = yield* allocate(line, home);
    yield* replOpened(pty, REACH_MS);
    yield* pty.type("\u0003");
    expect(yield* ended(pty)).toBe(0);
    return yield* pty.finalOutput();
  });
}

function printedCommand(output: string): string {
  const command = output
    .split(/Reopen this view with:\r?\n/)[1]
    ?.split(/\r?\n/)[0]
    ?.trim();
  if (command === undefined || command === "") {
    throw new Error(`No printed reopen command: ${JSON.stringify(output)}`);
  }
  expect(command).toMatch(/repl 'xmd:\/\/repl\/[^']+'/);
  return command;
}

describe("Deno source launchers reopen with their progress writer suppressed", () => {
  it("runs the printed repository-task and installed xmd-dev commands", function* () {
    const home = yield* useTempDirectory("xmd-deno-reopen-pty-");
    const installed = yield* runCli(["run", "examples/install-xmd-dev.md"], {
      cwd: ROOT,
      env: { HOME: home },
      preparedDeno: true,
    }).join();
    expect(installed.code).toBe(0);
    const launcher = join(home, ".local/xmd-dev/bin/xmd-dev");
    expect(yield* readTextFile(launcher)).toContain('run --quiet --allow-all "$entry" "$@"');
    const deno = yield* until(realpath(process.execPath));

    const launchers = [
      {
        line: `cd ${shellQuote(ROOT)} && deno task xmd repl --deny-all`,
        expected: `${deno} run --quiet --allow-all ${ENTRY}`,
      },
      {
        line: `${shellQuote(launcher)} repl --deny-all`,
        expected: `XMD_DEV_ROOT=${shellQuote(resolve(ROOT))} XMD_DEV_DENO=${shellQuote(process.execPath)}`,
      },
    ];

    for (const { line, expected } of launchers) {
      const printed = printedCommand(yield* exitAndRead(line, home));
      expect(printed).toContain(expected);
      const reopened = yield* exitAndRead(printed, home);
      expect(reopened).toContain("Reopen this view with:");
    }
  });
});
