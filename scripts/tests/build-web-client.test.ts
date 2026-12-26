import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped, sleep, spawn, until, withResolvers } from "effection";
import type { Operation } from "effection";
import {
  copyFile,
  ensureDir,
  exists,
  lstat,
  readdir,
  readTextFile,
  rm,
  writeTextFile,
} from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { Buffer } from "node:buffer";
import {
  chmod,
  cp,
  readFile,
  readlink,
  realpath,
  rename,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import path from "node:path";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { fileURLToPath, pathToFileURL } from "node:url";

import type { BunBundler } from "../build-web-client-bun.ts";
import {
  type ClientBuildResult,
  buildWebClient,
  OUTPUT_MODULE,
  outputModule,
  SIDE_EFFECT_FREE_MANIFESTS,
} from "../build-web-client.ts";
import { buildBunWeb } from "../lib/build-bun.ts";
import { BunCompileBuilds, compileBunStaged } from "../lib/compile-bun.ts";
import {
  computeBunWebInputFingerprint,
  createBunWebReceipt,
  verifyBunWebCurrent,
} from "../lib/prepared-bun.ts";
import { WEB_BUN_RECEIPT, WEB_CLIENT_OUTPUT } from "../lib/prepared.ts";
import { assertSideEffectFree, normalizeSideEffects } from "../lib/side-effect-free.ts";
import { FileRenames, FileWrites } from "../lib/staged-write.ts";
import { FONT_FACES, fontFilePath } from "../lib/web-client-assets.ts";
import { byteLength, generatedModule, incomplete } from "../lib/web-client-module.ts";
import { compareBunCheckoutSnapshots, snapshotBunCheckout } from "./bun-setup-assertions.ts";
import { loadGeneratedModule } from "./generated-module.ts";
import {
  assertBrutalistPalette,
  assertClassicScript,
  assertCssExactOrder,
  assertDecodedFontsMatch,
  assertExactModuleContract,
  assertFixedValidatorPath,
  assertNoEvalPath,
  assertNoNonSelfAssets,
  assertPageLayoutAndWidgets,
  assertThemeAndFontRules,
} from "./web-client-assertions.ts";

const REPO_ROOT = new URL("../../", import.meta.url);
const DENO_NODE_MODULES = new URL("node_modules/", REPO_ROOT);
const GENERATED_MODULE = OUTPUT_MODULE;

/** A directory of the calling operation's own, gone when that operation shuts down. */
function* scratchDirectory(prefix: string): Operation<string> {
  const base = yield* useTempDirectory(prefix);
  return base;
}

/**
 * A scratch copy of the manifest setup normalizes, as the package ships it.
 *
 * The normalization tests drive it through states the repository's own
 * dependency tree must never be left in, so they work on a copy. It is the
 * installed manifest's own bytes, so the name and version guards see what a
 * build sees, minus the fact setup already recorded — which is the shape
 * `normalizeSideEffects` is given on a fresh install.
 */
function* manifestCopy(): Operation<URL> {
  const base = yield* scratchDirectory("side-effect-free-");
  const copy = new URL("package.json", pathToFileURL(`${base}/`));
  const shipped = JSON.parse(yield* readTextFile(SIDE_EFFECT_FREE_MANIFESTS[1]!));
  delete shipped.sideEffects;
  yield* writeTextFile(copy, `${JSON.stringify(shipped, null, 2)}\n`);
  return copy;
}

function* linkTarget(entry: URL): Operation<string> {
  // @effectionx/fs has no readlink.
  const stats = yield* lstat(entry);
  return stats.isSymbolicLink() ? yield* until(readlink(entry)) : "";
}

/**
 * What every other check in the battery resolves through, in the shape it
 * resolves through: the names under `node_modules/` and where each one points.
 * A build that installed, pruned, or relinked anything moves this.
 */
function* dependencyLayout(): Operation<string[]> {
  const root = new URL("node_modules/", REPO_ROOT);
  const layout: string[] = [];
  for (const scope of (yield* readdir(root)).sort()) {
    if (scope.startsWith(".")) {
      continue;
    }
    const entry = new URL(scope, root);
    const target = yield* linkTarget(entry);
    if (target) {
      layout.push(`${scope} -> ${target}`);
      continue;
    }
    for (const name of (yield* readdir(entry)).sort()) {
      layout.push(`${scope}/${name} -> ${yield* linkTarget(new URL(`${scope}/${name}`, root))}`);
    }
  }
  return layout;
}

/**
 * Every installed copy: the bytes and the write. Identical bytes written again
 * are still a rewrite, so the modification time is part of the state, and both
 * copies are watched because either one is what a bundler may resolve.
 */
function* manifestState(): Operation<string> {
  const state: string[] = [];
  for (const manifest of SIDE_EFFECT_FREE_MANIFESTS) {
    const stats = yield* lstat(manifest);
    state.push(`${manifest.pathname} ${stats.mtimeMs} ${yield* readTextFile(manifest)}`);
  }
  return state.join("\n");
}

function* git(args: string[]): Operation<{ code?: number; stdout: string }> {
  return yield* exec("git", { arguments: args, cwd: fileURLToPath(REPO_ROOT) }).join();
}

const MAX_DIAGNOSTIC_HEAD_CHARS = 4 * 1024;
const MAX_DIAGNOSTIC_TAIL_CHARS = 12 * 1024;

function formatChannel(name: string, text: string): string {
  const trimmed = text.trimEnd();
  if (trimmed.length === 0) {
    return `--- ${name} (empty) ---`;
  }
  const omitted = trimmed.length - MAX_DIAGNOSTIC_HEAD_CHARS - MAX_DIAGNOSTIC_TAIL_CHARS;
  if (omitted <= 0) {
    return `--- ${name} ---\n${trimmed}`;
  }
  return [
    `--- ${name} (${trimmed.length} chars; ${omitted} omitted) ---`,
    trimmed.slice(0, MAX_DIAGNOSTIC_HEAD_CHARS),
    `... [${omitted} chars omitted] ...`,
    trimmed.slice(-MAX_DIAGNOSTIC_TAIL_CHARS),
  ].join("\n");
}

function formatExitStatus(result: ProcessResult): string {
  if (typeof result.code === "number") {
    return result.signal
      ? `exited with code ${result.code} (signal ${result.signal})`
      : `exited with code ${result.code}`;
  }
  if (result.signal) {
    return `terminated by signal ${result.signal}`;
  }
  return "exited with unknown status";
}

function formatDenoFailure(args: readonly string[], result: ProcessResult): string {
  return [
    `deno ${args.join(" ")} ${formatExitStatus(result)}`,
    formatChannel("stderr", result.stderr),
    formatChannel("stdout", result.stdout),
  ].join("\n");
}

/**
 * The pinned Deno running this suite, so a task runs under the version CI runs.
 *
 * Child stdio stays quiet on success; on failure, bounded stderr and stdout
 * excerpts are attached to the thrown error so compact shard reporters
 * (`--reporter=dot`) retain the failing task and build output (#1702).
 */
function* deno(args: string[]): Operation<void> {
  const result = yield* scoped(function* () {
    yield* Stdio.around({
      *stdout() {},
      *stderr() {},
    });
    return yield* exec(Deno.execPath(), {
      arguments: args,
      cwd: fileURLToPath(REPO_ROOT),
    }).join();
  });

  if (result.code === 0 && !result.signal) {
    return;
  }

  throw new Error(formatDenoFailure(args, result));
}

describe("build-web-client", () => {
  /**
   * The whole battery reads this tree while a build runs (#279). A build that
   * installed, pruned, or relinked anything in it would take `@effectionx/*`
   * out from under the Node suite, `tsx` out from under its runner, and fail
   * checks that have nothing to do with the browser bundle.
   *
   * It runs first because it has to observe the tree `deno task setup` left,
   * not one an earlier build already rewrote — a build that installs destroys
   * this evidence once and then looks stable.
   */
  it("leaves the installed dependency tree exactly as it found it", function* () {
    const before = yield* dependencyLayout();

    yield* buildWebClient();

    expect(yield* dependencyLayout()).toEqual(before);
  });

  /**
   * The function above is only half the verification: `deno task build:web` is a
   * preflight plus a `deno run`, and `deno task build` adds a `deno compile` —
   * each its own process, each with its own node-modules mode. Automatic
   * management creates `node_modules/.deno` before a process reaches its own
   * code, so the flags on those tasks are the mechanism and this is what
   * measures them.
   *
   * `deno task build` writes `dist/xmd`, which nothing in the battery reads.
   */
  it("leaves the tree as it found it through the tasks, not only the function", function* () {
    const before = yield* dependencyLayout();

    yield* deno(["task", "build:web", "--out", path.join(yield* scratchDirectory("out-"), "b.ts")]);
    expect(yield* dependencyLayout()).toEqual(before);

    yield* deno(["task", "build"]);
    expect(yield* dependencyLayout()).toEqual(before);
  });

  /**
   * The reported failure, in one line: after a build, the packages only pnpm
   * installs still resolve from Node. A build that reinstalled would take
   * `tsx` — the Node suite's own runner — out of the tree.
   */
  it("leaves both dependency stores resolvable from Node", function* () {
    yield* deno(["task", "build:web", "--out", path.join(yield* scratchDirectory("out-"), "b.ts")]);

    const probe = yield* exec("node", {
      arguments: ["scripts/probe-resolution.mjs"],
      cwd: fileURLToPath(REPO_ROOT),
    }).join();

    expect({ code: probe.code, output: probe.stdout }).toEqual({
      code: 0,
      output: probe.stdout,
    });
    expect(probe.stdout).toContain("pnpm:");
    expect(probe.stdout).toContain("deno:");
  });

  it("regenerates byte-identical output", function* () {
    const first = yield* buildWebClient();
    const second = yield* buildWebClient();

    expect(second).toEqual(first);
  });

  /**
   * Reading the manifest afterwards would not see a build that rewrote it and
   * put it back. `tsc`, Bun, and the Node suite resolve through this file for
   * the whole length of a build, so the assertion has to hold *during* one —
   * and it is about the writing, not only the bytes: a build that rewrote the
   * same bytes still truncates a file the others are reading, so the
   * modification time is part of what is observed.
   */
  it("never rewrites the manifest other checks resolve through", function* () {
    const original = yield* manifestState();
    const observed = new Set<string>();

    const build = yield* spawn(() => buildWebClient());
    const watch = yield* spawn(function* () {
      while (true) {
        observed.add(yield* manifestState());
        yield* sleep(5);
      }
    });
    yield* build;
    yield* watch.halt();

    expect([...observed]).toEqual([original]);
  });

  it("leaves nothing behind when a build is halted mid-bundle", function* () {
    const scratch = yield* scratchDirectory("build-web-client-halt-");
    const layout = yield* dependencyLayout();

    const build = yield* spawn(() => buildWebClient({ scratch }));
    yield* sleep(50);
    yield* build.halt();

    expect(yield* readdir(scratch)).toEqual([]);
    expect(yield* dependencyLayout()).toEqual(layout);
  });

  it("leaves nothing behind when a build fails", function* () {
    const scratch = yield* scratchDirectory("build-web-client-fail-");
    let failure: unknown;

    try {
      yield* scoped(function* () {
        yield* spawn(function* () {
          yield* buildWebClient({ scratch });
        });
        yield* sleep(50);
        throw new Error("the check that started the build failed");
      });
    } catch (error) {
      failure = error;
    }

    expect(failure).toEqual(new Error("the check that started the build failed"));
    expect(yield* readdir(scratch)).toEqual([]);
  });
});

/**
 * CP7 — how the generated module reaches the path everything imports.
 *
 * A build republishes the one file three runtimes resolve through while they
 * are resolving through it. Written in place, the window between truncation and
 * the last byte is a file that parses as nothing; staged and renamed, there is
 * no window at all. The `.staged` name carries a UUID, so a second build
 * publishing at the same time stages somewhere else.
 */
describe("atomic publication", () => {
  /** The module as a reader finds it: whole, partial, or not there. */
  function* reading(output: string): Operation<string> {
    let text: string;
    try {
      text = yield* readTextFile(output);
    } catch {
      return "absent";
    }
    const wrong = incomplete(text);
    return wrong === undefined ? `whole ${byteLength(text)}` : `partial: ${wrong}`;
  }

  function* residue(directory: string): Operation<string[]> {
    return (yield* readdir(directory)).filter((name) => name.includes(".staged"));
  }

  /**
   * The mechanism, not the symptom.
   *
   * A reader polling the file cannot reliably catch an in-place write — the
   * window is a few milliseconds and nothing arranges to land in it, which is
   * exactly why the live check below passes against a direct write too. The
   * inode is not a race: `writeTextFile` truncates the file it already has, and
   * a rename replaces it with a different one.
   */
  it("publishes by replacing the file rather than by writing over it", function* () {
    const directory = yield* scratchDirectory("build-web-client-rename-");
    const output = path.join(directory, "client-bundle.ts");
    yield* writeTextFile(output, generatedModule("const a = 1;", ":root{}"));
    const before = (yield* lstat(output)).ino;

    yield* deno(["task", "build:web", "--out", output]);

    expect((yield* lstat(output)).ino).not.toEqual(before);
  });

  it("never exposes an absent or partial module while it republishes one", function* () {
    const directory = yield* scratchDirectory("build-web-client-atomic-");
    const output = path.join(directory, "client-bundle.ts");
    // A whole module of a different size, so the publication is observable as a
    // change rather than inferred from timing.
    yield* writeTextFile(output, generatedModule("const a = 1;", ":root{}"));

    const observed: string[] = [];
    const before = yield* reading(output);

    const build = yield* spawn(() => deno(["task", "build:web", "--out", output]));
    const watch = yield* spawn(function* () {
      while (true) {
        observed.push(yield* reading(output));
        yield* sleep(1);
      }
    });
    yield* build;
    yield* watch.halt();
    const after = yield* reading(output);

    expect(observed.filter((seen) => !seen.startsWith("whole"))).toEqual([]);
    // Non-vacuous on both sides: the watch saw the old module and the new one
    // is a different module, so it spanned the publication.
    expect(observed).toContain(before);
    expect(after).not.toEqual(before);
    expect(after.startsWith("whole")).toBe(true);
  });

  it("leaves no staging beside the module it published", function* () {
    const directory = yield* scratchDirectory("build-web-client-staged-");
    const output = path.join(directory, "client-bundle.ts");

    yield* deno(["task", "build:web", "--out", output]);

    expect(yield* residue(directory)).toEqual([]);
  });

  it("creates the directory it publishes into", function* () {
    const directory = yield* scratchDirectory("build-web-client-mkdir-");
    const output = path.join(directory, "generated", "client-bundle.ts");

    yield* deno(["task", "build:web", "--out", output]);

    expect((yield* reading(output)).startsWith("whole")).toBe(true);
  });
});

describe("the generated module, read back", () => {
  const whole = generatedModule("const a = 1;", ":root{--x:1px}");

  it("accepts what a build publishes", function* () {
    expect(incomplete(whole)).toEqual(undefined);
  });

  it("refuses every way a half-written or foreign file could look", function* () {
    const refusals: [string, string][] = [
      ["", "generated header is missing"],
      // One byte short: every statement is there and the file still stopped early.
      [whole.slice(0, -1), "does not end with its last statement"],
      [whole.slice(0, whole.length - 10), "`export const themeCssBytes` is missing"],
      [whole.slice(0, 200), "is missing or is not a string literal"],
      [whole.replace(/export const clientJsBytes = \d+;/, ""), "clientJsBytes` is missing"],
      [
        whole.replace(/export const themeCssBytes = \d+;/, "export const themeCssBytes = 0;"),
        "themeCss is recorded as empty",
      ],
    ];

    for (const [text, expected] of refusals) {
      expect(incomplete(text) ?? "accepted").toContain(expected);
    }
  });
});

describe("side-effect-free", () => {
  it("records the fact and reports that it wrote", function* () {
    const manifest = yield* manifestCopy();

    expect(yield* normalizeSideEffects(manifest)).toBe(true);

    expect(JSON.parse(yield* readTextFile(manifest)).sideEffects).toBe(false);
    yield* assertSideEffectFree([manifest]);
  });

  it("writes nothing the second time", function* () {
    const manifest = yield* manifestCopy();
    yield* normalizeSideEffects(manifest);
    const recorded = yield* readTextFile(manifest);

    expect(yield* normalizeSideEffects(manifest)).toBe(false);

    expect(yield* readTextFile(manifest)).toEqual(recorded);
  });

  it("refuses to overwrite a declaration the package already carries", function* () {
    const manifest = yield* manifestCopy();
    const shipped = JSON.parse(yield* readTextFile(manifest));
    yield* writeTextFile(manifest, JSON.stringify({ ...shipped, sideEffects: ["./setup.js"] }));

    let failure: unknown;
    try {
      yield* normalizeSideEffects(manifest);
    } catch (error) {
      failure = error;
    }

    expect(String(failure)).toContain("already declares");
  });

  it("refuses a manifest that is not the pinned package", function* () {
    const manifest = yield* manifestCopy();
    const shipped = JSON.parse(yield* readTextFile(manifest));
    yield* writeTextFile(manifest, JSON.stringify({ ...shipped, version: "6.7.0" }));

    let failure: unknown;
    try {
      yield* normalizeSideEffects(manifest);
    } catch (error) {
      failure = error;
    }

    expect(String(failure)).toContain("expected @rjsf/validator-ajv8@6.7.1");
  });

  it("sends a build with nothing installed to setup", function* () {
    const base = yield* scratchDirectory("side-effect-free-missing-");
    const missing = new URL("package.json", pathToFileURL(`${base}/`));

    let failure: unknown;
    try {
      yield* assertSideEffectFree([missing]);
    } catch (error) {
      failure = error;
    }

    expect(String(failure)).toContain("deno task setup");
  });

  /**
   * The union tree carries two copies, and `--node-modules-dir=manual` resolves
   * the one in `packages/web/node_modules` — pnpm's — while `auto` resolves
   * Deno's. A build that checked only one would pass while bundling the
   * runtime validator and its `new Function` from the other.
   */
  it("refuses when any installed copy is missing the fact", function* () {
    const recorded = yield* manifestCopy();
    yield* normalizeSideEffects(recorded);
    const shipped = yield* manifestCopy();

    let failure: unknown;
    try {
      yield* assertSideEffectFree([recorded, shipped]);
    } catch (error) {
      failure = error;
    }

    expect(String(failure)).toContain(shipped.pathname);
    expect(String(failure)).toContain("deno task setup");
  });

  /** Nearest first, because that is the order Node's resolution reaches them in. */
  it("names both installed copies, nearest first", function* () {
    expect(SIDE_EFFECT_FREE_MANIFESTS.map((url) => url.href)).toEqual([
      new URL("packages/web/node_modules/@rjsf/validator-ajv8/package.json", REPO_ROOT).href,
      new URL("node_modules/@rjsf/validator-ajv8/package.json", REPO_ROOT).href,
    ]);
  });
});

describe("client assets", () => {
  let result: ClientBuildResult;

  beforeAll(function* () {
    result = yield* buildWebClient();
  });

  it("carries no eval path (CSP: no unsafe-eval)", function* () {
    assertNoEvalPath(result.clientJs);
  });

  it("loads no non-self asset", function* () {
    assertNoNonSelfAssets(result.clientJs);
  });

  it("loads the fixed same-origin validator.js", function* () {
    assertFixedValidatorPath(result.clientJs);
  });

  it("themes the shadcn stylesheet and embeds every font it names", function* () {
    assertThemeAndFontRules(result.themeCss);
    yield* assertDecodedFontsMatch(result.themeCss, DENO_NODE_MODULES);
    yield* assertCssExactOrder(result.themeCss, REPO_ROOT, DENO_NODE_MODULES);
  });

  it("carries the MX-Brutalist palette, light and dark by OS preference", function* () {
    assertBrutalistPalette(result.themeCss);
  });

  /**
   * The palette assertions above would still pass on a stylesheet that themed
   * the colours and left the page unstyled, which is what this project shipped
   * before. These literals exist only in the layout half of the override.
   */
  it("carries the page layout and the widget treatment, not only the palette", function* () {
    assertPageLayoutAndWidgets(result.themeCss);
  });

  /**
   * The page loads this as a classic script, so a single top-level `export`
   * makes the whole form a blank page — and nothing else here would notice,
   * because every other assertion reads the text rather than running it.
   */
  it("is a classic script the page can load", function* () {
    assertClassicScript(result.clientJs);
  });

  it("generates a TypeScript module that returns the real assets unchanged", function* () {
    const module = yield* loadGeneratedModule(result.module, ".ts");
    const assets = assertExactModuleContract(result.module, module, "generated client-bundle.ts");

    expect(assets.clientJs).toBe(result.clientJs);
    expect(assets.themeCss).toBe(result.themeCss);
    expect(module.clientJsBytes).toBe(byteLength(result.clientJs));
    expect(module.themeCssBytes).toBe(byteLength(result.themeCss));
  });

  /**
   * The task, not the script behind it: `deno task build:web` is a preflight
   * plus a `deno run` carrying the modes that make a build unable to install,
   * and spawning the script bare would exercise a path production never takes.
   *
   * It is told to write somewhere of its own — the default path is the one
   * `deno check`, `deno test`, `check:jsr`, and `tsc` all read, and a test that
   * took a turn at writing it would be the shared-state race this design
   * removes (#279).
   */
  it("writes that exact module where the task is told to", function* () {
    const scratch = yield* scratchDirectory("build-web-client-out-");
    const output = path.join(scratch, "client-bundle.ts");

    yield* deno(["task", "build:web", "--out", output]);

    expect(yield* readTextFile(pathToFileURL(output))).toEqual(result.module);
  });

  it("defaults to a generated path that is ignored and untracked", function* () {
    expect(outputModule([], REPO_ROOT)).toEqual(new URL(GENERATED_MODULE, REPO_ROOT));
    expect((yield* git(["check-ignore", GENERATED_MODULE])).code).toBe(0);
    expect((yield* git(["ls-files", "--", GENERATED_MODULE])).stdout).toBe("");
  });
});

describe("prepared Claude preflight", () => {
  it("refuses missing, altered and stale output before graph consumption", function* () {
    const { unprepared, assertPrepared } = yield* until(import("../lib/preflight-deno.ts"));
    const { MARKDOWN_BOUNDARY_OUTPUT, PREPARED_INPUTS, recordedCopy } = yield* until(
      import("../lib/prepared.ts"),
    );
    const { ensureDir, copyFile, rm } = yield* until(import("@effectionx/fs"));
    const { dirname } = yield* until(import("node:path"));
    const base = yield* scratchDirectory("claude-preflight-");
    const root = pathToFileURL(`${base}/`);
    for (const input of PREPARED_INPUTS) {
      for (const relative of [input, recordedCopy(input)]) {
        yield* ensureDir(dirname(fileURLToPath(new URL(relative, root))));
        yield* copyFile(new URL(input, REPO_ROOT), new URL(relative, root));
      }
    }
    const boundary = new URL(MARKDOWN_BOUNDARY_OUTPUT, root);
    yield* ensureDir(new URL("./", boundary));
    yield* copyFile(new URL(MARKDOWN_BOUNDARY_OUTPUT, REPO_ROOT), boundary);
    const tty = "packages/cli/generated/tty/";
    yield* ensureDir(fileURLToPath(new URL(tty, root)));
    for (const name of yield* readdir(new URL(tty, REPO_ROOT))) {
      yield* copyFile(new URL(`${tty}${name}`, REPO_ROOT), new URL(`${tty}${name}`, root));
    }
    const ghostty = "packages/cli/generated/ghostty-vt.ts";
    yield* copyFile(new URL(ghostty, REPO_ROOT), new URL(ghostty, root));
    const path = "packages/acp/generated/claude-snapshot.ts";
    expect(unprepared(root)).toContain(`${path} is missing`);
    expect(() => assertPrepared(root)).toThrow("deno task setup");
    yield* ensureDir(new URL("packages/acp/generated/", root));
    yield* copyFile(new URL(path, REPO_ROOT), new URL(path, root));
    expect(unprepared(root)).toBeUndefined();
    yield* writeTextFile(new URL(path, root), "altered");
    expect(unprepared(root)).toContain("does not match");
    expect(() => assertPrepared(root)).toThrow("deno task setup");
    yield* copyFile(new URL(path, REPO_ROOT), new URL(path, root));
    const recipe = new URL("packages/acp/vendor/adapters/claude/recipe.json", root);
    yield* writeTextFile(recipe, (yield* readTextFile(recipe)) + "\n");
    expect(unprepared(root)).toContain("changed since dependencies were installed");
    expect(() => assertPrepared(root)).toThrow("deno task setup");
    yield* rm(new URL(path, root));
  });
});

describe("deno task failure diagnostics", () => {
  function* childScript(name: string, body: string): Operation<string> {
    const file = path.join(yield* scratchDirectory("deno-diag-"), name);
    yield* writeTextFile(file, body);
    return file;
  }

  it("reports command, exit code, stderr and stdout when a child exits nonzero", function* () {
    const script = yield* childScript(
      "nonzero.ts",
      [
        'console.log("substep: compiling dist/xmd");',
        'console.error("error: simulated compile failure");',
        "Deno.exit(7);",
      ].join("\n"),
    );

    let failure: unknown;
    try {
      yield* deno(["run", "--node-modules-dir=none", "--cached-only", "--frozen", script]);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(Error);
    const message = failure instanceof Error ? failure.message : String(failure);
    expect(message).toContain(`deno run --node-modules-dir=none --cached-only --frozen ${script}`);
    expect(message).toContain("exited with code 7");
    expect(message).toContain("--- stderr ---");
    expect(message).toContain("error: simulated compile failure");
    expect(message).toContain("--- stdout ---");
    expect(message).toContain("substep: compiling dist/xmd");
  });

  it("reports signal termination alongside captured stderr", function* () {
    const script = yield* childScript(
      "signal.ts",
      [
        'Deno.stderr.writeSync(new TextEncoder().encode("before-signal-stderr\\n"));',
        'Deno.kill(Deno.pid, "SIGTERM");',
      ].join("\n"),
    );

    let failure: unknown;
    try {
      yield* deno(["run", "--node-modules-dir=none", "--cached-only", "--frozen", script]);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(Error);
    const message = failure instanceof Error ? failure.message : String(failure);
    expect(message).toContain("terminated by signal SIGTERM");
    expect(message).toContain("before-signal-stderr");
  });

  it("bounds large stdout and stderr while keeping head, tail and omitted counts", function* () {
    const script = yield* childScript(
      "bounded.ts",
      [
        'console.log("OUT_HEAD\\n" + "o".repeat(24 * 1024) + "\\nOUT_TAIL");',
        'console.error("ERR_HEAD\\n" + "e".repeat(24 * 1024) + "\\nERR_TAIL");',
        "Deno.exit(1);",
      ].join("\n"),
    );

    let failure: unknown;
    try {
      yield* deno(["run", "--node-modules-dir=none", "--cached-only", "--frozen", script]);
    } catch (error) {
      failure = error;
    }

    expect(failure).toBeInstanceOf(Error);
    const message = failure instanceof Error ? failure.message : String(failure);
    expect(message).toContain("exited with code 1");
    expect(message).toContain("ERR_HEAD");
    expect(message).toContain("ERR_TAIL");
    expect(message).toContain("OUT_HEAD");
    expect(message).toContain("OUT_TAIL");
    expect(message).toContain("chars omitted");
    expect(message.length).toBeLessThan(36 * 1024);
  });

  it("keeps passing deno tasks quiet", function* () {
    const script = yield* childScript(
      "quiet.ts",
      'console.log("QUIET_SUCCESS_STDOUT"); console.error("QUIET_SUCCESS_STDERR");\n',
    );
    let forwardedStdout = "";
    let forwardedStderr = "";
    const decoder = new TextDecoder();

    yield* scoped(function* () {
      // `{ at: "min" }` observes directly ahead of the host stream writers after
      // `deno()` installs its own stdio silencer.
      yield* Stdio.around(
        {
          *stdout([bytes]) {
            forwardedStdout += decoder.decode(bytes);
          },
          *stderr([bytes]) {
            forwardedStderr += decoder.decode(bytes);
          },
        },
        { at: "min" },
      );
      yield* deno(["run", "--node-modules-dir=none", "--cached-only", "--frozen", script]);
    });

    expect(forwardedStdout).toBe("");
    expect(forwardedStderr).toBe("");
  });
});

interface DisposableBunWebFixture {
  readonly parent: string;
  readonly root: string;
  readonly rootUrl: URL;
  readonly webModulePath: string;
  readonly webReceiptPath: string;
  readonly validatorEntryPath: string;
  bundler(jsBody?: string): BunBundler;
}

function* disposableBunWebFixture(): Operation<DisposableBunWebFixture> {
  const repoDir = fileURLToPath(REPO_ROOT);
  const parent = yield* until(realpath(yield* scratchDirectory("bun-web-f5-")));
  const root = path.join(parent, "checkout");
  yield* ensureDir(root);

  for (const rel of [
    "package.json",
    "packages/web/package.json",
    "bun.lock",
    "bunfig.toml",
    ".npmrc",
    "scripts/build-web-client-bun.ts",
    "scripts/lib/web-client-assets.ts",
    "scripts/lib/web-client-module.ts",
    "scripts/lib/build-bun.ts",
  ]) {
    yield* ensureDir(path.dirname(path.join(root, rel)));
    yield* copyFile(path.join(repoDir, rel), path.join(root, rel));
  }

  yield* until(
    cp(path.join(repoDir, "packages/web/client"), path.join(root, "packages/web/client"), {
      recursive: true,
    }),
  );

  // Isolated `.bun` store for Web's browser inputs using real shipped CSS and fonts.
  const bunStore = path.join(root, "node_modules/.bun");
  const webNm = path.join(root, "packages/web/node_modules");
  yield* ensureDir(bunStore);
  yield* ensureDir(webNm);

  function* installWebPkg(
    pkgName: string,
    version: string,
    copyFromDenoNm: readonly string[],
    inlineFiles: Record<string, string> = {},
  ): Operation<string> {
    const slug = `${pkgName.replace("/", "+")}@${version}`;
    const pkgDir = path.join(bunStore, slug, "node_modules", pkgName);
    yield* ensureDir(pkgDir);
    yield* writeTextFile(
      path.join(pkgDir, "package.json"),
      `${JSON.stringify({ name: pkgName, version }, null, 2)}\n`,
    );
    for (const relFile of copyFromDenoNm) {
      const dest = path.join(pkgDir, relFile);
      yield* ensureDir(path.dirname(dest));
      yield* copyFile(path.join(repoDir, "node_modules", pkgName, relFile), dest);
    }
    for (const [relFile, content] of Object.entries(inlineFiles)) {
      const dest = path.join(pkgDir, relFile);
      yield* ensureDir(path.dirname(dest));
      yield* writeTextFile(dest, content);
    }
    const linkDest = path.join(webNm, pkgName);
    yield* ensureDir(path.dirname(linkDest));
    yield* until(symlink(pkgDir, linkDest, "dir"));
    return pkgDir;
  }

  yield* installWebPkg("@rjsf/shadcn", "6.7.1", ["dist/default.css"]);
  const validatorDir = yield* installWebPkg("@rjsf/validator-ajv8", "6.7.1", [], {
    "lib/index.js": "export default {};\n",
    "lib/createPrecompiledValidator.js": "export default function () {}\n",
  });
  const montserratFonts = FONT_FACES.map(fontFilePath)
    .filter((f) => f.startsWith("@fontsource/montserrat/"))
    .map((f) => f.slice("@fontsource/montserrat/".length));
  const spaceMonoFonts = FONT_FACES.map(fontFilePath)
    .filter((f) => f.startsWith("@fontsource/space-mono/"))
    .map((f) => f.slice("@fontsource/space-mono/".length));
  yield* installWebPkg("@fontsource/montserrat", "5.3.0", montserratFonts);
  yield* installWebPkg("@fontsource/space-mono", "5.3.0", spaceMonoFonts);

  const validatorEntryPath = path.join(validatorDir, "lib/index.js");
  return {
    parent,
    root,
    rootUrl: pathToFileURL(`${root}/`),
    webModulePath: path.join(root, WEB_CLIENT_OUTPUT),
    webReceiptPath: path.join(root, WEB_BUN_RECEIPT),
    validatorEntryPath,
    bundler(jsBody = '(() => { window.__XMD_WEB__ = "ok"; })();'): BunBundler {
      return {
        resolveSync: () => validatorEntryPath,
        build: () =>
          Promise.resolve({
            success: true,
            logs: [],
            outputs: [
              {
                kind: "entry-point",
                path: "main.js",
                text: () => Promise.resolve(jsBody),
              },
            ],
          }),
      };
    },
  };
}

function refusalMessage(fn: () => void): string {
  try {
    fn();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "accepted";
}

function* sameLengthRestoredEdit(
  filePath: string,
  mutate: (bytes: Buffer) => Buffer,
): Operation<() => Operation<void>> {
  const original = yield* until(readFile(filePath));
  const stats = yield* lstat(filePath);
  const mutated = mutate(original);
  expect(mutated.byteLength).toBe(original.byteLength);
  expect(mutated.equals(original)).toBe(false);
  yield* until(writeFile(filePath, mutated));
  yield* until(utimes(filePath, stats.atime ?? new Date(), stats.mtime ?? new Date()));
  return function* () {
    yield* until(writeFile(filePath, original));
    yield* until(utimes(filePath, stats.atime ?? new Date(), stats.mtime ?? new Date()));
  };
}

describe("Bun Web freshness and publication gates (F5)", () => {
  it("detects helper, theme override, builder and serializer edits including same-length restored-mtime changes", function* () {
    const fx = yield* disposableBunWebFixture();
    yield* buildBunWeb({
      root: fx.rootUrl,
      bun: "1.5.0",
      outputPath: fx.webModulePath,
      canonical: true,
      bundler: fx.bundler(),
    });
    const baseline = verifyBunWebCurrent(fx.root);

    const editableTargets = [
      "packages/web/client/helpers.ts",
      "packages/web/client/theme/mx-brutalist.css",
      "scripts/build-web-client-bun.ts",
      "scripts/lib/web-client-module.ts",
    ];

    for (const rel of editableTargets) {
      const target = path.join(fx.root, rel);
      const restore = yield* sameLengthRestoredEdit(target, (bytes) => {
        const copy = Buffer.from(bytes);
        const idx = copy.indexOf(0x20);
        copy[idx >= 0 ? idx : 0] = copy[idx >= 0 ? idx : 0] === 0x09 ? 0x20 : 0x09;
        return copy;
      });
      const refused = refusalMessage(() => verifyBunWebCurrent(fx.root));
      expect(`${rel}: ${refused}`).toContain("--web-only");

      // Independent canonical Web rebuild refreshes the receipt without rerunning setup.
      yield* buildBunWeb({
        root: fx.rootUrl,
        bun: "1.5.0",
        outputPath: fx.webModulePath,
        canonical: true,
        bundler: fx.bundler(),
      });
      const refreshed = verifyBunWebCurrent(fx.root);
      expect(refreshed.inputSha256).not.toBe(baseline.inputSha256);

      yield* restore();
      yield* buildBunWeb({
        root: fx.rootUrl,
        bun: "1.5.0",
        outputPath: fx.webModulePath,
        canonical: true,
        bundler: fx.bundler(),
      });
      expect(verifyBunWebCurrent(fx.root).inputSha256).toBe(baseline.inputSha256);
    }
  });

  it("refuses removed, truncated, symlinked and mismatched-receipt pairs without evaluating the module", function* () {
    const fx = yield* disposableBunWebFixture();
    yield* buildBunWeb({
      root: fx.rootUrl,
      bun: "1.5.0",
      outputPath: fx.webModulePath,
      canonical: true,
      bundler: fx.bundler(),
    });
    const origModule = yield* until(readFile(fx.webModulePath));
    const origReceipt = yield* until(readFile(fx.webReceiptPath));
    const { inputSha256 } = computeBunWebInputFingerprint(fx.root);
    verifyBunWebCurrent(fx.root);

    // Removed module
    yield* rm(fx.webModulePath);
    expect(refusalMessage(() => verifyBunWebCurrent(fx.root))).toContain("--web-only");

    // Truncated module
    yield* until(writeFile(fx.webModulePath, origModule.subarray(0, 128)));
    expect(refusalMessage(() => verifyBunWebCurrent(fx.root))).toContain("--web-only");

    // Module with executable sentinel never evaluated during cold check
    yield* writeTextFile(fx.webModulePath, 'throw new Error("SENTINEL_EVALUATED");\n');
    const sentinelRefusal = refusalMessage(() => verifyBunWebCurrent(fx.root));
    expect(sentinelRefusal).toContain("--web-only");
    expect(sentinelRefusal).not.toContain("SENTINEL_EVALUATED");
    yield* until(writeFile(fx.webModulePath, origModule));

    // Removed and truncated receipt
    yield* rm(fx.webReceiptPath);
    expect(refusalMessage(() => verifyBunWebCurrent(fx.root))).toContain("--web-only");
    yield* until(writeFile(fx.webReceiptPath, origReceipt.subarray(0, 32)));
    expect(refusalMessage(() => verifyBunWebCurrent(fx.root))).toContain("--web-only");

    // Wrong valid-schema receipt paired with an intact module (both wrong module hash and stale input hash)
    const wrongModuleReceipt = createBunWebReceipt(
      inputSha256,
      generatedModule("const different = 1;", ":root { --x: 1; }"),
    );
    yield* writeTextFile(fx.webReceiptPath, `${JSON.stringify(wrongModuleReceipt, null, 2)}\n`);
    expect(refusalMessage(() => verifyBunWebCurrent(fx.root))).toContain("--web-only");

    const staleInputReceipt = createBunWebReceipt("0".repeat(64), origModule.toString("utf8"));
    yield* writeTextFile(fx.webReceiptPath, `${JSON.stringify(staleInputReceipt, null, 2)}\n`);
    expect(refusalMessage(() => verifyBunWebCurrent(fx.root))).toContain("--web-only");
    yield* until(writeFile(fx.webReceiptPath, origReceipt));

    // Symlink replacing module or receipt
    const extModule = path.join(fx.parent, "ext-module.ts");
    yield* until(writeFile(extModule, origModule));
    yield* rm(fx.webModulePath);
    yield* until(symlink(extModule, fx.webModulePath));
    expect(refusalMessage(() => verifyBunWebCurrent(fx.root))).toContain("expected a regular file");
    yield* rm(fx.webModulePath);
    yield* until(writeFile(fx.webModulePath, origModule));

    const extReceipt = path.join(fx.parent, "ext-receipt.json");
    yield* until(writeFile(extReceipt, origReceipt));
    yield* rm(fx.webReceiptPath);
    yield* until(symlink(extReceipt, fx.webReceiptPath));
    expect(refusalMessage(() => verifyBunWebCurrent(fx.root))).toContain("expected a regular file");
    yield* rm(fx.webReceiptPath);
    yield* until(writeFile(fx.webReceiptPath, origReceipt));
    verifyBunWebCurrent(fx.root);
  });

  it("refuses publication on mid-build edits, settles on halt, and keeps private --out isolated", function* () {
    const fx = yield* disposableBunWebFixture();
    yield* buildBunWeb({
      root: fx.rootUrl,
      bun: "1.5.0",
      outputPath: fx.webModulePath,
      canonical: true,
      bundler: fx.bundler('(() => { window.__XMD_WEB__ = "v1"; })();'),
    });
    const moduleBefore = yield* readTextFile(fx.webModulePath);
    const receiptBefore = yield* readTextFile(fx.webReceiptPath);

    // Mid-build edit must refuse before publishing stale bytes or receipt.
    const started = withResolvers<void>();
    let buildGateRelease = (): void => {};
    const controlledBuildPromise = new Promise<unknown>((resolve) => {
      buildGateRelease = () =>
        resolve({
          success: true,
          logs: [],
          outputs: [
            {
              kind: "entry-point",
              path: "main.js",
              text: () => Promise.resolve('(() => { window.__XMD_WEB__ = "stale"; })();'),
            },
          ],
        });
    });
    const midEditBundler: BunBundler = {
      resolveSync: () => fx.validatorEntryPath,
      build: () => {
        started.resolve();
        return controlledBuildPromise;
      },
    };

    const task = yield* spawn(function* () {
      try {
        yield* buildBunWeb({
          root: fx.rootUrl,
          bun: "1.5.0",
          outputPath: fx.webModulePath,
          canonical: true,
          bundler: midEditBundler,
        });
        return "published";
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    });
    yield* started.operation;
    const restoreHelper = yield* sameLengthRestoredEdit(
      path.join(fx.root, "packages/web/client/helpers.ts"),
      (bytes) => {
        const copy = Buffer.from(bytes);
        const idx = copy.indexOf(0x20);
        copy[idx >= 0 ? idx : 0] = 0x09;
        return copy;
      },
    );
    buildGateRelease();
    const outcome = yield* task;
    expect(outcome).toContain("Web client inputs changed while bundling");
    expect(yield* readTextFile(fx.webModulePath)).toBe(moduleBefore);
    expect(yield* readTextFile(fx.webReceiptPath)).toBe(receiptBefore);
    expect(
      (yield* readdir(path.dirname(fx.webModulePath))).filter((n) => n.includes(".staged")),
    ).toEqual([]);
    yield* restoreHelper();

    // Halt settlement: halting while Bun.build is pending waits for settlement and publishes nothing.
    const haltStarted = withResolvers<void>();
    let haltSettled = false;
    let releaseHaltBuild = (): void => {};
    const haltBuildPromise = new Promise<unknown>((resolve) => {
      releaseHaltBuild = () => {
        haltSettled = true;
        resolve({
          success: true,
          logs: [],
          outputs: [
            {
              kind: "entry-point",
              path: "main.js",
              text: () => Promise.resolve('(() => { window.__XMD_WEB__ = "halted"; })();'),
            },
          ],
        });
      };
    });
    const haltOwner = yield* spawn(() =>
      buildBunWeb({
        root: fx.rootUrl,
        bun: "1.5.0",
        outputPath: fx.webModulePath,
        canonical: true,
        bundler: {
          resolveSync: () => fx.validatorEntryPath,
          build: () => {
            haltStarted.resolve();
            return haltBuildPromise;
          },
        },
      }),
    );
    yield* haltStarted.operation;
    let haltComplete = false;
    const halting = yield* spawn(function* () {
      yield* haltOwner.halt();
      haltComplete = true;
    });
    yield* sleep(30);
    expect(haltSettled).toBe(false);
    expect(haltComplete).toBe(false);
    releaseHaltBuild();
    yield* halting;
    expect(haltSettled).toBe(true);
    expect(haltComplete).toBe(true);
    expect(yield* readTextFile(fx.webModulePath)).toBe(moduleBefore);
    expect(yield* readTextFile(fx.webReceiptPath)).toBe(receiptBefore);

    // Private --out leaves canonical defaults untouched (even when absent) and compares byte-identical.
    yield* rm(fx.webModulePath);
    yield* rm(fx.webReceiptPath);
    const outA = path.join(fx.parent, "private-a.ts");
    const outB = path.join(fx.parent, "private-b.ts");
    yield* buildBunWeb({
      root: fx.rootUrl,
      bun: "1.5.0",
      outputPath: outA,
      canonical: false,
      bundler: fx.bundler(),
    });
    yield* buildBunWeb({
      root: fx.rootUrl,
      bun: "1.5.0",
      outputPath: outB,
      canonical: false,
      bundler: fx.bundler(),
    });
    expect(yield* readTextFile(outA)).toBe(yield* readTextFile(outB));
    expect(yield* exists(fx.webModulePath)).toBe(false);
    expect(yield* exists(fx.webReceiptPath)).toBe(false);
  });
});

describe("Bun publication, concurrency and state invariants (F7)", () => {
  it("preserves prior executable and sibling staging sentinel on compile/rename failures and settles halts before and during publication", function* () {
    const dir = yield* until(realpath(yield* scratchDirectory("bun-compile-f7-")));
    const targetBin = path.join(dir, "xmd-bun");
    const siblingSentinel = path.join(dir, ".xmd-bun.sibling-sentinel.staged");
    const priorBytes = Buffer.from("#!/bin/sh\necho prior-binary\n", "utf8");
    yield* until(writeFile(targetBin, priorBytes));
    yield* until(chmod(targetBin, 0o755));
    yield* writeTextFile(siblingSentinel, "other-invocation-staging\n");

    const stagedOutfileOf = (options: Record<string, unknown>): string => {
      const compile = Reflect.get(options, "compile");
      const outfile = Reflect.get(Object(compile), "outfile");
      if (typeof outfile !== "string") {
        throw new Error("expected compile.outfile string");
      }
      return outfile;
    };

    const assertCleanStaging = function* (): Operation<void> {
      const entries = yield* readdir(dir);
      const stray = entries.filter(
        (name) => name.includes(".staged") && name !== ".xmd-bun.sibling-sentinel.staged",
      );
      expect(stray).toEqual([]);
      expect(yield* readTextFile(siblingSentinel)).toBe("other-invocation-staging\n");
    };

    // 1. Failing compile after writing partial staged bytes keeps prior target intact and cleans own staging.
    let failCompileErr = "";
    yield* scoped(function* () {
      yield* BunCompileBuilds.set((options) => {
        const outfile = stagedOutfileOf(options);
        return writeFile(outfile, Buffer.from("partial-broken-binary")).then(() => ({
          success: false,
          logs: ["simulated compile error"],
        }));
      });
      try {
        yield* compileBunStaged({ output: targetBin, assets: [] });
      } catch (error) {
        failCompileErr = error instanceof Error ? error.message : String(error);
      }
    });
    expect(failCompileErr).toContain("simulated compile error");
    expect((yield* until(readFile(targetBin))).equals(priorBytes)).toBe(true);
    yield* assertCleanStaging();

    // 2. Refused final rename keeps prior target intact (never unlinked first) and cleans own staging.
    let failRenameErr = "";
    yield* scoped(function* () {
      yield* BunCompileBuilds.set((options) => {
        const outfile = stagedOutfileOf(options);
        return writeFile(outfile, Buffer.from("#!/bin/sh\necho new-binary\n")).then(() => ({
          success: true,
          logs: [],
        }));
      });
      yield* FileRenames.set(() => Promise.reject(new Error("EBUSY: target locked")));
      try {
        yield* compileBunStaged({ output: targetBin, assets: [] });
      } catch (error) {
        failRenameErr = error instanceof Error ? error.message : String(error);
      }
    });
    expect(failRenameErr).toContain("EBUSY: target locked");
    expect((yield* until(readFile(targetBin))).equals(priorBytes)).toBe(true);
    yield* assertCleanStaging();

    // 3. Halt BEFORE publication (while Bun.build is pending): waits for build settlement, leaves no late writes or staged files.
    const compileStarted = withResolvers<void>();
    let compileSettled = false;
    let releaseCompile = (): void => {};
    let capturedStaged = "";
    const haltCompileOwner = yield* spawn(function* () {
      yield* BunCompileBuilds.set((options) => {
        capturedStaged = stagedOutfileOf(options);
        compileStarted.resolve();
        return new Promise<{ success: boolean; logs: unknown[] }>((resolve, reject) => {
          releaseCompile = () => {
            writeFile(capturedStaged, Buffer.from("#!/bin/sh\necho halted-build\n")).then(() => {
              compileSettled = true;
              resolve({ success: true, logs: [] });
            }, reject);
          };
        });
      });
      yield* compileBunStaged({ output: targetBin, assets: [] });
    });
    yield* compileStarted.operation;
    let compileHaltDone = false;
    const haltingCompile = yield* spawn(function* () {
      yield* haltCompileOwner.halt();
      compileHaltDone = true;
    });
    yield* sleep(30);
    expect(compileSettled).toBe(false);
    expect(compileHaltDone).toBe(false);
    releaseCompile();
    yield* haltingCompile;
    expect(compileSettled).toBe(true);
    expect(compileHaltDone).toBe(true);
    expect((yield* until(readFile(targetBin))).equals(priorBytes)).toBe(true);
    expect(yield* exists(capturedStaged)).toBe(false);
    yield* assertCleanStaging();

    // 4. Halt DURING publication (while final rename is pending): waits for rename settlement, publishes complete new bytes cleanly.
    const newBytes = Buffer.from("#!/bin/sh\necho published-v2\n", "utf8");
    const renameStarted = withResolvers<void>();
    let renameSettled = false;
    let releaseRename = (): void => {};
    const haltRenameOwner = yield* spawn(function* () {
      yield* BunCompileBuilds.set((options) => {
        const outfile = stagedOutfileOf(options);
        return writeFile(outfile, newBytes).then(() => ({ success: true, logs: [] }));
      });
      yield* FileRenames.set((from, to) => {
        renameStarted.resolve();
        return new Promise<void>((resolve, reject) => {
          releaseRename = () => {
            rename(from, to).then(() => {
              renameSettled = true;
              resolve();
            }, reject);
          };
        });
      });
      yield* compileBunStaged({ output: targetBin, assets: [] });
    });
    yield* renameStarted.operation;
    let renameHaltDone = false;
    const haltingRename = yield* spawn(function* () {
      yield* haltRenameOwner.halt();
      renameHaltDone = true;
    });
    yield* sleep(30);
    expect(renameSettled).toBe(false);
    expect(renameHaltDone).toBe(false);
    releaseRename();
    yield* haltingRename;
    expect(renameSettled).toBe(true);
    expect(renameHaltDone).toBe(true);
    expect((yield* until(readFile(targetBin))).equals(newBytes)).toBe(true);
    yield* assertCleanStaging();
  });

  it("runs beforePublish after a held compiler produces the stage and before rename, preserving prior bytes and removing the stage on failure", function* () {
    const dir = yield* until(realpath(yield* scratchDirectory("bun-compile-before-publish-")));
    const targetBin = path.join(dir, "xmd-bun");
    const siblingSentinel = path.join(dir, ".xmd-bun.sibling-sentinel.staged");
    const priorBytes = Buffer.from("#!/bin/sh\necho prior-binary\n", "utf8");
    const stagedBytes = Buffer.from("#!/bin/sh\necho staged-v2\n", "utf8");
    yield* until(writeFile(targetBin, priorBytes));
    yield* until(chmod(targetBin, 0o755));
    yield* writeTextFile(siblingSentinel, "other-invocation-staging\n");

    const stagedOutfileOf = (options: Record<string, unknown>): string => {
      const compile = Reflect.get(options, "compile");
      const outfile = Reflect.get(Object(compile), "outfile");
      if (typeof outfile !== "string") {
        throw new Error("expected compile.outfile string");
      }
      return outfile;
    };

    const assertCleanStaging = function* (): Operation<void> {
      const entries = yield* readdir(dir);
      const stray = entries.filter(
        (name) => name.includes(".staged") && name !== ".xmd-bun.sibling-sentinel.staged",
      );
      expect(stray).toEqual([]);
      expect(yield* readTextFile(siblingSentinel)).toBe("other-invocation-staging\n");
    };

    // 1. Failing beforePublish runs after the held compiler writes the stage and before rename,
    // preserving prior bytes and removing the invocation's staged file.
    const failEvents: string[] = [];
    let failRenameCalls = 0;
    let failCapturedStaged = "";
    const failCompileStarted = withResolvers<void>();
    let releaseFailCompile = (): void => {};

    const failTask = yield* spawn(function* () {
      yield* BunCompileBuilds.set((options) => {
        failCapturedStaged = stagedOutfileOf(options);
        failEvents.push("compile-started");
        failCompileStarted.resolve();
        return new Promise<{ success: boolean; logs: unknown[] }>((resolve, reject) => {
          releaseFailCompile = () => {
            writeFile(failCapturedStaged, stagedBytes).then(() => {
              failEvents.push("compile-wrote-stage");
              resolve({ success: true, logs: [] });
            }, reject);
          };
        });
      });
      yield* FileRenames.set((from, to) => {
        failRenameCalls += 1;
        failEvents.push("rename");
        return rename(from, to);
      });
      try {
        yield* compileBunStaged({
          output: targetBin,
          assets: [],
          *beforePublish() {
            failEvents.push("before-publish");
            expect(yield* exists(failCapturedStaged)).toBe(true);
            expect((yield* until(readFile(failCapturedStaged))).equals(stagedBytes)).toBe(true);
            expect((yield* until(readFile(targetBin))).equals(priorBytes)).toBe(true);
            expect(failRenameCalls).toBe(0);
            throw new Error("stale inputs before publish");
          },
        });
        return "published";
      } catch (error) {
        return error instanceof Error ? error.message : String(error);
      }
    });

    yield* failCompileStarted.operation;
    expect(failEvents).toEqual(["compile-started"]);
    releaseFailCompile();
    const failOutcome = yield* failTask;
    expect(failOutcome).toContain("stale inputs before publish");
    expect(failEvents).toEqual(["compile-started", "compile-wrote-stage", "before-publish"]);
    expect(failRenameCalls).toBe(0);
    expect((yield* until(readFile(targetBin))).equals(priorBytes)).toBe(true);
    expect(yield* exists(failCapturedStaged)).toBe(false);
    yield* assertCleanStaging();

    // 2. Passing beforePublish runs strictly between held compile completion and rename.
    const passEvents: string[] = [];
    let passRenameCalls = 0;
    let passCapturedStaged = "";
    const passCompileStarted = withResolvers<void>();
    let releasePassCompile = (): void => {};

    const passTask = yield* spawn(function* () {
      yield* BunCompileBuilds.set((options) => {
        passCapturedStaged = stagedOutfileOf(options);
        passEvents.push("compile-started");
        passCompileStarted.resolve();
        return new Promise<{ success: boolean; logs: unknown[] }>((resolve, reject) => {
          releasePassCompile = () => {
            writeFile(passCapturedStaged, stagedBytes).then(() => {
              passEvents.push("compile-wrote-stage");
              resolve({ success: true, logs: [] });
            }, reject);
          };
        });
      });
      yield* FileRenames.set((from, to) => {
        passRenameCalls += 1;
        passEvents.push("rename");
        return rename(from, to);
      });
      return yield* compileBunStaged({
        output: targetBin,
        assets: [],
        *beforePublish() {
          passEvents.push("before-publish");
          expect(yield* exists(passCapturedStaged)).toBe(true);
          expect((yield* until(readFile(passCapturedStaged))).equals(stagedBytes)).toBe(true);
          expect((yield* until(readFile(targetBin))).equals(priorBytes)).toBe(true);
          expect(passRenameCalls).toBe(0);
        },
      });
    });

    yield* passCompileStarted.operation;
    expect(passEvents).toEqual(["compile-started"]);
    releasePassCompile();
    expect(yield* passTask).toBe(targetBin);
    expect(passEvents).toEqual([
      "compile-started",
      "compile-wrote-stage",
      "before-publish",
      "rename",
    ]);
    expect(passRenameCalls).toBe(1);
    expect((yield* until(readFile(targetBin))).equals(stagedBytes)).toBe(true);
    expect(yield* exists(passCapturedStaged)).toBe(false);
    yield* assertCleanStaging();
  });

  it("gates Web write and rename failures, prevents stale certification, and preserves whole reads under overlap", function* () {
    const fx = yield* disposableBunWebFixture();
    yield* buildBunWeb({
      root: fx.rootUrl,
      bun: "1.5.0",
      outputPath: fx.webModulePath,
      canonical: true,
      bundler: fx.bundler('(() => { window.__XMD_WEB__ = "v1"; })();'),
    });
    const v1Module = yield* readTextFile(fx.webModulePath);
    const v1Receipt = yield* readTextFile(fx.webReceiptPath);
    const genDir = path.dirname(fx.webModulePath);
    const siblingSentinel = path.join(genDir, "client-bundle.ts.sibling-sentinel.staged");
    yield* writeTextFile(siblingSentinel, "keep-sibling\n");

    const assertCleanWebStaging = function* (): Operation<void> {
      const stray = (yield* readdir(genDir)).filter(
        (name) => name.includes(".staged") && name !== "client-bundle.ts.sibling-sentinel.staged",
      );
      expect(stray).toEqual([]);
      expect(yield* readTextFile(siblingSentinel)).toBe("keep-sibling\n");
    };

    // 1. Failing module write leaves v1 module + receipt intact.
    let writeErr = "";
    yield* scoped(function* () {
      yield* FileWrites.set(() => Promise.reject(new Error("ENOSPC: module write failed")));
      try {
        yield* buildBunWeb({
          root: fx.rootUrl,
          bun: "1.5.0",
          outputPath: fx.webModulePath,
          canonical: true,
          bundler: fx.bundler('(() => { window.__XMD_WEB__ = "v2"; })();'),
        });
      } catch (error) {
        writeErr = error instanceof Error ? error.message : String(error);
      }
    });
    expect(writeErr).toContain("ENOSPC: module write failed");
    expect(yield* readTextFile(fx.webModulePath)).toBe(v1Module);
    expect(yield* readTextFile(fx.webReceiptPath)).toBe(v1Receipt);
    verifyBunWebCurrent(fx.root);
    yield* assertCleanWebStaging();

    // 2. Failing receipt rename after module replacement refuses stale certification until rebuilt.
    let receiptRenameErr = "";
    yield* scoped(function* () {
      yield* FileRenames.set((from, to) => {
        if (fileURLToPath(to) === fx.webReceiptPath) {
          return Promise.reject(new Error("EIO: receipt rename failed"));
        }
        return rename(from, to);
      });
      try {
        yield* buildBunWeb({
          root: fx.rootUrl,
          bun: "1.5.0",
          outputPath: fx.webModulePath,
          canonical: true,
          bundler: fx.bundler('(() => { window.__XMD_WEB__ = "v2"; })();'),
        });
      } catch (error) {
        receiptRenameErr = error instanceof Error ? error.message : String(error);
      }
    });
    expect(receiptRenameErr).toContain("EIO: receipt rename failed");
    expect(refusalMessage(() => verifyBunWebCurrent(fx.root))).toContain("--web-only");
    yield* assertCleanWebStaging();

    // 3. Halt during receipt write settles before returning and leaves no late writes or leaked staging.
    const writeStarted = withResolvers<void>();
    let writeSettled = false;
    let releaseWrite = (): void => {};
    const haltWriteOwner = yield* spawn(function* () {
      yield* FileWrites.set((target, contents) => {
        if (fileURLToPath(target).includes(".bun-client.json.")) {
          writeStarted.resolve();
          return new Promise<void>((resolve, reject) => {
            releaseWrite = () => {
              writeFile(target, contents).then(() => {
                writeSettled = true;
                resolve();
              }, reject);
            };
          });
        }
        return writeFile(target, contents);
      });
      yield* buildBunWeb({
        root: fx.rootUrl,
        bun: "1.5.0",
        outputPath: fx.webModulePath,
        canonical: true,
        bundler: fx.bundler('(() => { window.__XMD_WEB__ = "v3"; })();'),
      });
    });
    yield* writeStarted.operation;
    let writeHaltDone = false;
    const haltingWrite = yield* spawn(function* () {
      yield* haltWriteOwner.halt();
      writeHaltDone = true;
    });
    yield* sleep(30);
    expect(writeSettled).toBe(false);
    expect(writeHaltDone).toBe(false);
    releaseWrite();
    yield* haltingWrite;
    expect(writeSettled).toBe(true);
    expect(writeHaltDone).toBe(true);
    yield* assertCleanWebStaging();

    // 4. Overlapping canonical rebuilds with a live concurrent reader see only whole valid modules.
    yield* buildBunWeb({
      root: fx.rootUrl,
      bun: "1.5.0",
      outputPath: fx.webModulePath,
      canonical: true,
      bundler: fx.bundler('(() => { window.__XMD_WEB__ = "stable"; })();'),
    });
    const gateA = withResolvers<void>();
    const gateB = withResolvers<void>();
    const releaseBoth = withResolvers<void>();
    const observedWhole: number[] = [];
    const tornReads: string[] = [];

    const reader = yield* spawn(function* () {
      while (true) {
        const text = yield* readTextFile(fx.webModulePath);
        const partial = incomplete(text);
        if (partial !== undefined) {
          tornReads.push(partial);
        } else {
          observedWhole.push(text.length);
        }
        verifyBunWebCurrent(fx.root);
        yield* sleep(1);
      }
    });

    const overlappingBundler = (gate: { resolve(): void }): BunBundler => ({
      resolveSync: () => fx.validatorEntryPath,
      build: () => {
        gate.resolve();
        return new Promise((resolve) => {
          setTimeout(
            () =>
              resolve({
                success: true,
                logs: [],
                outputs: [
                  {
                    kind: "entry-point",
                    path: "main.js",
                    text: () => Promise.resolve('(() => { window.__XMD_WEB__ = "stable"; })();'),
                  },
                ],
              }),
            25,
          );
        });
      },
    });

    const buildA = yield* spawn(() =>
      buildBunWeb({
        root: fx.rootUrl,
        bun: "1.5.0",
        outputPath: fx.webModulePath,
        canonical: true,
        bundler: overlappingBundler(gateA),
      }),
    );
    const buildB = yield* spawn(() =>
      buildBunWeb({
        root: fx.rootUrl,
        bun: "1.5.0",
        outputPath: fx.webModulePath,
        canonical: true,
        bundler: overlappingBundler(gateB),
      }),
    );
    yield* gateA.operation;
    yield* gateB.operation;
    releaseBoth.resolve();
    yield* buildA;
    yield* buildB;
    yield* reader.halt();

    expect(tornReads).toEqual([]);
    expect(observedWhole.length).toBeGreaterThan(0);
    verifyBunWebCurrent(fx.root);
    yield* assertCleanWebStaging();
  });

  it("snapshots tracked files, locks, unfollowed stores, fixed outputs and caches and catches planted changes", function* () {
    const fx = yield* disposableBunWebFixture();
    const setupCache = path.join(fx.parent, "setup-cache");
    const offlineCache = path.join(fx.parent, "offline-cache");
    yield* ensureDir(setupCache);
    yield* ensureDir(offlineCache);
    yield* writeTextFile(path.join(fx.root, "deno.lock"), '{"version":"5"}\n');
    yield* writeTextFile(path.join(fx.root, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    yield* writeTextFile(
      path.join(fx.root, "node_modules/.xmd-bun-prepared.json"),
      '{"schemaVersion":1}\n',
    );
    yield* ensureDir(path.join(fx.root, "packages/core/generated"));
    yield* writeTextFile(
      path.join(fx.root, "packages/core/generated/markdown-boundary.ts"),
      "export const markdownBoundaryBase64 = '';\n",
    );
    yield* writeTextFile(
      path.join(fx.root, ".gitignore"),
      ["node_modules/", "packages/*/generated/", ""].join("\n"),
    );

    for (const args of [
      ["init"],
      ["config", "user.name", "XMD Test"],
      ["config", "user.email", "test@example.invalid"],
      ["add", "."],
      ["commit", "-m", "snapshot-base"],
    ]) {
      const res = yield* exec("git", {
        arguments: args,
        cwd: fx.root,
        env: { PATH: process.env.PATH ?? "/usr/bin:/bin", HOME: fx.parent, LC_ALL: "C" },
      }).join();
      expect(res.code).toBe(0);
    }

    const snap = () =>
      snapshotBunCheckout({
        root: fx.root,
        trackedSource: { kind: "git-checkout" },
        setupCacheDir: setupCache,
        offlineCacheDir: offlineCache,
      });

    const baseline = yield* snap();
    expect(compareBunCheckoutSnapshots(baseline, yield* snap())).toEqual([]);

    // Negative controls: one planted change in each guarded category must be caught.
    // 1. Tracked file
    const helperPath = path.join(fx.root, "packages/web/client/helpers.ts");
    const origHelper = yield* readTextFile(helperPath);
    yield* writeTextFile(helperPath, `${origHelper}\n// planted\n`);
    expect(compareBunCheckoutSnapshots(baseline, yield* snap()).join("\n")).toContain(
      "tracked: packages/web/client/helpers.ts",
    );
    yield* writeTextFile(helperPath, origHelper);

    // 2. Member node_modules link / store file mode
    const storeManifest = path.join(
      fx.root,
      "node_modules/.bun/@rjsf+shadcn@6.7.1/node_modules/@rjsf/shadcn/package.json",
    );
    yield* until(chmod(storeManifest, 0o755));
    expect(compareBunCheckoutSnapshots(baseline, yield* snap()).join("\n")).toContain(
      "node_modules:",
    );
    yield* until(chmod(storeManifest, 0o644));

    // 3. Readiness record inside node_modules
    const marker = path.join(fx.root, "node_modules/.xmd-bun-prepared.json");
    yield* writeTextFile(marker, '{"schemaVersion":2}\n');
    expect(compareBunCheckoutSnapshots(baseline, yield* snap()).join("\n")).toContain(
      ".xmd-bun-prepared.json",
    );
    yield* writeTextFile(marker, '{"schemaVersion":1}\n');

    // 4. Fixed output
    const fixedMd = path.join(fx.root, "packages/core/generated/markdown-boundary.ts");
    yield* writeTextFile(fixedMd, "export const markdownBoundaryBase64 = 'planted';\n");
    expect(compareBunCheckoutSnapshots(baseline, yield* snap()).join("\n")).toContain(
      "fixedOutputs:",
    );
    yield* writeTextFile(fixedMd, "export const markdownBoundaryBase64 = '';\n");

    // 5. Offline cache
    const plantedCache = path.join(offlineCache, "planted-entry");
    yield* writeTextFile(plantedCache, "x\n");
    expect(compareBunCheckoutSnapshots(baseline, yield* snap()).join("\n")).toContain(
      "offlineCache:",
    );
    yield* rm(plantedCache);

    expect(compareBunCheckoutSnapshots(baseline, yield* snap())).toEqual([]);
  });
});
