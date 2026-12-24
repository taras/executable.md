import { main, scoped, until } from "effection";
import type { Operation } from "effection";
import { exec } from "@effectionx/process";
import { ensureDir, exists, readTextFile, readdir, rm, writeTextFile } from "@effectionx/fs";
import { cp, readFile, realpath, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { brotliDecompressSync } from "node:zlib";
import { TtyRecipe } from "../../lib/tty-recipe.ts";
import { buildTtyRuntime, compilerHost, publishTty, readTtyRecipe } from "../../lib/prepare-tty.ts";
import type { TtyInputs } from "../../lib/prepare-tty.ts";
import { downloadClaudeInput } from "../../lib/prepare-claude.ts";
import { sha256 } from "../../lib/claude-snapshot-module.ts";
import { useTempDirectory } from "../../lib/temp-directory.ts";
import {
  BUN_TTY_PINS,
  bunHost,
  buildTtyWithBun,
  copyLockedCrates,
  prepareTtyWithBun,
  readHelpers,
  RUST,
  ttyTarget,
  useEncoder,
} from "../../prepare-tty-bun.ts";
import type { BunTtyPins, RustHomes } from "../../prepare-tty-bun.ts";
import { HOST_REFUSALS } from "./tty-bun-fixture.ts";

const repo = new URL("../../../", import.meta.url);

function* run(argv: string[], cwd: string, receipt: string): Operation<void> {
  const result = yield* scoped(() => exec(argv[0]!, { arguments: argv.slice(1), cwd }).join());
  yield* writeTextFile(`${receipt}.log`, result.stdout + result.stderr);
  if (result.code !== 0) { throw new Error(`${argv.join(" ")} failed; see ${receipt}.log`); }
}

function* manifest(directory: string): Operation<Record<string, string>> {
  const files: Record<string, string> = {};
  for (const name of (yield* readdir(directory)).sort()) { files[name] = sha256(yield* until(readFile(join(directory, name)))); }
  return files;
}

/** Repack one verified archive with `path` changed, and pin the recipe to the repacked bytes. */
function* repacked(work: string, bytes: Uint8Array, path: string, recipe: TtyRecipe): Operation<{ source: Uint8Array; recipe: TtyRecipe }> {
  yield* ensureDir(work);
  yield* until(writeFile(join(work, "input.tgz"), bytes));
  yield* run(["tar", "-xzf", "input.tgz"], work, join(work, "extract"));
  const prefix = `tty-${recipe.source.commit}`;
  const target = join(work, prefix, path);
  yield* writeTextFile(target, (yield* readTextFile(target)).replace("void reduce(", "void reduced("));
  yield* run(["tar", "-czf", "changed.tgz", prefix], work, join(work, "repack"));
  const source = new Uint8Array(yield* until(readFile(join(work, "changed.tgz"))));
  const altered = TtyRecipe.parse(recipe);
  altered.source.sha256 = sha256(source);
  altered.source.bytes = source.length;
  return { source, recipe: altered };
}

const ARCHIVES = ["source", "clay", "npm", "compiler"] as const;
const VENDOR = "packages/cli/vendor/tty";

function homesIn(directory: string): RustHomes {
  return { rustup: join(directory, "rustup"), cargo: join(directory, "cargo") };
}

function* copyTree(from: string, to: string): Operation<void> {
  yield* until(cp(from, to, { recursive: true, verbatimSymlinks: true }));
}

/** Fill `seed` with a Rust home, the compressed crates and the four archives, over the network. */
function* acquireSeed(seed: string): Operation<void> {
  const host = bunHost();
  const helpers = yield* readHelpers(repo, BUN_TTY_PINS);
  yield* ensureDir(join(seed, "archives"));
  yield* scoped(function* () {
    const directory = yield* until(realpath(yield* useTempDirectory("xmd-tty-acquire-")));
    const encoder = yield* useEncoder({ root: repo, host, pins: BUN_TTY_PINS }, directory, helpers);
    const homes = yield* encoder.acquire();
    yield* copyTree(homes.rustup, homesIn(seed).rustup);
    yield* copyLockedCrates(homes.cargo, homesIn(seed).cargo, new TextDecoder().decode(helpers.lock));
  });
  const { recipe } = helpers;
  const compiler = recipe.compiler.archives[ttyTarget(host)];
  if (!compiler) { throw new Error(`No pinned WASI SDK archive for ${ttyTarget(host)}`); }
  for (const [name, pin] of Object.entries({ source: recipe.source, clay: recipe.clay, npm: recipe.npm, compiler })) {
    yield* until(writeFile(join(seed, "archives", `${name}.tgz`), yield* downloadClaudeInput(pin)));
  }
}

function* readSeed(seed: string): Operation<TtyInputs> {
  const read = function* (name: string): Operation<Uint8Array> {
    return new Uint8Array(yield* until(readFile(join(seed, "archives", `${name}.tgz`))));
  };
  const [source, clay, npm, compiler] = ARCHIVES;
  return { source: yield* read(source), clay: yield* read(clay), npm: yield* read(npm), compiler: yield* read(compiler) };
}

/** Build from a private copy of `seed`, which holds nothing unpacked or compiled for this project. */
function* rebuildFromSeed(seed: string, homes: RustHomes, root: URL, pins: BunTtyPins) {
  return yield* buildTtyWithBun({ root, host: bunHost(), pins, acquired: { inputs: yield* readSeed(seed), homes } });
}

/** The compressed stream and the engine inside a published `wasm.js`, decoded without running it. */
function decodeRuntime(module: string): { stream: Uint8Array; engine: Uint8Array } {
  const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ.-:+=^!/*?&<>()[]{}@%$#";
  const [, text, length] = /const compressed = d\("([^"]*)", (\d+)\);/.exec(module) ?? [];
  if (text === undefined || length === undefined) { throw new Error("wasm.js holds no payload"); }
  const bytes: number[] = [];
  for (let at = 0; at < text.length; at += 5) {
    const value = [...text.slice(at, at + 5)].reduce((sum, digit) => sum * 85 + ALPHABET.indexOf(digit), 0);
    bytes.push(Math.floor(value / 2 ** 24), Math.floor(value / 2 ** 16) % 256, Math.floor(value / 256) % 256, value % 256);
  }
  const stream = new Uint8Array(bytes.slice(0, Number(length)));
  return { stream, engine: new Uint8Array(brotliDecompressSync(stream)) };
}

/** The pinned Brotli stream. The recipe holds only what goes in and what comes out around it. */
const STREAM = { bytes: 31255, sha256: "cd9dd2dd167d46da100c83041512d4a09a6560d59a685e55b7669f1e6d81cb2a" };

function same(name: string, actual: unknown, expected: unknown): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`${name}: expected ${JSON.stringify(expected)}, actual ${JSON.stringify(actual)}`);
  }
}

