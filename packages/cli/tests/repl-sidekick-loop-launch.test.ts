/** `--sidekick-loop` as the command reads it: any file a person can name, or the packaged loop. */

import { appendFile, writeFile } from "node:fs/promises";
import { isAbsolute, join, relative } from "node:path";
import process from "node:process";
import { exists, readTextFile } from "@effectionx/fs";
import { API, useHostFiles } from "@executablemd/runtime";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { runShell } from "@executablemd/test-support/launch";
import { createContext, ensure, spawn, until } from "effection";
import type { Operation } from "effection";

import { runXmd } from "../src/cli.ts";
import { useNodeReplPrivateFile } from "../src/node-repl-private-file.ts";
import { installTodoSource } from "../src/node-todo-source.ts";
import { installReplHost } from "../src/repl-assembly.ts";
import { PAIRED_DIRECTORY } from "../src/repl/sidekick/history.ts";
import { useTemporary } from "./fixtures/repl/issue-883/sidekick-harness.ts";
import { awaited, recordingTerminal } from "./support/mounted-repl.ts";
import { refusedPluginModules } from "./support/plugin-modules.ts";
import { REPLY_ONLY_LOOP } from "./support/screen-journeys.ts";
import { refusedStandardInput } from "./support/standard-input.ts";

/** The command at `project`, on a terminal this case owns. */
function* launch(project: string, data: string, args: readonly string[]) {
  yield* API.Env.around(
    {
      // deno-lint-ignore require-yield
      *cwd() {
        return project;
      },
    },
    { at: "min" },
  );
  const recording = recordingTerminal();
  const left = { status: 0 };
  const exits = createContext<(result: { status: number }) => Operation<void>>("exit");
  // deno-lint-ignore require-yield
  yield* exits.set(function* (result) {
    left.status = result.status;
  });
  const running = yield* spawn(() =>
    runXmd(
      ["repl", ...args],
      function* () {},
      {
        provenance: "deno-source",
        currentVersion: "0.0.0-test",
        executablePath: "/nonexistent",
        platform: "darwin",
        architecture: "arm64",
      },
      refusedStandardInput,
      refusedPluginModules,
      undefined,
      {
        *install() {
          yield* useHostFiles();
          yield* installTodoSource();
          yield* useNodeReplPrivateFile();
          yield* installReplHost({
            dataRoot: () => data,
            identify: () => "launched-loop",
            createExclusive: (path) => writeFile(path, "", { flag: "wx" }),
            appendRecord: (path, record) => appendFile(path, record),
          });
          yield* recording.install();
        },
      },
    ),
  );
  return { terminal: recording.terminal, running, left };
}

/** What the command says on its error stream, for as long as the case runs. */
function* useErrors(): Operation<string[]> {
  const written = console.error;
  const lines: string[] = [];
  yield* ensure(() => {
    console.error = written;
  });
  console.error = (...parts: unknown[]) => {
    lines.push(parts.map((part) => String(part)).join(" "));
  };
  return lines;
}

/** What the command prints on its way out, for as long as the case runs. */
function* usePrinted(): Operation<string[]> {
  const write = process.stdout.write;
  const printed: string[] = [];
  yield* ensure(() => {
    process.stdout.write = write;
  });
  process.stdout.write = function (...args: unknown[]): boolean {
    const [text, callback] = args;
    if (typeof text === "string" && text.startsWith("Reopen this view with:")) {
      printed.push(text);
      if (typeof callback === "function") {
        callback();
      }
      return true;
    }
    return Reflect.apply(write, process.stdout, args);
  };
  return printed;
}

/** The arguments a shell in another directory gives `xmd` for the printed command. */
function* reopenArguments(printed: readonly string[]): Operation<string[]> {
  expect(printed).toHaveLength(1);
  const command = printed[0]?.replace("Reopen this view with:\n", "").trim();
  const elsewhere = yield* useTemporary("xmd-loop-elsewhere-");
  const ran = yield* runShell(`xmd() { printf '%s\\n' "$@"; }; ${command}`, {
    cwd: elsewhere,
  }).expect();
  return ran.stdout.trimEnd().split("\n");
}

function shows(terminal: ReturnType<typeof recordingTerminal>["terminal"], text: string): boolean {
  return terminal.screen?.rows().join("\n").includes(text) ?? false;
}

describe("Starting the REPL with --sidekick-loop", () => {
  for (const spelling of ["absolute", "relative"]) {
    it(`uses a file outside the project named by its ${spelling} path, writes nothing, and reopens with it`, function* () {
      const project = yield* useTemporary("xmd-loop-project-");
      const data = yield* useTemporary("xmd-loop-data-");
      const outside = join(yield* useTemporary("xmd-loop-outside-"), "Ada's own  loop.md");
      yield* until(writeFile(outside, REPLY_ONLY_LOOP));
      const named = spelling === "absolute" ? outside : relative(project, outside);
      expect([isAbsolute(named), named.startsWith("..")]).toEqual([
        spelling === "absolute",
        spelling === "relative",
      ]);
      const printed = yield* usePrinted();
      const { terminal, running, left } = yield* launch(project, data, ["--sidekick-loop", named]);
      yield* awaited("the customized loop", () => shows(terminal, "✎ Loop"));
      terminal.end();
      yield* running;
      expect(left.status).toBe(0);
      expect(yield* readTextFile(outside)).toBe(REPLY_ONLY_LOOP);
      expect(yield* reopenArguments(printed)).toEqual([
        "repl",
        expect.stringMatching(/^xmd:\/\/repl\/launched-loop\/[^']*$/),
        "--sidekick-loop",
        outside,
      ]);
      expect(printed[0]?.split("--sidekick-loop")[0]).not.toContain("loop.md");
    });
  }

  it("uses the packaged loop without it, whatever the project holds", function* () {
    const project = yield* useTemporary("xmd-loop-project-");
    const data = yield* useTemporary("xmd-loop-data-");
    yield* until(writeFile(join(project, "sidekick-loop.md"), REPLY_ONLY_LOOP));
    const printed = yield* usePrinted();
    const { terminal, running, left } = yield* launch(project, data, []);
    yield* awaited("the default loop", () => shows(terminal, "↻ Loop"));
    terminal.end();
    yield* running;
    expect(left.status).toBe(0);
    expect(yield* reopenArguments(printed)).toEqual([
      "repl",
      expect.stringMatching(/^xmd:\/\/repl\/launched-loop\//),
    ]);
  });

  for (const [what, text, reason] of [
    ["is missing", undefined, "The loop file does not exist."],
    ["cannot run", "One.\n\n<Nowhere />\n", "The loop cannot run on line 3:"],
  ] satisfies [string, string | undefined, string][]) {
    it(`starts no session with a file that ${what}`, function* () {
      const project = yield* useTemporary("xmd-loop-project-");
      const data = yield* useTemporary("xmd-loop-data-");
      if (text !== undefined) {
        yield* until(writeFile(join(project, "mine.md"), text));
      }
      const errors = yield* useErrors();
      const { terminal, running, left } = yield* launch(project, data, [
        "--sidekick-loop",
        "mine.md",
      ]);
      yield* running;
      expect(left.status).toBe(1);
      expect(terminal.drawn).toBe(0);
      expect(yield* exists(join(data, "xmd", "repl", PAIRED_DIRECTORY))).toBe(false);
      expect(errors.join("\n")).toContain(
        `xmd repl: cannot use --sidekick-loop ${join(project, "mine.md")}. ${reason}`,
      );
    });
  }
});
