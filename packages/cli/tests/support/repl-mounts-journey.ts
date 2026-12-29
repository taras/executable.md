import { expect } from "@executablemd/test-support/expect";
import { shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { scoped, sleep, until } from "effection";
import type { Operation } from "effection";
import { join, parse, relative, sep } from "node:path";
import { realpath } from "node:fs/promises";
import { allocate, focusPtyDraftOnVisibleOpener, leaveRepl, readyFor, showing } from "./pty.ts";
import { click, ended, holding, printedLocation } from "./repl-files-journey.ts";
import type { ReplCommand } from "./repl-files-journey.ts";

export function replMountsJourney(repl: ReplCommand): Operation<void> {
  return scoped(function* () {
    const root = yield* until(realpath(yield* useTempDirectory("xmd-mounts-pty-")));
    for (const mode of ["unchanged", "reassigned", "omitted"]) {
      const home = join(root, mode);
      const project = join(home, "project");
      // A space, so an invocation that hands the shell an unquoted path fails here
      // and not only where the system's temporary directory has one.
      const old = join(home, "old files");
      const next = join(home, "new files");
      const ordinary = join(home, "reference files");
      const fixtures = join(home, "fixture files");
      for (const directory of [project, old, next, ordinary, fixtures]) {
        yield* ensureDir(directory);
      }
      const target = "/" + relative(parse(ordinary).root, ordinary).split(sep).join("/");
      const fixtureTarget = "/" + relative(parse(fixtures).root, fixtures).split(sep).join("/");
      for (const directory of [old, next, ordinary]) {
        yield* writeTextFile(
          join(directory, "read.md"),
          directory === old ? "historical" : "current",
        );
        yield* writeTextFile(join(directory, "next.md"), "frontier");
      }
      const args = (source?: string) =>
        source === undefined
          ? []
          : ["--mount", `${source}:${target}`, `--mount=${fixtures}:${fixtureTarget}`];
      const line = (flags: readonly string[]) =>
        `cd ${shellQuote(project)} && ${repl(["repl", ...flags, "--deny-all"])}`;
      const first = yield* allocate(line(["--allow-absolute", ...args(old)]), home);
      yield* readyFor(first, 1, 180_000);
      const source = [
        `<Dir path=${JSON.stringify(target)}>`,
        '<File path="read.md" as="saved" />',
        "```bash exec",
        'printf %s "$PWD" > process-cwd.txt',
        "```",
        '<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="continue" value="continue" /></Form.Select1>Saved {saved}. Continue?</Elicit>',
        '<File path="next.md" as="current" />',
        '<File path="result.md">{saved}|{current}</File>',
        "</Dir>",
      ].join("\n");
      yield* focusPtyDraftOnVisibleOpener(first, 30_000);
      yield* first.type(source);
      yield* sleep(500);
      yield* first.type("\t\t\r");
      yield* showing(first, "Waiting for you", 30_000);
      expect(yield* readTextFile(join(old, "process-cwd.txt"))).toBe(old);
      yield* leaveRepl(first);
      expect(yield* ended(first)).toBe(0);
      const location = printedLocation(yield* first.finalOutput());
      yield* writeTextFile(join(old, "read.md"), "changed");
      const selected = mode === "unchanged" ? old : mode === "reassigned" ? next : ordinary;
      const flags = mode === "omitted" ? [] : args(selected);
      const second = yield* allocate(line([location, "--allow-absolute", ...flags]), home);
      yield* showing(second, "Waiting for you", 180_000);
      yield* click(second, "Answer");
      yield* showing(second, "Saved historical.", 30_000);
      yield* click(second, "○ continue");
      yield* click(second, "Submit");
      yield* holding(join(selected, "result.md"), "historical|frontier");
      expect(yield* readTextFile(join(old, "read.md"))).toBe("changed");
      if (selected !== old) {
        expect(yield* exists(join(selected, "process-cwd.txt"))).toBe(false);
      }
      yield* readyFor(second, 2, 30_000);
      yield* leaveRepl(second);
      expect(yield* ended(second)).toBe(0);
      const nextLocation = printedLocation(yield* second.finalOutput());
      const third = yield* allocate(line([nextLocation, "--allow-absolute", ...flags]), home);
      yield* readyFor(third, 2, 180_000);
      yield* focusPtyDraftOnVisibleOpener(third, 30_000);
      yield* third.type(
        `<Dir path=${JSON.stringify(
          target,
        )}><File path="read.md" as="fresh" /><File path="fresh.md">{fresh}</File>fresh is {fresh}</Dir>`,
      );
      yield* sleep(500);
      yield* third.type("\t\t\r");
      yield* readyFor(third, 3, 30_000);
      yield* holding(join(selected, "fresh.md"), selected === old ? "changed" : "current");
      yield* showing(third, "Round 2", 30_000);
      yield* showing(third, selected === old ? "fresh is changed" : "fresh is current", 30_000);
      yield* leaveRepl(third);
      expect(yield* ended(third)).toBe(0);
    }
  });
}
