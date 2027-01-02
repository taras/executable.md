import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { runCli, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, writeTextFile } from "@effectionx/fs";
import { scoped, until } from "effection";
import type { Operation } from "effection";
import { realpath } from "node:fs/promises";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { allocate, replOpened } from "./support/pty.ts";
import { ended } from "./support/repl-files-journey.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));
const INSTALLER = "examples/install-xmd-dev-bun.md";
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
  return command;
}

describe("The installed Bun source launcher reopens the view it printed", () => {
  it("runs the printed xmd-dev-bun command outside the project and without bun on PATH", function* () {
    const home = yield* useTempDirectory("xmd-bun-reopen-pty-");
    const installed = yield* runCli(["run", INSTALLER], {
      cwd: ROOT,
      env: { HOME: home },
    }).expect();
    expect(installed.stdout).toContain("Installed the launcher at");
    const repeated = yield* runCli(["run", INSTALLER], {
      cwd: ROOT,
      env: { HOME: home },
    }).expect();
    expect(repeated.stdout).toContain("already points to this checkout");

    const project = join(home, "project");
    yield* ensureDir(project);
    yield* writeTextFile(join(project, "bunfig.toml"), 'preload = ["./refuse.ts"]\n');
    yield* writeTextFile(join(project, "refuse.ts"), "process.exit(70);\n");

    const launcher = join(home, ".local/xmd-dev/bin/xmd-dev-bun");
    const path = `${dirname(process.execPath)}:${process.env.PATH ?? ""}`;
    const printed = printedCommand(
      yield* exitAndRead(
        `cd ${shellQuote(project)} && PATH=${shellQuote(path)} ${shellQuote(launcher)} repl --deny-all`,
        home,
      ),
    );

    const bun = yield* until(realpath(process.execPath));
    const root = (yield* until(realpath(ROOT))).replace(/\/$/, "");
    const invocation = [
      bun,
      "--no-install",
      "--no-env-file",
      shellQuote(`--config=${root}/bunfig.toml`),
      `${root}/packages/cli/src/bun.ts`,
      "repl",
    ].join(" ");
    expect(printed.startsWith(`${invocation} 'xmd://repl/`)).toBe(true);

    const reopened = yield* exitAndRead(
      `cd ${shellQuote(home)} && export PATH=/usr/bin:/bin && ${printed}`,
      home,
    );
    expect(printedCommand(reopened)).toBe(printed);
  });
});
