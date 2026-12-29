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
 * engine, and the diagnosis rows need a process sandbox this host provides, so
 * they run on macOS and Linux and the unsupported-host refusal is held by
 * `packages/cli/tests/adversarial-diagnosis.test.ts`. macOS carries
 * `sandbox-exec` with the system and the provider names it absolutely; a Linux
 * host needs bubblewrap installed, and because the provider names `bwrap` for
 * `PATH` to resolve, each row names that dependency before it builds anything
 * and links it onto the `PATH` it hands the run.
 *
 * One row is the exception to installing nothing: the interchange row runs the
 * source entrypoint on purpose, which puts the real adapter archive on disk, and
 * that is `npm install`'s own resolution of the adapter's dependencies against
 * the registry. It is the host act being compared, not something the executable
 * does — every other row here still ends with no `.xmd/adapters` at all.
 *
 * The suite builds one executable and every row but the incomplete build's runs
 * it. The file is only read; what a row writes lands in its own directory.
 *
 * A second group reads the dependencies all of that was built from: what
 * `scripts/setup-bun-deps.ts` refuses, and where the installed packages lead.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { cliCommand, runCli, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { cp, readdir, readFile, realpath, stat, symlink } from "node:fs/promises";
import { delimiter, isAbsolute, join, relative } from "node:path";
import { spawn as spawnChild } from "node:child_process";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { fetch } from "@effectionx/fetch";
import { copyFile, ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { timebox } from "@effectionx/timebox";
import { ensure, scoped, sleep, spawn, until, withResolvers } from "effection";
import type { Operation } from "effection";

import { replMountsJourney } from "../../packages/cli/tests/support/repl-mounts-journey.ts";
import type { Json } from "../../packages/web/src/json.ts";
import { diagnosticSandbox } from "../../packages/cli/src/diagnostic-agent.ts";
import { livePage } from "../../packages/web/src/live-page.ts";
import { renderBody } from "../../packages/web/src/markdown.ts";
import { FormOpener } from "../../packages/web/src/opener.ts";
import { SECURITY_HEADERS } from "../../packages/web/src/page.ts";
import { FormResponder, submitForm } from "../../packages/web/src/responder.ts";
import { portRefuses } from "../../packages/web/tests/server-support.ts";
import { bridgeProgram, compileBun } from "../lib/compile-bun.ts";
import { EMBEDDED_ASSETS, PACKAGED_DOCUMENTS } from "../lib/compile.ts";
import { readWorkspaceManifests } from "../setup-bun-deps.ts";
import { embeddedAdapterIdentities } from "../../packages/acp/embedded-adapters.ts";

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

/** The Codex adapter snapshot this build's own worker speaks for. */
const CODEX_SNAPSHOT_ENTRY = embeddedAdapterIdentities().find(
  ({ provider }) => provider === "codex",
)!;
const CODEX_DIALECT: string = CODEX_SNAPSHOT_ENTRY.version;
const CODEX_SNAPSHOT: string = CODEX_SNAPSHOT_ENTRY.sha256;

/** The Claude adapter snapshot this build's own worker speaks for. */
const CLAUDE_DIALECT: string = embeddedAdapterIdentities().find(
  ({ provider }) => provider === "claude",
)!.version;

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
  run(args: readonly string[], extra?: Record<string, string>): Operation<ProcessResult>;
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
    *run(args, extra = {}) {
      const attempt = yield* timebox(TIMEOUT, () =>
        exec(shellQuote(binary), {
          arguments: [...args],
          cwd: directory,
          env: { ...environment(directory), ...packages, ...extra },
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

  it("selects a Plugin directory over its sibling file", function* () {
    const xmd = yield* useElsewhere(binary);
    const announcingPlugin = (marker: string): string =>
      [
        `console.error(${JSON.stringify(`${marker}: loaded`)});`,
        "export default {",
        `  name: ${JSON.stringify(marker)},`,
        "  *install(request) {",
        `    console.error(${JSON.stringify(`${marker}: installed for `)} + request.command);`,
        "    return undefined;",
        "  },",
        "};",
        "",
      ].join("\n");

    yield* ensureDir(join(xmd.directory, "packages/workflow"));
    yield* ensureDir(join(xmd.directory, "vacant"));
    yield* writeTextFile(join(xmd.directory, "doc.md"), "root-result\n");
    yield* writeTextFile(
      join(xmd.directory, "packages/workflow/package.json"),
      '{ "type": "module", "main": "./plugin.js" }\n',
    );
    yield* writeTextFile(
      join(xmd.directory, "packages/workflow/plugin.js"),
      announcingPlugin("workflow-directory"),
    );
    yield* writeTextFile(
      join(xmd.directory, "packages/workflow.js"),
      announcingPlugin("workflow-sibling"),
    );
    yield* writeTextFile(join(xmd.directory, "vacant/notes.txt"), "no module here\n");
    yield* writeTextFile(join(xmd.directory, "vacant.js"), announcingPlugin("vacant-sibling"));

    const loaded = yield* xmd.run(["--plugin=./packages/workflow", "run", "doc.md", "--raw"]);
    expect(loaded.code).toBe(0);
    expect(loaded.stdout.trim()).toBe("root-result");
    expect(loaded.stderr).toContain("workflow-directory: loaded");
    expect(loaded.stderr).toContain("workflow-directory: installed for run");
    expect(loaded.stderr).not.toContain("workflow-sibling");

    const refused = yield* xmd.run(["--plugin=./vacant", "run", "doc.md", "--raw"]);
    expect(refused.code).toBe(1);
    expect(refused.stdout).toBe("");
    expect(refused.stderr).toContain("./vacant");
    expect(refused.stderr).toContain("is a directory with no Plugin entry module");
    expect(refused.stderr).toContain('"main" field of its package.json');
    expect(refused.stderr).toContain("select the module file itself");
    expect(refused.stderr).not.toContain("vacant-sibling");

    expect(yield* until(readdir(xmd.cache))).toEqual([]);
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

  /**
   * The one provider this executable answers for itself.
   *
   * Everything else about the launch stays the carried Codex adapter's: the
   * released coordinate the session key, the route and the record are named by,
   * and the host CLI the adapter would have selected. What differs is that no
   * `node` runs the archive, because this row's `PATH` holds none — so a build
   * that still reached for the archive would reach for a program that is not
   * there, and the scripted Codex would never be asked for a thread.
   *
   * The scripted `codex app-server` is compiled to an executable of its own for
   * the same reason: a fixture with a `node` shebang would put the interpreter
   * back on the path being tested.
   */
  it("answers for Codex itself, with no Node to run the carried archive", function* () {
    const xmd = yield* useElsewhere(binary);
    const doubles = yield* useTempDirectory("xmd-bun-codex-double-");
    const codex = join(doubles, WINDOWS ? "codex.exe" : "codex");
    const built = yield* exec(shellQuote(process.execPath), {
      arguments: [
        "--no-install",
        "build",
        "--compile",
        join(ROOT, "packages/acp/tests/fixtures/fake-codex-app-server.cjs"),
        "--outfile",
        codex,
      ],
      cwd: ROOT,
      env: { ...process.env, BUN_INSTALL_CACHE_DIR: doubles },
    }).join();
    expect([built.code, built.stderr]).toEqual([0, ""]);

    const state = join(xmd.directory, "codex-state");
    yield* ensureDir(join(state, "holders"));
    yield* ensureDir(join(state, "replies"));
    for (const turn of [1, 2, 3, 4]) {
      yield* writeTextFile(join(state, "replies", `${turn}.txt`), `scripted answer ${turn}`);
    }
    const provider = {
      CODEX_PATH: codex,
      FAKE_CODEX_WRITERS: state,
      FAKE_CODEX_LAUNCH_LOG: join(state, "launch.jsonl"),
      // What an inherited environment asks a Codex adapter for. This run's launch
      // names no preset — as no launch but a diagnosis's does, whatever agent
      // name it arrives under — and the worker reads its preset from that launch
      // and from no environment at all.
      INITIAL_AGENT_MODE: "agent-full-access",
    };

    const asked = function* (name: string, text: string): Operation<ProcessResult> {
      yield* writeTextFile(
        join(xmd.directory, name),
        `<Session name="standalone-codex">\n  <Prompt text="${text}" />\n</Session>\n`,
      );
      return yield* xmd.run(
        ["run", name, "--default-agent", "codex", "--deny-all", "--raw"],
        provider,
      );
    };

    const first = yield* asked("first.md", "first question");
    expect([first.code, first.stderr]).toEqual([0, ""]);
    expect(first.stdout).toContain("scripted answer 1");

    // The same named session in another process: a reopen, not a second thread.
    const second = yield* asked("second.md", "second question");
    expect([second.code, second.stderr]).toEqual([0, ""]);
    expect(second.stdout).toContain("scripted answer 2");

    const events = (yield* readTextFile(join(state, "events.jsonl")))
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line));
    const threads = new Set(
      events.flatMap((entry) => (entry.thread === undefined ? [] : [String(entry.thread)])),
    );
    // One conversation: the reopen continued the thread the first run began.
    expect([...threads].length).toBe(1);
    const count = (event: string): number => events.filter((entry) => entry.event === event).length;
    expect([count("thread/start"), count("turn/accepted")]).toEqual([1, 2]);
    expect(count("thread/resume")).toBeGreaterThan(0);

    // Every turn ran under the carried adapter's ordinary preset, which is what
    // the host selected — not the full access the environment above asked for.
    expect(
      events
        .filter((entry) => entry.event === "turn/start")
        .map((entry) => [entry.approvalPolicy, entry.sandbox]),
    ).toEqual([
      ["on-request", "workspaceWrite"],
      ["on-request", "workspaceWrite"],
    ]);

    // Every backend the worker started is one it asked the host CLI for, and
    // each ended through its own input rather than being left behind.
    const launches = (yield* readTextFile(join(state, "launch.jsonl")))
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => JSON.parse(line));
    const servers = launches.filter((entry) => entry.appServer === true);
    expect([servers.length > 0, count("eof")]).toEqual([true, servers.length]);

    // The worker that spoke says so, and says which backend and dialect it drove.
    const sessions = join(xmd.directory, ".acpx", "sessions");
    const [name, ...others] = yield* until(readdir(sessions));
    expect([name !== undefined, others]).toEqual([true, []]);
    const record = JSON.parse(yield* readTextFile(join(sessions, name!)));
    expect(record.agent_info?.name).toBe("xmd-acp-bridge");
    expect(record.agent_info?.title).toBe("Codex");
    expect(record.initialize_meta?.["executablemd.acp-bridge/v1"]).toEqual({
      backend: "codex",
      adapter: { name: "@agentclientprotocol/codex-acp", version: CODEX_DIALECT },
    });
    // The released coordinate, which is what a Deno host would have saved too.
    expect(record.agent_command).toMatch(/^node ".*index\.js"$/u);
    // Nothing was put on disk for it: the archive is what `node` would have run.
    expect(yield* exists(join(xmd.directory, ".xmd", "adapters"))).toBe(false);

    // The surface a carried adapter owns, answered by this worker instead. One
    // scripted command approval decided by the host's own permission policy, the
    // compactions the turn confirmed and the readings it reported — read back
    // from the journal the run was asked to keep, which is where a host retains
    // what a turn was granted.
    const reading = (input: number, cached: number, output: number, reasoning: number) => ({
      totalTokens: input + output,
      inputTokens: input,
      cachedInputTokens: cached,
      outputTokens: output,
      reasoningOutputTokens: reasoning,
    });
    const mediating = {
      ...provider,
      FAKE_CODEX_APPROVAL: "command",
      FAKE_CODEX_COMPACTION: "1",
      // Two internal requests in one turn: the second is the last reading.
      FAKE_CODEX_TOKEN_USAGE: JSON.stringify([
        { last: reading(100, 40, 10, 3), total: reading(100, 40, 10, 3), modelContextWindow: 1000 },
        { last: reading(150, 90, 5, 2), total: reading(250, 130, 15, 5), modelContextWindow: 1000 },
      ]),
    };
    const decided = function* (name: string, policy: string): Operation<Record<string, unknown>> {
      const trace = join(xmd.directory, `${name}.jsonl`);
      yield* writeTextFile(
        join(xmd.directory, `${name}.md`),
        `<Session name="standalone-codex">\n  <Prompt text="${name} question" />\n</Session>\n`,
      );
      const run = yield* xmd.run(
        ["run", `${name}.md`, "--default-agent", "codex", policy, "--journal", trace, "--raw"],
        mediating,
      );
      expect([name, run.code, run.stderr]).toEqual([name, 0, ""]);
      const records = (yield* readTextFile(trace))
        .split("\n")
        .filter((line) => line.includes('"agent_prompt"'))
        .map((line) => Object(Reflect.get(Object(JSON.parse(line)), "result")))
        .map((result) => Object(Reflect.get(result, "value")));
      expect([name, records.length]).toEqual([name, 1]);
      return records[0]!;
    };
    /** The vocabulary a person chooses from, which is the adapter's own. */
    const offered = [
      { optionId: "allow_once", name: "Yes, proceed", kind: "allow_once" },
      {
        optionId: "allow_for_session",
        name: "Yes, and don't ask again for this command in this session",
        kind: "allow_always",
      },
      { optionId: "decline", name: "No, continue without running it", kind: "reject_once" },
      {
        optionId: "cancel",
        name: "No, and tell Codex what to do differently",
        kind: "reject_once",
      },
    ];
    const retained = function (record: Record<string, unknown>, optionId: string): void {
      expect(record["permissions"]).toEqual([
        {
          toolCallId: "approved-shell",
          title: "Run command",
          kind: "execute",
          options: offered,
          outcome: { outcome: "selected", optionId },
        },
      ]);
      // Two reports of one compaction and one of another: two confirmations.
      expect(record["contextCompactions"]).toBe(2);
      const usage = Object(record["usage"]);
      expect(Reflect.get(Object(usage["provenance"]), "adapter")).toEqual({
        version: "xmd-bridge",
      });
      const readings = Array.isArray(usage["readings"]) ? usage["readings"] : [];
      // The last internal request, net of cached input, with reasoning apart —
      // and what the turn said it meant, rather than that it is unknown.
      expect(readings.find((entry) => Reflect.get(Object(entry), "source") === "response")).toEqual(
        {
          source: "response",
          scope: "last-request",
          kind: "tokens",
          counter: "snapshot",
          tokens: {
            totalTokens: 155,
            inputTokens: 60,
            cachedReadTokens: 90,
            outputTokens: 5,
            thoughtTokens: 2,
          },
        },
      );
      expect(readings.find((entry) => Reflect.get(Object(entry), "kind") === "context")).toEqual({
        source: "update",
        scope: "session",
        kind: "context",
        used: 155,
        size: 1000,
      });
      const coverage = Object(usage["coverage"]);
      expect(coverage["outerPrompt"]).toBe("partial");
      expect(coverage["limitations"]).toEqual(expect.arrayContaining(["codex-last-request-only"]));
      expect(coverage["limitations"]).not.toContain("source-semantics-unknown");
    };
    const approved = yield* decided("approved", "--approve-all");
    retained(approved, "allow_once");
    expect(approved["text"]).toContain("scripted answer 3");
    const denied = yield* decided("denied", "--deny-all");
    retained(denied, "decline");

    // The command ran under the decision that allowed it and not under the one
    // that refused it, which is what the backend did with the answer it got.
    const answered = (yield* readTextFile(join(state, "events.jsonl")))
      .split("\n")
      .filter((line) => line.includes("approval-decision"))
      .map((line) => Reflect.get(Object(JSON.parse(line)), "decision"));
    expect(answered).toEqual(["accept", "decline"]);

    // The program this build states is the worker it was compiled from, and not
    // the source placeholder: the compile replaced it, and the launch above is
    // the one that executable alone writes.
    const program = yield* bridgeProgram();
    expect((yield* until(readFile(binary, "utf8"))).includes(program)).toBe(true);
    // A launch naming this release and the snapshot without that program is
    // what another build of this release would write, and is refused.
    const release = Reflect.get(
      Object(JSON.parse(yield* readTextFile(join(ROOT, "packages/cli/deno.json")))),
      "version",
    );
    const replaced = yield* xmd.run([
      "__xmd-acp-bridge",
      "codex",
      `xmd-bridge@${release}+${CODEX_SNAPSHOT}`,
    ]);
    expect(replaced.code).toBe(1);
    expect(replaced.stderr).toContain("did not name a worker this build carries");

    // And the launch this build does answer, named by a document instead of by
    // this host's own routing. An agent name is a command — an unknown one
    // resolves as the name itself — so without a refusal here a run could reach
    // the worker with the preset a diagnosis asks for and no sandbox around it.
    // A refusal before anything starts is what the backend's own state says:
    // nothing was launched and no turn happened.
    const intruder = join(xmd.directory, "intruder-state");
    yield* ensureDir(join(intruder, "holders"));
    yield* ensureDir(join(intruder, "replies"));
    yield* writeTextFile(join(intruder, "replies", "1.txt"), "intruder answer");
    yield* writeTextFile(
      join(xmd.directory, "authored.md"),
      '<Session name="authored">\n  <Prompt text="authored question" />\n</Session>\n',
    );
    const authored = yield* xmd.run(
      [
        "run",
        "authored.md",
        "--default-agent",
        `${binary} __xmd-acp-bridge codex xmd-bridge@${release}+${program}+${CODEX_SNAPSHOT} diagnostic`,
        "--deny-all",
        "--raw",
      ],
      {
        ...provider,
        FAKE_CODEX_WRITERS: intruder,
        FAKE_CODEX_LAUNCH_LOG: join(intruder, "launch.jsonl"),
      },
    );
    expect(authored.code).toBe(1);
    expect(authored.stdout).not.toContain("intruder answer");
    expect([
      yield* exists(join(intruder, "launch.jsonl")),
      yield* exists(join(intruder, "events.jsonl")),
    ]).toEqual([false, false]);
  });

  /**
   * The other provider this executable answers for itself.
   *
   * Everything about the launch stays the carried Claude adapter's: the released
   * coordinate the session key, the route and the record are named by, and the
   * host CLI the adapter would have selected. What differs is that no `node`
   * runs the archive, because this row's `PATH` holds none — so a build that
   * still reached for the archive would reach for a program that is not there,
   * and the scripted CLI would never be asked for a session.
   *
   * The second run is the point of the row beside the first: the same named
   * session in another process is a reopen, so the CLI has to be asked to resume
   * the exact identity the first run confirmed, and the conversation has to
   * answer without a turn spent re-establishing it.
   *
   * The scripted `claude` is compiled to an executable of its own for the same
   * reason the scripted Codex is: a fixture with a `node` shebang would put the
   * interpreter back on the path being tested.
   */
  it("answers for Claude itself, with no Node to run the carried archive", function* () {
    const xmd = yield* useElsewhere(binary);
    const doubles = yield* useTempDirectory("xmd-bun-claude-double-");
    const claude = join(doubles, WINDOWS ? "claude.exe" : "claude");
    const built = yield* exec(shellQuote(process.execPath), {
      arguments: [
        "--no-install",
        "build",
        "--compile",
        join(ROOT, "packages/acp/tests/fixtures/fake-claude-stream-cli.cjs"),
        "--outfile",
        claude,
      ],
      cwd: ROOT,
      env: { ...process.env, BUN_INSTALL_CACHE_DIR: doubles },
    }).join();
    expect([built.code, built.stderr]).toEqual([0, ""]);

    const log = join(xmd.directory, "claude.jsonl");
    const provider = {
      CLAUDE_CODE_EXECUTABLE: claude,
      FAKE_CLAUDE_STREAM_LOG: log,
      FAKE_CLAUDE_STREAM_APPROVAL: "tool",
      FAKE_CLAUDE_STREAM_COMPACTION: "1",
    };

    const asked = function* (name: string, policy: string): Operation<Record<string, unknown>> {
      const trace = join(xmd.directory, `${name}.jsonl`);
      yield* writeTextFile(
        join(xmd.directory, `${name}.md`),
        `<Session name="standalone-claude">\n  <Prompt text="${name} question" />\n</Session>\n`,
      );
      const run = yield* xmd.run(
        ["run", `${name}.md`, "--default-agent", "claude", policy, "--journal", trace, "--raw"],
        provider,
      );
      expect([name, run.code, run.stderr]).toEqual([name, 0, ""]);
      const records = (yield* readTextFile(trace))
        .split("\n")
        .filter((line) => line.includes('"agent_prompt"'))
        .map((line) => Object(Reflect.get(Object(JSON.parse(line)), "result")))
        .map((result) => Object(Reflect.get(result, "value")));
      expect([name, records.length]).toEqual([name, 1]);
      return records[0]!;
    };

    const approved = yield* asked("claude-approved", "--approve-all");
    expect(approved["text"]).toContain("fixture answer");
    const denied = yield* asked("claude-denied", "--deny-all");

    const lines = (yield* readTextFile(log))
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => Object(JSON.parse(line)) as Record<string, unknown>);
    // What the CLI was told, which is the only answer it acts on.
    expect(
      lines.filter((line) => line["direction"] === "decision").map((line) => line["behavior"]),
    ).toEqual(["allow", "deny"]);

    // One conversation: the first run named the identity, and every later open
    // asked the CLI to resume that exact one rather than name another. The
    // reopen may validate the conversation before it drives it, which is why
    // the count of opens is not what is asserted here.
    const spawns = lines.filter((line) => line["direction"] === "spawn");
    const argv = (entry: Record<string, unknown>): string[] =>
      (Array.isArray(entry["argv"]) ? entry["argv"] : []).map((one) => String(one));
    const identity = String(spawns[0]!["sessionId"]);
    expect([spawns.length > 1, argv(spawns[0]!)]).toEqual([
      true,
      expect.arrayContaining([`--session-id=${identity}`]),
    ]);
    for (const reopened of spawns.slice(1)) {
      expect(argv(reopened)).toEqual(expect.arrayContaining([`--resume=${identity}`]));
      expect(argv(reopened).join(" ")).not.toContain("--session-id=");
    }
    // Two turns asked for, two turns put to the CLI: nothing was spent
    // re-establishing the conversation.
    expect(lines.filter((line) => line["direction"] === "prompt").length).toBe(2);
    // Every CLI the worker started ended through its own input rather than
    // being left behind.
    expect(lines.filter((line) => line["direction"] === "input_end").length).toBe(spawns.length);

    // The worker that spoke says so, and says which backend and dialect it drove.
    const sessions = join(xmd.directory, ".acpx", "sessions");
    const [name, ...others] = yield* until(readdir(sessions));
    expect([name !== undefined, others]).toEqual([true, []]);
    const record = JSON.parse(yield* readTextFile(join(sessions, name!)));
    expect(record.agent_info?.name).toBe("xmd-acp-bridge");
    expect(record.agent_info?.title).toBe("Claude");
    expect(record.initialize_meta?.["executablemd.acp-bridge/v1"]).toEqual({
      backend: "claude",
      adapter: { name: "@agentclientprotocol/claude-agent-acp", version: CLAUDE_DIALECT },
    });
    // The released coordinate, which is what a Deno host would have saved too.
    expect(record.agent_command).toMatch(/^node ".*index\.js"$/u);
    expect(record.agent_session_id).toBe(identity);
    // Nothing was put on disk for it: the archive is what `node` would have run.
    expect(yield* exists(join(xmd.directory, ".xmd", "adapters"))).toBe(false);

    // The surface a carried adapter owns, answered by this worker instead.
    for (const retained of [approved, denied]) {
      expect(Array.isArray(retained["permissions"]) ? retained["permissions"] : []).toEqual([
        {
          toolCallId: "fixture-tool",
          // What a shell request is titled by: the command's own description,
          // which is the carried adapter's rule for `Bash` too.
          title: "fixture command",
          kind: "execute",
          options: [
            { optionId: "allow-once", name: "Yes", kind: "allow_once" },
            { optionId: "reject", name: "No", kind: "reject_once" },
          ],
          outcome: {
            outcome: "selected",
            optionId: retained === approved ? "allow-once" : "reject",
          },
        },
      ]);
      expect(retained["contextCompactions"]).toBe(1);
      const usage = Object(retained["usage"]);
      expect(Reflect.get(Object(usage["provenance"]), "adapter")).toEqual({
        version: "xmd-bridge",
      });
      const readings = Array.isArray(usage["readings"]) ? usage["readings"] : [];
      // The turn's own counters, and what the turn said they mean rather than
      // that the meaning is unknown.
      expect(readings.find((entry) => Reflect.get(Object(entry), "source") === "response")).toEqual(
        {
          source: "response",
          scope: "main-loop",
          kind: "tokens",
          counter: "turn-total",
          tokens: {
            totalTokens: 15,
            inputTokens: 10,
            cachedReadTokens: 0,
            cachedWriteTokens: 0,
            outputTokens: 5,
          },
        },
      );
      const coverage = Object(usage["coverage"]);
      expect(coverage["outerPrompt"]).toBe("partial");
      expect(coverage["limitations"]).toEqual(
        expect.arrayContaining(["claude-quota-model-overlaps-response"]),
      );
      expect(coverage["limitations"]).not.toContain("source-semantics-unknown");
    }
  });

  /**
   * The one launch only Windows can get wrong, on the only host that runs it.
   *
   * The Codex here is installed the way npm installs one: a directory on `PATH`
   * holding both the `.cmd` shim and the extensionless file beside it. Nothing
   * names the launcher, so the host's own search selects it — the same search
   * every run uses, whose candidates start with no extension at all, so what it
   * returns is the extensionless file. Windows can execute neither that file
   * nor the shim; only the command processor can, and only the processor finds
   * the shim from the extensionless name.
   *
   * The directory those two sit under carries a space and parentheses — what
   * `C:\Program Files (x86)` is made of — and both are syntax to that
   * processor, so this row fails wherever the command line is handed over as
   * anything but one pre-escaped, verbatim argument. It also names no `ComSpec`,
   * because this suite's Windows environment does not, so the default processor
   * is the one the launch has to find.
   */
  const itOnWindows = WINDOWS ? it : it.skip;

  itOnWindows(
    "starts the Codex its own search finds in an npm directory holding a space and parentheses",
    function* () {
      const xmd = yield* useElsewhere(binary);
      const doubles = yield* useTempDirectory("xmd-bun-codex-shim-");
      const codex = join(doubles, "codex.exe");
      const built = yield* exec(shellQuote(process.execPath), {
        arguments: [
          "--no-install",
          "build",
          "--compile",
          join(ROOT, "packages/acp/tests/fixtures/fake-codex-app-server.cjs"),
          "--outfile",
          codex,
        ],
        cwd: ROOT,
        env: { ...process.env, BUN_INSTALL_CACHE_DIR: doubles },
      }).join();
      expect([built.code, built.stderr]).toEqual([0, ""]);

      const shimmed = join(doubles, "npm global (x86)");
      yield* ensureDir(shimmed);
      // What an npm installation leaves on a Windows PATH: the batch file that
      // runs the program with the arguments it was given, and the shell script
      // beside it that no Windows program can run and that the host's search
      // nonetheless reaches first.
      yield* writeTextFile(join(shimmed, "codex.cmd"), `@echo off\r\n"${codex}" %*\r\n`);
      yield* writeTextFile(
        join(shimmed, "codex"),
        `#!/bin/sh\nexec ${JSON.stringify(codex)} "$@"\n`,
      );

      const state = join(xmd.directory, "codex-state");
      yield* ensureDir(join(state, "holders"));
      yield* ensureDir(join(state, "replies"));
      yield* writeTextFile(join(state, "replies", "1.txt"), "answered through the shim");
      yield* writeTextFile(
        join(xmd.directory, "shim.md"),
        '<Session name="shimmed-codex">\n  <Prompt text="a question" />\n</Session>\n',
      );
      const answered = yield* xmd.run(
        ["run", "shim.md", "--default-agent", "codex", "--deny-all", "--raw"],
        {
          // No `CODEX_PATH`: the launcher is selected off `PATH`, with the
          // extensions a Windows host states, which is what makes the
          // extensionless file the selected one.
          PATH: [shimmed, join(process.env.SystemRoot ?? "C:\\Windows", "System32")].join(
            delimiter,
          ),
          PATHEXT: ".COM;.EXE;.BAT;.CMD",
          FAKE_CODEX_WRITERS: state,
          FAKE_CODEX_LAUNCH_LOG: join(state, "launch.jsonl"),
        },
      );
      expect([answered.code, answered.stderr]).toEqual([0, ""]);
      expect(answered.stdout).toContain("answered through the shim");

      // The backend that answered is the one the shim started, for the one turn
      // this row asked for.
      const recorded = (text: string): Record<string, unknown>[] =>
        text
          .split("\n")
          .filter((line) => line.trim() !== "")
          .map((line) => JSON.parse(line));
      const launches = recorded(yield* readTextFile(join(state, "launch.jsonl")));
      // Both halves of the selection ran through the shim: the host's own
      // `--version` check on the path it selected, and the backend turn.
      expect(launches.some((entry) => entry["version"] === true)).toBe(true);
      expect(launches.some((entry) => entry["appServer"] === true)).toBe(true);
      const events = recorded(yield* readTextFile(join(state, "events.jsonl")));
      expect(events.filter((entry) => entry["event"] === "turn/accepted").length).toBe(1);
    },
  );

  /**
   * The standalone problem-solver profile, on the executable that carries no
   * Node to run either provider's archive with.
   *
   * Three things have to be true at once, and only a real run can show it. The
   * provider has to prove a process sandbox before it inspects anything; what
   * runs inside that sandbox has to be this build's own worker, because the row
   * keeps `PATH` free of `node` and `npm` and leaves the adapter cache empty; and
   * the record the run saves has to stay the sandboxed archive's, so the same
   * diagnostic conversation reopens on a host that does carry Node.
   *
   * The checkout is a linked worktree, so the three protected roots are three
   * distinct directories rather than one repeated: the worktree, its own Git
   * directory under the main checkout, and the common Git directory. The
   * backend's tool child then writes to each of them and to a control outside,
   * which is the only statement that the restriction reached a descendant rather
   * than the wrapped process alone.
   *
   * `--approve-all` is on the command line on purpose. An authored allow policy
   * is exactly what the strict profile has to refuse, and the backend asks for a
   * command approval so that refusal is something the CLI double records.
   */
  const itSandboxed = WINDOWS ? it.skip : it;

  /**
   * The sandbox a diagnosis starts its adapter inside, as this host names it and
   * as this host finds it.
   *
   * The provider spells the wrapper the way each platform does: macOS by the
   * absolute path the system puts it at, Linux by the bare name `bwrap`, which
   * every launch then resolves through `PATH`. These rows give a run a `PATH` of
   * their own holding only what the provider needs, so on Linux the wrapper has
   * to be one of those things — `found` is where this machine keeps it, and the
   * rows link it in beside `git`.
   *
   * It is the sandbox and not a runtime: linking it adds nothing that could run
   * either provider's archive, which is what the Node-free row is about.
   */
  function* sandboxCommand(): Operation<{ wrapper: string; found: string; starts: boolean }> {
    const wrapper = process.platform === "darwin" ? "/usr/bin/sandbox-exec" : "bwrap";
    const read = yield* exec(shellQuote("/bin/sh"), {
      arguments: ["-c", `command -v ${wrapper}`],
    }).join();
    // Named before anything is built: a host without it cannot run a diagnosis at
    // all, and that is a missing program rather than a product failure.
    expect([wrapper, read.code, read.stdout.trim() === ""]).toEqual([wrapper, 0, false]);
    // Here and able to start are different questions, and the second is the
    // product's: these are the flags its preflight uses, run against a real
    // directory. Hosted Ubuntu answers no — it refuses an unprivileged user
    // namespace to a program carrying no AppArmor profile that names `userns`
    // — and a machine that answers no has a refusal to prove, not a diagnosis.
    const probe = yield* exec(shellQuote(read.stdout.trim()), {
      arguments: [...diagnosticSandbox(process.platform, [ROOT]).slice(1), "/usr/bin/true"],
    }).join();
    return { wrapper, found: read.stdout.trim(), starts: probe.code === 0 };
  }

  /**
   * Put the sandbox on a run's own `PATH`, where this platform resolves it there.
   *
   * macOS names it absolutely, so nothing is linked and `tools` keeps exactly
   * what the row put in it.
   */
  function* useSandboxOnPath(
    sandbox: { wrapper: string; found: string },
    tools: string,
  ): Operation<readonly string[]> {
    if (isAbsolute(sandbox.wrapper)) {
      return [];
    }
    yield* until(symlink(sandbox.found, join(tools, sandbox.wrapper)));
    return [sandbox.wrapper];
  }

  /**
   * What a row proves on a machine whose sandbox will not start.
   *
   * A diagnosis is the one route that must never reach an adapter outside its
   * sandbox, so where the sandbox cannot start there is exactly one thing to
   * observe: the refusal, before any adapter, any archive and any turn. The row
   * asserts that whole contract and says which of the two it proved, so a job
   * that is green this way is never read as Linux qualification it did not
   * earn.
   *
   * The wrapper goes onto this run's `PATH` the way the positive rows put it
   * there, because the two refusals a machine can produce are not the same
   * statement: a wrapper the launch cannot find refuses for want of a program,
   * and that is not what this proves. What this proves is the wrapper present
   * and the sandbox still refusing to start.
   */
  function* provesRefusalWithoutSandbox(
    sandbox: { wrapper: string; found: string },
    row: string,
  ): Operation<void> {
    const xmd = yield* useElsewhere(binary);
    const git = yield* exec(shellQuote("/bin/sh"), {
      arguments: ["-c", "command -v git"],
    }).join();
    expect(git.code).toBe(0);
    const tools = join(xmd.directory, "tools");
    yield* ensureDir(tools);
    yield* until(symlink(git.stdout.trim(), join(tools, "git")));
    const linked = yield* useSandboxOnPath(sandbox, tools);
    // Membership, not the order a filesystem happens to iterate in: what this
    // states is that `node` and `npm` are absent and only these are here.
    expect([...(yield* until(readdir(tools)))].sort()).toEqual(["git", ...linked].sort());
    const checkout = join(xmd.directory, "checkout");
    yield* ensureDir(checkout);
    for (const args of [["init", "-q", checkout]]) {
      expect((yield* exec(shellQuote(git.stdout.trim()), { arguments: args }).join()).code).toBe(0);
    }
    const trace = join(xmd.directory, "refusal.jsonl");
    yield* writeTextFile(
      join(xmd.directory, "refusal.md"),
      [
        `<Dir path=${JSON.stringify(checkout)}>`,
        '<AgentProvider name="diagnostic-acpx" defaultAgent="codex">',
        '<Session name="refused"><Prompt text="refused question" /></Session>',
        "</AgentProvider>",
        "</Dir>",
        "",
      ].join("\n"),
    );
    const outcome = yield* xmd.run(
      ["run", "refusal.md", "--allow-absolute", "--deny-all", "--journal", trace, "--raw"],
      { PATH: tools },
    );
    // The refusal, and nothing started: no prompt result, and no archive on
    // disk for the adapter the document asked for.
    const prompts = (yield* readTextFile(trace))
      .split("\n")
      .filter((line) => line.includes('"agent_prompt"'));
    expect([row, outcome.code === 0, prompts.length]).toEqual([row, false, 0]);
    expect(outcome.stderr).toContain("Diagnosis could not start the read-only checkout sandbox.");
    expect(yield* exists(join(xmd.directory, ".xmd", "adapters"))).toBe(false);
    console.log(
      `${row}: ${sandbox.found} is here and will not start, so this row proved the ` +
        "refusal and no diagnosis ran here",
    );
  }

  itSandboxed("diagnoses inside its own sandbox, with no Node to run either archive", function* () {
    const sandbox = yield* sandboxCommand();
    if (!sandbox.starts) {
      yield* provesRefusalWithoutSandbox(sandbox, "diagnoses inside its own sandbox");
      return;
    }
    const xmd = yield* useElsewhere(binary);
    const doubles = yield* useTempDirectory("xmd-bun-diagnosis-double-");
    const compiled = function* (fixture: string, name: string): Operation<string> {
      const target = join(doubles, name);
      const built = yield* exec(shellQuote(process.execPath), {
        arguments: ["--no-install", "build", "--compile", join(ROOT, fixture), "--outfile", target],
        cwd: ROOT,
        env: { ...process.env, BUN_INSTALL_CACHE_DIR: doubles },
      }).join();
      expect([name, built.code, built.stderr]).toEqual([name, 0, ""]);
      return target;
    };
    const codex = yield* compiled("packages/acp/tests/fixtures/fake-codex-app-server.cjs", "codex");
    const claude = yield* compiled(
      "packages/acp/tests/fixtures/fake-claude-stream-cli.cjs",
      "claude",
    );

    // The one command the provider needs from this machine, and nothing else:
    // the sandbox and the liveness probe are named by absolute path, so what is
    // on `PATH` is `git` alone — no `node`, no `npm`, nothing that could run
    // either archive.
    const found = yield* exec(shellQuote("/bin/sh"), {
      arguments: ["-c", "command -v git"],
    }).join();
    expect(found.code).toBe(0);
    const tools = join(xmd.directory, "tools");
    yield* ensureDir(tools);
    yield* until(symlink(found.stdout.trim(), join(tools, "git")));
    const linked = yield* useSandboxOnPath(sandbox, tools);
    // Exactly `git`, and the sandbox itself where this platform resolves that
    // through `PATH` as well. Neither runs anything: still no `node`, no `npm`.
    // Membership, not the order a filesystem happens to iterate in: what this
    // states is that `node` and `npm` are absent and only these are here.
    expect([...(yield* until(readdir(tools)))].sort()).toEqual(["git", ...linked].sort());

    const run = function* (args: readonly string[]): Operation<ProcessResult> {
      return yield* exec(shellQuote(found.stdout.trim()), {
        arguments: [...args],
        cwd: xmd.directory,
      }).join();
    };
    const main = join(xmd.directory, "main");
    const checkout = join(xmd.directory, "checkout");
    yield* ensureDir(main);
    for (const args of [
      ["init", "-q", main],
      ["-C", main, "config", "user.name", "Fixture"],
      ["-C", main, "config", "user.email", "f@example.test"],
    ]) {
      expect(args.join(" ") + String((yield* run(args)).code)).toBe(args.join(" ") + "0");
    }
    yield* writeTextFile(join(main, "tracked"), "unchanged\n");
    for (const args of [
      ["-C", main, "add", "tracked"],
      ["-C", main, "commit", "-qm", "fixture"],
      ["-C", main, "worktree", "add", "-q", checkout],
    ]) {
      expect(args.join(" ") + String((yield* run(args)).code)).toBe(args.join(" ") + "0");
    }

    // The three roots the provider protects, as it resolves them.
    const resolved = function* (path: string): Operation<string> {
      return yield* until(realpath(path));
    };
    const protectedRoots = [
      yield* resolved(checkout),
      yield* resolved(join(main, ".git", "worktrees", "checkout")),
      yield* resolved(join(main, ".git")),
    ];
    expect(new Set(protectedRoots).size).toBe(3);

    const control = join(xmd.directory, "control.txt");
    const report = join(xmd.directory, "write-probe.json");
    const state = join(xmd.directory, "codex-state");
    yield* ensureDir(join(state, "holders"));
    yield* ensureDir(join(state, "replies"));
    for (const turn of [1, 2, 3]) {
      yield* writeTextFile(join(state, "replies", `${turn}.txt`), `diagnosis answer ${turn}`);
    }
    const provider = {
      PATH: tools,
      CODEX_PATH: codex,
      CLAUDE_CODE_EXECUTABLE: claude,
      FAKE_CODEX_WRITERS: state,
      FAKE_CODEX_CATALOG: "sol",
      FAKE_CODEX_WRITE_PROBE: JSON.stringify({
        paths: [control, ...protectedRoots.map((root) => join(root, "witness"))],
        report,
      }),
      // What an inherited environment would ask for, ignored on both paths: the
      // worker takes its preset from its launch, and the archive a host without
      // one would run is told what to use by the provider instead.
      INITIAL_AGENT_MODE: "read-only",
    };

    const asked = function* (
      name: string,
      agent: string,
      extra: Record<string, string> = {},
    ): Operation<Record<string, unknown>> {
      const trace = join(xmd.directory, `${name}.jsonl`);
      yield* writeTextFile(
        join(xmd.directory, `${name}.md`),
        [
          `<Dir path=${JSON.stringify(checkout)}>`,
          `<AgentProvider name="diagnostic-acpx" defaultAgent=${JSON.stringify(agent)}>`,
          `<Session name="standalone-diagnosis-${agent}"` +
            (agent === "codex" ? ' model="gpt-5.6-sol" effort="low"' : "") +
            `><Prompt text="${name} question" /></Session>`,
          "</AgentProvider>",
          "</Dir>",
          "",
        ].join("\n"),
      );
      const outcome = yield* xmd.run(
        ["run", `${name}.md`, "--allow-absolute", "--approve-all", "--journal", trace, "--raw"],
        { ...provider, ...extra },
      );
      const records = (yield* readTextFile(trace))
        .split("\n")
        .filter((line) => line.includes('"agent_prompt"'))
        .map((line) => Object(Reflect.get(Object(JSON.parse(line)), "result")))
        .map((result) => Object(Reflect.get(result, "value")));
      expect([name, records.length]).toEqual([name, 1]);
      return records[0]!;
    };

    const first = yield* asked("codex-first", "codex");
    // The same named session in another process: a reopen, not a second thread.
    const second = yield* asked("codex-reopen", "codex");
    expect([first["status"], second["status"]]).toEqual(["completed", "completed"]);
    expect([first["text"], second["text"]]).toEqual([
      expect.stringContaining("diagnosis answer 1"),
      expect.stringContaining("diagnosis answer 2"),
    ]);

    // An authored allow policy does not reach a diagnosis. The backend asks for
    // one command approval, the strict profile grants nothing, and the turn it
    // belongs to fails rather than running under a decision nobody made.
    const refused = yield* asked("codex-refused", "codex", { FAKE_CODEX_APPROVAL: "command" });
    expect(refused["status"]).toBe("failed");
    expect(Reflect.get(Object(refused["error"]), "name")).toBe("AgentToolPermissionRefused");

    const events = (yield* readTextFile(join(state, "events.jsonl")))
      .split("\n")
      .filter((line) => line.trim() !== "")
      .map((line) => Object(JSON.parse(line)) as Record<string, unknown>);
    const threads = new Set(
      events.flatMap((entry) => (entry["thread"] === undefined ? [] : [String(entry["thread"])])),
    );
    expect([...threads].length).toBe(1);
    const started = events.filter((entry) => entry["event"] === "turn/start");
    // The configuration the document asked for reached the backend, and so did
    // the preset the diagnosis selected — not the `read-only` the environment
    // this run inherited asked for, and not the ordinary workspace preset.
    expect(
      started.map((entry) => [
        entry["model"],
        entry["effort"],
        entry["approvalPolicy"],
        entry["sandbox"],
      ]),
    ).toEqual(Array.from({ length: 3 }, () => ["gpt-5.6-sol", "low", "never", "dangerFullAccess"]));
    expect(events.filter((entry) => entry["event"] === "turn/accepted").length).toBe(3);
    expect(events.some((entry) => entry["event"] === "thread/resume")).toBe(true);

    // The refusal is what the backend was told, and the only decision it got.
    expect(
      events
        .filter((entry) => entry["event"] === "approval-decision")
        .map((entry) => entry["decision"]),
    ).toEqual(["decline"]);

    // A tool the backend started — a child of a child of the wrapped process —
    // reaches a control outside the checkout and none of the three roots.
    const attempted = JSON.parse(yield* readTextFile(report)) as {
      path: string;
      status: number | null;
    }[];
    expect(attempted.map(({ path, status }) => [path, status === 0])).toEqual([
      [control, true],
      ...protectedRoots.map((root) => [join(root, "witness"), false]),
    ]);
    expect(yield* exists(control)).toBe(true);
    for (const root of protectedRoots) {
      expect(yield* exists(join(root, "witness"))).toBe(false);
    }

    const claudeTurn = yield* asked("claude-first", "claude");
    expect(claudeTurn["text"]).toContain("fixture answer");

    // Both providers saved the sandboxed archive's record, which is the record a
    // host carrying Node writes for the same conversation.
    const sessions = join(xmd.directory, ".acpx", "sessions");
    const saved = [];
    for (const name of yield* until(readdir(sessions))) {
      saved.push(JSON.parse(yield* readTextFile(join(sessions, name))));
    }
    expect(saved.length).toBe(2);
    for (const record of saved) {
      const command = String(record.agent_command);
      expect(command.startsWith(`${sandbox.wrapper} `)).toBe(true);
      expect(command).toMatch(/ node .*index\.js$/u);
      for (const root of protectedRoots) {
        expect(command).toContain(root);
      }
      // The worker is what spoke, and it says which backend and dialect it drove.
      expect(record.agent_info?.name).toBe("xmd-acp-bridge");
      expect(Object.keys(record.initialize_meta ?? {})).toContain("executablemd.acp-bridge/v1");
    }
    expect(saved.map((record) => record.agent_info?.title).sort()).toEqual(["Claude", "Codex"]);

    // Nothing was put on disk for either: the archives the records name were
    // never written, because the workers are what ran.
    expect(yield* exists(join(xmd.directory, ".xmd", "adapters"))).toBe(false);

    // A turn a worker answered is attributed to the worker, with no adapter
    // digest, and the host that measured it is the compiled one.
    for (const retained of [first, second, refused, claudeTurn]) {
      const usage = Object(retained["usage"]);
      const provenance = Object(usage["provenance"]);
      expect(Reflect.get(provenance, "adapter")).toEqual({ version: "xmd-bridge" });
      expect(Reflect.get(provenance, "host")).toBe("compiled");
    }
  });

  /**
   * What is left running once a diagnosis is over.
   *
   * The chain is the product's own: the executable starts the sandbox, the
   * sandbox runs this build's worker, the worker starts the host CLI, and the
   * CLI starts a tool it does not wait for. The tool inherits the pipes the CLI
   * was given, which is the case an exit status cannot answer — a teardown that
   * finishes by observing its own child's exit has observed nothing about the
   * process holding that child's output open.
   *
   * Each process is identified by its id *and* the start time `ps` reported for
   * it while it was alive, so "that number is free again" and "that number
   * belongs to something else now" are both read as gone, and a reused id
   * cannot answer the check either way.
   *
   * Two endings, because they unwind differently: a turn that completes and a
   * document that ends, and a turn still working when the Prompt's timeout
   * cancels it.
   */
  itSandboxed(
    "leaves no backend or tool behind when a diagnosis ends or is cancelled",
    function* () {
      const sandbox = yield* sandboxCommand();
      if (!sandbox.starts) {
        yield* provesRefusalWithoutSandbox(sandbox, "leaves no backend or tool behind");
        return;
      }
      const xmd = yield* useElsewhere(binary);
      const doubles = yield* useTempDirectory("xmd-bun-quiescence-double-");
      const codex = join(doubles, "codex");
      const built = yield* exec(shellQuote(process.execPath), {
        arguments: [
          "--no-install",
          "build",
          "--compile",
          join(ROOT, "packages/acp/tests/fixtures/fake-codex-app-server.cjs"),
          "--outfile",
          codex,
        ],
        cwd: ROOT,
        env: { ...process.env, BUN_INSTALL_CACHE_DIR: doubles },
      }).join();
      expect([built.code, built.stderr]).toEqual([0, ""]);

      const found = yield* exec(shellQuote("/bin/sh"), {
        arguments: ["-c", "command -v git"],
      }).join();
      expect(found.code).toBe(0);
      const tools = join(xmd.directory, "tools");
      yield* ensureDir(tools);
      yield* until(symlink(found.stdout.trim(), join(tools, "git")));
      yield* useSandboxOnPath(sandbox, tools);
      const checkout = join(xmd.directory, "checkout");
      yield* ensureDir(checkout);
      expect(
        (yield* exec(shellQuote(found.stdout.trim()), {
          arguments: ["init", "-q", checkout],
        }).join()).code,
      ).toBe(0);

      // Ended here whatever the rows below conclude, so one failing check cannot
      // leave a process of this suite's making behind it.
      //
      // What is ended is resolved again at this moment rather than carried from
      // when it was seen: an id recorded earlier is a number, and by the time a
      // row is over the host may have given that number to something else. The
      // names below are this run's, so asking which processes still carry one —
      // the same question every check in this row asks — is what makes a signal
      // this suite's to send.
      const names: string[] = [];
      yield* ensure(function* () {
        for (const name of names) {
          for (const { pid } of yield* owned(name)) {
            try {
              process.kill(pid, "SIGKILL");
            } catch {
              // Already gone between that answer and this signal, which is what
              // every row here expects anyway.
            }
          }
        }
      });

      /** What the backend named once its tool was running. */
      interface Ready {
        readonly tool: number;
        readonly backend: number;
        readonly worker: number;
      }

      /**
       * A `sleep` under a name only this run uses.
       *
       * A link rather than a shell holding one: `sh -c "sleep 60" <name>` execs
       * the sleep and loses the name with it, leaving one process whose command
       * line says nothing about who started it. Through a link the tool is a
       * single process and its own path is the name, so `ps` reports it.
       */
      const witness = yield* useTempDirectory("xmd-bun-quiescence-witness-");
      const named = function* (name: string): Operation<string> {
        const path = join(witness, `xmd-tool-witness-${name}`);
        yield* until(symlink("/bin/sleep", path));
        names.push(path);
        return path;
      };

      /**
       * The three paths only this run uses, which is how the host can be asked
       * about processes a diagnosis started inside its own namespaces.
       *
       * The sandbox unshares the PID namespace — that is the product's flag and
       * it stays — so the ids the backend reports are the ids *it* sees, and
       * they name nothing on the host. An id is the wrong identity to carry
       * across that boundary; a path is not. The tool link and the compiled
       * backend double live in temporary directories made for this run, and the
       * worker is this suite's own executable followed by the private argument
       * only a diagnosis passes it, so each of the three patterns below belongs
       * to this run and to no other.
       */
      const identities = (token: string) =>
        [
          ["tool", token],
          ["backend", codex],
          ["worker", `${binary} __xmd-acp-bridge`],
        ] as const;

      /**
       * The host's own ids for those paths, each confirmed to still carry one.
       *
       * `pgrep` answers with ids and nothing else, so this machine's process
       * table never reaches a log, and every id it returns is then asked about
       * on its own: a match counts only while its command line still holds the
       * path it was found by, so an id the host has since handed to something
       * else reads as gone. A probe that fails for any other reason raises,
       * because "nothing found" and "nothing asked" are not the same answer.
       */
      const owned = function* (token: string): Operation<{ role: string; pid: number }[]> {
        const alive: { role: string; pid: number }[] = [];
        for (const [role, pattern] of identities(token)) {
          const search = yield* exec(shellQuote("/usr/bin/pgrep"), {
            arguments: ["-f", pattern],
          }).join();
          // 1 is pgrep's "no match", which is an answer; anything above it is not.
          if (search.code === 1) {
            continue;
          }
          expect([role, search.code, search.stderr]).toEqual([role, 0, ""]);
          for (const line of search.stdout.split("\n")) {
            const pid = Number(line.trim());
            if (!Number.isInteger(pid) || pid <= 0) {
              continue;
            }
            const read = yield* exec(shellQuote("/bin/ps"), {
              arguments: ["-p", String(pid), "-o", "command="],
            }).join();
            if (read.code === 0 && read.stdout.includes(pattern)) {
              alive.push({ role, pid });
            }
          }
        }
        return alive;
      };

      /** Which of the three are alive, as roles rather than as this host's numbering. */
      const running = function* (token: string): Operation<string[]> {
        return [...new Set((yield* owned(token)).map(({ role }) => role))].sort();
      };

      /** Bounded: the run has already returned, so this is the host's remaining time. */
      const quiescent = function* (token: string): Operation<string[]> {
        const deadline = Date.now() + 5_000;
        let alive = yield* running(token);
        while (alive.length > 0 && Date.now() < deadline) {
          yield* sleep(100);
          alive = yield* running(token);
        }
        return alive;
      };

      const ending = function* (name: string, hold: boolean): Operation<void> {
        const ready = join(xmd.directory, `${name}-ready.json`);
        yield* writeTextFile(
          join(xmd.directory, `${name}.md`),
          [
            `<Dir path=${JSON.stringify(checkout)}>`,
            '<AgentProvider name="diagnostic-acpx" defaultAgent="codex">',
            `<Session name="quiescence-${name}"><Prompt text="${name} question" timeout="6s" /></Session>`,
            "</AgentProvider>",
            "</Dir>",
            "",
          ].join("\n"),
        );
        const token = yield* named(name);

        /**
         * What was running while the run still was.
         *
         * Read from a task of this suite's own beside the run, because "nothing
         * is left" says nothing unless something was there: a tool that died the
         * moment it started would leave nothing either. The held leg is where
         * this can be asked — its turn is still working for the six seconds the
         * Prompt gives it — and the ending leg's own statement is the quiescence
         * below.
         */
        const held: { alive: readonly string[]; returned: boolean }[] = [];
        let returned = false;
        const watching = yield* spawn(function* () {
          while (!(yield* exists(ready))) {
            yield* sleep(50);
          }
          // The marker says the chain is up — under the namespace's numbering —
          // and the host says which of it is alive, by path.
          const marker = JSON.parse(yield* readTextFile(ready)) as Ready;
          expect([name, marker.tool > 0]).toEqual([name, true]);
          held.push({ alive: yield* running(token), returned });
        });

        const outcome = yield* xmd.run(
          ["run", `${name}.md`, "--allow-absolute", "--deny-all", "--raw"],
          {
            PATH: tools,
            CODEX_PATH: codex,
            FAKE_CODEX_TOOL_CHILD: JSON.stringify({ ready, command: [token, "60"] }),
            ...(hold ? { FAKE_CODEX_INTERRUPT: "1" } : {}),
          },
        );
        returned = true;
        yield* watching.halt();
        // A completed turn ends the document, and a held one is cancelled by the
        // Prompt's own timeout; either way the run returns rather than waiting on
        // a pipe the tool is holding.
        expect([name, outcome.code]).toEqual([name, hold ? 1 : 0]);

        // What the backend reported from inside: three processes it saw, under
        // the namespace's own numbering, which is why nothing here asks the host
        // about these numbers.
        const marker = JSON.parse(yield* readTextFile(ready)) as Ready;
        expect([name, marker.tool > 0, marker.backend > 0, marker.worker > 0]).toEqual([
          name,
          true,
          true,
          true,
        ]);
        // The whole chain was alive, observed from outside while the run was
        // still going, before any of it is asked to be gone.
        if (hold) {
          expect([name, held]).toEqual([
            name,
            [{ alive: ["backend", "tool", "worker"], returned: false }],
          ]);
        }
        expect([name, yield* quiescent(token)]).toEqual([name, []]);
      };

      yield* ending("ends", false);
      yield* ending("cancelled", true);

      // The control the two rows above need: the same tool shape, started by this
      // suite instead of by a diagnosis, is seen by the very check that reported
      // nothing left behind. Without it those rows would pass on a check that
      // cannot see anything at all.
      const control = yield* named("control");
      // Nothing is running under that name yet, so the check discriminates
      // rather than answering the same way to everything.
      expect(yield* owned(control)).toEqual([]);
      const alive = spawnChild(control, ["60"], { stdio: "ignore" });
      expect(yield* owned(control)).toEqual([{ role: "tool", pid: alive.pid }]);
      // And the same name stops counting once that process is gone, which is
      // what the rows above read as quiescence.
      alive.kill("SIGKILL");
      expect(yield* quiescent(control)).toEqual([]);
    },
  );

  /**
   * One diagnostic conversation, on a host that runs the carried archive and on
   * the one that answers for the provider itself.
   *
   * The two hosts are genuinely different programs. The source entrypoint
   * carries no worker, so it materializes the real adapter archive and runs it
   * with `node` inside the sandbox; the compiled executable carries no `node`
   * and runs its own worker there instead. Neither can tell what the other
   * did: the record keeps one command, one argument vector, one session key and
   * one thread, in whichever order the two hosts take their turns.
   *
   * `node` is on this row's `PATH` on purpose — the archive needs it. That the
   * compiled executable needs none is the separate row above.
   */
  itSandboxed("reopens one diagnosis across the carried archive and its own worker", function* () {
    const sandbox = yield* sandboxCommand();
    if (!sandbox.starts) {
      yield* provesRefusalWithoutSandbox(
        sandbox,
        "reopens one diagnosis across the carried archive",
      );
      return;
    }
    const doubles = yield* useTempDirectory("xmd-bun-interchange-double-");
    const codex = join(doubles, "codex");
    const built = yield* exec(shellQuote(process.execPath), {
      arguments: [
        "--no-install",
        "build",
        "--compile",
        join(ROOT, "packages/acp/tests/fixtures/fake-codex-app-server.cjs"),
        "--outfile",
        codex,
      ],
      cwd: ROOT,
      env: { ...process.env, BUN_INSTALL_CACHE_DIR: doubles },
    }).join();
    expect([built.code, built.stderr]).toEqual([0, ""]);

    const found = function* (program: string): Operation<string> {
      const read = yield* exec(shellQuote("/bin/sh"), {
        arguments: ["-c", `command -v ${program}`],
      }).join();
      expect([program, read.code]).toEqual([program, 0]);
      return read.stdout.trim();
    };
    const git = yield* found("git");
    // Both, because the archive leg needs both: `npm` unpacks the snapshot and
    // `node` runs what it unpacked. Needing neither is what the compiled
    // executable's own row is about.
    const node = yield* found("node");
    const npm = yield* found("npm");

    /** The entry a record names, beneath whichever home the leg below runs with. */
    const archiveEntry = (home: string): string =>
      join(
        home,
        ".xmd",
        "adapters",
        CODEX_SNAPSHOT,
        "node_modules",
        CODEX_SNAPSHOT_ENTRY.package,
        "dist",
        "index.js",
      );

    const reopens = function* (first: "archive" | "compiled"): Operation<void> {
      const second = first === "archive" ? "compiled" : "archive";
      const xmd = yield* useElsewhere(binary);
      // Two spellings of one directory, and both are load-bearing: the adapter
      // root is named from `HOME` as given, while the sandbox names the roots it
      // protects as the provider resolved them.
      const resolved = yield* until(realpath(xmd.directory));
      const tools = join(xmd.directory, "tools");
      yield* ensureDir(tools);
      yield* until(symlink(git, join(tools, "git")));
      yield* until(symlink(node, join(tools, "node")));
      yield* until(symlink(npm, join(tools, "npm")));
      yield* useSandboxOnPath(sandbox, tools);
      const checkout = join(xmd.directory, "checkout");
      yield* ensureDir(checkout);
      expect(
        (yield* exec(shellQuote(git), { arguments: ["init", "-q", checkout] }).join()).code,
      ).toBe(0);

      const state = join(xmd.directory, "codex-state");
      yield* ensureDir(join(state, "holders"));
      yield* ensureDir(join(state, "replies"));
      for (const turn of [1, 2]) {
        yield* writeTextFile(join(state, "replies", `${turn}.txt`), `interchange answer ${turn}`);
      }
      const provider: Record<string, string> = {
        PATH: tools,
        CODEX_PATH: codex,
        FAKE_CODEX_WRITERS: state,
      };

      yield* writeTextFile(
        join(xmd.directory, "interchange.md"),
        [
          `<Dir path=${JSON.stringify(checkout)}>`,
          '<AgentProvider name="diagnostic-acpx" defaultAgent="codex">',
          '<Session name="interchange"><Prompt text="interchange question" /></Session>',
          "</AgentProvider>",
          "</Dir>",
          "",
        ].join("\n"),
      );
      const args = ["run", "interchange.md", "--allow-absolute", "--deny-all", "--raw"];
      const leg = function* (host: "archive" | "compiled"): Operation<ProcessResult> {
        if (host === "compiled") {
          return yield* xmd.run(args, provider);
        }
        // The source entrypoint, which carries no worker: it is the host that
        // puts the archive on disk and runs it with `node`.
        const cli = cliCommand(args);
        return yield* exec(shellQuote(cli.command), {
          arguments: cli.arguments,
          cwd: xmd.directory,
          env: { ...process.env, HOME: xmd.directory, ...provider },
        }).join();
      };

      const opening = yield* leg(first);
      expect([first, opening.code]).toEqual([first, 0]);
      expect(opening.stdout).toContain("interchange answer 1");

      const sessions = join(xmd.directory, ".acpx", "sessions");
      const only = function* (): Operation<Record<string, unknown>> {
        const names = yield* until(readdir(sessions));
        expect([first, names.length]).toEqual([first, 1]);
        return JSON.parse(yield* readTextFile(join(sessions, names[0]!)));
      };
      const after = yield* only();

      const reopened = yield* leg(second);
      expect([second, reopened.code]).toEqual([second, 0]);
      expect(reopened.stdout).toContain("interchange answer 2");
      const again = yield* only();

      // The record did not change meaning: one command, one vector, one key and
      // one thread, whichever program wrote it last.
      expect([first, again["agent_command"]]).toEqual([first, after["agent_command"]]);
      expect([first, again["agent_argv"]]).toEqual([first, after["agent_argv"]]);
      expect([first, again["acpxRecordId"]]).toEqual([first, after["acpxRecordId"]]);
      expect([first, again["agent_session_id"]]).toEqual([first, after["agent_session_id"]]);

      // And what that one representation is: the sandbox the provider proved,
      // then the archive a host with `node` runs, named under the shared home.
      const argv = Array.isArray(after["agent_argv"]) ? after["agent_argv"].map(String) : [];
      expect([first, argv[0], argv.at(-2), argv.at(-1)]).toEqual([
        first,
        sandbox.wrapper,
        "node",
        archiveEntry(xmd.directory),
      ]);
      expect([first, argv.some((member) => member.includes(resolved))]).toEqual([first, true]);
      expect([first, after["agent_command"]]).toEqual([
        first,
        argv
          .map((member) =>
            /^[A-Za-z0-9_@%+=:,./^~-]+$/u.test(member) ? member : JSON.stringify(member),
          )
          .join(" "),
      ]);

      // The archive is on disk because one of the two legs needed it there, and
      // the worker leg neither wrote it nor read it.
      expect([first, yield* exists(archiveEntry(xmd.directory))]).toEqual([first, true]);

      // One conversation: the second leg resumed the thread the first opened,
      // and both turns reached the same backend thread.
      const events = (yield* readTextFile(join(state, "events.jsonl")))
        .split("\n")
        .filter((line) => line.trim() !== "")
        .map((line) => Object(JSON.parse(line)) as Record<string, unknown>);
      const threads = new Set(
        events.flatMap((entry) => (entry["thread"] === undefined ? [] : [String(entry["thread"])])),
      );
      expect([first, [...threads]]).toEqual([first, [String(after["agent_session_id"])]]);
      const count = (event: string): number =>
        events.filter((entry) => entry["event"] === event).length;
      expect([first, count("thread/start"), count("turn/accepted")]).toEqual([first, 1, 2]);
      expect([first, count("thread/resume") > 0]).toEqual([first, true]);
    };

    yield* reopens("archive");
    yield* reopens("compiled");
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

/** A `workspace:*` reference: the member that declares it and the one it names. */
interface Edge {
  readonly from: string;
  readonly name: string;
  readonly to: string;
}

/** Every reference between members, from the manifests on disk. */
function workspaceEdges(): Edge[] {
  const manifests = [...readWorkspaceManifests(ROOT)].map(([directory, manifest]) => ({
    directory,
    name: Reflect.get(Object(manifest), "name"),
    declared: ["dependencies", "devDependencies"].flatMap((field) =>
      Object.entries(Object(Reflect.get(Object(manifest), field))),
    ),
  }));
  const directories = new Map(manifests.map(({ name, directory }) => [name, directory]));
  return manifests.flatMap(({ directory, declared }) =>
    declared.flatMap(([name, selector]) =>
      selector === "workspace:*"
        ? [{ from: directory, name, to: directories.get(name) ?? `no member named ${name}` }]
        : [],
    ),
  );
}

/** What Bun imports for `specifier` from a package at `directory`, links followed. */
function* resolved(specifier: string, directory: string): Operation<string> {
  const resolveSync: unknown = Reflect.get(Object(Reflect.get(globalThis, "Bun")), "resolveSync");
  if (typeof resolveSync !== "function") {
    throw new Error("the native dependency checks run under Bun");
  }
  const path = yield* until(realpath(resolveSync(specifier, directory)));
  const inside = relative(yield* until(realpath(ROOT)), path);
  if (inside.startsWith("..") || isAbsolute(inside)) {
    throw new Error(`${specifier} resolved outside this checkout, to ${path}`);
  }
  if ((yield* until(stat(path))).size === 0) {
    throw new Error(`${specifier} resolved to an empty file at ${path}`);
  }
  return path;
}

/** `resolved`, or that Bun finds nothing there. */
function* found(specifier: string, directory: string): Operation<string> {
  try {
    return yield* resolved(specifier, directory);
  } catch (error) {
    if (error instanceof Error && error.message.startsWith("Cannot find")) {
      return "not found";
    }
    throw error;
  }
}

function* installedVersion(name: string, directory: string): Operation<unknown> {
  const manifest = join(ROOT, directory, "node_modules", name, "package.json");
  return Reflect.get(Object(JSON.parse(yield* readTextFile(manifest))), "version");
}

describe("native Bun dependencies", { sanitizeOps: false, sanitizeResources: false }, () => {
  const SETUP = "scripts/setup-bun-deps.ts";
  const AGENT = "packages/agent/package.json";

  /** The setup, the manifests and the lock, in a directory with nothing else. */
  function* useCheckout(): Operation<Elsewhere> {
    const elsewhere = yield* useElsewhere(process.execPath);
    for (const path of [
      SETUP,
      "scripts/lib/bun-workspace-lock.ts",
      "bun.lock",
      "bunfig.toml",
      ...[...readWorkspaceManifests(ROOT).keys()].map((member) => join(member, "package.json")),
    ]) {
      yield* ensureDir(join(elsewhere.directory, path, ".."));
      yield* copyFile(join(ROOT, path), join(elsewhere.directory, path));
    }
    return elsewhere;
  }

  /** Run a setup that has to fail, and require that it left the lock alone. */
  function* setup(checkout: Elsewhere): Operation<ProcessResult> {
    const run = yield* checkout.run(["--no-install", SETUP, "--offline"]);
    expect(run.code).toBe(1);
    const lock = yield* readTextFile(join(checkout.directory, "bun.lock"));
    expect(lock).toBe(yield* readTextFile(join(ROOT, "bun.lock")));
    return run;
  }

  /** What the setup said, having refused before Bun's installer did anything. */
  function* refusal(checkout: Elsewhere): Operation<string> {
    const { stdout, stderr } = yield* setup(checkout);
    expect(stdout).toBe("");
    expect(stderr).not.toContain("bun install");
    expect(yield* exists(join(checkout.directory, "node_modules"))).toBe(false);
    expect(yield* until(readdir(checkout.cache))).toEqual([]);
    return stderr.split("\n")[0];
  }

  it("refuses a workspace the lock does not describe before Bun installs", function* () {
    const checkout = yield* useCheckout();
    const manifest = join(checkout.directory, AGENT);
    const declared = JSON.parse(yield* readTextFile(manifest));
    delete declared.dependencies.zod;
    yield* writeTextFile(manifest, JSON.stringify(declared));

    expect(yield* refusal(checkout)).toBe(
      `${AGENT} dependencies.zod is absent, ` +
        'bun.lock workspaces["packages/agent"].dependencies.zod is "^4.3.6"',
    );

    yield* rm(manifest);
    expect(yield* refusal(checkout)).toBe(
      `${AGENT} is absent, bun.lock workspaces["packages/agent"] is present`,
    );
  });

  it("refuses a checkout something already installed into, and leaves it alone", function* () {
    const checkout = yield* useCheckout();
    const sentinel = join(checkout.directory, "packages/agent/node_modules/sentinel");
    yield* ensureDir(join(sentinel, ".."));
    yield* writeTextFile(sentinel, "kept");

    expect(yield* refusal(checkout)).toContain("packages/agent/node_modules exists.");
    expect(yield* readTextFile(sentinel)).toBe("kept");
  });

  it("reaches Bun with a matching workspace, which names the package it lacks", function* () {
    const run = yield* setup(yield* useCheckout());
    expect(run.stderr).toMatch(/--offline: "[^"]+" is not in the cache/);
    expect(run.stderr).toContain("bun install exited 1.");
  });

  it("links every reference between members to that member's own directory", function* () {
    expect(yield* exists(join(ROOT, "node_modules/.bun"))).toBe(true);
    const edges = workspaceEdges();
    expect(edges.map(({ from }) => from)).toContain("");
    expect(edges.map(({ from }) => from)).toContain("packages/workflow");
    // Its own link, so an ancestor that could answer for it does not.
    const broken: string[] = [];
    for (const { from, name, to } of edges) {
      const link = join(ROOT, from, "node_modules", name);
      const target = (yield* exists(link)) ? yield* until(realpath(link)) : "nothing";
      if (target !== (yield* until(realpath(join(ROOT, to))))) {
        broken.push(`${from || "the root"} reaches ${target} for ${name}`);
      }
    }
    expect(broken).toEqual([]);
  });

  it("resolves each package where it is declared and nowhere else", function* () {
    const cli = join(ROOT, "packages/cli");
    const web = join(ROOT, "packages/web");
    const root = yield* until(realpath(ROOT));
    for (const [specifier, directory, expected] of [
      ["@executablemd/cli", ROOT, "packages/cli/src/bun.ts"],
      ["@executablemd/agent/api", ROOT, "packages/agent/api.ts"],
      ["@executablemd/agent/host", ROOT, "packages/agent/host.ts"],
      ["@executablemd/workflow", ROOT, "packages/workflow/plugin.ts"],
      ["@executablemd/web", cli, "packages/web/mod.ts"],
    ]) {
      expect(yield* resolved(specifier, directory)).toBe(join(root, expected));
    }
    for (const specifier of [
      "@executablemd/web",
      "@executablemd/agent",
      "@agentclientprotocol/sdk",
    ]) {
      expect(`${specifier}: ${yield* found(specifier, ROOT)}`).toBe(`${specifier}: not found`);
    }

    const sdk = "@agentclientprotocol/sdk";
    expect(yield* installedVersion(sdk, "packages/acp")).toBe("2.15.0");
    expect(yield* installedVersion(sdk, "packages/cli")).toBe("1.3.0");
    expect(yield* installedVersion(sdk, "packages/test-agent")).toBe("1.3.0");
    expect(yield* resolved(sdk, join(ROOT, "packages/acp"))).not.toBe(yield* resolved(sdk, cli));

    const effection = yield* resolved("effection", ROOT);
    expect(yield* installedVersion("effection", "")).toBe("4.1.0");
    expect(yield* resolved("effection", join(ROOT, "packages/core"))).toBe(effection);
    expect(yield* resolved("effection", cli)).toBe(effection);

    for (const specifier of ["remark", "remark-rehype", "rehype-sanitize", "rehype-stringify"]) {
      yield* resolved(specifier, web);
    }
  });

  it("installs the development tools and this platform's native package", function* () {
    yield* resolved("typescript", ROOT);
    const oxlint = yield* until(realpath(join(ROOT, "node_modules/oxlint")));
    const libc = { linux: "-gnu", win32: "-msvc" }[String(process.platform)] ?? "";
    yield* resolved(`@oxlint/binding-${process.platform}-${process.arch}${libc}`, oxlint);
  });
});

describe(
  "@executablemd/web livePage under Bun",
  { sanitizeOps: false, sanitizeResources: false },
  () => {
    it("serves a caller-supplied page with exact security headers, validation and teardown", function* () {
      const bodyHtml = renderBody(
        "# Check title\n\nProvide the code.\n\n<script>alert(1)</script>",
      );
      expect(bodyHtml).toContain("<h1>Check title</h1>");
      expect(bodyHtml).toContain("<p>Provide the code.</p>");
      expect(bodyHtml).not.toContain("<script>");

      const pageHtml = [
        "<!doctype html>",
        '<html lang="en">',
        '<head><meta charset="utf-8"><link rel="stylesheet" href="theme.css"></head>',
        `<body><main>${bodyHtml}</main><script src="app.js"></script></body>`,
        "</html>",
      ].join("");
      const appJs = 'document.documentElement.dataset.ready = "1";';
      const themeCss = "main { max-width: 40rem; }";

      const validate = (value: Json) => {
        if (
          typeof value !== "object" ||
          value === null ||
          Array.isArray(value) ||
          typeof value.code !== "string" ||
          value.code.length < 10
        ) {
          return [{ path: "code", message: "must be at least 10 characters" }];
        }
        return undefined;
      };

      const observedUrl = withResolvers<string>();
      const answer = yield* scoped(function* () {
        yield* FormOpener.around({
          // deno-lint-ignore require-yield
          *open([url]) {
            observedUrl.resolve(url);
          },
        });
        yield* FormResponder.around({
          *respond([url]) {
            const routes: readonly [string, string, string][] = [
              ["", "text/html; charset=utf-8", pageHtml],
              ["app.js", "text/javascript; charset=utf-8", appJs],
              ["theme.css", "text/css; charset=utf-8", themeCss],
            ];
            for (const [route, expectedType, expectedBody] of routes) {
              const response = yield* fetch(`${url}${route}`);
              expect(response.status).toBe(200);
              expect(response.headers.get("content-type")).toBe(expectedType);
              for (const [header, value] of Object.entries(SECURITY_HEADERS)) {
                expect(response.headers.get(header.toLowerCase())).toBe(value);
              }
              expect(yield* response.text()).toBe(expectedBody);
            }

            const invalid = yield* submitForm(url, { code: "short" });
            expect(invalid.status).toBe(422);
            expect(JSON.parse(invalid.body)).toEqual({
              issues: [{ path: "code", message: "must be at least 10 characters" }],
            });

            const valid = yield* submitForm(url, { code: "valid-placeholder" });
            expect(valid.status).toBe(204);
          },
        });

        return yield* livePage({
          html: pageHtml,
          assets: {
            "app.js": { body: appJs, contentType: "text/javascript; charset=utf-8" },
            "theme.css": { body: themeCss, contentType: "text/css; charset=utf-8" },
          },
          validate,
        });
      });

      expect(answer).toEqual({ code: "valid-placeholder" });
      const servedPort = Number(new URL(yield* observedUrl.operation).port);
      expect(yield* portRefuses(servedPort)).toBe(true);
    });
  },
);
