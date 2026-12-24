/**
 * The standalone executable `scripts/compile-bun.ts` builds, away from the
 * checkout that built it.
 *
 * A bundle that dropped an asset, or left a module to be resolved from disk,
 * still compiles and still prints its version. So every row runs the executable
 * from a temporary directory with no `node_modules`, no `HOME` of this
 * machine's, and a `PATH` with nothing on it, so no installed runtime can stand
 * in for the one it carries. On Windows that `PATH` is the system's own directory,
 * which holds none either and which stopping a command needs.
 *
 * Bun can also install a package it cannot resolve, which would let a build that
 * carries too little pass wherever npm answers. Every row therefore has an empty
 * package cache of its own and a registry nothing listens on.
 *
 * `xmd` reads every document through its WebAssembly boundary module and draws
 * the REPL through its WebAssembly terminal engine; neither has a fallback. The
 * agent sessions it owns through the kernel's lock have suites of their own,
 * `bun-session-ownership.test.ts` and `bun-sidekick-sessions.test.ts`.
 *
 * The REPL row needs a POSIX terminal, so on Windows this suite runs no terminal
 * engine.
 *
 * The suite builds one executable and every row but the incomplete build's runs
 * it. The file is only read; what a row writes lands in its own directory.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { runCli, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { cp, readdir } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { fetch } from "@effectionx/fetch";
import { readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { timebox } from "@effectionx/timebox";
import { until } from "effection";
import type { Operation } from "effection";

import { replMountsJourney } from "../../packages/cli/tests/support/repl-mounts-journey.ts";
import { compileBun } from "../lib/compile-bun.ts";
import { EMBEDDED_ASSETS, PACKAGED_DOCUMENTS } from "../lib/compile.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const TIMEOUT = 60_000;

const CALCULATED = [
  "```js eval",
  "const answer = 6 * 7;",
  "```",
  "",
  "The answer is {answer}",
  "",
].join("\n");

/** The document of issue #490, whose block publishes nothing it renders. */
const ISSUE_490 = ["```js eval", "const ready = true;", "```", "", "HI", ""].join("\n");

/**
 * A block that uses what every block is given, and one import it wrote.
 *
 * Bun drops an import nothing reads, so the two documents above resolve no
 * module at all; this one fails wherever a block cannot reach the host's.
 */
const HOST_MODULES = [
  "```js eval",
  'import { createContext } from "effection";',
  'const context = createContext("probe", 20);',
  "yield* sleep(0);",
  "const task = yield* spawn(function* () {",
  "  return (yield* context.expect()) + 22;",
  "});",
  "const total = yield* task;",
  "```",
  "",
  "The total is {total}",
  "",
].join("\n");

const WINDOWS = process.platform === "win32";

/** A command that would outlast every row, for a document to give up on. */
const ENDLESS = WINDOWS ? ["ping", "-n", "600", "127.0.0.1"] : ["/bin/sleep", "600"];

const ABANDONED = [
  "```js eval",
  'import { exec } from "@executablemd/runtime";',
  "const outcome = yield* (function* () {",
  "  try {",
  `    yield* exec({ command: ${JSON.stringify(ENDLESS)}, timeout: 1000 });`,
  '    return "finished";',
  "  } catch (error) {",
  "    return error.message;",
  "  }",
  "})();",
  "```",
  "",
  "{outcome}",
  "",
].join("\n");

/** The whole environment of a run in `directory`: its home and nothing installed. */
function environment(directory: string): Record<string, string> {
  if (!WINDOWS) {
    return { PATH: directory, HOME: directory };
  }
  const system = process.env.SystemRoot ?? "C:\\Windows";
  // Windows PowerShell finds commands through a module analysis cache, which a
  // host may keep outside the profile replaced here. Without it, a launch
  // analyses the installed modules again. It is data, and adds nothing to PATH.
  const analysisCache = process.env.PSModuleAnalysisCachePath;
  return {
    PATH: join(system, "System32"),
    SystemRoot: system,
    USERPROFILE: directory,
    LOCALAPPDATA: directory,
    APPDATA: directory,
    TEMP: directory,
    TMP: directory,
    ...(analysisCache === undefined ? {} : { PSModuleAnalysisCachePath: analysisCache }),
  };
}

interface Elsewhere {
  /** Where a row runs: a directory with no checkout above it. */
  readonly directory: string;
  /** The package cache a row starts with, empty unless something was installed. */
  readonly cache: string;
  /** Bun's own settings, for a run that reaches neither npm nor this machine's cache. */
  readonly packages: Record<string, string>;
  run(args: readonly string[]): Operation<ProcessResult>;
}

