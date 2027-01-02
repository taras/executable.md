import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import {
  all,
  createSignal,
  ensure,
  race,
  scoped,
  sleep,
  spawn,
  until,
  withResolvers,
} from "effection";
import type { Operation } from "effection";
import {
  copyFile,
  ensureDir,
  exists,
  readTextFile,
  readdir,
  rm,
  writeTextFile,
} from "@effectionx/fs";
import { exec, ProcessApi } from "@effectionx/process";
import type { ExitStatus, Process } from "@effectionx/process";
import { Buffer } from "node:buffer";
import { chmod, lstat, readFile, symlink, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { packClaude } from "../lib/prepare-claude.ts";
import { sha256 } from "../lib/claude-snapshot-module.ts";
import {
  buildTtyRuntime,
  compilerHost,
  publishTty,
  readTtyRecipe,
  TTY_OUTPUT,
} from "../lib/prepare-tty.ts";
import type { TtyInputs, TtyTools } from "../lib/prepare-tty.ts";
import type { TtyRecipe } from "../lib/tty-recipe.ts";
import { FileWrites } from "../lib/staged-write.ts";
import { PREPARED_INPUTS, PREPARED_MARKER, recordedCopy } from "../lib/prepared.ts";
import { GHOSTTY_VT_OUTPUT, GHOSTTY_VT_RECIPE } from "../lib/ghostty-vt-recipe.ts";
import {
  bunHost,
  buildTtyWithBun,
  prepareTtyWithBun,
  runProgram,
  RUST,
  ttyTarget,
} from "../prepare-tty-bun.ts";
import type { BunHost, BunTty } from "../prepare-tty-bun.ts";
import {
  encoderModule,
  HOLDER,
  HOST_REFUSALS,
  supplyRuntime,
  useTtyFixture,
} from "./fixtures/tty-bun-fixture.ts";
import type { TtyFixture } from "./fixtures/tty-bun-fixture.ts";

const REPO = new URL("../../", import.meta.url);
const PRIOR = "previous complete runtime\n";

/** A directory holding one complete earlier output, which every refusal must leave alone. */
function* priorOutput(): Operation<URL> {
  const root = yield* useTempDirectory("tty-prior-");
  yield* ensureDir(join(root, "tty"));
  yield* writeTextFile(join(root, "tty", "mod.js"), PRIOR);
  return pathToFileURL(join(root, "tty"));
}

function* unchanged(output: URL): Operation<void> {
  const path = fileURLToPath(output);
  expect(yield* readdir(dirname(path))).toEqual(["tty"]);
  expect(yield* readdir(path)).toEqual(["mod.js"]);
  expect(yield* readTextFile(join(path, "mod.js"))).toBe(PRIOR);
}

/** The running producer's tools: Deno's are the default, and Bun runs programs as its own does. */
function producerTools(): TtyTools | undefined {
  if (!process.versions.bun) {
    return undefined;
  }
  return {
    host: compilerHost(),
    command: (cwd, executable, args) =>
      runProgram(bunHost(), cwd, {
        executable,
        args,
        cwd,
        environment: { PATH: process.env.PATH ?? "" },
      }),
    // deno-lint-ignore require-yield
    *generate() {
      throw new Error("The generator ran, and every case here refuses or halts before it");
    },
  };
}

function prepareInto(output: URL, recipe: TtyRecipe, inputs: TtyInputs): Operation<void> {
  return scoped(function* () {
    const files = yield* buildTtyRuntime(REPO, recipe, inputs, producerTools());
    yield* publishTty(output, files, recipe);
  });
}

function pin(bytes: Uint8Array): { sha256: string; bytes: number } {
  return { sha256: sha256(bytes), bytes: bytes.length };
}

function archive(files: Record<string, string>): Operation<Uint8Array> {
  return packClaude(
    Object.entries(files).map(([path, text]) => ({ path, bytes: new TextEncoder().encode(text) })),
  );
}

/**
 * Small archives that reach the local patch's preimage check, and a recipe
 * pinned to them. The upstream patch and its target are real enough for
 * `git apply`; the engine source is not the pinned one.
 */
function* syntheticInputs(engine: string): Operation<{ recipe: TtyRecipe; inputs: TtyInputs }> {
  const recipe = yield* readTtyRecipe(REPO);
  const upstream = "--- a/clay.h\n+++ b/clay.h\n@@ -1 +1 @@\n-header\n+patched header\n";
  const inputs: TtyInputs = {
    source: yield* archive({
      "patches/clay-debug-mode-enabled.patch": upstream,
      "src/clayterm.c": engine,
    }),
    clay: yield* archive({ "clay.h": "header\n" }),
    npm: yield* archive({ "esm/mod.js": "export {};\n" }),
    compiler: yield* archive({ "bin/clang": "#!/bin/sh\nexit 1\n" }),
  };
  const host = recipe.compiler.archives[compilerHost()];
  if (!host) {
    throw new Error(`No pinned WASI SDK archive for ${compilerHost()}`);
  }
  recipe.source = { ...recipe.source, ...pin(inputs.source) };
  recipe.clay = { ...recipe.clay, ...pin(inputs.clay), headerSha256: sha256("header\n") };
  recipe.npm = {
    ...recipe.npm,
    ...pin(inputs.npm),
    integrity: `sha512-${createHash("sha512").update(inputs.npm).digest("base64")}`,
  };
  recipe.compiler.archives[compilerHost()] = { ...host, ...pin(inputs.compiler) };
  recipe.upstreamPatch = { ...recipe.upstreamPatch, sha256: sha256(upstream) };
  recipe.preimages = { ...recipe.preimages, "clay/clay.h": sha256("patched header\n") };
  return { recipe, inputs };
}

/** Every command the producer starts, by executable and first argument. */
function* counted(): Operation<string[]> {
  const started: string[] = [];
  yield* ProcessApi.around({
    *exec([command, options], next) {
      started.push(`${command.split("/").pop()} ${options?.arguments?.[0] ?? ""}`);
      return yield* next(command, options);
    },
  });
  return started;
}

describe("tty preparation refuses before replacing a complete output", () => {
  it("refuses a corrupt input archive before any tool starts", function* () {
    const output = yield* priorOutput();
    const started = yield* counted();
    const { recipe, inputs } = yield* syntheticInputs("void reduce(void) {}\n");
    const corrupt = inputs.source.slice();
    corrupt[0] = (corrupt[0] ?? 0) ^ 1;
    let failure: unknown;
    try {
      yield* prepareInto(output, recipe, { ...inputs, source: corrupt });
    } catch (error) {
      failure = error;
    }
    expect(String(failure)).toContain("tty source archive: expected SHA-256");
    expect(started).toEqual([]);
    yield* unchanged(output);
  });

  it("refuses an engine source that is not the local patch's preimage", function* () {
    const output = yield* priorOutput();
    const started = yield* counted();
    const { recipe, inputs } = yield* syntheticInputs("void reduced(void) {}\n");
    let failure: unknown;
    try {
      yield* prepareInto(output, recipe, inputs);
    } catch (error) {
      failure = error;
    }
    expect(String(failure)).toContain("src/clayterm.c: expected SHA-256");
    // Extraction and the upstream patch ran; no local patch and no compiler did.
    expect(started).toEqual([
      "tar -xzf",
      "tar -xzf",
      "tar -xzf",
      "tar -xzf",
      "git apply",
      "git apply",
    ]);
    yield* unchanged(output);
  });

  it("joins a held tool before removing scratch when halted", function* () {
    const output = yield* priorOutput();
    const { recipe, inputs } = yield* syntheticInputs("void reduce(void) {}\n");
    const { createServer } = yield* until(import("node:net"));
    const { once } = yield* until(import("@effectionx/node/events"));
    const connected = withResolvers<void>();
    const server = createServer();
    const handler = (): void => {
      connected.resolve();
    };
    yield* ensure(function* () {
      server.off("connection", handler);
      yield* until(new Promise<void>((resolve) => server.close(() => resolve())));
    });
    server.on("connection", handler);
    server.listen(0, "127.0.0.1");
    yield* once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") {
      throw new Error("No gate address");
    }
    let scratch = "";
    yield* ProcessApi.around({
      *exec([_command, options], next) {
        // The first tool extracts an archive inside the scratch directory itself.
        scratch = options?.cwd ?? "";
        return yield* next(process.versions.bun ? process.execPath : "node", {
          cwd: scratch,
          arguments: ["-e", `require("node:net").connect(${address.port}, "127.0.0.1");`],
        });
      },
    });
    const task = yield* spawn(() => prepareInto(output, recipe, inputs));
    yield* connected.operation;
    expect(yield* exists(scratch)).toBe(true);
    yield* task.halt();
    expect(yield* exists(scratch)).toBe(false);
    yield* unchanged(output);
  });
});

