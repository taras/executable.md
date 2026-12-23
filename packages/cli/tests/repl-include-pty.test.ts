import { OWNER_DIRECTORY, OWNER_ENTRY } from "./fixtures/repl/source-ownership.ts";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import {
  cliRuntime,
  cliShellCommand,
  runShell,
  shellQuote,
} from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { parseDurableEvent } from "@executablemd/durable-streams";
import { scoped, sleep, until } from "effection";
import type { Operation } from "effection";
import { readdir, realpath, symlink } from "node:fs/promises";
import { join, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { platform } from "node:os";
import { platformDataRoot } from "../src/repl-assembly.ts";
import { projectRepl } from "../src/repl/model.ts";
import {
  allocate,
  focusing,
  focusPtyDraft,
  showing,
  showingAcross,
  leaveRepl,
  readyFor,
} from "./support/pty.ts";
import { printedLocation } from "./support/repl-files-journey.ts";
import { identityQuiet } from "./support/repl-frame.ts";
import type { Pty } from "./support/pty.ts";

const ACT_MS = 30_000;
const REACH_MS = 180_000;

function greeting(which: "First" | "Second"): string {
  return `---\ndescription: ${which} greeting contract.\nprops:\n  type: object\n  properties:\n    from${which}: { type: string }\n  required: [from${which}]\n  additionalProperties: false\n---\n\n${which} greeting rendered.\n`;
}

function* click(pty: Pty, label: string): Operation<void> {
  const screen = yield* pty.shows();
  const row = screen.findIndex((line) => line.includes(label));
  if (row === -1) {
    throw new Error(`no ${label} control. screen=${JSON.stringify(screen)}`);
  }
  const column = screen[row].indexOf(label) + 1;
  yield* pty.type(`\x1b[<0;${column};${row + 1}M`);
  yield* pty.type(`\x1b[<0;${column};${row + 1}m`);
  yield* sleep(150);
}

function* submit(pty: Pty, source: string): Operation<void> {
  yield* focusPtyDraft(pty, ACT_MS);
  yield* pty.type(source);
  const tail = source.split("\n").at(-1) ?? source;
  yield* showing(pty, tail.slice(-16), ACT_MS);
  yield* pty.type("\t\t\r");
}

function* historyPath(home: string): Operation<string> {
  const directory = join(
    platformDataRoot(platform(), home, { XDG_DATA_HOME: join(home, "share") }, sep),
    "xmd",
    "repl",
  );
  const held = yield* until(readdir(directory));
  const single = held.find((name) => name.endsWith(".jsonl"));
  if (single !== undefined) {
    return join(directory, single);
  }
  const pairs = join(directory, "v1");
  const executions = yield* until(readdir(pairs));
  expect(executions).toHaveLength(1);
  return join(pairs, executions[0], "entries.jsonl");
}

function modelOf(bytes: string) {
  const events = bytes
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((line) => {
      const parsed = parseDurableEvent(line);
      if (!parsed.ok) {
        throw parsed.error;
      }
      return parsed.value;
    });
  const projected = projectRepl(events);
  if (!projected.ok) {
    throw projected.error;
  }
  return projected.value;
}

function* completed(pty: Pty, history: string, count: number): Operation<string> {
  // Ready requires the journal close and the entry's joined teardown.
  yield* readyFor(pty, count + 1, ACT_MS);
  const bytes = yield* readTextFile(history);
  const model = modelOf(bytes);
  if (
    model.entries.length !== count ||
    model.entries.some((entry) => entry.terminal?.status !== "ok")
  ) {
    throw new Error(
      `entries never closed. history=${bytes} screen=${JSON.stringify(yield* pty.shows())}`,
    );
  }
  return bytes;
}

function* leave(pty: Pty): Operation<string> {
  yield* leaveRepl(pty);
  const deadline = Date.now() + ACT_MS;
  while ((yield* pty.status()) === undefined) {
    if (Date.now() > deadline) {
      throw new Error(`command never ended. screen=${JSON.stringify(yield* pty.shows())}`);
    }
    yield* sleep(150);
  }
  expect(yield* pty.status()).toBe(0);
  return printedLocation(yield* pty.finalOutput());
}

function* refused(pty: Pty, history: string, name: string): Operation<void> {
  const before = yield* readTextFile(history);
  yield* submit(pty, `<${name} />`);
  yield* showing(pty, "this entry cannot run here", ACT_MS);
  expect(yield* readTextFile(history)).toBe(before);
  yield* focusPtyDraft(pty, ACT_MS);
  for (let at = 0; at < `<${name} />`.length; at += 1) {
    yield* pty.type("\x7f");
  }
  // Clearing the source removes the document refusal from the identity header.
  const deadline = Date.now() + ACT_MS;
  while (true) {
    const screen = yield* pty.shows();
    const bar = screen.findIndex((row) => row.includes("Discard") && row.includes("Submit"));
    if (
      bar >= 0 &&
      /^\s*(?:\d+ \S\s*)*$/.test(screen[bar + 1] ?? "") &&
      (yield* pty.focused()).some((one) => one.text.includes("New round draft")) &&
      screen.some((row) => /│ *Executable Markdown *│/.test(row)) &&
      identityQuiet(screen) &&
      !screen.some((row) => row.includes(`<${name} />`))
    ) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(`Draft never cleared after refusal. screen=${JSON.stringify(screen)}`);
    }
    yield* sleep(150);
  }
}

