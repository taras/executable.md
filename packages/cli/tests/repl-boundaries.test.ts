import { ReplTerminal } from "../src/repl/terminal.ts";
/**
 * The REPL's source boundaries (#848 S1).
 *
 * Read from the source rather than from behaviour, because these are constraints on
 * what a module *can* reach. A component that never happens to touch the Journal
 * in one test is not a component that cannot; an import is.
 *
 * Scoped deliberately. Vendored Freedom is somebody else's code under a recorded
 * provenance, fixtures model bad input on purpose, and generated output is not
 * authored — none of them is a production violation, and a scan broad enough to
 * catch them would be a scan nobody could keep green.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { readTextFile } from "@effectionx/fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createContext, ensure, Err, type Operation, scoped, suspend, until } from "effection";

import { useHostFiles } from "@executablemd/runtime";
import { runXmd } from "../src/cli.ts";
import type { UpgradeAssembly } from "../src/upgrade.ts";
import { refusedStandardInput } from "./support/standard-input.ts";
import { refusedPluginModules } from "./support/plugin-modules.ts";
import type { PluginModuleLoader } from "../src/plugin-loader.ts";
import { z } from "zod";
import { Plugin } from "@executablemd/core/api";

import { replGrammarError, REPL_VALUES } from "../src/cli.ts";
import { readQuestionForm } from "../src/repl/elicitation.ts";
import { decodeLocation, encodeLocation } from "../src/repl/route.ts";
import type { ReplSurface } from "../src/repl/route.ts";
import { entryKey } from "../src/repl/entries.ts";
import { runReplSubmit } from "../src/sidekick-acp/submit.ts";

const CLI = fileURLToPath(new URL("../", import.meta.url));
const REPL = join(CLI, "src", "repl");

/** Every authored production source under one directory, by path. */
function* authored(root: string = REPL): Operation<string[]> {
  const found: string[] = [];
  const walk = function* (directory: string): Operation<void> {
    for (const entry of yield* until(readdir(directory, { withFileTypes: true }))) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        // Vendored code is not authored here, and its provenance is recorded in
        // its own manifest rather than asserted by this checker.
        if (entry.name === "vendor") {
          continue;
        }
        yield* walk(path);
        continue;
      }
      if (entry.name.endsWith(".ts")) {
        found.push(path);
      }
    }
  };
  yield* walk(root);
  return found.sort();
}

/** One file's text. */
function read(path: string): Operation<string> {
  return readTextFile(path);
}

/**
 * One file's code, without its prose.
 *
 * A module that *says* it holds no `DurableEvent` contains the word, and a
 * checker reading the comment would fail the file for documenting the rule it
 * follows. Classification has to be about what the source does.
 */
function* code(path: string): Operation<string> {
  const text = yield* read(path);
  return text
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .split("\n")
    .map((line) => line.replace(/(^|\s)\/\/.*$/, ""))
    .join("\n");
}

/** The runtime globals and environment reads no shared module may reach. */
const RUNTIME_ACCESS: readonly { readonly name: string; readonly pattern: RegExp }[] = [
  { name: "the Deno global", pattern: /(^|[^.\w])Deno\s*\./ },
  { name: "the Bun global", pattern: /(^|[^.\w])Bun\s*\./ },
  { name: "node:process", pattern: /from "node:process"/ },
  { name: "process.env", pattern: /process\s*\.\s*env/ },
  { name: "process.platform", pattern: /process\s*\.\s*platform/ },
  { name: "node:os", pattern: /from "node:os"/ },
  { name: "a synchronous filesystem call", pattern: /from "node:fs"/ },
];

/** Dependencies this slice's production code may not have acquired. */
const REJECTED: readonly string[] = [
  "starfx",
  "@bomb.sh/input",
  "path-to-regexp",
  "crank",
  "revolution",
];