describe("tty publication", () => {
  function* runtimeRecipe(files: Record<string, string>): Operation<TtyRecipe> {
    const recipe = yield* readTtyRecipe(REPO);
    recipe.expected.runtime = Object.fromEntries(
      Object.entries(files).map(([name, text]) => [name, sha256(text)]),
    );
    return recipe;
  }

  it("replaces a complete directory and leaves no staging", function* () {
    const output = yield* priorOutput();
    const files = { "mod.js": "export const complete = true;\n", "NOTICE.txt": "notice\n" };
    yield* publishTty(output, files, yield* runtimeRecipe(files));
    const path = fileURLToPath(output);
    expect(yield* readdir(dirname(path))).toEqual(["tty"]);
    expect((yield* readdir(path)).sort()).toEqual(["NOTICE.txt", "mod.js"]);
    expect(yield* readTextFile(join(path, "mod.js"))).toBe(files["mod.js"]);
  });

  it("refuses a missing, unexpected or altered file", function* () {
    const output = yield* priorOutput();
    const files = { "mod.js": "complete\n", "NOTICE.txt": "notice\n" };
    const recipe = yield* runtimeRecipe(files);
    for (const [offered, refusal] of [
      [{ "mod.js": "complete\n" }, "tty runtime NOTICE.txt: expected"],
      [{ ...files, "extra.js": "x" }, "tty runtime extra.js: expected absent"],
      [{ ...files, "mod.js": "altered\n" }, "tty runtime mod.js: expected SHA-256"],
    ] as const) {
      let failure: unknown;
      try {
        yield* publishTty(output, offered, recipe);
      } catch (error) {
        failure = error;
      }
      expect(String(failure)).toContain(refusal);
      yield* unchanged(output);
    }
  });

  it("joins a held staged write on halt and keeps the previous directory", function* () {
    const output = yield* priorOutput();
    const files = { "mod.js": "complete\n", "NOTICE.txt": "notice\n" };
    const recipe = yield* runtimeRecipe(files);
    const started = withResolvers<void>();
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const order: string[] = [];
    yield* FileWrites.with(
      (path, text) => {
        order.push("write:start");
        started.resolve();
        return held
          .then(() => writeFile(path, text))
          .then(() => {
            order.push("write:settle");
          });
      },
      function* () {
        try {
          const task = yield* spawn(() => scoped(() => publishTty(output, files, recipe)));
          yield* started.operation;
          const haltStarted = withResolvers<void>();
          const halting = yield* spawn(function* () {
            const completion = task.halt();
            order.push("halt:start");
            haltStarted.resolve();
            yield* completion;
            order.push("halt:return");
          });
          yield* haltStarted.operation;
          release();
          yield* halting;
        } finally {
          release();
        }
      },
    );
    expect(order).toEqual(["write:start", "halt:start", "write:settle", "halt:return"]);
    yield* unchanged(output);
  });
});

describe("prepared tty preflight", () => {
  it("refuses missing, altered, unexpected and stale output before graph consumption", function* () {
    const { unprepared, assertPrepared } = yield* until(import("../lib/preflight-deno.ts"));
    const base = yield* useTempDirectory("tty-preflight-");
    const root = pathToFileURL(`${base}/`);
    for (const input of PREPARED_INPUTS) {
      for (const relative of [input, recordedCopy(input)]) {
        yield* ensureDir(dirname(fileURLToPath(new URL(relative, root))));
        yield* copyFile(new URL(input, REPO), new URL(relative, root));
      }
    }
    const { MARKDOWN_BOUNDARY_OUTPUT, MARKDOWN_BOUNDARY_SOURCE } = yield* until(
      import("../lib/prepared.ts"),
    );
    const boundary = new URL(MARKDOWN_BOUNDARY_OUTPUT, root);
    yield* ensureDir(new URL("./", boundary));
    const claude = "packages/acp/generated/claude-snapshot.ts";
    yield* ensureDir(fileURLToPath(new URL("packages/acp/generated/", root)));
    yield* copyFile(new URL(claude, REPO), new URL(claude, root));
    expect(unprepared(root)).toBe(`${MARKDOWN_BOUNDARY_OUTPUT} is missing`);
    yield* writeTextFile(boundary, "altered");
    expect(unprepared(root)).toBe(`${MARKDOWN_BOUNDARY_OUTPUT} does not match the prepared recipe`);
    yield* copyFile(new URL(MARKDOWN_BOUNDARY_OUTPUT, REPO), boundary);
    expect(unprepared(root)).toBe(`${TTY_OUTPUT} is missing`);
    expect(() => assertPrepared(root)).toThrow("deno task setup");

    const output = fileURLToPath(new URL(`${TTY_OUTPUT}/`, root));
    yield* ensureDir(output);
    for (const name of yield* readdir(new URL(`${TTY_OUTPUT}/`, REPO))) {
      yield* copyFile(new URL(`${TTY_OUTPUT}/${name}`, REPO), join(output, name));
    }
    const ghostty = new URL(GHOSTTY_VT_OUTPUT, root);
    expect(unprepared(root)).toBe(`${GHOSTTY_VT_OUTPUT} is missing`);
    expect(() => assertPrepared(root)).toThrow("deno task setup");
    yield* ensureDir(new URL("./", ghostty));
    yield* writeTextFile(ghostty, "altered");
    expect(unprepared(root)).toBe(`${GHOSTTY_VT_OUTPUT} does not match the prepared recipe`);
    expect(() => assertPrepared(root)).toThrow("deno task setup");
    yield* copyFile(new URL(GHOSTTY_VT_OUTPUT, REPO), ghostty);
    expect(unprepared(root)).toBeUndefined();

    for (const path of [
      GHOSTTY_VT_RECIPE,
      "scripts/lib/ghostty-vt-recipe.ts",
      "scripts/lib/prepare-ghostty-vt.ts",
    ]) {
      const input = new URL(path, root);
      const original = yield* readTextFile(input);
      yield* writeTextFile(input, original + "\n");
      expect(unprepared(root)).toBe(`${path} changed since dependencies were installed`);
      expect(() => assertPrepared(root)).toThrow("deno task setup");
      yield* writeTextFile(input, original);
      expect(unprepared(root)).toBeUndefined();
    }

    yield* writeTextFile(join(output, "wasm.js"), "altered");
    expect(unprepared(root)).toBe(`${TTY_OUTPUT}/wasm.js does not match the prepared recipe`);
    expect(() => assertPrepared(root)).toThrow("deno task setup");
    yield* copyFile(new URL(`${TTY_OUTPUT}/wasm.js`, REPO), join(output, "wasm.js"));

    yield* rm(join(output, "NOTICE.txt"));
    expect(unprepared(root)).toBe(`${TTY_OUTPUT}/NOTICE.txt does not match the prepared recipe`);
    yield* copyFile(new URL(`${TTY_OUTPUT}/NOTICE.txt`, REPO), join(output, "NOTICE.txt"));

    yield* writeTextFile(join(output, "extra.js"), "");
    expect(unprepared(root)).toBe(`${TTY_OUTPUT}/extra.js does not match the prepared recipe`);
    yield* rm(join(output, "extra.js"));
    expect(unprepared(root)).toBeUndefined();

    const sources = (yield* readdir(new URL(`${MARKDOWN_BOUNDARY_SOURCE}src/`, REPO))).sort();
    expect(sources).toEqual(["indent.rs", "lib.rs"]);
    for (const name of ["Cargo.lock", ...sources.map((source) => `src/${source}`)]) {
      const path = MARKDOWN_BOUNDARY_SOURCE + name;
      yield* copyFile(new URL(path, REPO), new URL(path, root));
      const input = new URL(path, root);
      const original = yield* readTextFile(input);
      yield* writeTextFile(input, original + "\n");
      expect(unprepared(root)).toBe(`${path} changed since dependencies were installed`);
      yield* writeTextFile(input, original);
      expect(unprepared(root)).toBeUndefined();
    }

    const indent = MARKDOWN_BOUNDARY_SOURCE + "src/indent.rs";
    yield* rm(new URL(recordedCopy(indent), root));
    expect(unprepared(root)).toBe(`${PREPARED_MARKER} has no record of ${indent}`);
    expect(() => assertPrepared(root)).toThrow("deno task setup");
    yield* copyFile(new URL(indent, REPO), new URL(recordedCopy(indent), root));
    expect(unprepared(root)).toBeUndefined();

    const patch = new URL("packages/cli/vendor/tty/clay-text-cache.patch", root);
    yield* writeTextFile(patch, (yield* readTextFile(patch)) + "\n");
    expect(unprepared(root)).toBe(
      "packages/cli/vendor/tty/clay-text-cache.patch changed since dependencies were installed",
    );
    expect(() => assertPrepared(root)).toThrow("deno task setup");
  });
});