describe("REPL includes through the production source terminal", () => {
  it("A3–A7: selected directories replace defaults, keep order and reopen retained work", function* () {
    const root = yield* useTempDirectory("xmd-i-");
    const workspace = join(root, "workspace");
    const first = join(root, "first");
    const second = join(root, "second");
    for (const directory of [join(workspace, "components"), join(first, "File"), second]) {
      yield* ensureDir(directory);
    }
    const invocationDirectory = yield* until(realpath(workspace));
    const external = '<File path="witness.txt">first-write</File>\n\nExternal-only rendered.\n';
    yield* writeTextFile(join(first, "Greeting.md"), greeting("First"));
    yield* writeTextFile(join(second, "Greeting.md"), greeting("Second"));
    yield* writeTextFile(join(first, "ExternalOnly.md"), external);
    yield* writeTextFile(join(workspace, "components", "Local.md"), "Local default rendered.\n");
    yield* writeTextFile(join(workspace, "RootLocal.md"), "Root default rendered.\n");
    for (const name of ["Syntax", "Evaluate", "File", "File/Delete", "Dir"]) {
      yield* writeTextFile(join(first, `${name}.md`), "POISON protected candidate\n");
    }
    let cache = "";
    if (cliRuntime() === "deno") {
      const info: unknown = JSON.parse((yield* runShell("deno info --json").expect()).stdout);
      if (
        typeof info !== "object" ||
        info === null ||
        !("denoDir" in info) ||
        typeof info.denoDir !== "string"
      ) {
        throw new Error("deno info supplied no prepared cache path");
      }
      cache = `DENO_DIR=${shellQuote(info.denoDir)} `;
    }
    const line = (args: string[]): string =>
      `cd ${shellQuote(workspace)} && ${cache}${cliShellCommand(["repl", ...args, "--deny-all"])}`;
    const includes = ["--include", "../first", `--include=${second}`];
    const home = join(root, "h1");
    yield* ensureDir(home);
    let location = "";
    let retained = "";
    let history = "";
    yield* scoped(function* () {
      const pty = yield* allocate(line(includes), home);
      yield* readyFor(pty, 1, REACH_MS);
      history = yield* historyPath(home);
      yield* submit(pty, '<Greeting fromFirst="ok" />\n<ExternalOnly />');
      retained = yield* completed(pty, history, 1);
      yield* showing(pty, "First greeting rendered.", ACT_MS);
      yield* showing(pty, "External-only rendered.", ACT_MS);
      expect(yield* readTextFile(join(workspace, "witness.txt"))).toBe("first-write");
      expect(modelOf(retained).terminal?.output).toContain("First greeting rendered.");
      yield* submit(
        pty,
        '<Syntax />\n<Syntax names={["Greeting", "Syntax", "Evaluate", "File", "File.Delete", "File.Patch", "Dir"]} />',
      );
      retained = yield* completed(pty, history, 2);
      const syntax = modelOf(retained).terminal?.output ?? "";
      expect(syntax).toContain(join(first, "Greeting.md"));
      expect(syntax).toContain("First greeting contract.");
      expect(syntax).not.toContain("Second greeting contract.");
      expect(syntax).not.toContain("<Local>");
      expect(syntax).not.toContain("<RootLocal>");
      expect(syntax).not.toContain("POISON");
      expect(syntax).toContain("Exactly one passive fenced unified diff");
      expect(syntax.match(/\(protected component\)/g)).toHaveLength(12);
      yield* refused(pty, history, "Local");
      yield* refused(pty, history, "RootLocal");
      location = yield* leave(pty);
      expect(yield* readTextFile(history)).toBe(retained);
    });

    yield* rm(first, { recursive: true });
    yield* rm(second, { recursive: true });
    yield* writeTextFile(join(workspace, "witness.txt"), "external edit survives");
    yield* scoped(function* () {
      const pty = yield* allocate(line([location, ...includes]), home);
      yield* readyFor(pty, 3, REACH_MS);
      // An earlier Round is chosen from inline History.
      yield* showing(pty, "1 ✓", ACT_MS);
      yield* click(pty, "1 ✓");
      yield* showingAcross(pty, '<Greeting fromFirst="ok" />', ACT_MS);
      yield* click(pty, "Output");
      yield* showing(pty, "First greeting rendered.", ACT_MS);
      yield* showing(pty, "External-only rendered.", ACT_MS);
      yield* click(pty, "Source");
      yield* showingAcross(pty, '<Greeting fromFirst="ok" />', ACT_MS);
      yield* showingAcross(pty, "<ExternalOnly />", ACT_MS);
      yield* leave(pty);
      expect(yield* readTextFile(join(workspace, "witness.txt"))).toBe("external edit survives");
      expect(yield* readTextFile(history)).toBe(retained);
    });

    yield* ensureDir(first);
    yield* ensureDir(second);
    yield* writeTextFile(join(first, "Greeting.md"), greeting("First"));
    yield* writeTextFile(join(second, "Greeting.md"), greeting("Second"));
    yield* writeTextFile(join(first, "ExternalOnly.md"), external);
    for (const reversed of [true, false]) {
      yield* scoped(function* () {
        const privateHome = join(root, reversed ? "h2" : "h3");
        yield* ensureDir(privateHome);
        const pty = yield* allocate(
          line(reversed ? [`--include=${second}`, "--include", "../first"] : []),
          privateHome,
        );
        yield* readyFor(pty, 1, REACH_MS);
        const history = yield* historyPath(privateHome);
        yield* submit(pty, reversed ? '<Greeting fromSecond="ok" />' : "<Local />\n<RootLocal />");
        const bytes = yield* completed(pty, history, 1);
        const output = modelOf(bytes).terminal?.output ?? "";
        if (reversed) {
          expect(output).toContain("Second greeting rendered.");
          expect(output).not.toContain("First greeting rendered.");
          yield* submit(pty, '<Syntax names={["Greeting"]} />');
          const syntax = modelOf(yield* completed(pty, history, 2)).terminal?.output ?? "";
          expect(syntax).toContain(join(second, "Greeting.md"));
          expect(syntax).toContain("Second greeting contract.");
          expect(syntax).not.toContain("First greeting contract.");
        } else {
          expect(output).toContain("Local default rendered.");
          expect(output).toContain("Root default rendered.");
          yield* submit(pty, '<Syntax names={["Local", "RootLocal"]} />');
          const syntax = modelOf(yield* completed(pty, history, 2)).terminal?.output ?? "";
          expect(syntax).toContain(
            `**Origin:** \`${join(invocationDirectory, "components", "Local.md")}\``,
          );
          expect(syntax).toContain(`**Origin:** \`${join(invocationDirectory, "RootLocal.md")}\``);
          expect(syntax).not.toContain("ExternalOnly");
          yield* refused(pty, history, "ExternalOnly");
          expect(yield* exists(join(workspace, "witness.txt"))).toBe(true);
          expect(yield* readTextFile(join(workspace, "witness.txt"))).toBe(
            "external edit survives",
          );
        }
        yield* leave(pty);
      });
    }
  });
});