describe("REPL boundaries: what production code cannot reach", () => {
  it("S1: no shared REPL module reaches a runtime global or the environment", function* () {
    const offences: string[] = [];
    for (const path of yield* authored()) {
      const text = yield* code(path);
      for (const { name, pattern } of RUNTIME_ACCESS) {
        if (pattern.test(text)) {
          offences.push(`${path.slice(CLI.length)} reaches ${name}`);
        }
      }
    }
    expect(offences).toEqual([]);
  });

  it("S1: the checker reads code and not prose", function* () {
    // A module documenting the rule it follows names the thing it does not hold.
    const prose =
      "/** No component holds a DurableEvent or a ReplSession. */\nexport const x = 1;\n";
    expect(prose.includes("DurableEvent")).toBe(true);
    const stripped = prose
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .map((line) => line.replace(/(^|\s)\/\/.*$/, ""))
      .join("\n");
    expect(stripped.includes("DurableEvent")).toBe(false);
    // And it still sees the import it is there to catch.
    const real =
      '// a comment\nimport type { DurableEvent } from "@executablemd/durable-streams";\n';
    const keeps = real
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .map((line) => line.replace(/(^|\s)\/\/.*$/, ""))
      .join("\n");
    expect(keeps.includes("DurableEvent")).toBe(true);
  });

  it("S1: the checker rejects a module that reaches one", function* () {
    // The same patterns against text that deliberately contains them, so a
    // checker that matched nothing could not pass by being vacuous.
    const seeded = [
      "const size = Deno.consoleSize();",
      'import process from "node:process";',
      'const home = process.env["HOME"];',
      'if (process.platform === "darwin") {}',
      'import { homedir } from "node:os";',
      'import { readFileSync } from "node:fs";',
      'const there = Bun.file("x");',
    ];
    for (const line of seeded) {
      const matched = RUNTIME_ACCESS.some(({ pattern }) => pattern.test(line));
      expect(matched).toBe(true);
    }
    // And it does not reject the forms that are fine.
    for (const line of [
      'import { readTextFile } from "@effectionx/fs";',
      'import { appendFile } from "node:fs/promises";',
      "const processed = { env: 1 };",
    ]) {
      expect(RUNTIME_ACCESS.some(({ pattern }) => pattern.test(line))).toBe(false);
    }
  });

  it("S1: application components import no journal, session or host authority", function* () {
    const forbidden = [
      "durable-streams",
      "./journal.ts",
      "./session.ts",
      "./storage.ts",
      "./host.ts",
      "./program.ts",
      "@effectionx/fs",
    ];
    const directory = join(REPL, "components");
    for (const entry of yield* until(readdir(directory))) {
      if (!entry.endsWith(".ts")) {
        continue;
      }
      const text = yield* code(join(directory, entry));
      for (const name of forbidden) {
        expect(text.includes(`from "${name}"`)).toBe(false);
      }
      // A component receives view data and answers with an action. Nothing else.
      expect(text.includes("DurableEvent")).toBe(false);
      expect(text.includes("ReplSession")).toBe(false);
    }
  });

  it("S1: the terminal, decoder and renderer know no application action name", function* () {
    // The host says what happened and where. What it means is decided above it,
    // so the names of this product's actions cannot appear down here.
    const actions = [
      "select-surface",
      "select-scope",
      "open-drawer",
      "select-marker",
      "go-live",
      "insert",
    ];
    for (const module of [
      "terminal.ts",
      "terminal-host.ts",
      "input.ts",
      "renderer.ts",
      "layout.ts",
    ]) {
      const text = yield* code(join(REPL, module));
      for (const action of actions) {
        expect(text.includes(`"${action}"`)).toBe(false);
      }
    }
  });

  it("S1: runtime-specific access lives only in runtime-named modules", function* () {
    // The four adapters are the only files that may name a runtime, and each one
    // names its own.
    for (const [file, mentions] of [
      ["deno-repl.ts", ["node:os", "node:process"]],
      ["node-repl.ts", ["node:os", "node:process"]],
      ["bun-repl.ts", ["node:os", "node:process"]],
      ["compiled-repl.ts", ["node:os", "node:process"]],
    ] as const) {
      const text = yield* code(join(CLI, "src", file));
      for (const mention of mentions) {
        expect(text.includes(mention)).toBe(true);
      }
    }
    // And the portable installer names none of them.
    const portable = yield* code(join(CLI, "src", "repl-assembly.ts"));
    for (const { pattern } of RUNTIME_ACCESS) {
      expect(pattern.test(portable)).toBe(false);
    }
  });

  it("S1: no rejected dependency entered production", function* () {
    const manifest = yield* read(join(CLI, "deno.json"));
    const packaged = yield* read(join(CLI, "package.json"));
    for (const rejected of REJECTED) {
      expect(manifest.includes(rejected)).toBe(false);
      expect(packaged.includes(rejected)).toBe(false);
    }
    // The terminal engine is the prepared local runtime, not an external
    // dependency: the published 0.9.0 package shares a width between texts with
    // one cache hash (#1216).
    expect(manifest.includes("@bomb.sh/tty")).toBe(false);
    expect(packaged.includes("@bomb.sh/tty")).toBe(false);
    expect(manifest).toContain('"!generated/tty/**"');
    expect(yield* read(join(CLI, "vendor", "tty", "recipe.json"))).toContain(
      '"url": "https://registry.npmjs.org/@bomb.sh/tty/-/tty-0.9.0.tgz"',
    );
    for (const path of yield* authored()) {
      expect([path.slice(CLI.length), (yield* code(path)).includes('from "@bomb.sh/tty"')]).toEqual(
        [path.slice(CLI.length), false],
      );
    }
  });

  it("S1: no production REPL module retains a provider's raw request", function* () {
    // Only the live permission owner may project the provider's command and
    // description into the drawer. Other modules receive the projected values.
    for (const path of yield* authored()) {
      const text = yield* code(path);
      const owner = path.endsWith(join("src", "repl", "agent.ts"));
      const reads = owner
        ? text.replaceAll("toolCall.rawInput;", "").replaceAll("`rawInput.command`", "")
        : text;
      expect([path.slice(CLI.length), reads.includes("rawInput")]).toEqual([
        path.slice(CLI.length),
        false,
      ]);
      if (owner) {
        expect(text.split("toolCall.rawInput").length - 1).toBe(1);
        expect(text).toContain('field: "command" | "description"');
        expect(text).toContain("Object.getOwnPropertyDescriptor(input, field)?.value");
        expect(text).toContain('typeof value === "string"');
      }
    }
  });

  it("S1: the profile installs no readline policy, no launcher and no browser form", function* () {
    const text = yield* code(join(CLI, "src", "repl-profile.ts"));
    // The REPL's policy is the session's own, and it owns the terminal it is
    // drawing on. Each of these is the `xmd run` half this command must not
    // inherit, and the check is the source rather than a behaviour, because what
    // is claimed is that it cannot reach them.
    for (const forbidden of [
      "installRunAgentStack",
      "installPermissionMode",
      "installForegroundLauncher",
      "installWebElicitation",
      "readline",
    ]) {
      expect([forbidden, text.includes(forbidden)]).toEqual([forbidden, false]);
    }
    // And it does install the two halves it owns.
    expect(text).toContain("installAgentProviderStack");
    expect(text).toContain("planComponentDeclaration");
  });

  it("no CLI production source imports or calls installWebElicitation", function* () {
    const files = yield* authored(join(CLI, "src"));
    expect(files.length).toBeGreaterThan(0);
    for (const path of files) {
      const text = yield* code(path);
      expect([path.slice(CLI.length), text.includes("installWebElicitation")]).toEqual([
        path.slice(CLI.length),
        false,
      ]);
    }
  });

  it("S1: the profile check rejects a profile that installed one", function* () {
    // The same scan against text that deliberately reaches for the launcher, so
    // a green row above cannot be green by matching nothing.
    const seeded = [
      "// a comment mentioning installForegroundLauncher, which is prose",
      'import { installForegroundLauncher } from "@executablemd/runtime";',
      "export function* assemble() {",
      "  yield* installForegroundLauncher();",
      "}",
    ].join("\n");
    const stripped = seeded
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .split("\n")
      .map((line) => line.replace(/(^|\s)\/\/.*$/, ""))
      .join("\n");
    expect(stripped.includes("installForegroundLauncher")).toBe(true);
  });

  it("S1: no REPL record type exists in production", function* () {
    // Every retained line is an ordinary durable event. A record shape of this
    // slice's own would be a second protocol nobody else can read.
    for (const path of yield* authored()) {
      const text = yield* code(path);
      expect(text.includes('type: "repl')).toBe(false);
      expect(text.includes("REPL_RECORD")).toBe(false);
    }
  });
});

