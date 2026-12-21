import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped, sleep, spawn, until } from "effection";
import type { Operation } from "effection";
import { lstat, readdir, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { readlink } from "node:fs/promises";
import path from "node:path";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { fileURLToPath, pathToFileURL } from "node:url";

import {
  type ClientBuildResult,
  buildWebClient,
  OUTPUT_MODULE,
  outputModule,
  SIDE_EFFECT_FREE_MANIFESTS,
} from "../build-web-client.ts";
import { assertSideEffectFree, normalizeSideEffects } from "../lib/side-effect-free.ts";
import { byteLength, generatedModule, incomplete } from "../lib/web-client-module.ts";
import { loadGeneratedModule } from "./generated-module.ts";

const REPO_ROOT = new URL("../../", import.meta.url);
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

/**
 * Both the vendored stylesheet's banner and the override's provenance header
 * name a URL in a comment. A comment is not a reference, so the external-URL
 * assertion reads the CSS without them.
 */
function stripComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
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
    expect(result.clientJs.includes("new Function")).toBe(false);
    expect(/\beval\(/.test(result.clientJs)).toBe(false);
    expect(result.clientJs.includes(".eval(")).toBe(false);
  });

  it("loads no non-self asset", function* () {
    expect(result.clientJs.includes("importScripts")).toBe(false);
    expect(/src\s*=\s*["']https?:/.test(result.clientJs)).toBe(false);
    expect(/import\(["']https?:/.test(result.clientJs)).toBe(false);
    expect(/fetch\(["']https?:/.test(result.clientJs)).toBe(false);
    expect(result.clientJs.includes("document.write")).toBe(false);
  });

  it("loads the fixed same-origin validator.js", function* () {
    expect(result.clientJs).toContain('"validator.js"');
  });

  it("themes the shadcn stylesheet and embeds every font it names", function* () {
    expect(result.themeCss).toContain("tailwindcss");

    const faces = result.themeCss.match(/@font-face \{[^}]*\}/g) ?? [];
    expect(
      faces.map((face) => {
        const family = face.match(/font-family: "([^"]+)"/)?.[1];
        const weight = face.match(/font-weight: (\d+)/)?.[1];
        return `${family} ${weight}`;
      }),
    ).toEqual([
      "Montserrat 400",
      "Montserrat 500",
      "Montserrat 600",
      "Montserrat 700",
      "Space Mono 400",
      "Space Mono 700",
    ]);

    // Every reference, not just the ones inside a face: an external `url()`
    // anywhere would be a request the fixed policy has no directive for.
    const references = result.themeCss.match(/url\([^)]*\)/g) ?? [];
    expect(references).toHaveLength(6);
    expect(references.every((url) => url.startsWith("url(data:font/woff2;base64,"))).toBe(true);
    expect(/https?:\/\//.test(stripComments(result.themeCss))).toBe(false);
  });

  it("carries the MX-Brutalist palette, light and dark by OS preference", function* () {
    expect(result.themeCss).toContain("--background: oklch(0.9923 0.0104 91.4994)");
    expect(result.themeCss).toContain("color-scheme: light");
    expect(result.themeCss).toContain("--radius: 0px");
    expect(result.themeCss).toContain("--radius-xs: 0px");

    const dark = result.themeCss.match(/@media \(prefers-color-scheme: dark\) \{[\s\S]*$/)?.[0];
    expect(dark).toContain("color-scheme: dark");
    expect(dark).toContain("--background: oklch(0.1649 0.0308 162.2739)");
  });

  /**
   * The palette assertions above would still pass on a stylesheet that themed
   * the colours and left the page unstyled, which is what this project shipped
   * before. These literals exist only in the layout half of the override.
   */
  it("carries the page layout and the widget treatment, not only the palette", function* () {
    expect(result.themeCss).toContain("max-width: 720px");
    expect(result.themeCss).toContain('#status[data-outcome="accepted"]');
    expect(result.themeCss).toContain('#status[data-outcome="failed"]');
    expect(result.themeCss).toContain(".rjsf-field-required");
    expect(result.themeCss).toContain("box-shadow: 8px 8px 0 0 var(--foreground)");
  });

  /**
   * The page loads this as a classic script, so a single top-level `export`
   * makes the whole form a blank page — and nothing else here would notice,
   * because every other assertion reads the text rather than running it.
   */
  it("is a classic script the page can load", function* () {
    expect(/\bexport\b/.test(result.clientJs)).toBe(false);
  });

  it("generates a TypeScript module that returns the real assets unchanged", function* () {
    const module = yield* loadGeneratedModule(result.module, ".ts");

    expect(module.clientJs).toBe(result.clientJs);
    expect(module.themeCss).toBe(result.themeCss);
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