describe("REPL sequential source owners through a real terminal (#976)", () => {
  it("SO3–SO4: inspect both nested calls, then reopen completed work in another process without repeating its provider", function* () {
    const root = yield* useTempDirectory("xmd-o-");
    const workspace = join(root, "workspace");
    const includes = join(root, "components");
    const home = join(root, "home");
    for (const directory of [workspace, includes, home]) {
      yield* ensureDir(directory);
    }
    yield* writeTextFile(join(root, "package.json"), JSON.stringify({ type: "module" }));
    yield* until(
      symlink(
        fileURLToPath(new URL("../../../node_modules", import.meta.url)),
        join(root, "node_modules"),
        "dir",
      ),
    );
    for (const file of ["OwnerWrapper.md", "OwnerLeaf.md", "OwnerAnswer.ts"]) {
      yield* writeTextFile(join(includes, file), yield* readTextFile(join(OWNER_DIRECTORY, file)));
    }
    let cache = "";
    if (cliRuntime() === "deno") {
      const info: unknown = JSON.parse((yield* runShell("deno info --json").expect()).stdout);
      if (
        typeof info !== "object" ||
        info === null ||
        !("denoDir" in info) ||
        typeof info.denoDir !== "string"
      ) {
        throw new Error("deno info supplied no prepared cache path");
      }
      cache = `DENO_DIR=${shellQuote(info.denoDir)} `;
    }
    const line = (args: string[]): string =>
      `cd ${shellQuote(workspace)} && ${cache}${cliShellCommand(["repl", ...args, "--include", includes, "--deny-all"])}`;
    const source = `<OwnerAnswer path="provider-calls.txt">\n${OWNER_ENTRY}\n</OwnerAnswer>`;
    let location = "";
    let history = "";
    let retained = "";
    function* activateLabel(pty: Pty, label: string, occurrence = 0): Operation<void> {
      const screen = yield* pty.shows();
      const matches = screen.flatMap((line, row) => {
        const column = line.indexOf(label);
        return column < 0 ? [] : [{ row, column }];
      });
      const target = matches[occurrence];
      if (target === undefined) {
        throw new Error(`nothing on this screen names ${label} (${occurrence})`);
      }
      yield* pty.type(`\x1b[<0;${target.column + 1};${target.row + 1}M`);
      yield* pty.type(`\x1b[<0;${target.column + 1};${target.row + 1}m`);
      yield* sleep(150);
    }
    /** Activate a label inside the Bindings pane. */
    function* activateInBindings(pty: Pty, label: string): Operation<void> {
      const screen = yield* pty.shows();
      const header = screen.findIndex((line) => line.includes("BINDINGS"));
      const divider =
        header < 0 ? -1 : screen[header].lastIndexOf("│", screen[header].indexOf("BINDINGS"));
      const floor = divider + 1;
      const row = screen.findIndex((line, at) => at > header && line.indexOf(label, floor) >= 0);
      if (divider < 0 || row < 0) {
        throw new Error(`nothing in the Bindings pane names ${label}`);
      }
      const column = screen[row].indexOf(label, floor);
      yield* pty.type(`\x1b[<0;${column + 1};${row + 1}M`);
      yield* pty.type(`\x1b[<0;${column + 1};${row + 1}m`);
      yield* sleep(150);
    }
    /** Open the Round's recorded steps from the innermost breadcrumb. */
    function* openSteps(pty: Pty): Operation<void> {
      const screen = yield* pty.shows();
      const heading = screen.find((line) => /› Round 1/.test(line));
      if (!heading) {
        throw new Error(`the selected work breadcrumb is missing: ${JSON.stringify(screen)}`);
      }
      yield* activateLabel(pty, heading.slice(heading.lastIndexOf("›")).trim().split(/ {2,}/)[0]);
      yield* showing(pty, "OwnerLeaf #2", ACT_MS);
      // The steps are on the History row; no Entries catalog opens.
      expect((yield* pty.shows()).some((line) => line.includes("1. [ok]"))).toBe(false);
    }
    function* inspect(pty: Pty): Operation<void> {
      for (const [index, expected] of ["first", "second"].entries()) {
        // Each call to the nested component is its own recorded step.
        yield* openSteps(pty);
        yield* activateLabel(pty, `OwnerLeaf #${index + 1}`);
        yield* showing(pty, "› OwnerLeaf", ACT_MS);
        yield* showingAcross(pty, '<OwnerWrapper input="first"', ACT_MS);
        yield* showingAcross(pty, '<OwnerWrapper input="second"', ACT_MS);
        yield* activateLabel(pty, "BINDINGS");
        yield* activateLabel(pty, "answered");
        yield* showing(pty, "[close]", ACT_MS);
        yield* showing(pty, JSON.stringify(expected), ACT_MS);
        yield* pty.type("\x1b");
        yield* sleep(150);
      }
      // The Round heading returns to the Round's own reading.
      yield* activateLabel(pty, "› Round 1");
      yield* showing(pty, "first/second", ACT_MS);
      // The entry's own result is its Output; the pane opens on its Input.
      yield* showing(pty, "entry-1 Input", ACT_MS);
      yield* activateInBindings(pty, "Output");
      yield* showing(pty, "entry-1 Output", ACT_MS);
      for (const name of ["first", "second"]) {
        yield* activateInBindings(pty, name);
        yield* showing(pty, "[close]", ACT_MS);
        yield* showing(pty, JSON.stringify(name), ACT_MS);
        yield* pty.type("\x1b");
        yield* sleep(150);
      }
      // The saved location names the second nested call.
      yield* openSteps(pty);
      yield* activateLabel(pty, "OwnerLeaf #2");
      yield* showing(pty, "› OwnerLeaf", ACT_MS);
    }
    function* finish(pty: Pty): Operation<string> {
      yield* activateLabel(pty, "XMD REPL");
      yield* focusing(pty, "Exit REPL", ACT_MS);
      yield* activateLabel(pty, "Exit REPL");
      const deadline = Date.now() + ACT_MS;
      while ((yield* pty.status()) === undefined) {
        if (Date.now() > deadline) {
          throw new Error("the terminal journey did not exit");
        }
        yield* sleep(150);
      }
      expect(yield* pty.status()).toBe(0);
      return printedLocation(yield* pty.finalOutput());
    }
    yield* scoped(function* () {
      const pty = yield* allocate(line([]), home);
      yield* readyFor(pty, 1, REACH_MS);
      history = yield* historyPath(home);
      yield* submit(pty, source);
      retained = yield* completed(pty, history, 1);
      expect(modelOf(retained).terminal?.output?.trim()).toBe("first/second");
      expect(yield* readTextFile(join(workspace, "provider-calls.txt"))).toBe("first\nsecond\n");
      yield* inspect(pty);
      location = yield* finish(pty);
    });
    yield* rm(includes, { recursive: true });
    yield* scoped(function* () {
      const pty = yield* allocate(line([location]), home);
      yield* readyFor(pty, 2, REACH_MS);
      // The saved component location reopens read-only on its own reading.
      yield* showing(pty, "› OwnerLeaf", ACT_MS);
      yield* activateLabel(pty, "BINDINGS");
      yield* activateLabel(pty, "answered");
      yield* showing(pty, "[close]", ACT_MS);
      yield* showing(pty, JSON.stringify("second"), ACT_MS);
      yield* pty.type("\x1b");
      yield* sleep(150);
      yield* inspect(pty);
      yield* finish(pty);
    });
    expect(yield* readTextFile(history)).toBe(retained);
    expect(yield* readTextFile(join(workspace, "provider-calls.txt"))).toBe("first\nsecond\n");
    expect(modelOf(yield* readTextFile(history))).toEqual(modelOf(retained));
  });
});
