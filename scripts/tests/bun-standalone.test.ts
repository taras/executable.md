/**
 * The standalone executable `scripts/compile-bun.ts` builds, away from the
 * checkout that built it.
 *
 * A bundle that dropped an asset, or left a module to be resolved from disk,
 * still compiles and still prints its version. So every row runs the executable
 * from a temporary directory with no `node_modules`, no `HOME` of this
 * machine's, and a `PATH` holding only the system's own commands.
 *
 * It builds what it runs, so it needs the prepared worktree and nothing else.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { runCli, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { cp } from "node:fs/promises";
import { join } from "node:path";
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

interface Standalone {
  readonly binary: string;
  /** Where every row runs: a directory with no checkout above it. */
  readonly directory: string;
  run(args: readonly string[]): Operation<ProcessResult>;
}

function* useStandalone(assets?: readonly string[]): Operation<Standalone> {
  const built = yield* useTempDirectory("xmd-bun-standalone-");
  const directory = yield* useTempDirectory("xmd-bun-elsewhere-");
  const binary = join(built, "xmd");
  yield* compileBun({ output: binary, ...(assets === undefined ? {} : { assets }) });
  return {
    binary,
    directory,
    *run(args) {
      const attempt = yield* timebox(TIMEOUT, () =>
        exec(binary, {
          arguments: [...args],
          cwd: directory,
          env: { PATH: "/usr/bin:/bin", HOME: directory },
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
  it("renders eval blocks as the source entrypoint does, installing nothing", function* () {
    const xmd = yield* useStandalone();
    const cache = yield* useTempDirectory("xmd-bun-cache-");
    for (const [name, source, rendered] of [
      ["example.md", CALCULATED, "The answer is 42"],
      ["issue-490.md", ISSUE_490, "HI"],
      ["host-modules.md", HOST_MODULES, "The total is 42"],
    ]) {
      yield* writeTextFile(join(xmd.directory, name), source);
      const standalone = yield* xmd.run(["run", name, "--raw"]);
      // Bun installs a package it cannot resolve. An empty cache and a registry
      // that answers nothing leave a block only the modules `xmd` gives it.
      const fromSource = yield* runCli(["run", name, "--raw"], {
        cwd: xmd.directory,
        env: { BUN_INSTALL_CACHE_DIR: cache, BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/" },
      }).join();

      expect(standalone.stderr).toBe("");
      expect(standalone.code).toBe(0);
      expect(standalone.stdout.trim()).toBe(rendered);
      expect(fromSource.stderr).toBe("");
      expect(fromSource.stdout).toBe(standalone.stdout);
    }
  });

  it("carries the packaged documents and each package's own documentation", function* () {
    const xmd = yield* useStandalone();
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
    const xmd = yield* useStandalone(
      EMBEDDED_ASSETS.filter((asset) => !PACKAGED_DOCUMENTS.includes(asset)),
    );
    yield* writeTextFile(join(xmd.directory, "example.md"), CALCULATED);
    const run = yield* xmd.run(["run", "example.md", "--raw"]);
    expect(run.code).toBe(1);
    expect(run.stderr).toContain("the packaged document Plan.md is missing from this build");
    expect(run.stdout).not.toContain("The answer is");
  });

  it("answers help, formats XMD and reads no project configuration", function* () {
    const xmd = yield* useStandalone();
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
    const xmd = yield* useStandalone();
    const fixture = join(ROOT, "packages/cli/tests/fixtures/plugins/declaring.mjs");
    const described = yield* xmd.run(["syntax", "Stamp", `--plugin=${fixture}`]);
    expect(described.stderr).toBe("");
    expect(described.code).toBe(0);
    expect(described.stdout).toContain("Mark the output as the selected Plugin's.");
  });

  it("serves the browser client it embeds", function* () {
    const xmd = yield* useStandalone();
    yield* writeTextFile(
      join(xmd.directory, "form.md"),
      '<WebForm schema={{ type: "object", properties: {} }} as="answer">Ready?</WebForm>\n',
    );
    const served = yield* timebox(TIMEOUT, function* () {
      const form = yield* exec(xmd.binary, {
        arguments: ["run", "form.md"],
        cwd: xmd.directory,
        // No command to open a browser with, so the form only prints its URL.
        env: { PATH: xmd.directory, HOME: xmd.directory },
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
    const xmd = yield* useStandalone();
    yield* until(
      cp(join(ROOT, "smoke-test/test-agent"), join(xmd.directory, "test-agent"), {
        recursive: true,
      }),
    );
    const run = yield* xmd.run(["test", "test-agent/README.md", "--reporter=failures"]);
    expect(run.stderr).toContain("2 passed | 0 failed");
    expect(run.code).toBe(0);
  });

  it("reopens a retained REPL session in another process", function* () {
    const xmd = yield* useStandalone();
    yield* replMountsJourney((args) => [shellQuote(xmd.binary), ...args].join(" "));
  });
});