describe("REPL terminal entrypoints: one corrected stream, four installations", () => {
  /** One runtime-named adapter's code, without its prose. */
  function adapter(name: string): Operation<string> {
    return code(join(CLI, "src", name));
  }

  it("UI2: every entrypoint installs an owned input stream and none builds its own reader", function* () {
    const names = [
      "deno-repl-terminal.ts",
      "compiled-repl-terminal.ts",
      "node-repl-terminal.ts",
      "bun-repl-terminal.ts",
    ];
    for (const name of names) {
      const text = yield* adapter(name);
      // The capability each one supplies is the stream, not an async iterable:
      // releasing a terminal has to be something a scope can do.
      expect([name, /\binput\b/.test(text)]).toEqual([name, true]);
      expect([name, text.includes("AsyncIterable")]).toEqual([name, false]);
      expect([name, text.includes("bytes()")]).toEqual([name, false]);
      // And none of them reaches past the shared seam to take a reader itself.
      expect([name, text.includes("getReader")]).toEqual([name, false]);
      expect([name, text.includes("Symbol.asyncIterator")]).toEqual([name, false]);
    }
  });

  it("UI2: nothing on the REPL's exit path ends through a host primitive", function* () {
    // Leaving unwinds the scope that owns the session, the observer, every entry
    // task, the reader and the frame subscription. A host exit returns none of
    // that: it stops the process where it stands, so the terminal keeps the modes
    // it was given, the location nobody printed is lost, and work that was owned
    // is abandoned rather than joined.
    const PRIMITIVES = ["Deno.exit", "process.exit", "process.abort", "process.kill", "Deno.kill"];
    const onThePath = [
      join(CLI, "src", "repl", "program.ts"),
      join(CLI, "src", "repl", "terminal-host.ts"),
      join(CLI, "src", "deno-terminal-surface.ts"),
      join(CLI, "src", "deno-repl-terminal.ts"),
      join(CLI, "src", "compiled-repl-terminal.ts"),
      join(CLI, "src", "node-repl-terminal.ts"),
      join(CLI, "src", "bun-repl-terminal.ts"),
    ];

    const offences: string[] = [];
    for (const path of onThePath) {
      const text = yield* code(path);
      for (const primitive of PRIMITIVES) {
        if (text.includes(primitive)) {
          offences.push(`${path.slice(CLI.length)} ends through ${primitive}`);
        }
      }
    }
    expect(offences).toEqual([]);

    // And positively: the program's endings are outcomes it returns. Absence on
    // its own would still be satisfied by a program that ended some third way.
    const program = yield* code(join(CLI, "src", "repl", "program.ts"));
    const returned = program.match(/return Ok\(\{ location: exitLocation\(state\)/g) ?? [];
    // One for end of input, one for the control, one for a closed reader.
    expect(returned.length).toBeGreaterThanOrEqual(3);
  });

  it("UI2: every owned reader registers its release before it acquires anything", function* () {
    // The ordering is the contract and it is not observable after the fact: a
    // scope cancelled between acquiring and registering unwinds with no cleanup
    // on it at all, and nothing afterwards can tell that window from a clean one.
    // So it is read where it is written, the same way the exit path is.
    const ordered = [
      // The private host's shared Node-shaped reader.
      { path: join(CLI, "src", "repl", "terminal-host.ts"), opens: "stdin.on(" },
      // This host's own reader.
      {
        path: join(CLI, "src", "deno-terminal-surface.ts"),
        opens: 'callable(source, "getReader")',
      },
      // And the pty child the exit regression owns, which is held to the same
      // claim it exists to make.
      { path: join(CLI, "tests", "repl-exit-pty.test.ts"), opens: "const spawned = start();" },
    ];
    for (const { path, opens } of ordered) {
      const text = yield* code(path);
      const acquires = text.indexOf(opens);
      expect([path, acquires]).not.toEqual([path, -1]);
      const registers = text.lastIndexOf("yield* ensure(", acquires);
      expect([path, registers]).not.toEqual([path, -1]);
      expect([path, registers < acquires]).toEqual([path, true]);
    }
  });

  it("UI2: the compiled binary installs the same Deno stream the source entrypoint does", function* () {
    const compiled = yield* adapter("compiled-repl-terminal.ts");
    const source = yield* adapter("deno-repl-terminal.ts");

    // The compiled binary is Deno, so its input is Deno's — read from the one
    // surface both of them share rather than built again beside it. A second
    // implementation is how one of two identical hosts comes to be corrected.
    for (const text of [compiled, source]) {
      expect(text).toContain("denoTerminalSurface");
      expect(text).toContain("host.input()");
    }

    // And that surface is where the cancellation lives, so correcting it
    // corrects both. Stated against the surface's own code.
    const surface = yield* code(join(CLI, "src", "deno-terminal-surface.ts"));
    expect(surface).toContain("getReader");
    expect(surface).toContain("cancel");
    expect(surface).toContain("releaseLock");
    // Registered before the reader is acquired: the ordering is the contract, and
    // it is read inside the stream's own body — the first `getReader` in this
    // file is the validation that the host offers one at all.
    const body = surface.slice(surface.indexOf("function readerStream"));
    expect(body).not.toBe("");
    expect(body.indexOf("ensure(")).toBeGreaterThan(-1);
    expect(body.indexOf("ensure(")).toBeLessThan(body.indexOf('callable(source, "getReader")'));
  });

  it("UI2: Node and Bun share one structural reader and detect no runtime", function* () {
    const shared = yield* code(join(CLI, "src", "repl", "terminal-host.ts"));
    // The helper takes its standard input by value, so two runtimes that spell
    // theirs the same way share the code without either being detected.
    expect(shared).toContain("nodeInputStream");
    expect(shared).toContain("NodeShapedInput");
    for (const name of ["Deno", "Bun", "process.platform", "navigator.userAgent"]) {
      expect([name, shared.includes(name)]).toEqual([name, false]);
    }
    for (const name of ["node-repl-terminal.ts", "bun-repl-terminal.ts"]) {
      const text = yield* adapter(name);
      expect([name, text.includes("nodeInputStream")]).toEqual([name, true]);
    }
  });
});

function documentedReplOptions(spec: string): string[] {
  const section = /^## The command line, and the order it is read in\n([\s\S]*?)(?=^## )/m.exec(
    spec,
  );
  if (section === null) {
    throw new Error("The REPL command-line section is missing");
  }
  const named = [...(section[1] ?? "").matchAll(/`(--[a-z-]+)`/g)].map((match) => match[1]);
  return [...new Set(named)].sort();
}

describe("REPL documentation: what it says is what the code does", () => {
  it("D1: every command example in the spec is one the parser accepts", function* () {
    const spec = yield* read(join(CLI, "..", "..", "specs", "repl-spec.md"));
    const commands = [...spec.matchAll(/^xmd repl(.*)$/gm)].map((match) => match[1].trim());
    expect(commands.length).toBeGreaterThan(0);

    for (const rest of commands) {
      // Stripped of the shell's quoting and of the comment beside it, which is
      // prose rather than argv. What is left is read the way the command line
      // is: option tokens are options, and at most one other token is the
      // location.
      const tokens = rest
        .replace(/#.*$/, "")
        .replace(/<<.*$/, "")
        .trim()
        .split(/\s+/)
        .filter((token) => token.length > 0)
        .map((token) => token.replace(/^['"](.*)['"]$/, "$1"));
      if (tokens[0] === "submit") {
        let readInput = false;
        const diagnostics: string[] = [];
        const status = yield* runReplSubmit(
          [
            "repl",
            ...tokens.map((token) =>
              token.replace("$sessionId", "00000000-0000-4000-8000-000000000001"),
            ),
          ],
          function* () {
            readInput = true;
            return Err(new Error("The grammar witness supplies no program."));
          },
          suspend(),
          function* () {
            throw new Error("The grammar witness emitted a submission record.");
          },
          (message) => diagnostics.push(message),
        );
        expect([rest, readInput, status]).toEqual([rest, true, 1]);
        expect(diagnostics).toEqual([
          "xmd repl submit could not read a complete program from standard input",
        ]);
        continue;
      }
      // Which token is the optional location is a question about ownership: a
      // token after a valued option is that option's value. The roster comes
      // from the command itself, so this reader cannot disagree with it about
      // what it was handed.
      const positional: string[] = [];
      for (let at = 0; at < tokens.length; at += 1) {
        const token = tokens[at] ?? "";
        if (!token.startsWith("-")) {
          positional.push(token);
          continue;
        }
        // `--name=value` carries its own value, so it consumes nothing after it.
        if (token.indexOf("=") === -1 && REPL_VALUES.includes(token)) {
          at += 1;
        }
      }
      expect([rest, positional.length]).toEqual([rest, Math.min(positional.length, 1)]);
      // A placeholder is not a location; what is being checked is the shape.
      const concrete = positional[0]?.replace("<execution>", "kf39sla2");
      const args = ["repl", ...tokens.map((token) => token.replace("<execution>", "kf39sla2"))];
      expect([rest, replGrammarError(args, concrete)]).toEqual([rest, undefined]);
    }
  });

  it("D1: the options the REPL command-line section names are accepted by the parser", function* () {
    const spec = yield* read(join(CLI, "..", "..", "specs", "repl-spec.md"));
    expect(documentedReplOptions(spec)).toEqual([
      "--agent-provider",
      "--allow-absolute",
      "--approve-all",
      "--approve-reads",
      "--default-agent",
      "--deny-all",
      "--include",
      "--sidekick-acp",
      "--sidekick-agent",
      "--sidekick-loop",
    ]);

    // Each is one the parser accepts, in both spellings a value option has.
    for (const option of ["--allow-absolute", "--approve-all", "--approve-reads", "--deny-all"]) {
      expect([option, replGrammarError(["repl", option], undefined)]).toEqual([option, undefined]);
      expect(replGrammarError(["repl", `${option}=yes`], undefined)).toContain("takes no value");
    }
    for (const option of [
      "--agent-provider",
      "--default-agent",
      "--sidekick-agent",
      "--sidekick-loop",
      "--include",
    ]) {
      expect([option, replGrammarError(["repl", option, "acpx"], undefined)]).toEqual([
        option,
        undefined,
      ]);
      expect([option, replGrammarError(["repl", `${option}=acpx`], undefined)]).toEqual([
        option,
        undefined,
      ]);
      expect(replGrammarError(["repl", option], undefined)).toContain("requires a value");
    }

    expect(replGrammarError(["repl", "--json"], undefined)).toContain(
      "unrecognized option for xmd repl: --json",
    );
  });

  it("D1: option drift is detected within the documented command boundary", function* () {
    const spec = yield* read(join(CLI, "..", "..", "specs", "repl-spec.md"));
    const heading = "## The command line, and the order it is read in";
    const drifted = spec.replace(heading, `${heading}\n\nAccept \`--json\`.`);
    expect(documentedReplOptions(drifted)).toContain("--json");
    expect(documentedReplOptions(drifted)).not.toEqual(documentedReplOptions(spec));
    expect(replGrammarError(["repl", "--json"], undefined)).toBeDefined();

    const otherCommand = spec.replace(
      "## Attaching to the live Sidekick",
      "## Attaching to the live Sidekick\n\nRead with `--unrelated-read-option`.",
    );
    expect(otherCommand).not.toBe(spec);
    expect(documentedReplOptions(otherCommand)).toEqual(documentedReplOptions(spec));
    for (const option of ["--cursor", "--yq"]) {
      expect(spec).toContain(`\`${option}\``);
      expect(documentedReplOptions(spec)).not.toContain(option);
      expect(replGrammarError(["repl", option], undefined)).toBeDefined();
    }
    expect(() => documentedReplOptions(spec.replace(heading, "## Renamed section"))).toThrow(
      "The REPL command-line section is missing",
    );
  });

  it("D1: the spec's route grammar is the one the codec implements", function* () {
    const spec = yield* read(join(CLI, "..", "..", "specs", "repl-spec.md"));
    const written = /xmd:\/\/repl\/<execution>\/entries/;
    expect(written.test(spec)).toBe(true);

    // The same shape, through the real codec.
    const encoded = encodeLocation({
      execution: "kf39sla2",
      surface: "entries",
      scopes: [],
      drawers: [],
      at: undefined,
      inspect: false,
      draft: undefined,
      session: undefined,
      view: undefined,
      right: undefined,
      sidekick: undefined,
    });
    expect(encoded).toBe("xmd://repl/kf39sla2/entries");
    const decoded = decodeLocation(encoded);
    expect(decoded.ok).toBe(true);
  });

  it("D1: the spec's sequential-entry claims are the ones the code makes", function* () {
    const spec = yield* read(join(CLI, "..", "..", "specs", "repl-spec.md"));

    // The one-entry ceiling is gone from the product, so it must be gone from
    // the document that describes the product.
    expect(spec).not.toContain("this execution admits one");
    expect(spec).not.toContain("zero or one entry");
    expect(spec).not.toContain("There is no second entry");

    // The keys the spec numbers entries by are the ones the code assigns.
    expect(spec).toContain("`entry-1`, `entry-2`");
    expect([entryKey(1), entryKey(2), entryKey(3)]).toEqual(["entry-1", "entry-2", "entry-3"]);

    // The spec says a location names a selected entry on either surface, and
    // the codec spells exactly that.
    expect(spec).toContain("a location names a selected entry on either surface");
    const surfaces: readonly ReplSurface[] = ["entries", "sessions"];
    for (const surface of surfaces) {
      const location = encodeLocation({
        execution: "kf39sla2",
        surface,
        scopes: [entryKey(2)],
        drawers: [],
        at: undefined,
        inspect: false,
        draft: "the next one",
        session: undefined,
        view: undefined,
        right: undefined,
        sidekick: undefined,
      });
      expect(location).toBe(`xmd://repl/kf39sla2/${surface}/entry-2?draft=the%20next%20one`);
      const read = decodeLocation(location);
      expect(read.ok).toBe(true);
      if (read.ok) {
        expect(read.value.scopes).toEqual(["entry-2"]);
        expect(read.value.draft).toBe("the next one");
      }
    }

    const prose = spec.replace(/\s+/g, " ");
    expect(prose).toContain("The timeline shows each Round's outcome beside its number");
    expect(prose).toContain("the selected Round's heading names it");
    expect(prose).toContain("An entry is completed, failed, cancelled, running or unfinished");
  });

  it("D1: a drifted example is caught", function* () {
    // The same two checks against text that is wrong on purpose, so a checker
    // that matched nothing could not pass by being vacuous.
    expect(replGrammarError(["repl", "one", "two"], undefined)).toBeDefined();
    expect(replGrammarError(["repl", "--json"], undefined)).toBeDefined();
    expect(replGrammarError(["repl", "xmd://repl/"], "xmd://repl/")).toBeDefined();
    // And a grammar the codec does not produce.
    expect(
      encodeLocation({
        execution: "kf39sla2",
        surface: "entries",
        scopes: [],
        drawers: [],
        at: undefined,
        inspect: false,
        draft: undefined,
        session: undefined,
        view: undefined,
        right: undefined,
        sidekick: undefined,
      }),
    ).not.toBe("xmd://repl/kf39sla2/repl");
  });

  it("D1: the spec's Elicit metadata statement matches the real reader", function* () {
    const spec = yield* read(join(CLI, "..", "..", "specs", "repl-spec.md"));
    // The spec says the drawer shows every field the schema declares, with its
    // annotations, whether it is required, and the values it will accept. The
    // reader is what decides all of that.
    expect(spec).toContain("every field the schema declares");
    const form = readQuestionForm({
      type: "object",
      properties: {
        decision: {
          type: "string",
          enum: ["approve", "decline"],
          title: "Decision",
          description: "What to do with the draft",
        },
      },
      required: ["decision"],
      additionalProperties: false,
    });
    // The complete reading, member for member: a form that dropped an
    // annotation, a required marker or the condition would be a drawer showing
    // less than the spec says it shows.
    expect(form).toEqual({
      title: undefined,
      description: undefined,
      condition: undefined,
      fields: [
        {
          name: "decision",
          title: "Decision",
          description: "What to do with the draft",
          choices: ["approve", "decline"],
          minLength: undefined,
          required: true,
        },
      ],
    });
    // And a schema this language does not model is refused by name and path
    // before anything is published, which is why the spec describes the fields
    // a schema declares rather than any schema at all.
    let refused: unknown;
    try {
      readQuestionForm({ type: "string" });
    } catch (error) {
      refused = error;
    }
    expect(refused).toBeInstanceOf(Error);
    expect(refused instanceof Error ? refused.name : "").toBe("ElicitationProviderError");
    expect(refused instanceof Error ? refused.message : "").toContain("$.type");
  });

  it("D1: Freedom's recorded provenance still matches its manifest", function* () {
    const manifest: unknown = JSON.parse(
      yield* read(join(REPL, "vendor", "freedom", "MANIFEST.json")),
    );
    const provenance = yield* read(join(REPL, "vendor", "freedom", "PROVENANCE.md"));
    expect(typeof manifest).toBe("object");
    if (typeof manifest !== "object" || manifest === null || !("commit" in manifest)) {
      throw new Error("the vendor manifest records the commit it was taken from");
    }
    const commit = manifest.commit;
    expect(typeof commit).toBe("string");
    // The provenance document names the same revision the manifest pins.
    expect(provenance).toContain(String(commit));

    // A drifted hash is caught: the same comparison against a revision the
    // manifest does not name.
    expect(provenance.includes("0000000000000000000000000000000000000000")).toBe(false);
  });
});

/**
 * The exit continuation `exit()` reaches for.
 *
 * `main()` installs one under this name; a suite driving `runXmd` directly
 * installs its own, so a command's status is a value rather than this process
 * ending.
 */
const ExitContext = createContext<(result: { status: number }) => Operation<void>>("exit");

/** What one in-process `xmd` invocation did, and whether it reached the REPL. */
interface Invocation {
  readonly status: number;
  readonly diagnostics: readonly string[];
  /** How many times the host's REPL assembly was entered. */
  readonly installed: number;
  /** How many times this host was asked what its entries run with. */
  readonly selected: number;
}

/**
 * Drive `runXmd` in this process with a REPL installer that counts.
 *
 * The lifecycle requirement is not about what the output says: it is that describing a
 * command and refusing one never reach the host at all — no per-user directory,
 * no history file, no terminal mode. An installer that is never entered is the
 * only way to see that from outside.
 */
function* invoke(
  args: readonly string[],
  loadPlugin: PluginModuleLoader = refusedPluginModules,
): Operation<Invocation> {
  let status = 0;
  const diagnostics: string[] = [];
  let installed = 0;
  let selected = 0;
  const wrote = console.log;
  const warned = console.error;
  return yield* scoped(function* (): Operation<Invocation> {
    yield* ensure(() => {
      console.log = wrote;
      console.error = warned;
    });
    console.log = () => {};
    console.error = (message) => diagnostics.push(String(message));
    yield* ExitContext.set(function* (result) {
      status = result.status;
    });
    yield* useHostFiles();
    try {
      yield* runXmd(
        [...args],
        function* () {},
        UPGRADE,
        refusedStandardInput,
        loadPlugin,
        undefined,
        {
          select: function* (): Operation<void> {
            selected += 1;
          },
          install: function* (): Operation<void> {
            installed += 1;
            yield* ReplTerminal.around(
              {
                *interactive() {
                  return true;
                },
              },
              { at: "min" },
            );
          },
        },
      );
    } catch {
      // This host assembles no terminal and no data directory, so a command line
      // that really runs fails once it asks for one. What is being counted is
      // whether it got that far, so the failure is an outcome rather than an end.
      status = 1;
    }
    return { status, diagnostics, installed, selected };
  });
}

/** What this host says it is. Nothing here upgrades anything. */
const UPGRADE: UpgradeAssembly = {
  provenance: "deno-source",
  currentVersion: "0.0.0-test",
  executablePath: "/nonexistent",
  platform: "darwin",
  architecture: "arm64",
};

describe("REPL command: what runs before the host is reached", () => {
  it("S1: help describes the command without assembling a REPL", function* () {
    for (const args of [
      ["--help"],
      ["repl", "--help"],
      ["repl", "--include", "../first", "--help"],
    ]) {
      const ran = yield* invoke(args);
      expect(ran.status).toBe(0);
      // Describing a command is not running one.
      expect(ran.installed).toBe(0);
      // Nor is it choosing what its entries would run with.
      expect(ran.selected).toBe(0);
    }
  });

  it("S1: only a REPL command line asks this host what its entries run with", function* () {
    // A command line that really opens the REPL asks once, before the profile
    // it assembles captures the answer, and fails afterwards only because this
    // host has no data directory to give it.
    const opening = yield* invoke(["repl"]);
    expect(opening.selected).toBe(1);
    expect(opening.installed).toBe(1);

    // Every other command line asks not at all: an entry capability is a fact
    // about `xmd repl`, and selecting one anywhere else would be a choice no
    // command made.
    for (const args of [["--version"], ["run", "--help"], ["syntax", "--help"]]) {
      const ran = yield* invoke(args);
      expect(ran.selected).toBe(0);
      expect(ran.installed).toBe(0);
    }
  });

  it("S1: every refusal is decided before the host is asked for anything", function* () {
    for (const args of [
      ["repl", "one", "two"],
      ["repl", "--json"],
      ["repl", "--include"],
      ["repl", "--include="],
      ["repl", "--include", ""],
      ["repl", "--include", "--deny-all"],
      ["repl", "xmd://nope"],
      ["repl", "--mount", "no-target"],
      ["repl", "--mount", "source:/"],
      ["repl", "--mount", "source:/bad/../target"],
    ]) {
      const ran = yield* invoke(args);
      expect(ran.status).toBe(1);
      // No data directory, no history file, no terminal: the command line was
      // answered before any of them could be reached for.
      expect(ran.installed).toBe(0);
      expect(ran.selected).toBe(0);
    }
  });

  it("refuses inline source with a contributed option before attaching", function* () {
    const load: PluginModuleLoader = function* () {
      return {
        default: Plugin({
          name: "probe",
          command([cmd, args], next) {
            return next(cmd, { ...args, probe: { owner: this.name, schema: z.string() } });
          },
        }),
      };
    };
    const args = [
      "repl",
      "--attach",
      "00000000-0000-4000-8000-000000000001",
      "--plugin=./probe.mjs",
      "--probe",
      "present",
    ];
    expect((yield* invoke(args, load)).installed).toBe(1);

    const refused = yield* invoke([...args, "-e", "value"], load);
    expect(refused).toEqual({
      status: 1,
      diagnostics: [
        "unrecognized option for xmd repl: --eval — inline documents are exclusive to xmd run",
      ],
      installed: 0,
      selected: 0,
    });
  });

  it("S1: the counter is entered when the command really runs", function* () {
    // The same harness against a command line that is *not* refused, so a counter
    // that could never increment cannot pass the two rows above. This host
    // assembles nothing, so the command fails once it asks for a data directory —
    // which is the point: it got that far.
    const ran = yield* invoke(["repl", "--include", "../first", "--include=/absolute/second"]);
    expect(ran.installed).toBe(1);
    expect(ran.selected).toBe(1);
  });
});

/**
 * Where this command's own repository policy may reach Git.
 *
 * The relocation put the entry's grammar, owner policy and record codecs on
 * this side of a package boundary. What makes that boundary real is that the
 * code here — production *and* the fixtures that drive it — reaches Git only
 * through its published entrypoints. A relative path into `packages/git/src`
 * resolves and typechecks, which is precisely why it has to be checked: it
 * would quietly restore the dependency the move exists to remove, and would
 * hand a fixture the private host, session and credential surfaces the
 * amendment withheld.
 *
 * Test *support* on Git's own side is a different thing and is allowed: a
 * module under `packages/git/tests/` is that package's own fixture code, free
 * to reach its own implementation, and a caller consuming it is consuming a
 * fixture rather than an implementation.
 */
const PUBLISHED_ROUTES: readonly string[] = [
  "@executablemd/git",
  "@executablemd/git/api",
  "@executablemd/git/deno",
  "@executablemd/git/credential-helper",
];

/** Every module of this command's repository policy, production and fixture. */
function* repositoryModules(): Operation<string[]> {
  const found: string[] = [];
  const walk = function* (directory: string): Operation<void> {
    for (const entry of yield* until(readdir(directory, { withFileTypes: true }))) {
      const path = join(directory, entry.name);
      if (entry.isDirectory()) {
        yield* walk(path);
        continue;
      }
      if (entry.name.endsWith(".ts")) {
        found.push(path);
      }
    }
  };
  yield* walk(join(REPL, "repositories"));
  for (const name of yield* until(readdir(join(CLI, "tests")))) {
    // This checker itself is excluded: it holds a deliberate counterexample of
    // the import it forbids, which is what keeps the rule from going vacuous.
    if (name === "repl-boundaries.test.ts") {
      continue;
    }
    if (name.startsWith("retained-repository-") && name.endsWith(".ts")) {
      found.push(join(CLI, "tests", name));
    }
    if (name.startsWith("repl-") && name.endsWith(".test.ts")) {
      found.push(join(CLI, "tests", name));
    }
  }
  found.push(join(CLI, "tests", "support", "repl-observations.ts"));
  return found.sort();
}

/** Every Git specifier one module imports from. */
function gitSpecifiers(source: string): string[] {
  const found: string[] = [];
  for (const statement of source.matchAll(/from\s*"([^"]+)"/g)) {
    const specifier = statement[1] ?? "";
    if (specifier.includes("@executablemd/git") || /(^|\/)git\/src\//.test(specifier)) {
      found.push(specifier);
    }
  }
  return found;
}

describe("REPL boundaries: how this command's repository policy reaches Git", () => {
  it("S6: reaches Git only through its published entrypoints", function* () {
    const modules = yield* repositoryModules();
    // Non-vacuity: an empty walk would make every module below innocent, and a
    // corpus that reached Git nowhere at all would too.
    expect(modules.length > 20).toBe(true);
    let reached = 0;
    const violations: string[] = [];
    for (const path of modules) {
      for (const specifier of gitSpecifiers(yield* code(path))) {
        reached += 1;
        if (!PUBLISHED_ROUTES.includes(specifier)) {
          violations.push(`${path.replace(CLI, "")} imports ${specifier}`);
        }
      }
    }
    expect(reached > 20).toBe(true);
    expect(violations).toEqual([]);
  });

  it("S6: the checker rejects a relative reach into the package's source", function* () {
    // The same walk over a module that does what this rule forbids, so a rule
    // that stopped catching anything is a failure here rather than a silent
    // pass above.
    const planted = 'import { gitSession } from "../../git/src/deno/composition/git.ts";';
    expect(gitSpecifiers(planted)).toEqual(["../../git/src/deno/composition/git.ts"]);
    expect(gitSpecifiers(planted).every((one) => PUBLISHED_ROUTES.includes(one))).toBe(false);
    // And it still admits the four published routes and Git's own fixtures.
    for (const route of PUBLISHED_ROUTES) {
      expect(gitSpecifiers(`import { thing } from "${route}";`)).toEqual([route]);
    }
    expect(gitSpecifiers('import { probe } from "../../git/tests/support/github.ts";')).toEqual([]);
  });
});

describe("Sidekick attachment boundaries", () => {
  it("requires one absolute startup attachment value", function* () {
    expect(REPL_VALUES.includes("--sidekick-acp")).toBe(true);
    expect(
      replGrammarError(["repl", "--sidekick-acp", "/private/owner/attachment.json"], undefined),
    ).toBe(undefined);
    for (const args of [
      ["repl", "--sidekick-acp"],
      ["repl", "--sidekick-acp", "relative"],
      ["repl", "--sidekick-acp", "/one", "--sidekick-acp=/two"],
    ]) {
      expect(replGrammarError(args, undefined)).not.toBe(undefined);
    }
  });
  it("declares the attachment SDK for both dependency layouts, at one version", function* () {
    // Two layouts, not one: `deno.json` is what Deno resolves through, and
    // `package.json` is what pnpm and Bun link per package. A dependency the
    // attachment imports and only `deno.json` declares resolves under Deno and
    // is missing from `packages/cli/node_modules`, so every Node and Bun
    // invocation of this CLI fails to load — which no import-graph test selects
    // for, because the manifests are not in anybody's import graph.
    const imported = "@agentclientprotocol/sdk";
    expect(yield* read(join(CLI, "src/sidekick-acp/bridge.ts"))).toContain(`from "${imported}"`);
    const deno = JSON.parse(yield* read(join(CLI, "deno.json")));
    const pkg = JSON.parse(yield* read(join(CLI, "package.json")));
    const specifier = deno.imports?.[imported];
    expect(specifier).toBe(`npm:${imported}@${pkg.dependencies?.[imported]}`);
  });
  it("installs transport only at the four runtime assemblies and shared attachment code uses the contextual host", function* () {
    const src = join(CLI, "src");
    const assemblies = ["bun-host.ts", "compiled.ts", "deno.ts", "node.ts"];
    for (const name of assemblies) {
      const text = yield* code(join(src, name));
      // Direct submission and the command itself are separate scopes, and each
      // needs its own transport.
      const installs = text.match(/yield\* usePosixSidekickTransport\(process\.platform\);/g) ?? [];
      expect([name, installs.length]).toEqual([name, 2]);
    }
    const naming: string[] = [];
    for (const path of yield* authored(src)) {
      if ((yield* code(path)).includes("usePosixSidekickTransport")) {
        naming.push(path.slice(src.length + 1));
      }
    }
    expect(naming).toEqual([...assemblies, join("sidekick-acp", "posix.ts")]);
    // Both Bun entrypoints reach the transport through their shared host, and
    // neither has another way to run a command or a submission.
    for (const name of ["bun.ts", "bun-compiled.ts"]) {
      const text = yield* code(join(src, name));
      expect(text).toContain('import { runBunHost } from "./bun-host.ts";');
      expect([name, /^await runBunHost\(\{$/m.test(text)]).toEqual([name, true]);
      for (const bypass of ["runXmd", "runReplSubmit"]) {
        expect([name, bypass, text.includes(bypass)]).toEqual([name, bypass, false]);
      }
    }
    for (const name of ["server", "client", "bridge", "protocol", "command"]) {
      const text = yield* read(join(CLI, "src/sidekick-acp", name + ".ts"));
      expect(text).not.toContain('from "node:fs');
      expect(text).not.toContain('from "node:net');
      expect(text).not.toContain("process.platform");
    }
  });
});
