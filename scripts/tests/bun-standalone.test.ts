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
 * The REPL rows need a POSIX terminal, so on Windows this suite runs no terminal
 * engine. The two settlement rows ask whether an invocation that owns
 * subprocesses ever fails to return. They read process groups and process state
 * to answer, and hold the executable by its own handle so that a run wedged in
 * its own shutdown is reported at the row's deadline instead of being waited on.
 * Windows owns a child through an addon and a helper program instead, so they
 * run on POSIX and the row above them covers what Windows stops.
 *
 * The suite builds one executable and every row but the incomplete build's runs
 * it. The file is only read; what a row writes lands in its own directory.
 *
 * A second group reads the dependencies all of that was built from: what
 * `scripts/setup-bun-deps.ts` refuses, and where the installed packages lead.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { bundleTestModule, runCli, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { spawn as spawnChild, spawnSync } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { cp, readdir, readFile, realpath, stat } from "node:fs/promises";
import { delimiter, isAbsolute, join, relative } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { fetch } from "@effectionx/fetch";
import { copyFile, ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { timebox } from "@effectionx/timebox";
import { ensure, scoped, sleep, until, withResolvers } from "effection";
import type { Operation } from "effection";

import {
  allocate,
  focusing,
  focusPtyDraft,
  leaveRepl,
  replOpened,
  settledEntry,
  showing,
} from "../../packages/cli/tests/support/pty.ts";
import {
  ended,
  printedLocation,
  replFilesJourney,
  replGitJourney,
  replRepositoryJourney,
} from "../../packages/cli/tests/support/repl-files-journey.ts";
import type { ReplCommand } from "../../packages/cli/tests/support/repl-files-journey.ts";
import {
  replIssuesAdoptionJourney,
  replIssuesJourney,
} from "../../packages/cli/tests/support/repl-issues-journey.ts";
import { replManagedReplayJourney } from "../../packages/cli/tests/support/repl-managed-replay-journey.ts";
import { replMountsJourney } from "../../packages/cli/tests/support/repl-mounts-journey.ts";
import { replPullRequestJourney } from "../../packages/cli/tests/support/repl-pull-request-journey.ts";
import { replPushJourney } from "../../packages/cli/tests/support/repl-push-journey.ts";
import type { Json } from "../../packages/web/src/json.ts";
import { livePage } from "../../packages/web/src/live-page.ts";
import { renderBody } from "../../packages/web/src/markdown.ts";
import { FormOpener } from "../../packages/web/src/opener.ts";
import { SECURITY_HEADERS } from "../../packages/web/src/page.ts";
import { FormResponder, submitForm } from "../../packages/web/src/responder.ts";
import { portRefuses } from "../../packages/web/tests/server-support.ts";
import { expectPackagedPlan } from "./packaged-plan-catalog.ts";
import { compiledFormDispatchCases } from "./component-form-dispatch-cases.ts";
import { compiledPlanCases } from "./support/compiled-plan-cases.ts";
import { compiledPluginCases } from "./support/compiled-plugin-cases.ts";
import { bridgedProvenance, bridgedUsageJourney } from "./support/bridged-usage-journey.ts";
import {
  agentJourney,
  attachedServicesJourney,
  builtInsJourney,
  documentTargetsJourney,
  guideJourney,
  inlineDocumentJourney,
  secretDetectionJourney,
  valueRootJourney,
} from "./support/compiled-document-journeys.ts";
import {
  failFastJourney,
  fetchJourney,
  loadedCopyJourney,
  progressiveOutputJourney,
  repositoryCompositionJourney,
} from "./support/compiled-smoke-journeys.ts";
import { failingTestDiagnostics } from "./support/compiled-test-diagnostics.ts";
import { isolatedEnvironment as environment, isolatedHome } from "./support/compiled-xmd.ts";
import type { CompiledXmd } from "./support/compiled-xmd.ts";
import { bridgeProgram, compileBun } from "../lib/compile-bun.ts";
import { EMBEDDED_ASSETS, PACKAGED_DOCUMENTS, PREPARED_NOTICES } from "../lib/compile.ts";
import { documentationProbe } from "../lib/documentation-probe.ts";
import { queryProbe } from "../lib/query-probe.ts";
import { readWorkspaceManifests } from "../setup-bun-deps.ts";
import { embeddedAdapterIdentities } from "../../packages/acp/embedded-adapters.ts";
import { verifyBunCredentialLauncher } from "../../packages/cli/tests/support/bun-credential-launcher.ts";
import { checkoutOf, repositorySlot } from "@executablemd/git/deno";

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

/** Two texts the published terminal engine's measurement cache gave one width (#1216). */
const SHORT = "synthetic sample synthetic sample synthetic sample 022aa2";
const LONG =
  "synthetic sample synthetic sample synthetic sample synthetic sample synthetic sample 01fda4";

/** Bytes only the terminal producer's inputs hold: the local patch, the recipe, and Bun's encoder and host. */
const TERMINAL_PRODUCER_MARKERS = [
  "clayterm_copy_text_key",
  "codeload.github.com/bombshell-dev/tty",
  "xmd-tty-brotli-encoder",
  "unexpected encoder parameters",
];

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

/** Prepare one real checkout under a disposable home. */
function gitFixture(args: readonly string[], directory: string): string {
  const result = spawnSync("git", [...args], {
    cwd: directory,
    encoding: "utf8",
    env: {
      ...environment(directory),
      ...(process.env.PATH === undefined ? {} : { PATH: process.env.PATH }),
      GIT_CONFIG_GLOBAL: join(directory, "missing-global-config"),
      GIT_CONFIG_SYSTEM: join(directory, "missing-system-config"),
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      GIT_AUTHOR_NAME: "Fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.invalid",
      GIT_COMMITTER_NAME: "Fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    },
  });
  if (result.status !== 0) {
    throw new Error(`git fixture command failed with status ${result.status}`);
  }
  return result.stdout.trim();
}

interface Elsewhere {
  /** Where a row runs: a directory with no checkout above it. */
  readonly directory: string;
  /** The package cache a row starts with, empty unless something was installed. */
  readonly cache: string;
  /** Bun's own settings, for a run that reaches neither npm nor this machine's cache. */
  readonly packages: Record<string, string>;
  run(
    args: readonly string[],
    extra?: Record<string, string>,
    cwd?: string,
    timeout?: number,
  ): Operation<ProcessResult>;
}

function* build(assets?: readonly string[]): Operation<string> {
  const binary = join(yield* useTempDirectory("xmd-bun-standalone-"), WINDOWS ? "xmd.exe" : "xmd");
  yield* compileBun({ output: binary, ...(assets === undefined ? {} : { assets }) });
  return binary;
}

/**
 * Compile a scripted provider CLI, so that no row needs the interpreter its
 * shebang names.
 */
function* compileDouble(fixture: string, output: string, cache: string): Operation<void> {
  const built = yield* exec(shellQuote(process.execPath), {
    arguments: [
      "--no-install",
      "build",
      "--compile",
      join(ROOT, "packages/acp/tests/fixtures", fixture),
      "--outfile",
      output,
    ],
    cwd: ROOT,
    env: { ...process.env, BUN_INSTALL_CACHE_DIR: cache },
  }).join();
  expect([built.code, built.stderr]).toEqual([0, ""]);
}

/** The release this checkout builds, as the executable names itself. */
function* releaseVersion(): Operation<string> {
  const manifest: unknown = JSON.parse(yield* readTextFile(join(ROOT, "packages/cli/deno.json")));
  return String(Reflect.get(Object(manifest), "version"));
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
    *run(args, extra = {}, cwd = directory, timeout = TIMEOUT) {
      const attempt = yield* timebox(timeout, () =>
        exec(shellQuote(binary), {
          arguments: [...args],
          cwd,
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

/** The executable as the cases shared with the Deno `dist/xmd` suites run it. */
function* useCompiled(binary: string): Operation<CompiledXmd> {
  const xmd = yield* useElsewhere(binary);
  const settings = Object.entries({ PATH: xmd.directory, ...xmd.packages }).map(
    ([name, value]) => `${name}=${shellQuote(value)}`,
  );
  return {
    directory: xmd.directory,
    binary,
    run: (args, { cwd, env, timeout } = {}) => xmd.run(args, env, cwd, timeout),
    source: (args, { cwd = xmd.directory, env, timeout } = {}) =>
      runCli([...args], {
        cwd,
        env: { ...isolatedHome(xmd.directory), ...xmd.packages, ...env },
        timeout,
      }).join(),
    line: (args) => [...settings, ...[binary, ...args].map(shellQuote)].join(" "),
  };
}

/** How long a settlement row waits for the invocation to reach its command. */
const STARTUP_BOUND = 30_000;

/** How long a forced stop has to bring the invocation's own output to an end. */
const STOP_BOUND = 5_000;

/** What the document puts around the capture its command settled with. */
const CAPTURE_OPEN = "CAPTURE-BEGIN";
const CAPTURE_CLOSE = "CAPTURE-END";

/** What a launched invocation came to, once its own output had ended with it. */
interface Closed {
  readonly code: number | null;
  readonly signal: string | null;
}

/** One invocation a settlement row holds by its own handle. */
interface Launched {
  /** The invocation's own id. No other id is ever signalled. */
  readonly pid: number;
  /** Each channel's text so far. */
  output(): { readonly stdout: string; readonly stderr: string };
  /**
   * What the handle itself says about the invocation right now.
   *
   * Read straight off the native handle, so a report can carry it with no
   * subprocess standing between the row and its own failure.
   */
  state(): string;
  /**
   * Wait up to `within` ms for this invocation to close, or answer nothing.
   *
   * The wait is on a handle's event, not on the launch, so a deadline that
   * expires leaves the invocation exactly where it was and the row still
   * holding it. Nothing here can unwind the launch, which is the whole point:
   * the row has to be able to report a hang.
   */
  settle(within: number): Operation<Closed | undefined>;
  /** Ask it to stop the way a keyboard does. */
  interrupt(): void;
}

/**
 * Launch the executable and hold its own handle for the row.
 *
 * The suite's `run` is the right shape for a command that finishes: it hands the
 * launch to `@effectionx/process` and bounds the whole thing with `timebox`. A
 * row about an invocation that might never finish cannot use it. Cancelling that
 * race unwinds the launch, and the pinned finalizer there signals and then waits
 * on the output pumps with no deadline of its own — so a run wedged in its own
 * shutdown would wedge the row that was trying to report it. Escalating is not
 * the finalizer's either, so a shutdown stuck behind its own `SIGTERM` handler
 * would swallow the one it is sent.
 *
 * `scripts/lib/bun-producer-process.ts` already owns a bounded POSIX group for
 * the producers, but it ends the whole process when settlement cannot be proved
 * ([DEC-039](../../specs/decisions.md#dec-039-separate-bun-checkouts-prepare-fresh-verify-transfers-and-build-xmd-offline)).
 * That is right for a producer holding scratch somebody is about to delete, and
 * wrong here, where it would take the test runner down with the report.
 *
 * So this holds the handle itself. Every wait below is bounded, every signal
 * goes to this handle's own id rather than to a group, and a document's own
 * processes are only ever read — never signalled — so no failure path can reach
 * them and none of this can make an assertion pass.
 */
function* useLaunched(
  binary: string,
  args: readonly string[],
  xmd: Elsewhere,
): Operation<Launched> {
  let out = "";
  let err = "";
  const fromStdout = new TextDecoder();
  const fromStderr = new TextDecoder();
  const closed = withResolvers<Closed>();
  let settled: Closed | undefined;
  // Declared before the cleanup below and assigned after it: `yield* ensure` is
  // itself a suspension, so an invocation that existed before its release was
  // registered could be stranded by a halt landing in between.
  let child: ChildProcess | undefined;

  const onStdout = (bytes: Uint8Array): void => {
    out += fromStdout.decode(bytes, { stream: true });
  };
  const onStderr = (bytes: Uint8Array): void => {
    err += fromStderr.decode(bytes, { stream: true });
  };
  // `close`, and nothing else: the process having ended says nothing about the
  // output it was given, and that output is what these rows are about.
  const onClose = (code: number | null, signal: string | null): void => {
    settled = { code, signal };
    closed.resolve(settled);
  };
  // A launch that never happened closes through this instead, so every wait
  // below still has an end.
  const onError = (error: Error): void => {
    err += `${error.message}\n`;
    onClose(null, null);
  };

  /**
   * Exit and close are different events, and the gap between them is this
   * suite's whole subject: a process can be gone while output it handed on is
   * still open. In that gap the machine may already have given its number to
   * somebody else, so nothing is signalled by number. `ChildProcess.kill`
   * delivers through the handle's own reference and answers `false` once that
   * has gone, and `exitCode`/`signalCode` say the same thing before it is
   * asked. One `SIGKILL` and no escalation, so the single-delivery limit on a
   * handle never applies.
   */
  function* forceStop(handle: ChildProcess): Operation<string> {
    // `SIGKILL`, not `SIGTERM`: this runs when an invocation is already failing
    // to finish, and the shutdown that is failing is the one a `SIGTERM` would
    // be delivered to.
    const delivery =
      handle.exitCode === null && handle.signalCode === null
        ? handle.kill("SIGKILL")
          ? "SIGKILL delivered"
          : "SIGKILL reached nothing"
        : `it had already exited (code ${handle.exitCode}, signal ${handle.signalCode})`;
    const ended = yield* timebox(STOP_BOUND, () => closed.operation);
    if (!ended.timeout) {
      return `${delivery}, and it closed`;
    }
    // Something this row does not own still holds that output open. Whatever
    // was going to be reported has already been taken, so the read handles go
    // now rather than leaving the row attached to writers it cannot reach.
    handle.stdout?.destroy();
    handle.stderr?.destroy();
    return `${delivery}, and its output was still open ${STOP_BOUND}ms later`;
  }

  // The finalizer owns forced cleanup, and is the only thing that calls it.
  // Effection releases a scope once — on success, on a row's failure and on a
  // halt from outside — so one attempt exists and there is no second one to
  // reconcile with it. A row never asks for cleanup, so no report can race one.
  yield* ensure(function* () {
    if (child === undefined) {
      return;
    }
    try {
      // Reported, never thrown: a row that reaches here with an invocation
      // still open is already carrying its own error, and that is the one worth
      // keeping.
      if (settled === undefined) {
        console.error(`stopping the invocation this row left running: ${yield* forceStop(child)}`);
      }
    } finally {
      child.stdout?.off("data", onStdout);
      child.stderr?.off("data", onStderr);
      child.off("error", onError);
      child.off("close", onClose);
    }
  });

  child = spawnChild(binary, [...args], {
    detached: true,
    cwd: xmd.directory,
    env: { ...environment(xmd.directory), ...xmd.packages },
    stdio: "pipe",
  });
  child.stdout?.on("data", onStdout);
  child.stderr?.on("data", onStderr);
  child.on("error", onError);
  child.on("close", onClose);

  // A launch with no id is a launch that did not happen, and every id below is
  // this one. Refusing here keeps that out of the rows, where a placeholder
  // would be read back as a process and signalled as one.
  const handle = child;
  const pid = handle.pid;
  if (pid === undefined) {
    throw new Error(`the standalone executable reported no process id for ${args.join(" ")}`);
  }
  return {
    pid,
    output: () => ({
      stdout: out + fromStdout.decode(undefined, { stream: true }),
      stderr: err + fromStderr.decode(undefined, { stream: true }),
    }),
    state: () =>
      settled === undefined
        ? `exit code ${handle.exitCode}, signal ${handle.signalCode}, output still open`
        : `closed with code ${settled.code} and signal ${settled.signal}`,
    *settle(within) {
      if (settled !== undefined) {
        return settled;
      }
      const ended = yield* timebox(within, () => closed.operation);
      return ended.timeout ? undefined : ended.value;
    },
    interrupt: () => {
      handle.kill("SIGINT");
    },
  };
}

/** What one channel carried, delimited, for a failure that has to say what it saw. */
function delimited(output: { readonly stdout: string; readonly stderr: string }): string {
  return ["--- stdout ---", output.stdout, "--- stderr ---", output.stderr, "--- end ---"].join(
    "\n",
  );
}

/** What the document rendered between its own delimiters. */
function captureIn(rendered: string): string {
  const from = rendered.indexOf(CAPTURE_OPEN);
  const to = rendered.indexOf(CAPTURE_CLOSE, from + CAPTURE_OPEN.length);
  if (from < 0 || to < 0) {
    throw new Error(`the command's capture is not delimited in ${JSON.stringify(rendered)}`);
  }
  return rendered.slice(from + CAPTURE_OPEN.length, to);
}

/** How long an interrupted invocation has to return before the row reports it. */
const CANCELLATION_BOUND = 20_000;

/**
 * How long a signalled group has to disappear.
 *
 * Bounded rather than instantaneous: a group ends together, so the kernel may
 * still be reaping one member as the invocation that owned it returns.
 */
const SETTLEMENT_BOUND = 5_000;

/** Where a settlement row's own processes write what they did. */
const RECORD = "settlement.txt";

/** How long the grandchild of a completing run outlives its parent. */
const LINGER = 3;

/** What one listed process is, for a row asking whether its own are gone. */
interface Listed {
  /** The process group it belongs to, which for an owned child is its own id. */
  readonly group: number;
  /** It has ended and is waiting to be reaped, which is settled, not running. */
  readonly ended: boolean;
}

/**
 * Every process this machine lists, by id.
 *
 * One `ps` rather than one call per id: asking about an id nothing is using is
 * an error on one of these targets and silence on another, while the whole
 * table answers every question a row has at once. A zombie is a process that
 * has ended and has not been waited for, so `Z` is settled rather than running
 * — the POSIX command owner of
 * [DEC-039](../../specs/decisions.md#dec-039-separate-bun-checkouts-prepare-fresh-verify-transfers-and-build-xmd-offline)
 * filters the same state for the same reason.
 */
function* processes(): Operation<Map<number, Listed>> {
  const listed = yield* scoped(function* () {
    // The table is this row's own question, not something it is displaying, so
    // it stops here instead of reaching the suite's output.
    yield* Stdio.around({
      // deno-lint-ignore require-yield
      *stdout() {},
      // deno-lint-ignore require-yield
      *stderr() {},
    });
    return yield* exec("ps", {
      arguments: ["-A", "-o", "pid=", "-o", "pgid=", "-o", "stat="],
      env: { ...process.env, LC_ALL: "C" },
    }).join();
  });
  if (listed.code !== 0) {
    throw new Error(`ps exited ${listed.code}: ${listed.stderr}`);
  }
  const table = new Map<number, Listed>();
  for (const line of listed.stdout.split("\n")) {
    const columns = /^(\d+)\s+(\d+)\s+(\S+)/.exec(line.trim());
    if (columns !== null) {
      table.set(Number(columns[1]), {
        group: Number(columns[2]),
        ended: columns[3].startsWith("Z"),
      });
    }
  }
  return table;
}

/** Which of these processes is still running, in the order they were given. */
function* stillRunning(ids: readonly number[]): Operation<number[]> {
  const table = yield* processes();
  const live: number[] = [];
  for (const id of ids) {
    const listed = table.get(id);
    if (listed !== undefined && !listed.ended) {
      live.push(id);
    }
  }
  return live;
}

/** The same question, given a bounded chance to come back empty. */
function* waitForSettlement(ids: readonly number[]): Operation<number[]> {
  const deadline = Date.now() + SETTLEMENT_BOUND;
  let live = yield* stillRunning(ids);
  while (live.length > 0 && Date.now() < deadline) {
    yield* sleep(50);
    live = yield* stillRunning(ids);
  }
  return live;
}

/**
 * Wait for the record the invocation's own processes write, with every line a
 * row needs before it can act.
 *
 * This is how a settlement row knows the command ran at all: assertions about
 * processes that never started would otherwise pass on an invocation that did
 * nothing, and an interrupt would land on nothing to interrupt.
 */
function* waitForRecord(path: string, required: readonly string[]): Operation<string> {
  const deadline = Date.now() + STARTUP_BOUND;
  let written = "";
  for (;;) {
    written = (yield* exists(path)) ? yield* readTextFile(path) : "";
    if (required.every((line) => written.includes(line))) {
      return written;
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `the invocation never recorded ${JSON.stringify(required)}; it wrote ${JSON.stringify(written)}`,
      );
    }
    yield* sleep(50);
  }
}

/** One process id the record names, by the word that introduces it. */
function recordedId(record: string, label: string): number {
  const line = record.split("\n").find((entry) => entry.startsWith(`${label} `));
  const id = Number(line?.slice(label.length + 1).trim());
  if (!Number.isInteger(id)) {
    throw new Error(`the record names no ${label}: ${JSON.stringify(record)}`);
  }
  return id;
}

/**
 * Write one settlement row's document and the two scripts beneath it.
 *
 * `/bin/sh` and `/bin/sleep` by absolute path because the row's `PATH` holds
 * nothing but its own directory: the subject is the executable's process
 * ownership, not a shell it managed to find.
 *
 * The document renders the status its command settled with and, between its own
 * delimiters, exactly what `exec` reported that command's standard output to
 * have carried. The delimiters matter: the run also forwards each chunk to its
 * own output as it arrives, so an undelimited assertion would be answered by
 * the forwarded copy and would say nothing about what the command settled with.
 */
function* writeSettlement(
  xmd: Elsewhere,
  scripts: { readonly child: readonly string[]; readonly grandchild: readonly string[] },
): Operation<void> {
  yield* writeTextFile(join(xmd.directory, "grandchild.sh"), `${scripts.grandchild.join("\n")}\n`);
  yield* writeTextFile(join(xmd.directory, "child.sh"), `${scripts.child.join("\n")}\n`);
  yield* writeTextFile(
    join(xmd.directory, "settling.md"),
    [
      "```js eval",
      'import { exec } from "@executablemd/runtime";',
      `const outcome = yield* exec({ command: ${JSON.stringify([
        "/bin/sh",
        join(xmd.directory, "child.sh"),
      ])} });`,
      "```",
      "",
      "exit {outcome.exitCode}",
      "",
      CAPTURE_OPEN,
      "{outcome.stdout}",
      CAPTURE_CLOSE,
      "",
    ].join("\n"),
  );
}

describe("standalone Bun xmd", { sanitizeOps: false, sanitizeResources: false }, () => {
  let binary: string;
  // Reading a process group and a process's state is POSIX. Windows owns a
  // child through the addon and helper program the build carries, which the row
  // above these covers.
  const itOnPosix = WINDOWS ? it.skip : it;

  beforeAll(function* () {
    binary = yield* build();
  });

  compiledFormDispatchCases(function* () {
    const xmd = yield* useElsewhere(binary);
    return {
      directory: xmd.directory,
      *run(args) {
        const result = yield* xmd.run(args);
        return { code: result.code ?? 1, output: result.stdout + result.stderr };
      },
    };
  });

  compiledPlanCases(() => useCompiled(binary));
  compiledPluginCases(() => useCompiled(binary));

  // The journeys `scripts/smoke-*.ts` runs against the Deno binary. The three
  // whose documents run `bash` name the system's commands by POSIX paths.
  itOnPosix("forwards a command's output while the run is still going", function* () {
    yield* progressiveOutputJourney(yield* useCompiled(binary));
  });

  itOnPosix("ends the document and the process when a command fails", function* () {
    yield* failFastJourney(yield* useCompiled(binary));
  });

  itOnPosix("holds a managed checkout against a second run, then publishes", function* () {
    yield* repositoryCompositionJourney(yield* useCompiled(binary));
  });

  it("reads the declaration a separately loaded core made", function* () {
    yield* loadedCopyJourney(yield* useCompiled(binary), bundleTestModule);
  });

  it("requests once through <Fetch> and binds the detached response", function* () {
    yield* fetchJourney(yield* useCompiled(binary));
  });

  // The documents the `smoke` job's own steps run with the Deno binary. The four
  // suites run `sh` or `bash` blocks.
  itOnPosix("passes every chapter of the smoke-test guide", function* () {
    yield* guideJourney(yield* useCompiled(binary));
  });

  itOnPosix("connects two attached services and stops both", function* () {
    yield* attachedServicesJourney(yield* useCompiled(binary));
  });

  itOnPosix("passes core's own documents with no search path", function* () {
    yield* builtInsJourney(yield* useCompiled(binary));
  });

  itOnPosix("reaches its own test agent from xmd run through ACPX", function* () {
    yield* agentJourney(yield* useCompiled(binary));
  });

  it("runs an inline document and leaves nothing behind", function* () {
    yield* inlineDocumentJourney(yield* useCompiled(binary));
  });

  it("refuses a credential unless secret detection is turned off", function* () {
    yield* secretDetectionJourney(yield* useCompiled(binary));
  });

  it("prints a value root's JSON result", function* () {
    yield* valueRootJourney(yield* useCompiled(binary));
  });

  it("describes a document's targets and runs only the one selected", function* () {
    yield* documentTargetsJourney(yield* useCompiled(binary));
  });

  it("answers the documentation probe a release runs", function* () {
    const xmd = yield* useCompiled(binary);
    yield* documentationProbe((args, cwd) => xmd.run(args, { cwd }));
  });

  it("selects and renders with the query engine it carries", function* () {
    const xmd = yield* useElsewhere(binary);
    yield* queryProbe((args, cwd) => xmd.run(args, {}, cwd));
    expect(yield* until(readdir(xmd.cache))).toEqual([]);
  });

  it("selects and renders with the query engine from the source entrypoint", function* () {
    const xmd = yield* useElsewhere(binary);
    yield* queryProbe((args, cwd) =>
      runCli(args, { cwd, env: { ...environment(xmd.directory), ...xmd.packages } }).join(),
    );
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

  it("runs real managed Git work with an isolated HOME", function* () {
    const xmd = yield* useElsewhere(binary);
    const seed = join(xmd.directory, "seed");
    const remote = join(xmd.directory, "remote.git");
    const locator = pathToFileURL(remote).href;
    gitFixture(["init", "--initial-branch=main", seed], xmd.directory);
    yield* writeTextFile(join(seed, "tracked.md"), "tracked\n");
    gitFixture(["add", "tracked.md"], seed);
    gitFixture(["commit", "-m", "tracked"], seed);
    gitFixture(["clone", "--bare", seed, remote], xmd.directory);
    const document = join(xmd.directory, "probe.md");
    yield* writeTextFile(
      document,
      `<Repository name="managed" url=${JSON.stringify(locator)} as="selected" />\n`,
    );

    const result = yield* xmd.run(["run", document, "--raw"], {
      PATH: process.env.PATH ?? "",
    });

    expect(result.code).toBe(0);
    const root = join(xmd.directory, ".xmd", "repositories");
    const slot = repositorySlot(root, locator, "managed");
    const checkout = checkoutOf(slot);
    expect(gitFixture(["show", "HEAD:tracked.md"], checkout)).toBe("tracked");
    expect((yield* until(readdir(join(root, "locks", "repository")))).length > 0).toBe(true);
    expect(result.stderr).toBe("");
  });

  it("starts the standalone credential helper outside the checkout", function* () {
    const xmd = yield* useElsewhere(binary);
    yield* verifyBunCredentialLauncher(
      {
        runtime: "bun-compiled",
        platform: WINDOWS ? "windows" : "unix",
        execPath: binary,
      },
      xmd.directory,
      environment(xmd.directory),
    );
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
    const catalog = yield* xmd.run(["syntax", "--json", "--include", xmd.directory]);
    expect(catalog.code).toBe(0);
    const entries = JSON.parse(catalog.stdout).categories.flatMap(
      (category: { entries: unknown[] }) => category.entries,
    );
    yield* expectPackagedPlan(entries);
  });

  it("embeds the prepared notices and no terminal producer input", function* () {
    expect(PREPARED_NOTICES).toEqual([
      "packages/cli/generated/tty/NOTICE.txt",
      "packages/core/markdown-boundary-NOTICE.txt",
      "packages/cli/ghostty-vt-NOTICE.txt",
    ]);
    const bytes = yield* until(readFile(binary));
    for (const path of PREPARED_NOTICES) {
      const notice = yield* readTextFile(join(ROOT, path));
      expect([path, bytes.includes(notice)]).toEqual([path, true]);
    }
    for (const marker of TERMINAL_PRODUCER_MARKERS) {
      expect([marker, bytes.includes(marker)]).toEqual([marker, false]);
    }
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

  it("runs a Plugin installed from a local npm tarball", function* () {
    const xmd = yield* useElsewhere(binary);
    const plugin = join(xmd.directory, "plugin");
    const name = "@xmd-rehearsal/local-plugin";
    yield* ensureDir(plugin);
    yield* writeTextFile(
      join(plugin, "package.json"),
      JSON.stringify({ name, version: "1.0.0", type: "module", exports: "./plugin.mjs" }),
    );
    yield* copyFile(
      join(ROOT, "packages/cli/tests/fixtures/plugins/external.mjs"),
      join(plugin, "plugin.mjs"),
    );

    const archive = "xmd-rehearsal-local-plugin-1.0.0.tgz";
    const bun = shellQuote(process.execPath);
    const env = { ...environment(xmd.directory), ...xmd.packages };
    yield* exec(bun, {
      arguments: [
        "--no-env-file",
        "pm",
        "pack",
        "--ignore-scripts",
        "--destination",
        xmd.directory,
      ],
      cwd: plugin,
      env,
    }).expect();
    yield* writeTextFile(
      join(xmd.directory, "package.json"),
      JSON.stringify({ private: true, dependencies: { [name]: "file:./" + archive } }),
    );
    yield* exec(bun, {
      arguments: ["--no-env-file", "install", "--ignore-scripts"],
      cwd: xmd.directory,
      env,
    }).expect();

    yield* writeTextFile(join(xmd.directory, "document.md"), "installed plugin probe");
    const stock = yield* xmd.run(["run", "document.md", "--raw"]);
    expect(stock.code).toBe(0);
    expect(stock.stdout.trim()).toBe("installed plugin probe");
    expect(stock.stderr).toBe("");

    const selected = yield* xmd.run([`--plugin=${name}`, "run", "document.md", "--raw"]);
    expect(selected.code).toBe(0);
    expect(selected.stdout).toBe(stock.stdout);
    expect(selected.stderr).toContain("external-fixture: loaded");
    expect(selected.stderr).toContain("external-fixture: installed for run");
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

    yield* ensureDir(join(xmd.directory, "packages/extension"));
    yield* ensureDir(join(xmd.directory, "vacant"));
    yield* writeTextFile(join(xmd.directory, "doc.md"), "root-result\n");
    yield* writeTextFile(
      join(xmd.directory, "packages/extension/package.json"),
      '{ "type": "module", "main": "./plugin.js" }\n',
    );
    yield* writeTextFile(
      join(xmd.directory, "packages/extension/plugin.js"),
      announcingPlugin("extension-directory"),
    );
    yield* writeTextFile(
      join(xmd.directory, "packages/extension.js"),
      announcingPlugin("extension-sibling"),
    );
    yield* writeTextFile(join(xmd.directory, "vacant/notes.txt"), "no module here\n");
    yield* writeTextFile(join(xmd.directory, "vacant.js"), announcingPlugin("vacant-sibling"));

    const loaded = yield* xmd.run(["--plugin=./packages/extension", "run", "doc.md", "--raw"]);
    expect(loaded.code).toBe(0);
    expect(loaded.stdout.trim()).toBe("root-result");
    expect(loaded.stderr).toContain("extension-directory: loaded");
    expect(loaded.stderr).toContain("extension-directory: installed for run");
    expect(loaded.stderr).not.toContain("extension-sibling");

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
   * Nothing is abandoned here and nothing escapes: an ordinary run, the command
   * it owns, and that command's own child holding the standard output it
   * inherited.
   *
   * `@effectionx/process` detaches a command into a process group of its own,
   * which the command's children in turn inherit, so the grandchild is as owned
   * as the command is. The invocation's boundary is the command's `close` — the
   * command having exited *and* both the standard output and standard error it
   * was handed having ended — so an inherited stream a descendant still holds
   * open is exactly what would stop an ordinary run from ever returning. Exit
   * and close are separate events and this is the gap between them. It is the
   * streams and not the descendants that the boundary is about: one that closes
   * them and keeps running leaves the run free to return.
   *
   * That is the case here. The grandchild inherits the command's standard output
   * — that one stream is what it holds — outlives the command by three seconds
   * and writes while it does, so
   * the line is in what `exec` reported the command produced — read between the
   * document's own delimiters, because the run forwards the same bytes to its
   * own output as they arrive and an undelimited match would be answered by
   * that copy instead. The run can only have come back at all once the
   * grandchild released the stream by ending.
   *
   * Neither process traps a signal or leaves the group: a descendant written to
   * escape would be this row's to end rather than the run's, which is SI12's
   * boundary in `packages/cli/tests/stdin-cli.test.ts`.
   */
  itOnPosix("returns once its owned command and the output it handed on have ended", function* () {
    const xmd = yield* useElsewhere(binary);
    const record = shellQuote(join(xmd.directory, RECORD));
    yield* writeSettlement(xmd, {
      child: [
        `echo "child $$" >> ${record}`,
        `/bin/sh ${shellQuote(join(xmd.directory, "grandchild.sh"))} &`,
        `echo "grandchild $!" >> ${record}`,
        "echo CHILD-OUT",
      ],
      grandchild: [
        `echo "grandchild-started $$" >> ${record}`,
        `/bin/sleep ${LINGER}`,
        // Written to the standard output this process inherited from the
        // command, seconds after the command itself exited.
        "echo GRANDCHILD-LATE",
        "/bin/sleep 1",
        `echo "grandchild-ended $$" >> ${record}`,
      ],
    });

    const launched = yield* useLaunched(binary, ["run", "settling.md", "--raw"], xmd);
    const closed = yield* launched.settle(TIMEOUT);
    if (closed === undefined) {
      // Taken before anything else happens. Nothing on this path starts a
      // process: a process table that failed would replace the deadline this
      // row is reporting, and one that stalled would push the report past it.
      // The handle already says everything a hang needs said.
      const seen = `${launched.state()}. It had written:\n${delimited(launched.output())}`;
      throw new Error(`the run did not finish within ${TIMEOUT}ms (${seen})`);
    }
    const output = launched.output();

    expect(output.stderr).toBe("");
    expect([closed.code, closed.signal]).toEqual([0, null]);
    expect(output.stdout).toContain("exit 0");

    // What `exec` reported, not what the run forwarded: the grandchild's line
    // is inside the capture the document delimited.
    const captured = captureIn(output.stdout);
    expect(captured).toContain("CHILD-OUT");
    expect(captured).toContain("GRANDCHILD-LATE");

    // Both processes really ran, so neither assertion above is about something
    // that never started, and the grandchild reached its own end.
    const written = yield* readTextFile(join(xmd.directory, RECORD));
    expect(written).toContain("grandchild-started");
    expect(written).toContain("grandchild-ended");
    // And both are gone now that the invocation has returned.
    expect(
      yield* waitForSettlement([recordedId(written, "child"), recordedId(written, "grandchild")]),
    ).toEqual([]);
  });

  /**
   * The same ownership under an interrupt, which is the case a run can hang in
   * without ever being asked to finish.
   *
   * The command holds: it waits on a grandchild sleeping far longer than this
   * row takes, so both are alive when the interrupt lands and both would still
   * be alive at the end of it if the executable had not ended them. The
   * interrupt goes to the executable alone — the command is in a group of its
   * own — so the only thing that can stop the command is the executable
   * unwinding and asking that group to go.
   *
   * The row holds the executable by its own handle, so its deadline is its own:
   * an executable wedged in its own shutdown is reported here rather than
   * waited on. Nothing the document started is ever signalled, by this row or
   * by its cleanup — those ids are read from the process table and nothing
   * else — and the sleeping grandchild is bounded, so a leak the assertions
   * report also ends by itself.
   */
  itOnPosix("ends the child and grandchild it owns when an interrupt arrives", function* () {
    const xmd = yield* useElsewhere(binary);
    const record = shellQuote(join(xmd.directory, RECORD));
    yield* writeSettlement(xmd, {
      child: [
        `echo "child $$" >> ${record}`,
        `/bin/sh ${shellQuote(join(xmd.directory, "grandchild.sh"))} &`,
        `echo "grandchild $!" >> ${record}`,
        "echo CHILD-READY",
        "wait",
      ],
      grandchild: [
        `echo "grandchild-started $$" >> ${record}`,
        "/bin/sleep 120",
        `echo "grandchild-ended $$" >> ${record}`,
      ],
    });

    const launched = yield* useLaunched(binary, ["run", "settling.md", "--raw"], xmd);
    const written = yield* waitForRecord(join(xmd.directory, RECORD), [
      "child ",
      "grandchild ",
      "grandchild-started",
    ]);
    const child = recordedId(written, "child");
    const grandchild = recordedId(written, "grandchild");

    // What is about to be interrupted, and that it is this invocation's to end:
    // `detached` makes the command its own group leader, and the command's own
    // child inherits that group rather than starting one.
    const before = yield* processes();
    expect([before.get(child)?.ended, before.get(grandchild)?.ended]).toEqual([false, false]);
    expect([before.get(child)?.group, before.get(grandchild)?.group]).toEqual([child, child]);

    launched.interrupt();
    const closed = yield* launched.settle(CANCELLATION_BOUND);
    if (closed === undefined) {
      // Taken first, and from the handle alone: see the ordinary row above.
      const seen = `${launched.state()}. It had written:\n${delimited(launched.output())}`;
      throw new Error(
        `the interrupted invocation never returned within ${CANCELLATION_BOUND}ms (${seen})`,
      );
    }

    // Interrupted, unwound, and exited through its own interrupt status rather
    // than being killed where it stood: `130` is the executable reporting the
    // interrupt it handled, while a named signal would say it never handled one
    // and so never reached the teardown that owns the command.
    expect([closed.code, closed.signal]).toEqual([130, null]);

    // The whole group it owned is gone with it.
    expect(yield* waitForSettlement([child, grandchild])).toEqual([]);
    // And it was stopped where it was, rather than allowed to finish.
    expect(yield* readTextFile(join(xmd.directory, RECORD))).not.toContain("grandchild-ended");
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
    yield* compileDouble("fake-codex-app-server.cjs", codex, doubles);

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
    const release = yield* releaseVersion();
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
      expect(usage["provenance"]).toEqual(bridgedProvenance(release));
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
    const replaced = yield* xmd.run([
      "__xmd-acp-bridge",
      "codex",
      `xmd-bridge@${release}+${CODEX_SNAPSHOT}`,
    ]);
    expect(replaced.code).toBe(1);
    expect(replaced.stderr).toContain("did not name a worker this build carries");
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
    yield* compileDouble("fake-claude-stream-cli.cjs", claude, doubles);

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

  it("retains a Claude turn's exact usage only in the journal a run asked for", function* () {
    const xmd = yield* useCompiled(binary);
    const doubles = yield* useTempDirectory("xmd-bun-usage-double-");
    const claude = join(doubles, WINDOWS ? "claude.exe" : "claude");
    yield* compileDouble("fake-claude-stream-cli.cjs", claude, doubles);
    yield* bridgedUsageJourney(xmd, claude, yield* releaseVersion());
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
      yield* compileDouble("fake-codex-app-server.cjs", codex, doubles);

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

  it("reports a failing Markdown test's progress and saves its root and child journals", function* () {
    const xmd = yield* useElsewhere(binary);
    yield* failingTestDiagnostics((args, options) => xmd.run(args, options.env, options.cwd));
  });

  const itInTerminal = WINDOWS ? it.skip : it;

  // Each journey `scripts/tests/repl-*-compiled.test.ts` drives through the Deno
  // binary. They put a Git of their own first on the inherited PATH, so only the
  // package settings are assigned here.
  for (const [name, journey] of [
    ["files an issue once and answers it again on reopening", replIssuesJourney],
    ["adopts an accepted issue create it never learned of", replIssuesAdoptionJourney],
    ["publishes a branch once and answers it again on reopening", replPushJourney],
    ["opens a pull request once and answers its evidence again", replPullRequestJourney],
    ["retains completed file work at the printed location", replFilesJourney],
    [
      "retains file work in a managed Repository",
      (repl) => replRepositoryJourney(repl, "repository"),
    ],
    ["retains file work in a managed Worktree", (repl) => replRepositoryJourney(repl, "worktree")],
    ["retains a commit made in the ambient checkout", (repl) => replGitJourney(repl, "ambient")],
    ["retains a commit made in a managed Worktree", (repl) => replGitJourney(repl, "worktree")],
  ] satisfies [string, (repl: ReplCommand) => Operation<void>][]) {
    itInTerminal(name, function* () {
      const { cache, packages } = yield* useElsewhere(binary);
      const settings = Object.entries(packages).map(
        ([setting, value]) => `${setting}=${shellQuote(value)}`,
      );
      yield* journey((args) => [...settings, ...[binary, ...args].map(shellQuote)].join(" "));
      expect(yield* until(readdir(cache))).toEqual([]);
    });
  }

  itInTerminal("continues a managed Git entry without replaying completed work", function* () {
    yield* replManagedReplayJourney((args) => [binary, ...args].map(shellQuote).join(" "));
  });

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

  itInTerminal("reopens a settled entry whose texts once shared one width, exactly", function* () {
    const xmd = yield* useCompiled(binary);
    const repl = (args: readonly string[]): string =>
      `cd ${shellQuote(xmd.directory)}; ${xmd.line(["repl", ...args, "--deny-all"])}`;
    const first = yield* allocate(repl([]), xmd.directory);
    yield* replOpened(first, 180_000);
    yield* focusPtyDraft(first, TIMEOUT);
    yield* first.type(`${SHORT}\n\n${LONG}`);
    yield* showing(first, "01fda4", TIMEOUT);
    yield* first.type("\t");
    yield* focusing(first, "Discard", TIMEOUT);
    yield* first.type("\t");
    yield* focusing(first, "Submit", TIMEOUT);
    yield* first.type("\r");
    yield* settledEntry(first, 1, "ok", TIMEOUT);
    yield* showing(first, "01fda4", TIMEOUT);
    yield* leaveRepl(first);
    expect(yield* ended(first)).toBe(0);
    const location = printedLocation(yield* first.finalOutput());

    const second = yield* allocate(repl([location]), xmd.directory);
    yield* replOpened(second, 180_000);
    yield* showing(second, "022aa2", TIMEOUT);
    yield* showing(second, "01fda4", TIMEOUT);
    yield* leaveRepl(second);
    expect(yield* ended(second)).toBe(0);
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
    expect(edges.map(({ from }) => from)).toContain("packages/cli");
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