function prepare(
  fixture: TtyFixture,
  args: string[] = [],
  overrides: Partial<BunTty> = {},
): Operation<void> {
  const { root, host, pins } = fixture;
  return prepareTtyWithBun({ root, args, bun: "1.5.0", host, pins, ...overrides });
}

function* refusal(operation: Operation<unknown>): Operation<string> {
  try {
    yield* operation;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("Nothing was refused");
}

/** Every file beneath the prepared runtime's parent, so a stage or a stray would show. */
function* preparedFiles(fixture: TtyFixture): Operation<Record<string, string>> {
  const parent = dirname(fixture.output);
  const files: Record<string, string> = {};
  for (const directory of (yield* exists(parent)) ? yield* readdir(parent) : []) {
    for (const name of yield* readdir(join(parent, directory))) {
      files[`${directory}/${name}`] = yield* readTextFile(join(parent, directory, name));
    }
  }
  return files;
}

describe("tty preparation with Bun", () => {
  it("refuses a wrong command, Bun, machine or checkout before reading anything", function* () {
    const started = yield* counted();
    // Holds nothing, so whatever looked for a file first would say so instead.
    const root = pathToFileURL(`${yield* useTempDirectory("tty-empty-")}/`);
    const host = { ...bunHost(), platform: "linux", arch: "x64" };
    const run = (overrides: Partial<BunTty>): Operation<string> =>
      refusal(prepareTtyWithBun({ root, args: [], bun: "1.5.0", host, ...overrides }));

    for (const args of [
      ["--check"],
      ["--verify", "--compare"],
      ["--compare", "--compare"],
      ["--verify", "extra"],
      [""],
    ]) {
      expect([args, yield* run({ args })]).toEqual([
        args,
        "usage: bun --no-install scripts/prepare-tty-bun.ts [--verify | --compare]",
      ]);
    }
    expect(yield* run({ bun: "1.4.9" })).toContain("runs under Bun 1.5.0, not 1.4.9");
    expect(yield* run({ bun: undefined })).toContain("not another runtime");
    expect(yield* run({ host: { ...host, platform: "freebsd" } })).toContain("on freebsd x64");
    expect(yield* run({ host: { ...host, arch: "ppc64" } })).toContain("on linux ppc64");
    for (const args of [[], ["--compare"]]) {
      const refused = yield* run({ args, host: { ...host, platform: "win32" } });
      expect(refused).toContain("does not build the terminal runtime on Windows");
      expect(refused).toContain("--verify");
    }

    yield* ensureDir(new URL(`${PREPARED_MARKER}/`, root));
    for (const args of [[], ["--verify"], ["--compare"]]) {
      expect(yield* run({ args })).toContain(`${PREPARED_MARKER} exists`);
    }
    expect(started).toEqual([]);
  });

  it("names every host the recipe pins a compiler for, and no other", function* () {
    const { compiler } = yield* readTtyRecipe(REPO);
    const hosts = [
      ["arm64", "darwin", "aarch64-darwin"],
      ["arm64", "linux", "aarch64-linux"],
      ["arm64", "win32", "aarch64-windows"],
      ["x64", "darwin", "x86_64-darwin"],
      ["x64", "linux", "x86_64-linux"],
      ["x64", "win32", "x86_64-windows"],
    ] as const;
    expect(hosts.map(([arch, platform]) => ttyTarget({ arch, platform }))).toEqual(
      hosts.map(([, , target]) => target),
    );
    expect(Object.keys(compiler.archives).sort()).toEqual(hosts.map(([, , target]) => target));
  });

  it("uses the Rust compiler the Markdown module is built with", function* () {
    const recipe: unknown = JSON.parse(
      yield* readTextFile(new URL("packages/core/vendor/markdown-boundary/recipe.json", REPO)),
    );
    expect(recipe).toMatchObject({
      toolchain: RUST.toolchain,
      compilerCommit: RUST.rustc,
      target: RUST.target,
    });
  });

  it("rebuilds from its inputs alone, with private homes and exactly these commands", function* () {
    const fixture = yield* useTtyFixture();
    const poison = [
      "RUSTFLAGS",
      "CARGO_ENCODED_RUSTFLAGS",
      "RUSTC_WRAPPER",
      "RUSTC",
      "CARGO_TARGET_DIR",
      "CARGO_HOME",
      "RUSTUP_HOME",
      "RUSTUP_TOOLCHAIN",
      "RUSTUP_DIST_SERVER",
      "BUN_OPTIONS",
      "NODE_OPTIONS",
      "NODE_PATH",
      "GIT_DIR",
      "GIT_CONFIG_GLOBAL",
      "HOME",
    ];
    const environment = {
      ...fixture.host.environment,
      ...Object.fromEntries(poison.map((name) => [name, `/poison/${name}`])),
      HTTPS_PROXY: "http://user:secret@proxy.invalid",
    };
    yield* prepare(fixture, [], { host: { ...fixture.host, environment } });

    const expected = fixture.recipe.expected.runtime;
    const files = yield* preparedFiles(fixture);
    expect(
      Object.fromEntries(Object.entries(files).map(([path, text]) => [path, sha256(text)])),
    ).toEqual(
      Object.fromEntries(Object.entries(expected).map(([name, hash]) => [`tty/${name}`, hash])),
    );
    expect(yield* readdir(fixture.temporary)).toEqual([]);

    const calls = yield* fixture.calls();
    const target = /--target-dir (.+)$/.exec(calls.at(-2) ?? "")?.[1] ?? "";
    expect(calls).toEqual([
      "clang --version",
      "clang -o clayterm.wasm src/module.c",
      "toolchain list",
      "toolchain install 1.99.1 --profile minimal --no-self-update",
      "target list --installed --toolchain 1.99.1",
      "target add --toolchain 1.99.1 wasm32-unknown-unknown",
      "run 1.99.1 rustc --version --verbose",
      "run 1.99.1 cargo --version --verbose",
      "run 1.99.1 cargo fetch --locked --target wasm32-unknown-unknown",
      `run 1.99.1 cargo build --locked --offline --release --target wasm32-unknown-unknown --target-dir ${target}`,
      "bun --no-install derived.ts",
    ]);
    const programs = (name: string): Operation<string> =>
      readTextFile(join(fixture.programs, name));
    // Neither the unpacked sources nor the configuration beside them came along.
    expect(yield* programs("build-home")).toBe(
      [
        "registry/cache/fixture/alloc-stdlib-0.2.2.crate",
        "registry/cache/fixture/brotli-6.0.0.crate",
        "registry/index/fixture/config.json",
        "",
      ].join("\n"),
    );
    expect(yield* programs("generator-directory")).toBe(
      "clayterm.wasm\nderived.ts\nencoder.wasm\nhost.mjs\n",
    );

    const scratch = dirname(target);
    const seen: Record<string, string> = {};
    for (const name of yield* readdir(fixture.programs)) {
      if (name.startsWith("environment.")) {
        seen[name] = yield* programs(name);
      }
    }
    expect(Object.keys(seen)).toHaveLength(8);
    for (const [name, text] of Object.entries(seen)) {
      const downloads = /install-------|target-add|cargo-fetch/.test(name);
      expect([name, text.includes("HTTPS_PROXY=")]).toEqual([name, downloads]);
      const inherited = text.split("\n").filter((line) => line.includes("/poison/"));
      expect([name, inherited]).toEqual([name, []]);
      expect(text).toContain(`HOME=${scratch}/home`);
    }
    const build = seen[Object.keys(seen).find((name) => name.includes("cargo-build"))!];
    expect(build).toContain("CARGO_NET_OFFLINE=true");
    expect(build).toContain(`CARGO_HOME=${scratch}/cargo-build`);
    expect(build).toContain(
      `CARGO_ENCODED_RUSTFLAGS=--remap-path-prefix=${scratch}/cargo-build/registry/src=/cargo-registry` +
        `\x1f--remap-path-prefix=${scratch}/encoder=/tty-brotli-encoder`,
    );
  });

  it("verifies a supplied runtime without starting, downloading or writing anything", function* () {
    const fixture = yield* useTtyFixture();
    const started = yield* counted();
    expect(yield* refusal(prepare(fixture, ["--verify"]))).toContain("generated/tty is absent");
    yield* supplyRuntime(fixture);
    const supplied = yield* preparedFiles(fixture);
    yield* prepare(fixture, ["--verify"]);
    yield* prepare(fixture, ["--verify"], {
      host: { ...fixture.host, platform: "win32", arch: "x64" },
    });

    const at = (name: string): string => join(fixture.output, name);
    const cases: [string, () => Operation<unknown>, string][] = [
      ["missing", () => rm(at("mod.d.ts")), "mod.d.ts: expected"],
      ["altered", () => writeTextFile(at("mod.js"), "altered"), "mod.js: expected SHA-256"],
      [
        "marked",
        () => writeTextFile(at("mod.d.ts"), `\uFEFF${supplied["tty/mod.d.ts"]}`),
        "mod.d.ts",
      ],
      ["notice", () => writeTextFile(at("NOTICE.txt"), "NOTICE\n"), "NOTICE.txt: expected SHA-256"],
      ["extra", () => writeTextFile(at("extra.js"), ""), "extra.js: expected absent"],
      ["hidden", () => writeTextFile(at(".hidden"), ""), ".hidden: expected absent"],
      ["inherited", () => writeTextFile(at("constructor"), ""), "constructor: expected absent"],
      ["directory", () => ensureDir(at("nested")), "nested: expected a regular file"],
      [
        "link",
        function* () {
          yield* rm(at("mod.js"));
          yield* until(symlink(at("mod.d.ts"), at("mod.js")));
        },
        "mod.js: expected a regular file",
      ],
    ];
    for (const [name, damage, message] of cases) {
      yield* rm(fixture.output, { recursive: true });
      yield* supplyRuntime(fixture);
      yield* damage();
      for (const flag of ["--verify", "--compare"]) {
        const refused = yield* refusal(prepare(fixture, [flag]));
        expect([name, flag, refused]).toEqual([name, flag, expect.stringContaining(message)]);
      }
      expect(yield* exists(at("NOTICE.txt"))).toBe(true);
    }
    yield* rm(fixture.output, { recursive: true });
    yield* until(symlink(fixture.programs, fixture.output));
    expect(yield* refusal(prepare(fixture, ["--verify"]))).toContain("expected a directory");
    expect(started).toEqual([]);
    expect(fixture.requests).toEqual([]);
  });

  it("compares without writing, whether the rebuild matches or fails", function* () {
    const fixture = yield* useTtyFixture();
    yield* supplyRuntime(fixture);
    const supplied = yield* preparedFiles(fixture);
    const written = (yield* until(lstat(fixture.output))).ino;
    yield* prepare(fixture, ["--compare"]);
    yield* writeTextFile(join(fixture.programs, "wasm.ts"), "other");
    expect(yield* refusal(prepare(fixture, ["--compare"]))).toContain("wasm.ts: expected SHA-256");
    expect(yield* preparedFiles(fixture)).toEqual(supplied);
    expect((yield* until(lstat(fixture.output))).ino).toBe(written);
  });

  /** What to damage, the refusal that names it, and the last program allowed to have run. */
  const DAMAGE: Record<string, [(fixture: TtyFixture) => Operation<unknown>, string, string?]> = {
    ...Object.fromEntries(
      ["source", "clay", "npm", "compiler"].map((name) => [
        `the ${name} archive`,
        [
          function* ({ answers }: TtyFixture): Operation<void> {
            const bytes = answers.get(name);
            if (!(bytes instanceof Uint8Array)) {
              throw new Error(`No ${name} archive`);
            }
            answers.set(
              name,
              bytes.map((byte, index) => (index === 20 ? byte ^ 1 : byte)),
            );
          },
          `/${name}: expected SHA-256`,
        ],
      ]),
    ),
    "an archive's length": [
      function* (fixture) {
        fixture.recipe.source.bytes += 1;
        yield* fixture.repin();
      },
      "bytes, actual",
    ],
    "npm's integrity": [
      function* (fixture) {
        fixture.recipe.npm.integrity = "sha512-other";
        yield* fixture.repin();
      },
      "SHA-512 integrity mismatch",
    ],
    "npm's commit": [
      function* (fixture) {
        fixture.recipe.npm.gitHead = "0".repeat(40);
        yield* fixture.repin();
      },
      "tty npm archive: expected gitHead",
    ],
    "a download": [
      function* ({ answers }) {
        answers.set("clay", 503);
      },
      "/clay: HTTP 503",
    ],
    "the Clay header": [
      (fixture) => fixture.repack("clay", { "clay.h": "other\n" }),
      "clay.h: expected SHA-256",
      "tar -xzf",
    ],
    "upstream's patch": [
      (fixture) => fixture.repack("source", { "patches/clay-debug-mode-enabled.patch": "other\n" }),
      "patches/clay-debug-mode-enabled.patch: expected SHA-256",
      "tar -xzf",
    ],
    "a preimage": [
      (fixture) => fixture.repack("source", { "src/clayterm.c": "void other(void) {}\n" }),
      "src/clayterm.c: expected SHA-256",
      "git apply",
    ],
    "a postimage": [
      function* (fixture) {
        fixture.recipe.postimages["src/clayterm.c"] = sha256("other");
        yield* fixture.repin();
      },
      "src/clayterm.c: expected SHA-256",
      "git apply",
    ],
    "the compiler's version": [
      ({ programs }) => writeTextFile(join(programs, "clang-version"), "clang version 2\n"),
      "WASI SDK compiler: expected clang version 1 (fixture), actual clang version 2",
      "clang --version",
    ],
    "the compiled engine": [
      ({ programs }) => writeTextFile(join(programs, "engine"), "other"),
      "clayterm.wasm: expected SHA-256",
      "clang -o",
    ],
    "the generator": [
      (fixture) => fixture.repack("source", { "tasks/bundle-wasm.ts": "other\n" }),
      "tasks/bundle-wasm.ts: expected SHA-256",
      "clang -o",
    ],
    "the generator's import": [
      function* (fixture) {
        const moved = 'export {};\nimport { brotliCompressSync, constants } from "node:zlib";\n';
        fixture.recipe.generator.sha256 = sha256(moved);
        yield* fixture.repack("source", { "tasks/bundle-wasm.ts": moved });
      },
      "tty generator: expected import",
      "rustup run",
    ],
    "the derived generator": [
      function* (fixture) {
        fixture.pins = { ...fixture.pins, derivedGenerator: sha256("other") };
      },
      "derived tty generator: expected SHA-256",
      "rustup run",
    ],
    "a generator that changed while it ran": [
      ({ programs }) => writeTextFile(join(programs, "regenerate"), ""),
      "tasks/bundle-wasm.ts: expected SHA-256",
      "bun --no-install",
    ],
    "the generated module": [
      ({ programs }) => writeTextFile(join(programs, "wasm.ts"), "other"),
      "wasm.ts: expected SHA-256",
      "bun --no-install",
    ],
    ...Object.fromEntries(
      [0, 2].map((count) => [
        `${count} generated payloads`,
        [
          function* (fixture: TtyFixture): Operation<void> {
            const text = `none;\n${'const compressed=d("a",1);\n'.repeat(count)}`;
            yield* writeTextFile(join(fixture.programs, "wasm.ts"), text);
            fixture.recipe.expected.wasmSource = pin(new TextEncoder().encode(text));
            yield* fixture.repin();
          },
          `wasm.ts: expected one encoded engine payload, found ${count}`,
          "bun --no-install",
        ],
      ]),
    ),
    ...Object.fromEntries(
      [0, 2].map((count) => [
        `${count} published payloads`,
        [
          (fixture: TtyFixture) =>
            fixture.repack("npm", {
              "esm/wasm.js": 'const compressed = d("a", 1);\n'.repeat(count),
            }),
          `wasm.js: expected one encoded engine payload, found ${count}`,
          "bun --no-install",
        ],
      ]),
    ),
    "an unexpected module": [
      (fixture) => fixture.repack("npm", { "esm/other.js": "" }),
      "tty runtime other.js: expected absent",
      "bun --no-install",
    ],
    ...Object.fromEntries(
      [
        "recipe.json",
        "clay-text-cache.patch",
        "NOTICE.txt",
        "host.mjs",
        "encoder/Cargo.toml",
        "encoder/Cargo.lock",
        "encoder/src/lib.rs",
      ].map((path) => [
        `the tracked ${path}`,
        [
          function* ({ root }: TtyFixture): Operation<void> {
            const file = new URL(`packages/cli/vendor/tty/${path}`, root);
            yield* writeTextFile(file, `${yield* readTextFile(file)}\n`);
          },
          `${path}: expected SHA-256`,
        ],
      ]),
    ),
    "the Rust compiler": [
      ({ programs }) =>
        writeTextFile(join(programs, "rustc"), "release: 1.99.1\ncommit-hash: other\n"),
      "rustc: expected host: ",
      "rustup run",
    ],
    "the Rust compiler's commit": [
      function* ({ programs }) {
        const path = join(programs, "rustc");
        yield* writeTextFile(
          path,
          (yield* readTextFile(path)).replace(RUST.rustc, `${RUST.rustc}0`),
        );
      },
      `rustc: expected commit-hash: ${RUST.rustc}, actual commit-hash: ${RUST.rustc}0`,
      "rustup run",
    ],
    "Cargo's commit": [
      function* ({ programs }) {
        const path = join(programs, "cargo");
        yield* writeTextFile(path, (yield* readTextFile(path)).replace(RUST.cargo, RUST.rustc));
      },
      "cargo: expected commit-hash:",
      "rustup run",
    ],
    "a Cargo configuration above scratch": [
      function* ({ directory }) {
        yield* ensureDir(join(directory, ".cargo"));
        yield* writeTextFile(join(directory, ".cargo", "config.toml"), "");
      },
      "config.toml would change the encoder build; set TMPDIR",
      "clang -o",
    ],
    "an older Cargo configuration above scratch": [
      function* ({ directory }) {
        yield* ensureDir(join(directory, ".cargo"));
        yield* writeTextFile(join(directory, ".cargo", "config"), "");
      },
      "/.cargo/config would change the encoder build; set TMPDIR",
      "clang -o",
    ],
    "a missing crate": [
      ({ programs }) => rm(join(programs, "crates", "brotli-6.0.0.crate")),
      "brotli-6.0.0.crate: expected in Cargo's cache, actual missing",
      "rustup run",
    ],
    "a corrupt crate": [
      ({ programs }) => writeTextFile(join(programs, "crates", "brotli-6.0.0.crate"), "other"),
      "brotli-6.0.0.crate: expected SHA-256",
      "rustup run",
    ],
    "another crate": [
      ({ programs }) => writeTextFile(join(programs, "crates", "other-1.0.0.crate"), "other"),
      "other-1.0.0.crate: expected absent",
      "rustup run",
    ],
    "a lock rewritten by the build": [
      ({ programs }) => writeTextFile(join(programs, "relock"), ""),
      "encoder/Cargo.lock: expected SHA-256",
      "rustup run",
    ],
    "an encoder with imports": [
      ({ programs }) =>
        until(
          writeFile(
            join(programs, "encoder.wasm"),
            encoderModule(["input", "compress", "output"], { imports: true }),
          ),
        ),
      "Brotli encoder: expected no imports, actual env.host",
      "rustup run",
    ],
    "an encoder without its memory": [
      ({ programs }) =>
        until(
          writeFile(
            join(programs, "encoder.wasm"),
            encoderModule(["input", "compress", "output"], { memory: "other" }),
          ),
        ),
      "Brotli encoder export memory: expected memory, actual missing",
      "rustup run",
    ],
    "an encoder without a function": [
      ({ programs }) =>
        until(writeFile(join(programs, "encoder.wasm"), encoderModule(["input", "output"]))),
      "Brotli encoder export compress: expected function, actual missing",
      "rustup run",
    ],
  };

  for (const [name, [damage, message, last]] of Object.entries(DAMAGE)) {
    it(`refuses ${name}, and leaves the previous runtime`, function* () {
      const fixture = yield* useTtyFixture();
      yield* ensureDir(fixture.output);
      yield* writeTextFile(join(fixture.output, "mod.js"), PRIOR);
      yield* damage(fixture);
      const started = yield* counted();
      expect(yield* refusal(prepare(fixture))).toContain(message);
      expect(started.at(-1)).toBe(last);
      expect(yield* preparedFiles(fixture)).toEqual({ "tty/mod.js": PRIOR });
      expect(yield* readdir(fixture.temporary)).toEqual([]);
    });
  }

  it("builds beneath a repository and a Cargo home that are not its own", function* () {
    const fixture = yield* useTtyFixture();
    // Git reads the paths of a `diff --git` patch from the repository's root, and skips
    // without a word the ones outside the directory it runs in.
    yield* exec("git", { arguments: ["init", "-q"], cwd: fixture.directory }).expect();
    yield* ensureDir(join(fixture.directory, ".cargo", "registry"));
    yield* writeTextFile(join(fixture.directory, ".cargo", "env"), "");
    yield* prepare(fixture);
    expect(Object.keys(yield* preparedFiles(fixture))).toHaveLength(5);
  });

  it("gives the generator only what it asks for today", function* () {
    const directory = yield* useTempDirectory("tty-host-");
    const files = {
      "host.mjs": yield* until(readFile(new URL("packages/cli/vendor/tty/host.mjs", REPO))),
      "encoder.wasm": encoderModule(["input", "compress", "output"]),
      "clayterm.wasm": new TextEncoder().encode("engine"),
    };
    for (const [name, bytes] of Object.entries(files)) {
      yield* until(writeFile(join(directory, name), bytes));
    }
    const probe = fileURLToPath(new URL("./fixtures/tty-host-probe.mjs", import.meta.url));
    const { stdout } = yield* exec(process.versions.bun ? process.execPath : "bun", {
      arguments: ["--no-install", probe],
      cwd: directory,
    }).expect();
    expect(JSON.parse(stdout)).toEqual(HOST_REFUSALS);
    expect((yield* readdir(directory)).sort()).toEqual(Object.keys(files).sort());
  });

  it("names a failed build and the lock it rewrote", function* () {
    const fixture = yield* useTtyFixture();
    for (const name of ["relock", "build-fails"]) {
      yield* writeTextFile(join(fixture.programs, name), "");
    }
    const [first, second] = (yield* refusal(prepare(fixture))).split("\n");
    expect(first).toMatch(/cargo build .* exited 101$/);
    expect(second).toContain("encoder/Cargo.lock: expected SHA-256");
  });

  it("installs and fetches nothing for a build that may not download", function* () {
    const fixture = yield* useTtyFixture();
    const homes = {
      rustup: join(fixture.programs, "rustup-home"),
      cargo: join(fixture.programs, "cargo-home"),
    };
    const archives = fixture.answers;
    const held = (name: string): Uint8Array => {
      const bytes = archives.get(name);
      if (!(bytes instanceof Uint8Array)) {
        throw new Error(`No ${name} archive`);
      }
      return bytes;
    };
    const build = (): Operation<unknown> =>
      buildTtyWithBun({
        root: fixture.root,
        host: fixture.host,
        pins: fixture.pins,
        acquired: {
          homes,
          inputs: {
            source: held("source"),
            clay: held("clay"),
            npm: held("npm"),
            compiler: held("compiler"),
          },
        },
      });
    const absent = "is not installed, and this build may not download it";
    expect(yield* refusal(build())).toContain(`Rust 1.99.1-`);
    yield* writeTextFile(
      join(fixture.programs, "toolchains"),
      /host: (\S+)/
        .exec(yield* readTextFile(join(fixture.programs, "rustc")))?.[1]
        .replace(/^/, "1.99.1-") ?? "",
    );
    expect(yield* refusal(build())).toBe(`Rust target wasm32-unknown-unknown ${absent}`);
    const calls = yield* fixture.calls();
    expect(calls.filter((call) => /install 1|target add|fetch/.test(call))).toEqual([]);
    expect(fixture.requests).toEqual([]);
  });
});

/** What a process's own `ps` says of it, and nothing once it is reaped. */
function* stateOf(pid: number): Operation<string> {
  const listed = yield* exec("ps", { arguments: ["-o", "stat=", "-p", String(pid)] }).join();
  return listed.stdout.trim();
}

function* running(pid: number): Operation<boolean> {
  const state = yield* stateOf(pid);
  return state !== "" && !state.startsWith("Z");
}

/** Wait for a held program to say it is ready, and hand back its process. */
function* ready(held: string): Operation<number> {
  const path = join(held, "pid");
  while (!(yield* exists(path))) {
    yield* sleep(10);
  }
  return Number(yield* readTextFile(path));
}

/** A held program must be gone, and must have written nothing since. */
function* stopped(held: string, pid: number): Operation<void> {
  expect([pid, yield* running(pid)]).toEqual([pid, false]);
  const writes = join(held, "writes");
  const size = function* (): Operation<number> {
    return (yield* exists(writes)) ? (yield* until(lstat(writes))).size : 0;
  };
  const before = yield* size();
  yield* sleep(60);
  expect(yield* size()).toBe(before);
}

describe("the programs a Bun preparation starts", () => {
  const signalled = (host: BunHost, signals: unknown[]): BunHost => ({
    ...host,
    kill(pid, signal) {
      if (signal !== 0) {
        signals.push(signal);
      }
      return host.kill(pid, signal);
    },
  });

  function hold(host: BunHost, held: string, mode: string, code: number): Operation<string> {
    return runProgram(host, held, {
      executable: "perl",
      args: ["-e", HOLDER, held, mode, String(code)],
      cwd: held,
      environment: { PATH: process.env.PATH ?? "" },
    });
  }

  it("are all gone before a halt returns, however they hold on", function* () {
    // Together, because the ones that ignore SIGTERM are each given two seconds.
    yield* all(
      (
        [
          ["leader", ["SIGTERM"]],
          ["closed", ["SIGTERM"]],
          ["orphan", ["SIGTERM"]],
          ["stubborn", ["SIGTERM", "SIGKILL"]],
          ["pipe", ["SIGTERM", "SIGKILL"]],
          ["stubborn-orphan", ["SIGTERM", "SIGKILL"]],
        ] as const
      ).map(([mode, expected]) =>
        scoped(function* () {
          const held = yield* useTempDirectory("tty-held-");
          const signals: unknown[] = [];
          const task = yield* spawn(() => hold(signalled(bunHost(), signals), held, mode, -1));
          const pid = yield* ready(held);
          const begun = performance.now();
          yield* task.halt();
          expect([mode, signals]).toEqual([mode, expected]);
          expect([mode, performance.now() - begun < 5_000]).toEqual([mode, true]);
          yield* stopped(held, pid);
        }),
      ),
    );
  });

  it("are all gone before a failure or a broken success is reported", function* () {
    yield* all(
      (
        [
          ["orphan", 7, "exited 7"],
          ["orphan", 0, "exited 0 and left a process running"],
          ["stubborn-orphan", 7, "exited 7"],
          ["stubborn-orphan", 0, "exited 0 and left a process running"],
        ] as const
      ).map(([mode, code, message]) =>
        scoped(function* () {
          const held = yield* useTempDirectory("tty-held-");
          const refused = yield* refusal(hold(bunHost(), held, mode, code));
          expect(refused).toContain(message);
          yield* stopped(held, yield* ready(held));
        }),
      ),
    );
  });

  it("may leave behind an exited process that nobody reaps", function* () {
    for (const [code, outcome] of [
      [0, "done"],
      [7, "exited 7"],
      [-1, "halted"],
    ] as const) {
      yield* scoped(function* () {
        const held = yield* useTempDirectory("tty-zombie-");
        yield* ensure(() => writeTextFile(join(held, "release"), ""));
        const signals: unknown[] = [];
        const task = yield* spawn(function* () {
          try {
            yield* hold(signalled(bunHost(), signals), held, "zombie", code);
            return "done";
          } catch (error) {
            return String(error);
          }
        });
        const keeper = yield* ready(held);
        const begun = performance.now();
        if (code === -1) {
          yield* task.halt();
        } else {
          expect(yield* task).toContain(outcome);
        }
        expect(performance.now() - begun).toBeLessThan(2_000);
        // The one that does not reap is outside the group, and was left alone.
        expect(yield* running(keeper)).toBe(true);
        expect(signals).toEqual(code === -1 ? ["SIGTERM"] : []);
      });
    }
  });

  it("are never signalled when they did not start", function* () {
    const signals: unknown[] = [];
    const directory = yield* useTempDirectory("tty-absent-");
    const refused = yield* refusal(
      runProgram(signalled(bunHost(), signals), directory, {
        executable: join(directory, "no such tool"),
        args: ["--version"],
        cwd: directory,
        environment: {},
      }),
    );
    expect(refused).toContain("no such tool did not start:");
    expect(signals).toEqual([]);
  });

  it("print to the caller, and an environment never reaches a failure", function* () {
    const directory = yield* useTempDirectory("tty-print-");
    const sh = (text: string): Operation<string> =>
      runProgram(bunHost(), directory, {
        executable: "/bin/sh",
        args: ["-c", text],
        cwd: directory,
        environment: { SECRET: "proxy-password" },
      });
    expect(yield* sh("printf 'one\\r\\ntwo é'; printf other >&2")).toBe("one\r\ntwo é");
    const refused = yield* refusal(sh("exit 3"));
    expect(refused).toBe("/bin/sh -c exit 3 exited 3");
    expect(yield* refusal(sh("kill -KILL $$"))).toContain("was stopped by SIGKILL");
  });

  /**
   * The process table is a double here: the program is a plain one that ends when
   * the adapter's own teardown asks, and only what the host answers is unusual.
   */
  it("end the preparation when nothing can show they have stopped", function* () {
    const refuse = (code: string) => (): never => {
      throw Object.assign(new Error(`kill ${code}`), { code });
    };
    const abandoned: string[] = [];
    const cases: [string, (host: BunHost, group: number) => Partial<BunHost>, string][] = [
      ["a live member behind EPERM", () => ({ kill: refuse("EPERM") }), "still running"],
      [
        "a live member alongside an exited zombie",
        (_real, group) => ({
          kill: refuse("EPERM"),
          *processes() {
            return `1 Ss\n${group} Z\n${group} S+\n`;
          },
        }),
        "still running",
      ],
      [
        "ps failing",
        () => ({
          kill: refuse("EPERM"),
          *processes() {
            throw new Error("ps: no such thing");
          },
        }),
        "ps: no such thing",
      ],
      [
        "ps unreadable",
        () => ({
          kill: refuse("EPERM"),
          *processes() {
            return "PGID STAT\n";
          },
        }),
        "unreadable line",
      ],
      [
        "a group ps does not list",
        () => ({
          kill: refuse("EPERM"),
          *processes() {
            return "1 Ss\n";
          },
        }),
        "still running",
      ],
      ["a refused signal", () => ({ kill: refuse("EINVAL") }), "cannot be read: kill EINVAL"],
    ];
    yield* all(
      cases.map(([name, change, reason]) =>
        scoped(function* () {
          const held = yield* useTempDirectory("tty-unproved-");
          let group = 0;
          yield* ProcessApi.around({
            *exec([command, options], next) {
              const child = yield* next(command, options);
              group = child.pid;
              return child;
            },
          });
          const real = bunHost();
          const host: BunHost = {
            ...real,
            *processes() {
              return `1 Ss\n${group} S+\n`;
            },
            abandon(message) {
              abandoned.push(message);
              // The test's stand-in for ending the process, so the program must be ended here.
              real.kill(-group, "SIGKILL");
              throw new Error(message);
            },
            ...change(real, group),
          };
          // It exits at once: only the answers about it are in question.
          const refused = yield* refusal(
            runProgram(host, held, {
              executable: "perl",
              args: [
                "-e",
                'if (!fork()) { open(STDOUT, ">/dev/null"); open(STDERR, ">/dev/null"); sleep 20 }',
              ],
              cwd: held,
              environment: { PATH: process.env.PATH ?? "" },
            }),
          );
          expect([name, refused]).toEqual([name, expect.stringContaining(reason)]);
          expect(refused).toContain("exited 0 and left a process running");
          expect(refused).toContain(`process group ${group} could not be stopped`);
          expect(refused).toContain(`then remove ${held}`);
        }),
      ),
    );
    expect(abandoned).toHaveLength(cases.length);
  });

  /**
   * Nothing here is a real process. Once the group is gone, its number answers as it
   * would if the machine had given it to somebody else.
   */
  it("are not signalled again once their group is gone", function* () {
    const group = 2 ** 31 - 1;
    const cases = [
      { gone: "SIGTERM", closing: 0, signals: ["SIGTERM"] },
      { gone: "SIGTERM", closing: 2_200, signals: ["SIGTERM"] },
      { gone: "SIGKILL", closing: 0, signals: ["SIGTERM", "SIGKILL"] },
      { gone: "SIGTERM", closing: undefined, signals: ["SIGTERM"] },
    ] as const;
    yield* all(
      cases.map(({ gone, closing, signals }) =>
        scoped(function* () {
          const sent: unknown[] = [];
          const left = withResolvers<void>();
          const closed = withResolvers<ExitStatus>();
          let output = "open";
          yield* spawn(function* () {
            yield* left.operation;
            if (closing !== undefined) {
              yield* sleep(closing);
              output = "closed";
              closed.resolve({ code: 0 });
            }
          });
          yield* ProcessApi.around({
            *exec() {
              const silent = createSignal<Uint8Array, void>();
              return {
                pid: group,
                stdin: { send() {} },
                stdout: silent,
                stderr: silent,
                *around() {},
                join: () => closed.operation,
                expect: () => closed.operation,
              };
            },
          });
          const abandoned: string[] = [];
          const host: BunHost = {
            ...bunHost(),
            kill(pid, signal) {
              expect(pid).toBe(-group);
              sent.push(signal);
              if (signal === gone && sent.indexOf(signal) === sent.length - 1) {
                left.resolve();
                throw Object.assign(new Error("kill ESRCH"), { code: "ESRCH" });
              }
              return true;
            },
            *processes() {
              return `${group} R\n`;
            },
            abandon(message) {
              abandoned.push(message);
              throw new Error(message);
            },
          };
          const program = { executable: "tool", args: [], cwd: "/", environment: {} };
          const task = yield* spawn(() => runProgram(host, "/scratch", program));
          yield* sleep(0);
          if (closing === undefined) {
            expect(yield* refusal(task.halt())).toContain(
              "it has gone, and a process that left it",
            );
          } else {
            yield* task.halt();
          }
          expect({ sent, output, abandoned: abandoned.length }).toEqual({
            sent: signals,
            output: closing === undefined ? "open" : "closed",
            abandoned: closing === undefined ? 1 : 0,
          });
        }),
      ),
    );
  });

  it("are taken as finished when a group ps does not list has gone", function* () {
    const directory = yield* useTempDirectory("tty-unlisted-");
    let asked = 0;
    const host: BunHost = {
      ...bunHost(),
      kill() {
        asked += 1;
        throw Object.assign(new Error("kill"), { code: asked === 1 ? "EPERM" : "ESRCH" });
      },
      *processes() {
        return "1 Ss\n";
      },
    };
    const program = { executable: "/bin/sh", args: ["-c", "echo ok"], cwd: directory };
    expect(yield* runProgram(host, directory, { ...program, environment: {} })).toBe("ok\n");
    expect(asked).toBe(2);
  });

  it("are taken as finished when EPERM hides only exited ones", function* () {
    let group = 0;
    yield* ProcessApi.around({
      *exec([command, options], next) {
        const child = yield* next(command, options);
        group = child.pid;
        return child;
      },
    });
    const directory = yield* useTempDirectory("tty-exited-");
    const host: BunHost = {
      ...bunHost(),
      kill() {
        throw Object.assign(new Error("kill EPERM"), { code: "EPERM" });
      },
      *processes() {
        // Linux pads and marks sessions; a similar number is another group.
        return `    1 Ss\n${group} Z\n${String(group).padStart(9)} Zs+  \n${group}0 R\n`;
      },
    };
    const program = { executable: "/bin/sh", args: ["-c", "echo ok"], cwd: directory };
    expect(yield* runProgram(host, directory, { ...program, environment: {} })).toBe("ok\n");
  });
});

describe("a cancelled Bun preparation", () => {
  it("stops whichever tool is running before removing scratch, and publishes nothing", function* () {
    function* cancelled(stage: "tar" | "clang" | "cargo" | "bun"): Operation<void> {
      const fixture = yield* useTtyFixture();
      yield* ensureDir(fixture.output);
      yield* writeTextFile(join(fixture.output, "mod.js"), PRIOR);
      yield* fixture.hold(stage, "stubborn-orphan");
      let scratch = "";
      yield* ProcessApi.around({
        *exec([command, options], next) {
          scratch ||= dirname(options?.cwd ?? "");
          return yield* next(command, options);
        },
      });
      const task = yield* spawn(() => prepare(fixture));
      const pid = yield* ready(fixture.held);
      let returned = false;
      const halting = yield* spawn(function* () {
        yield* task.halt();
        returned = true;
      });
      // It ignores SIGTERM for as long as it is allowed to.
      yield* sleep(300);
      expect([returned, yield* running(pid), yield* exists(scratch)]).toEqual([false, true, true]);
      yield* halting;
      expect(scratch).toContain("xmd-tty-bun-");
      expect(yield* exists(scratch)).toBe(false);
      yield* stopped(fixture.held, pid);
      expect(yield* preparedFiles(fixture)).toEqual({ "tty/mod.js": PRIOR });
    }
    yield* all(
      (["tar", "clang", "cargo", "bun"] as const).map((stage) => scoped(() => cancelled(stage))),
    );
  });

  /** The entry in a process of its own, with the fixture for its checkout and tools. */
  function* entry(fixture: TtyFixture, limit?: number): Operation<Process> {
    const { root, pins, host } = fixture;
    const state = join(fixture.directory, "entry.json");
    const { executable, environment } = host;
    yield* writeTextFile(
      state,
      JSON.stringify({ root, pins, limit, host: { executable, environment } }),
    );
    const driver = fileURLToPath(new URL("./fixtures/tty-preparation-driver.ts", import.meta.url));
    const flags = process.versions.bun ? ["--no-install"] : ["run", "--allow-all", "--frozen"];
    return yield* ProcessApi.operations.exec(process.execPath, {
      arguments: [...flags, driver, "--bun-entry", state],
      cwd: fileURLToPath(REPO),
    });
  }

  it("ends its own process without success on SIGINT and SIGTERM", function* () {
    yield* all(
      (
        [
          ["SIGINT", 130],
          ["SIGTERM", 143],
        ] as const
      ).map(([signal, code]) =>
        scoped(function* () {
          const fixture = yield* useTtyFixture();
          yield* fixture.hold("cargo", "stubborn-orphan");
          const child = yield* entry(fixture);
          const pid = yield* ready(fixture.held);
          process.kill(child.pid, signal);
          expect([signal, (yield* child.join()).code]).toEqual([signal, code]);
          yield* stopped(fixture.held, pid);
          expect(yield* readdir(fixture.temporary)).toEqual([]);
          expect(yield* exists(fixture.output)).toBe(false);
        }),
      ),
    );
  });

  /**
   * A program that left its group still holds the output open, so neither its end
   * nor the adapter's can ever be waited for.
   */
  it("ends its own process and keeps scratch when a program cannot be stopped", function* () {
    const fixture = yield* useTtyFixture();
    yield* ensure(() => writeTextFile(join(fixture.held, "release"), ""));
    yield* fixture.hold("clang", "escaped", 0);
    const child = yield* entry(fixture, 1_500);
    const errors: Uint8Array[] = [];
    yield* child.around({
      *stderr([bytes], next) {
        errors.push(bytes);
        return yield* next(bytes);
      },
    });
    const pid = yield* ready(fixture.held);
    expect((yield* child.join()).code).toBe(1);
    const report = Buffer.concat(errors).toString();
    expect(report).toContain("the preparation did not finish within 1.5 seconds\n");
    expect(report).toMatch(/process group \d+ could not be stopped: it has gone, and a process/);
    const kept = yield* readdir(fixture.temporary);
    expect(kept).toHaveLength(1);
    expect(report).toContain(`then remove ${join(fixture.temporary, kept[0]!)}`);
    expect(yield* running(pid)).toBe(true);
    expect(yield* exists(fixture.output)).toBe(false);
  });

  it("does not disturb another one working beside it", function* () {
    const [cancelled, kept] = [yield* useTtyFixture(), yield* useTtyFixture()];
    // Both make scratch in one directory, from archives of the same names.
    kept.host = {
      ...kept.host,
      environment: { ...kept.host.environment, TMPDIR: cancelled.temporary },
    };
    for (const fixture of [cancelled, kept]) {
      yield* supplyRuntime(fixture);
      yield* fixture.hold("cargo", "leader");
    }
    const first = yield* spawn(() => prepare(cancelled, ["--compare"]));
    const second = yield* spawn(() => refusal(prepare(kept, ["--compare"])));
    yield* ready(cancelled.held);
    const survivor = yield* ready(kept.held);
    expect(yield* readdir(cancelled.temporary)).toHaveLength(2);
    yield* first.halt();
    expect(yield* readdir(cancelled.temporary)).toHaveLength(1);
    expect(yield* running(survivor)).toBe(true);
    process.kill(survivor, "SIGKILL");
    expect(yield* second).toContain("was stopped by SIGKILL");
    yield* rm(join(kept.programs, "hold-cargo"));
    yield* prepare(kept, ["--compare"]);
    expect(yield* readdir(cancelled.temporary)).toEqual([]);
  });

  it("lets go of a download that is still arriving", function* () {
    const fixture = yield* useTtyFixture();
    fixture.answers.set("clay", "hang");
    const task = yield* spawn(() => prepare(fixture));
    while (!fixture.requests.includes("clay")) {
      yield* sleep(5);
    }
    yield* race([task.halt(), sleep(5_000)]);
    expect(yield* readdir(fixture.temporary)).toEqual([]);
    expect(yield* exists(fixture.output)).toBe(false);
  });

  it("is what running out of time comes to, and says so", function* () {
    const fixture = yield* useTtyFixture();
    yield* fixture.hold("clang", "stubborn");
    const refused = yield* refusal(prepare(fixture, [], { limit: 1_500 }));
    expect(refused).toBe("the preparation did not finish within 1.5 seconds");
    yield* stopped(fixture.held, yield* ready(fixture.held));
  });

  it("reports what failed first when removing scratch fails too", function* () {
    const fixture = yield* useTtyFixture();
    let scratch = "";
    yield* ensure(function* () {
      yield* until(chmod(scratch, 0o755));
      yield* rm(scratch, { recursive: true, force: true });
    });
    yield* ProcessApi.around({
      *exec([command, options], next) {
        if (command === "git") {
          scratch = dirname(dirname(dirname(options?.cwd ?? "")));
          yield* until(chmod(scratch, 0o555));
          return yield* next("/bin/sh", { ...options, arguments: ["-c", "exit 6"] });
        }
        return yield* next(command, options);
      },
    });
    const [first, second] = (yield* refusal(prepare(fixture))).split("\n");
    expect(first).toContain("git apply --check");
    expect(first).toContain("exited 6");
    expect(second).toContain("cleanup failed too:");
  });
});
