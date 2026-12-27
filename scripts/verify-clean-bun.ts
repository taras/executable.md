/**
 * Prove, from a clean checkout of `HEAD`, that Bun setup installs and nothing
 * else does.
 *
 * Usage:
 *   bun --no-install --no-env-file scripts/verify-clean-bun.ts [--from <dir>]
 *
 * The committed revision is cloned into scratch and prepared once. Lint, the
 * type check, tests and two executable builds then run at the same time with
 * outbound network denied by the operating system and Bun as the only
 * JavaScript runtime on `PATH`. Afterwards the tracked files, locks, installed
 * trees, generated modules and caches must equal what setup left.
 *
 * Missing and stale preparation is exercised in a copy of the prepared
 * checkout, so the measured one is never damaged or repaired.
 *
 * Only built-ins and local files load before setup, because the checkout this
 * runs from may have nothing installed. The clone then loads its own copy of
 * this file, so what is proved is the commit and not the working tree.
 */

import type { Operation } from "effection";
import { constants } from "node:fs";
import {
  appendFile,
  cp,
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { delimiter, join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";

import { verifyBunHost } from "./lib/bun-host.ts";
import { rolesForTarget } from "./lib/bun-transfer.ts";
import { BUN_PREPARED_MARKER, MARKDOWN_BOUNDARY_OUTPUT } from "./lib/prepared.ts";
import { assertBunLaunchFlags } from "./lib/preflight-bun.ts";
import {
  buildCleanPath,
  buildPrivatePhaseEnv,
  cloneRevisionToDirectory,
  elsewhereEnv,
  HOST_MODULES_DOC,
  runGitSync,
  runSubprocess,
  startLocalProbeServer,
} from "./test-bun-setup.ts";
import { withOutboundDenySession } from "./tests/bun-outbound-deny.ts";
import type {
  CommandExecOptions,
  CommandExecOutcome,
  RunCommandFn,
} from "./tests/bun-outbound-deny.ts";

const USAGE = "usage: bun --no-install --no-env-file scripts/verify-clean-bun.ts [--from <dir>]";

const MINUTE = 60_000;
const BUN_FLAGS = ["--no-install", "--no-env-file"];
const OTHER_RUNTIMES = ["node", "deno", "pnpm", "npm", "npx", "tsx"];

/** Nothing listens there, so a package request fails even where denial would allow loopback. */
const DEAD_REGISTRY = "http://127.0.0.1:9/";

/**
 * Tests that need no network, no other runtime and no package manager, and
 * between them load every module setup generates.
 *
 * The complete Bun corpus is CI's `test-bun` job. Some of its files start Node,
 * npm or a loopback server and cannot run here.
 */
export const TEST_FILES = [
  "packages/cli/tests/repl-terminal-passage.test.ts",
  "packages/cli/tests/repl-tty-cache.test.ts",
  "packages/cli/tests/targets-cli.test.ts",
  "packages/core/tests/expand.test.ts",
  "packages/web/tests/page.test.ts",
  "packages/workflow/tests/xmd-artifact.test.ts",
  "scripts/tests/claude-snapshot-module.test.ts",
  "packages/cli/tests/document-suites/props/Props.test.md",
];

export interface Check {
  readonly name: string;
  readonly argv: readonly string[];
}

const BUILDS: readonly Check[] = [
  { name: "build", argv: ["scripts/build-bun.ts", "--output", "dist/xmd-verify-build"] },
  { name: "compile", argv: ["scripts/compile-bun.ts", "--output", "dist/xmd-verify-compile"] },
];

const CHECKS: readonly Check[] = [
  { name: "lint", argv: ["scripts/lint-bun.ts"] },
  { name: "typecheck", argv: ["scripts/check-bun.ts"] },
  { name: "tests", argv: ["scripts/runtime-tests.ts", "bun", ...TEST_FILES] },
  ...BUILDS,
];

/** The commands that check preparation before they load an installed package. */
const GUARDED: readonly Check[] = [
  { name: "lint", argv: ["scripts/lint-bun.ts"] },
  { name: "typecheck", argv: ["scripts/check-bun.ts"] },
  { name: "build", argv: ["scripts/build-bun.ts"] },
  { name: "compile", argv: ["scripts/compile-bun.ts"] },
];

interface Damage {
  readonly name: string;
  readonly path: string;
  readonly kind: "missing" | "stale";
  /** What every refusal must name. */
  readonly names: string;
}

const DAMAGE: readonly Damage[] = [
  { name: "no installation", path: "node_modules", kind: "missing", names: "setup-bun.ts" },
  {
    name: "no readiness record",
    path: BUN_PREPARED_MARKER,
    kind: "missing",
    names: BUN_PREPARED_MARKER,
  },
  {
    name: "a required dependency missing",
    path: "node_modules/effection",
    kind: "missing",
    names: "node_modules/effection",
  },
  { name: "a stale lock", path: "bun.lock", kind: "stale", names: "bun.lock" },
  {
    name: "a stale manifest",
    path: "packages/agent/package.json",
    kind: "stale",
    names: "packages/agent/package.json",
  },
  {
    name: "a stale generated module",
    path: MARKDOWN_BOUNDARY_OUTPUT,
    kind: "stale",
    names: MARKDOWN_BOUNDARY_OUTPUT,
  },
];

export function parseVerifyCleanArgs(args: readonly string[]): { readonly fromDir?: string } {
  if (args.length === 0) {
    return {};
  }
  const [flag, value] = args;
  if (args.length !== 2 || flag !== "--from" || value.trim() === "" || value.startsWith("-")) {
    throw new Error(USAGE);
  }
  return { fromDir: resolve(value) };
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Print how a command settled, with everything a failed one wrote, and return its failure. */
function report(name: string, outcome: CommandExecOutcome): string[] {
  const seconds = (outcome.durationMs / 1000).toFixed(1);
  if (outcome.status === 0 && !outcome.timedOut) {
    console.log(`✓ ${name} (${seconds}s)`);
    return [];
  }
  const how = outcome.timedOut ? "timed out" : `exit ${outcome.signal ?? outcome.status}`;
  console.error(`✗ ${name} (${seconds}s, ${how})\n${outcome.stdout}${outcome.stderr}`);
  return [`${name} failed: ${how}`];
}

/** The part of `tests/bun-setup-assertions.ts` this proof reads. */
interface CheckoutState {
  readonly tracked: ReadonlyMap<string, unknown>;
  readonly treeEntries: readonly string[];
  readonly fixedOutputEntries: readonly string[];
  readonly setupCacheEntries: readonly string[];
  readonly offlineCacheEntries: readonly string[];
}

interface SnapshotHelper {
  snapshotBunCheckout(options: {
    readonly root: string;
    readonly trackedSource: { readonly kind: "git-checkout" };
    readonly setupCacheDir: string;
    readonly offlineCacheDir: string;
  }): Operation<CheckoutState>;
  compareBunCheckoutSnapshots(before: CheckoutState, after: CheckoutState): string[];
}

/** What the concurrent checks need from their host. */
export interface ConcurrentProof<State> {
  readonly checks: readonly Check[];
  /** Run one check to settlement and return what went wrong. */
  run(check: Check): Promise<string[]>;
  state(): Promise<State>;
  compare(before: State, after: State): string[];
}

/**
 * Run every check at once between two readings of the prepared state, and
 * return what went wrong.
 *
 * Each check settles before the second reading, and that reading happens
 * whether or not they passed: a failed check is when moved state would
 * otherwise go unreported.
 */
export async function proveConcurrently<State>(proof: ConcurrentProof<State>): Promise<string[]> {
  const before = await proof.state();
  const problems: string[] = [];
  await Promise.all(
    proof.checks.map(async (check) => {
      try {
        problems.push(...(await proof.run(check)));
      } catch (error) {
        problems.push(`${check.name} did not run: ${why(error)}`);
      }
    }),
  );
  const moved = proof.compare(before, await proof.state());
  return [...problems, ...moved.map((change) => `prepared state moved: ${change}`)];
}

function assertNoProblems(problems: readonly string[]): void {
  if (problems.length > 0) {
    throw new Error(problems.map((problem) => `✗ ${problem}`).join("\n"));
  }
}

async function exists(path: string): Promise<boolean> {
  try {
    await lstat(path);
    return true;
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return false;
    }
    throw error;
  }
}

/** Nothing tracked differs from the commit, and nothing unignored was added. */
function assertCommitted(checkoutDir: string, after: string): void {
  const changed = runGitSync(checkoutDir, ["status", "--porcelain", "--untracked-files=all"]);
  if (changed.length > 0) {
    throw new Error(`${after} changed the checkout:\n${changed.toString("utf8")}`);
  }
}

/** Damage the copy one way at a time, and require each guarded command to refuse it unrepaired. */
async function provePreparationRefusals(options: {
  readonly copyDir: string;
  readonly workRoot: string;
  readonly runBun: (argv: readonly string[], cwd: string) => Promise<CommandExecOutcome>;
}): Promise<void> {
  const { copyDir, workRoot, runBun } = options;
  // A copy that was not prepared to begin with would refuse everything below.
  const control = await runBun(["scripts/lint-bun.ts", "--dead-code"], copyDir);
  assertNoProblems(report("undamaged copy", control));

  const removed = join(workRoot, "removed");
  for (const { name, path, kind, names } of DAMAGE) {
    const target = await realpath(join(copyDir, path));
    const original = kind === "stale" ? await readFile(target) : undefined;
    if (original === undefined) {
      await rename(target, removed);
    } else {
      await appendFile(target, "\n");
    }

    const problems = await Promise.all(
      GUARDED.map(async (command) => {
        const outcome = await runBun(command.argv, copyDir);
        const output = `${outcome.stdout}${outcome.stderr}`;
        return outcome.status !== 0 && !outcome.timedOut && output.includes(names)
          ? []
          : [`${command.name} did not refuse ${name}:\n${output}`];
      }),
    );
    assertNoProblems(problems.flat());
    if (await exists(join(copyDir, "dist"))) {
      throw new Error(`a refused build wrote dist/ with ${name}`);
    }
    if (original === undefined) {
      if (await exists(target)) {
        throw new Error(`a refused command replaced ${path}`);
      }
      await rename(removed, target);
    } else {
      if ((await readFile(target)).length !== original.length + 1) {
        throw new Error(`a refused command rewrote ${path}`);
      }
      await writeFile(target, original);
    }
    console.log(`✓ refused ${name}: ${GUARDED.map((command) => command.name).join(", ")}`);
  }
}

/** Run a built executable from an empty directory, with no runtime on `PATH`. */
async function smokeExecutable(
  executable: string,
  workRoot: string,
  run: RunCommandFn,
): Promise<string> {
  const directory = await mkdtemp(join(workRoot, "elsewhere-"));
  const cache = join(directory, "bun-cache");
  await mkdir(cache);
  await writeFile(join(directory, "host-modules.md"), HOST_MODULES_DOC);
  const launch = async (argv: readonly string[]): Promise<string> => {
    const outcome = await run({
      command: executable,
      argv,
      cwd: directory,
      env: elsewhereEnv(directory, cache),
      timeoutMs: MINUTE,
    });
    if (outcome.status !== 0 || outcome.timedOut) {
      throw new Error(
        `${executable} ${argv.join(" ")} failed:\n${outcome.stdout}${outcome.stderr}`,
      );
    }
    return outcome.stdout;
  };
  const version = (await launch(["--version"])).trim();
  const ran = (await launch(["run", "host-modules.md", "--raw"])).trim();
  if (ran !== "The total is 42") {
    throw new Error(`${executable} ran a document to ${JSON.stringify(ran)}`);
  }
  if (!(await launch(["syntax", "TempDir"])).includes("### `<TempDir>`")) {
    throw new Error(`${executable} carries no component documentation`);
  }
  return version;
}

export interface CleanProofOptions {
  readonly checkoutDir: string;
  readonly workRoot: string;
  readonly bunExecutable: string;
  readonly fromDir?: string;
  readonly signal: AbortSignal;
}

/** Everything after the clone. Loaded from the clone, which has nothing installed yet. */
export async function proveCleanCheckout(options: CleanProofOptions): Promise<void> {
  const { checkoutDir, workRoot, bunExecutable, fromDir, signal } = options;
  const run: RunCommandFn = (command: CommandExecOptions) => runSubprocess({ ...command, signal });
  const host = verifyBunHost();
  const roles = rolesForTarget(host.target);

  // Setup's private directories. What it leaves in them is the prepared cache.
  const setupRoot = join(workRoot, "setup");
  const setup = await buildPrivatePhaseEnv({
    phaseRoot: setupRoot,
    pathValue: await buildCleanPath({
      includeRustup: roles.markdown === "local" || roles.tty === "local",
      inheritedPath: process.env.PATH,
    }),
    includeProxies: true,
  });
  const prepared = await run({
    command: bunExecutable,
    argv: [
      ...BUN_FLAGS,
      "scripts/setup-bun.ts",
      ...(fromDir === undefined ? [] : ["--from", fromDir]),
    ],
    cwd: checkoutDir,
    env: setup.env,
    timeoutMs: 20 * MINUTE,
  });
  assertNoProblems(report("setup", prepared));
  assertCommitted(checkoutDir, "setup");

  const copyDir = join(workRoot, "copy");
  await cp(checkoutDir, copyDir, {
    recursive: true,
    verbatimSymlinks: true,
    mode: constants.COPYFILE_FICLONE,
  });

  // The checks start `bun` by name. The directory it is found in holds nothing else.
  const binDir = join(workRoot, "bin");
  await mkdir(binDir);
  await symlink(bunExecutable, join(binDir, "bun"));
  const systemPath = await buildCleanPath({ includeRustup: false, inheritedPath: undefined });
  const offline = await buildPrivatePhaseEnv({
    phaseRoot: join(workRoot, "offline"),
    pathValue: [binDir, systemPath].join(delimiter),
    includeProxies: false,
    bunRegistry: DEAD_REGISTRY,
  });

  const probe = await startLocalProbeServer();
  try {
    await withOutboundDenySession(
      {
        hostTarget: host.target,
        bunExecutable,
        expectedBunVersion: host.bun,
        workRoot,
        cwd: checkoutDir,
        probeEnv: offline.env,
        localLoopbackProbeUrl: probe.url,
        runCommand: run,
      },
      async (denied) => {
        console.log(`✓ outbound denied: ${denied.mechanism} (reachable without it)`);
        const runBun = (
          argv: readonly string[],
          cwd: string,
          timeoutMs = 15 * MINUTE,
        ): Promise<CommandExecOutcome> =>
          run({
            ...denied.wrapBunCommand([...BUN_FLAGS, ...argv], offline.env),
            cwd,
            timeoutMs,
          });

        const found = await runBun(
          [
            "-e",
            `console.log(JSON.stringify(${JSON.stringify(OTHER_RUNTIMES)}.filter((tool) => Bun.which(tool) !== null)))`,
          ],
          checkoutDir,
        );
        if (found.status !== 0 || found.stdout.trim() !== "[]") {
          throw new Error(`another runtime is on PATH: ${found.stdout}${found.stderr}`);
        }
        console.log(`✓ absent from PATH: ${OTHER_RUNTIMES.join(", ")}`);

        const effection = await import("effection");
        // By URL: a literal import would put this helper's Deno half in the strict Bun type check.
        const { snapshotBunCheckout, compareBunCheckoutSnapshots }: SnapshotHelper = await import(
          new URL("./tests/bun-setup-assertions.ts", import.meta.url).href
        );
        const problems = await proveConcurrently({
          checks: CHECKS,
          run: async (check) => report(check.name, await runBun(check.argv, checkoutDir)),
          state: async () => {
            const state = await effection.run(() =>
              snapshotBunCheckout({
                root: checkoutDir,
                trackedSource: { kind: "git-checkout" },
                setupCacheDir: setupRoot,
                offlineCacheDir: offline.bunCacheDir,
              }),
            );
            if (!state.setupCacheEntries.some((entry) => entry.includes(" file "))) {
              throw new Error("setup left an empty cache; comparing it would prove nothing");
            }
            console.log(
              `  state: ${state.tracked.size} tracked, ${state.treeEntries.length} installed, ` +
                `${state.fixedOutputEntries.length} generated, ` +
                `${state.setupCacheEntries.length} setup cache, ` +
                `${state.offlineCacheEntries.length} offline package cache`,
            );
            return state;
          },
          compare: compareBunCheckoutSnapshots,
        });
        assertNoProblems(problems);
        assertCommitted(checkoutDir, "a check");

        const versions = await Promise.all(
          BUILDS.map(({ argv }) => smokeExecutable(join(checkoutDir, argv[2]), workRoot, run)),
        );
        if (new Set(versions).size !== 1) {
          throw new Error(`the two builds report different versions: ${versions.join(", ")}`);
        }
        console.log(`✓ both executables run without a runtime (${versions[0]})`);

        await provePreparationRefusals({ copyDir, workRoot, runBun });
        const fetched = await readdir(offline.bunCacheDir);
        if (fetched.length > 0) {
          throw new Error(`a refused command cached packages: ${fetched.join(", ")}`);
        }
      },
    );
  } finally {
    await probe.close();
  }
}

async function runCli(args: readonly string[]): Promise<void> {
  const { fromDir } = parseVerifyCleanArgs(args);
  assertBunLaunchFlags();
  if (process.platform === "win32") {
    throw new Error("scripts/verify-clean-bun.ts runs on macOS and Linux");
  }
  const sourceRepo = fileURLToPath(new URL("../", import.meta.url));
  const commit = runGitSync(sourceRepo, ["rev-parse", "HEAD^{commit}"]).toString("utf8").trim();
  if (runGitSync(sourceRepo, ["status", "--porcelain"]).length > 0) {
    console.log("uncommitted changes are not part of this proof");
  }

  // A stopped proof stops its children, which run in process groups of their own.
  const stopped = new AbortController();
  const stop = (name: string): void => stopped.abort(new Error(`stopped by ${name}`));
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);
  const workRoot = await mkdtemp(join(await realpath(tmpdir()), "xmd-verify-clean-bun-"));
  try {
    const checkoutDir = join(workRoot, "checkout");
    cloneRevisionToDirectory(sourceRepo, commit, checkoutDir);
    console.log(`clean checkout of ${commit}: ${checkoutDir}`);
    const committed: typeof import("./verify-clean-bun.ts") = await import(
      pathToFileURL(join(checkoutDir, "scripts/verify-clean-bun.ts")).href
    );
    await committed.proveCleanCheckout({
      checkoutDir,
      workRoot,
      bunExecutable: process.execPath,
      fromDir,
      signal: stopped.signal,
    });
    console.log("\nthe chain holds: Bun setup installs, and nothing else does");
  } finally {
    await rm(workRoot, { recursive: true, force: true });
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}

if (import.meta.main) {
  runCli(process.argv.slice(2)).catch((error) => {
    console.error(why(error));
    process.exitCode = 1;
  });
}