function* build(assets?: readonly string[]): Operation<string> {
  const binary = join(yield* useTempDirectory("xmd-bun-standalone-"), WINDOWS ? "xmd.exe" : "xmd");
  yield* compileBun({ output: binary, ...(assets === undefined ? {} : { assets }) });
  return binary;
}

function* useElsewhere(binary: string): Operation<Elsewhere> {
  const directory = yield* useTempDirectory("xmd-bun-elsewhere-");
  const cache = yield* useTempDirectory("xmd-bun-cache-");
  const packages = {
    BUN_INSTALL_CACHE_DIR: cache,
    BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/",
  };
  return {
    directory,
    cache,
    packages,
    *run(args) {
      const attempt = yield* timebox(TIMEOUT, () =>
        exec(shellQuote(binary), {
          arguments: [...args],
          cwd: directory,
          env: { ...environment(directory), ...packages },
        }).join(),
      );
      if (attempt.timeout) {
        throw new Error(`the standalone executable timed out running ${args.join(" ")}`);
      }
      return attempt.value;
    },
  };
}

describe("standalone Bun xmd", { sanitizeOps: false, sanitizeResources: false }, () => {
  let binary: string;

  beforeAll(function* () {
    binary = yield* build();
  });

  it("renders eval blocks as the source entrypoint does, installing nothing", function* () {
    const xmd = yield* useElsewhere(binary);
    for (const [name, source, rendered] of [
      ["example.md", CALCULATED, "The answer is 42"],
      ["issue-490.md", ISSUE_490, "HI"],
      ["host-modules.md", HOST_MODULES, "The total is 42"],
    ]) {
      yield* writeTextFile(join(xmd.directory, name), source);
      const standalone = yield* xmd.run(["run", name, "--raw"]);
      const fromSource = yield* runCli(["run", name, "--raw"], {
        cwd: xmd.directory,
        env: xmd.packages,
      }).join();

      expect(standalone.stderr).toBe("");
      expect(standalone.code).toBe(0);
      expect(standalone.stdout.trim()).toBe(rendered);
      expect(fromSource.stderr).toBe("");
      expect(fromSource.stdout).toBe(standalone.stdout);
    }
    expect(yield* until(readdir(xmd.cache))).toEqual([]);
  });

  it("carries the packaged documents and each package's own documentation", function* () {
    const xmd = yield* useElsewhere(binary);
    // One name per `components.md`: bundled modules share a URL, so files that
    // collapsed onto one address would answer for each other.
    for (const [name, prose] of [
      ["TempDir", "packages/core/src/components/components.md"],
      ["Prompt", "packages/agent/src/components.md"],
      ["Testing", "packages/testing/src/components.md"],
      ["WebForm", "packages/web/src/components.md"],
      ["Repository", "packages/git/src/composition/components.md"],
    ]) {
      const described = yield* xmd.run(["syntax", name]);
      expect(`${name}: ${described.code} ${described.stderr}`).toBe(`${name}: 0 `);
      const documentation = yield* readTextFile(join(ROOT, prose));
      const passage = documentation
        .split(`\n## ${name}\n`)[1]
        ?.split("\n")
        .find((line) => line.trim() !== "");
      expect(`${name}: ${passage !== undefined}`).toBe(`${name}: true`);
      expect(described.stdout).toContain(passage);
    }
    const plan = yield* xmd.run(["syntax", "Plan"]);
    expect(plan.code).toBe(0);
    expect(plan.stdout).toContain("### `<Plan>`");
  });

  it("names the packaged document a build left out", function* () {
    const incomplete = yield* build(
      EMBEDDED_ASSETS.filter((asset) => !PACKAGED_DOCUMENTS.includes(asset)),
    );
    const xmd = yield* useElsewhere(incomplete);
    yield* writeTextFile(join(xmd.directory, "example.md"), CALCULATED);
    const run = yield* xmd.run(["run", "example.md", "--raw"]);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("the packaged document Plan.md is missing from this build");
    expect(run.stdout).not.toContain("The answer is");
  });

  it("answers help, formats XMD and reads no project configuration", function* () {
    const xmd = yield* useElsewhere(binary);
    const help = yield* xmd.run(["--help"]);
    expect(help.code).toBe(0);
    expect(help.stdout).toContain("Usage: xmd <COMMAND>");

    const draft = join(xmd.directory, "draft.md");
    yield* writeTextFile(draft, '<Dir path="x">\nhi\n</Dir>\n');
    expect((yield* xmd.run(["fmt", "draft.md"])).code).toBe(0);
    expect(yield* readTextFile(draft)).toBe('<Dir path="x">\n  hi\n</Dir>\n');

    yield* writeTextFile(join(xmd.directory, ".env"), "XMD_DOTENV_PROBE=leaked\n");
    yield* writeTextFile(
      join(xmd.directory, "env.md"),
      '```js eval\nconst probe = process.env.XMD_DOTENV_PROBE ?? "absent";\n```\n\n{probe}\n',
    );
    const run = yield* xmd.run(["run", "env.md", "--raw"]);
    expect(run.stdout.trim()).toBe("absent");
  });

  it("loads a Plugin whose packages its own installation resolves", function* () {
    const xmd = yield* useElsewhere(binary);
    const fixture = join(ROOT, "packages/cli/tests/fixtures/plugins/declaring.mjs");
    const described = yield* xmd.run(["syntax", "Stamp", `--plugin=${fixture}`]);
    expect(described.stderr).toBe("");
    expect(described.code).toBe(0);
    expect(described.stdout).toContain("Mark the output as the selected Plugin's.");
  });

  it("serves the browser client it embeds", function* () {
    const xmd = yield* useElsewhere(binary);
    yield* writeTextFile(
      join(xmd.directory, "form.md"),
      '<WebForm schema={{ type: "object", properties: {} }} as="answer">Ready?</WebForm>\n',
    );
    const served = yield* timebox(TIMEOUT, function* () {
      const form = yield* exec(shellQuote(binary), {
        arguments: ["run", "form.md"],
        cwd: xmd.directory,
        // No command to open a browser with, so the form only prints its URL.
        env: { ...environment(xmd.directory), PATH: xmd.directory, ...xmd.packages },
      });
      const output = yield* form.stderr;
      const decoder = new TextDecoder();
      let printed = "";
      let url: string | undefined;
      while (url === undefined) {
        const next = yield* output.next();
        if (next.done) {
          throw new Error(`the form ended before it printed a URL\n${printed}`);
        }
        printed += decoder.decode(next.value, { stream: true });
        url = /http:\/\/127\.0\.0\.1:\d+\/f\/[\w-]+\/(?=\s)/.exec(printed)?.[0];
      }
      const page = yield* fetch(url).expect().text();
      const client = yield* fetch(`${url}client.js`).expect().text();
      return { page, client };
    });
    if (served.timeout) {
      throw new Error("the standalone executable never served its form");
    }
    expect(served.value.page).toContain('<div id="root"></div>');
    const { clientJs } = yield* until(import("../../packages/web/generated/client-bundle.ts"));
    expect(served.value.client === clientJs).toBe(true);
  });

  it("relaunches itself as a test-agent worker", function* () {
    const xmd = yield* useElsewhere(binary);
    yield* until(
      cp(join(ROOT, "smoke-test/test-agent"), join(xmd.directory, "test-agent"), {
        recursive: true,
      }),
    );
    const run = yield* xmd.run(["test", "test-agent/README.md", "--reporter=failures"]);
    expect(run.stderr).toContain("2 passed | 0 failed");
    expect(run.code).toBe(0);
  });

  it("stops a command the document gave up on", function* () {
    const xmd = yield* useElsewhere(binary);
    yield* writeTextFile(join(xmd.directory, "abandoned.md"), ABANDONED);
    // Windows stops one through an addon and a helper program the build embeds.
    const run = yield* xmd.run(["run", "abandoned.md", "--raw"]);
    expect(run.stderr).toBe("");
    expect(run.stdout).toContain("timed out");
    expect((yield* until(readdir(xmd.directory))).filter((name) => name.includes("ctrlc"))).toEqual(
      [],
    );
  });

  const itInTerminal = WINDOWS ? it.skip : it;

  itInTerminal("reopens a retained REPL session in another process", function* () {
    const { cache, packages } = yield* useElsewhere(binary);
    // The journey runs this line in a shell of its own, so what isolates the
    // other rows' environment is assigned on the line. Its entry runs a `bash`
    // block, so this row alone keeps the system's commands.
    const settings = Object.entries({ PATH: "/usr/bin:/bin", ...packages }).map(
      ([name, value]) => `${name}=${shellQuote(value)}`,
    );
    yield* replMountsJourney((args) =>
      [...settings, ...[binary, ...args].map(shellQuote)].join(" "),
    );
    expect(yield* until(readdir(cache))).toEqual([]);
  });
});