/** What the real toolchain does with inputs the offline suite can only imitate. */
function* bunControls(evidence: string): Operation<void> {
  if (yield* exists(evidence)) { throw new Error(`Evidence destination already exists: ${evidence}`); }
  yield* ensureDir(evidence);
  const recipe = yield* readTtyRecipe(repo);
  const { stream, engine } = decodeRuntime(yield* readTextFile(new URL("packages/cli/generated/tty/wasm.js", repo)));
  same("compressed stream", { bytes: stream.length, sha256: sha256(stream) }, STREAM);
  same("decoded engine", { sha256: sha256(engine), bytes: engine.length }, recipe.expected.wasm);
  const exported = WebAssembly.Module.exports(new WebAssembly.Module(new Uint8Array(engine))).length;
  const report: Record<string, unknown> = { stream: STREAM, engine: recipe.expected.wasm, exported };

  yield* scoped(function* () {
    const seed = yield* until(realpath(yield* useTempDirectory("xmd-tty-controls-")));
    yield* acquireSeed(seed);
    const homes = homesIn(seed);
    const refused = function* (name: string, expected: string, root = repo, pins = BUN_TTY_PINS): Operation<void> {
      let refusal = "";
      try { yield* rebuildFromSeed(seed, homes, root, pins); } catch (error) { refusal = String(error); }
      if (!refusal.includes(expected)) { throw new Error(`${name}: expected ${expected}, actual ${refusal || "a runtime"}`); }
      report[name] = refusal;
    };

    // The tracked host beside the real encoder: the pinned stream, and nothing else it is asked for.
    const directory = join(seed, "host");
    yield* ensureDir(directory);
    const helpers = yield* readHelpers(repo, BUN_TTY_PINS);
    const encoder = yield* useEncoder(
      { root: repo, host: bunHost(), pins: BUN_TTY_PINS, acquired: { inputs: yield* readSeed(seed), homes } },
      directory,
      helpers,
    );
    const asked = join(directory, "asked");
    yield* ensureDir(asked);
    for (const [name, bytes] of [["host.mjs", helpers.host], ["encoder.wasm", yield* encoder.build()], ["clayterm.wasm", engine]] as const) {
      yield* until(writeFile(join(asked, name), bytes));
    }
    const probe = fileURLToPath(new URL("tty-host-probe.mjs", import.meta.url));
    const { stdout } = yield* exec(process.execPath, { arguments: ["--no-install", probe, "--compress"], cwd: asked }).expect();
    const refusals: unknown = JSON.parse(stdout);
    same("host refusals", refusals, HOST_REFUSALS);
    const made = yield* until(readFile(join(asked, "stream.br")));
    same("host stream", { bytes: made.length, sha256: sha256(made) }, STREAM);
    report["host"] = { stream: STREAM, refusals };

    // Without the wrapper's log2f the encoder still builds, and writes another valid stream.
    const root = pathToFileURL(`${join(seed, "without-log2f")}/`);
    yield* copyTree(fileURLToPath(new URL(VENDOR, repo)), fileURLToPath(new URL(VENDOR, root)));
    const wrapper = new URL(`${VENDOR}/encoder/src/lib.rs`, root);
    const source = yield* readTextFile(wrapper);
    const changed = source.replace(/#\[no_mangle\]\npub extern "C" fn log2f[^}]+\}\n/, "");
    if (changed === source) { throw new Error("The wrapper has no log2f to remove"); }
    yield* writeTextFile(wrapper, changed);
    yield* refused("without log2f", `wasm.ts: expected SHA-256 ${recipe.expected.wasmSource.sha256}, actual ec1f0de4`, root, { ...BUN_TTY_PINS, encoder: sha256(changed) });

    const cache = join(homes.cargo, "registry", "cache");
    const [registry] = yield* readdir(cache);
    const crate = join(cache, registry!, "brotli-6.0.0.crate");
    const bytes = yield* until(readFile(crate));
    yield* until(writeFile(crate, bytes.map((byte, index) => index === 9 ? byte ^ 1 : byte)));
    yield* refused("corrupt crate", "brotli-6.0.0.crate: expected SHA-256");
    yield* rm(crate);
    yield* refused("missing crate", "brotli-6.0.0.crate: expected in Cargo's cache, actual missing");
    yield* until(writeFile(crate, bytes));

    yield* run(["env", `RUSTUP_HOME=${homes.rustup}`, `CARGO_HOME=${homes.cargo}`, "rustup", "target", "remove", "--toolchain", RUST.toolchain, RUST.target], seed, join(evidence, "target-remove"));
    yield* refused("missing target", `Rust target ${RUST.target} is not installed, and this build may not download it`);
  });
  yield* writeTextFile(join(evidence, "bun-controls.json"), JSON.stringify(report, null, 2) + "\n");
  console.log(JSON.stringify(report, null, 2));
}

main(function* (args) {
  const [mode, ...operands] = args;
  const [first, second] = operands.map((operand) => resolve(operand));
  if (mode === "--bun-entry" && first) {
    // The entry in a process of its own, over the fixture its test described.
    const { root, pins, host, limit } = JSON.parse(yield* readTextFile(first));
    return yield* prepareTtyWithBun({ root: new URL(root), args: operands.slice(1), bun: "1.5.0", pins, limit, host: { ...bunHost(), ...host } });
  }
  if (mode === "--bun-controls" && first) { return yield* bunControls(first); }
  if (mode === "--bun-acquire" && first) { return yield* acquireSeed(first); }
  if (mode === "--bun-offline" && first && second) {
    const copy = yield* until(realpath(yield* useTempDirectory("xmd-tty-replay-")));
    yield* copyTree(first, copy);
    const { recipe, files, identities } = yield* rebuildFromSeed(copy, homesIn(copy), repo, BUN_TTY_PINS);
    yield* publishTty(pathToFileURL(join(second, "tty")), files, recipe);
    return console.log([...identities, `wrote ${join(second, "tty")}`].join("\n"));
  }
  if (args[0] !== "--artifacts" || !args[1]) { throw new Error("usage: tty-preparation-driver.ts --artifacts <private destination> | --bun-controls <private destination> | --bun-acquire <seed> | --bun-offline <seed> <private destination>"); }
  const evidence = resolve(args[1]);
  if (yield* exists(evidence)) { throw new Error(`Evidence destination already exists: ${evidence}`); }
  yield* ensureDir(evidence);
  const listed = yield* exec("git", { arguments: ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], cwd: fileURLToPath(repo) }).expect();
  const candidate: Record<string, string> = {};
  for (const path of listed.stdout.split("\0").filter(Boolean)) {
    if (yield* exists(new URL(path, repo))) { candidate[path] = sha256(yield* until(readFile(new URL(path, repo)))); }
  }
  yield* writeTextFile(join(evidence, "candidate.json"), JSON.stringify(candidate, null, 2) + "\n");

  const recipe = yield* readTtyRecipe(repo);
  const archive = recipe.compiler.archives[compilerHost()];
  if (!archive) { throw new Error(`No pinned WASI SDK archive for ${compilerHost()}`); }
  const inputs: TtyInputs = {
    source: yield* downloadClaudeInput(recipe.source),
    clay: yield* downloadClaudeInput(recipe.clay),
    npm: yield* downloadClaudeInput(recipe.npm),
    compiler: yield* downloadClaudeInput(archive),
  };

  const fresh: unknown[] = [];
  for (const index of [1, 2]) {
    const output = join(evidence, `fresh-${index}`, "tty");
    yield* scoped(function* () {
      const files = yield* buildTtyRuntime(repo, recipe, inputs);
      yield* publishTty(pathToFileURL(output), files, recipe);
    });
    const files = yield* manifest(output);
    const expected = JSON.stringify(recipe.expected.runtime, Object.keys(recipe.expected.runtime).sort());
    if (JSON.stringify(files, Object.keys(files).sort()) !== expected) { throw new Error(`Fresh preparation ${index} differs from the recipe runtime`); }
    fresh.push({ index, host: compilerHost(), wasm: recipe.expected.wasm, wasmSource: recipe.expected.wasmSource, files });
  }
  yield* writeTextFile(join(evidence, "fresh-output-correspondence.json"), JSON.stringify(fresh, null, 2) + "\n");

  const negative = join(evidence, "negative");
  const output = join(negative, "tty");
  yield* ensureDir(output);
  yield* writeTextFile(join(output, "mod.js"), "previous complete runtime\n");
  const corrupt = inputs.source.slice();
  corrupt[0] = corrupt[0]! ^ 1;
  const missing = yield* repacked(join(negative, "preimage"), inputs.source, "src/clayterm.c", recipe);
  const cases: Array<{ name: string; inputs: TtyInputs; recipe: TtyRecipe }> = [
    { name: "corrupt-source-archive", inputs: { ...inputs, source: corrupt }, recipe },
    { name: "missing-patch-preimage", inputs: { ...inputs, source: missing.source }, recipe: missing.recipe },
  ];
  const refusals: unknown[] = [];
  for (const test of cases) {
    let failure: unknown;
    try {
      yield* scoped(function* () {
        const files = yield* buildTtyRuntime(repo, test.recipe, test.inputs);
        yield* publishTty(pathToFileURL(output), files, test.recipe);
      });
    } catch (error) { failure = error; }
    if (!(failure instanceof Error)) { throw new Error(`Negative control passed: ${test.name}`); }
    const preserved = (yield* readdir(output)).join(",") === "mod.js" && (yield* readTextFile(join(output, "mod.js"))) === "previous complete runtime\n";
    if (!preserved) { throw new Error(`Negative control replaced prior output: ${test.name}`); }
    refusals.push({ name: test.name, refusal: failure.message, priorOutputPreserved: preserved });
  }
  yield* writeTextFile(join(evidence, "negative-controls.json"), JSON.stringify(refusals, null, 2) + "\n");
  console.log(JSON.stringify({ evidence, fresh: fresh.length, refusals }));
});
