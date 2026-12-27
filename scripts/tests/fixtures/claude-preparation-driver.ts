import { main, scoped, sleep, spawn, until, withResolvers } from "effection";
import type { Operation } from "effection";
import { exec, ProcessApi, Stdio } from "@effectionx/process";
import type { Process } from "@effectionx/process";
import { copyFile, ensureDir, exists, readdir, readTextFile, writeTextFile } from "@effectionx/fs";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { join, dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import process from "node:process";
import { ClaudeRecipe, recipeInputsSha256 } from "../../lib/claude-recipe.ts";
import { buildClaudePayload, CLAUDE_OUTPUT, downloadClaudeInput, publishClaude } from "../../lib/prepare-claude.ts";
import type { UseClaudeTools } from "../../lib/prepare-claude.ts";
import { bunClaudeTools, DERIVED_LOCK_SHA256 } from "../../prepare-claude-bun.ts";
import { claudeSnapshotModule, sha256 } from "../../lib/claude-snapshot-module.ts";

const repo = new URL("../../../", import.meta.url);
const inherited = Object.fromEntries(Object.entries(process.env).filter((pair): pair is [string, string] => typeof pair[1] === "string"));
function* child(argv: string[], cwd: string, env: Record<string, string>, receipt: string): Operation<void> {
  const start = Date.now();
  const result = yield* scoped(() => exec(argv[0]!, { arguments: argv.slice(1), cwd, env }).join());
  yield* writeTextFile(`${receipt}.log`, result.stdout + result.stderr);
  yield* writeTextFile(`${receipt}.json`, JSON.stringify({ argv, cwd, exitCode: result.code, signal: result.signal, elapsedMs: Date.now() - start }, null, 2) + "\n");
  if (result.code !== 0) { throw new Error(`${argv.join(" ")} failed; see ${receipt}.log`); }
}

interface Inputs { recipe: ClaudeRecipe; source: Uint8Array; sdk: Uint8Array }

/** Each refusal is the named one, and leaves `sentinel`, the previous complete output, alone. */
function* negativeControls(evidence: string, { recipe, source, sdk }: Inputs, sentinel: string, useTools?: UseClaudeTools): Operation<void> {
  const negativeRoot = join(evidence, "negative");
  yield* ensureDir(negativeRoot);
  const output = pathToFileURL(join(negativeRoot, "claude.ts"));
  yield* writeTextFile(output, sentinel);
  const failures: unknown[] = [];
  const corrupt = source.slice(); corrupt[0] = corrupt[0]! ^ 1;
  const cases: Array<{name: string; source: Uint8Array; sdk: Uint8Array; recipe: ClaudeRecipe; refusal: string}> = [
    { name: "corrupt-source-archive", source: corrupt, sdk, recipe, refusal: "source archive: expected SHA-256" },
  ];
  // Repack a verified input only to reach a distinct inner validation boundary.
  const repacked: Array<{ kind: string; archive: "source" | "sdk"; path: string; refusal: string }> = [
    { kind: "lock", archive: "source", path: "package-lock.json", refusal: "package-lock.json: expected SHA-256" },
    { kind: "compiler-integrity", archive: "source", path: "package-lock.json", refusal: "package-lock.json typescript integrity: expected" },
    { kind: "adapter-preimage", archive: "source", path: "src/acp-agent.ts", refusal: "src/acp-agent.ts: expected SHA-256" },
    { kind: "sdk-input", archive: "sdk", path: "sdk.mjs", refusal: "SDK module: expected SHA-256" },
    { kind: "sdk-declarations", archive: "sdk", path: "sdk.d.ts", refusal: "SDK declarations: expected SHA-256" },
  ];
  for (const { kind, archive, path, refusal } of repacked) {
    const work = join(negativeRoot, kind); yield* ensureDir(work);
    yield* until(writeFile(join(work, "input.tgz"), archive === "sdk" ? sdk : source));
    yield* child(["tar", "-xzf", "input.tgz"], work, inherited, join(work, "extract"));
    const prefix = archive === "sdk" ? "package" : `claude-agent-acp-${recipe.upstreamCommit}`;
    const target = join(work, prefix, path);
    const text = yield* readTextFile(target);
    const edited = kind === "compiler-integrity" ? text.replace(recipe.compiler.integrity, recipe.sdk.integrity) : text + "\n";
    yield* writeTextFile(target, edited);
    yield* child(["tar", "-czf", "changed.tgz", prefix], work, inherited, join(work, "repack"));
    const changed = yield* until(readFile(join(work, "changed.tgz")));
    const altered = ClaudeRecipe.parse(recipe);
    if (archive === "sdk") {
      altered.sdk.sha256 = sha256(changed); altered.sdk.bytes = changed.length;
      altered.sdk.integrity = `sha512-${createHash("sha512").update(changed).digest("base64")}`;
    } else { altered.source.sha256 = sha256(changed); altered.source.bytes = changed.length; }
    if (kind === "compiler-integrity") { altered.sourceLockSha256 = sha256(edited); }
    altered.inputsSha256 = recipeInputsSha256(altered);
    cases.push({ name: kind, source: archive === "sdk" ? source : changed, sdk: archive === "sdk" ? changed : sdk, recipe: altered, refusal });
  }
  for (const test of cases) {
    let failure: unknown;
    try {
      const payload = yield* scoped(() => buildClaudePayload(repo, test.recipe, test, useTools));
      yield* publishClaude(output, payload, test.recipe);
    } catch (error) { failure = error; }
    if (!(failure instanceof Error)) { throw new Error(`Negative control passed: ${test.name}`); }
    if (!failure.message.includes(test.refusal)) { throw new Error(`Negative control refused for another reason: ${test.name}`, { cause: failure }); }
    if ((yield* readTextFile(output)) !== sentinel) { throw new Error(`Negative control replaced prior output: ${test.name}`); }
    failures.push({ name: test.name, refusal: failure.message, priorOutputPreserved: true });
  }
  const sdkWork = join(negativeRoot, "sdk-input/package/sdk.mjs");
  const pristine = (yield* readTextFile(sdkWork)).slice(0, -1);
  const transform = yield* until(import(new URL("packages/acp/vendor/adapters/claude/sdk-transform.mjs", repo).href));
  for (const [name, input] of [["missing-sdk-site", pristine.replace("class yk{options;process;", "class absent{")], ["duplicate-sdk-site", pristine + "class yk{options;process;"]]) {
    let failure: unknown;
    try { transform.transformSdk(input); } catch (error) { failure = error; }
    if (!(failure instanceof Error) || !failure.message.includes("exactly once")) { throw new Error(`Patch-site control did not refuse: ${name}`); }
    failures.push({ name, refusal: failure.message, priorOutputPreserved: (yield* readTextFile(output)) === sentinel });
  }
  if (yield* exists(join(negativeRoot, "node_modules/.xmd-prepared"))) { throw new Error("Negative probe claimed readiness"); }
  yield* writeTextFile(join(evidence, "negative-controls.json"), JSON.stringify(failures, null, 2) + "\n");
}

const FROZEN = ["install", "--frozen-lockfile", "--ignore-scripts", "--omit", "optional"];
const MIGRATE = ["install", "--offline", "--lockfile-only", "--ignore-scripts"];

/**
 * Real migrated bytes and real installs, each spoiled at the process boundary.
 * `intercept` stands between the preparation and the Bun command it starts.
 */
function* toolControls(evidence: string, inputs: Inputs, useTools: UseClaudeTools): Operation<void> {
  const append = (path: string): Operation<void> => scoped(function* () { yield* writeTextFile(path, (yield* readTextFile(path)) + "\n"); });
  const after = (child: Process, work: () => Operation<void>): Process => ({
    ...child,
    *join() { const status = yield* child.join(); yield* work(); return status; },
  });
  interface Control { name: string; refusal: string; last: string; output?: string; intercept(stage: string, cwd: string, start: (extra?: string[]) => Operation<Process>): Operation<Process> }
  const controls: Control[] = [
    { name: "derived-lock-byte", refusal: "derived bun.lock: expected SHA-256", last: "migrate",
      *intercept(stage, cwd, start) { const child = yield* start(); return stage === "migrate" ? after(child, () => append(join(cwd, "bun.lock"))) : child; } },
    { name: "cold-offline-install", refusal: "if a download failed, run it again", last: "install", output: "is not in the cache",
      *intercept(stage, _cwd, start) { return yield* start(stage === "install" ? ["--offline"] : []); } },
    { name: "install-changes-bun-lock", refusal: "bun.lock changed during the install", last: "install",
      *intercept(stage, cwd, start) { const child = yield* start(); return stage === "install" ? after(child, () => append(join(cwd, "bun.lock"))) : child; } },
    { name: "install-changes-package-lock", refusal: "package-lock.json changed during the install", last: "install",
      *intercept(stage, cwd, start) { const child = yield* start(); return stage === "install" ? after(child, () => append(join(cwd, "package-lock.json"))) : child; } },
  ];
  const stageOf = (args: string[]): string => args.includes("--lockfile-only") ? "migrate" : args[0] === "install" ? "install" : "compile";
  const results: unknown[] = [];
  for (const control of controls) {
    results.push(yield* scoped(function* () {
      const stages: string[] = []; let text = ""; let scratch = "";
      yield* Stdio.around({ *stderr([bytes], next) { text += new TextDecoder().decode(bytes); yield* next(bytes); } });
      yield* ProcessApi.around({ *exec([command, options], next) {
        const args = options.arguments ?? [];
        if (command !== process.execPath) { return yield* next(command, options); }
        const stage = stageOf(args); stages.push(stage); scratch = dirname(options.cwd ?? "");
        return yield* control.intercept(stage, options.cwd ?? "", (extra = []) => next(command, { ...options, arguments: [...args, ...extra] }));
      } });
      let failure: unknown;
      try { yield* scoped(() => buildClaudePayload(repo, inputs.recipe, inputs, useTools)); } catch (error) { failure = error; }
      if (!(failure instanceof Error) || !failure.message.includes(control.refusal)) { throw new Error(`Tool control did not refuse as named: ${control.name}`, { cause: failure }); }
      if (stages.at(-1) !== control.last) { throw new Error(`${control.name} reached ${stages.at(-1)}`); }
      if (control.output && !text.includes(control.output)) { throw new Error(`${control.name} did not name ${control.output}: ${text}`); }
      if (yield* exists(scratch)) { throw new Error(`${control.name} left scratch`); }
      return { name: control.name, refusal: failure.message, stages, named: text.split("\n").find((line) => control.output && line.includes(control.output)) };
    }));
  }
  for (const halted of ["install", "compile"]) {
    results.push(yield* scoped(function* () {
      const started = withResolvers<Process>(); const stages: string[] = []; let scratch = ""; let closed = false;
      yield* ProcessApi.around({ *exec([command, options], next) {
        const child = yield* next(command, options);
        if (command !== process.execPath) { return child; }
        const stage = stageOf(options.arguments ?? []); stages.push(stage); scratch = dirname(options.cwd ?? "");
        if (stage !== halted) { return child; }
        started.resolve(child);
        return after(child, function* () { closed = true; });
      } });
      const task = yield* spawn(() => scoped(() => buildClaudePayload(repo, inputs.recipe, inputs, useTools)));
      const child = yield* started.operation;
      yield* sleep(50);
      process.kill(child.pid, 0);
      if (closed) { throw new Error(`${halted} ended before the halt`); }
      yield* task.halt();
      let gone = false;
      try { process.kill(child.pid, 0); } catch { gone = true; }
      if (!closed || !gone || (yield* exists(scratch)) || stages.at(-1) !== halted) { throw new Error(`Halted ${halted}: closed ${closed}, gone ${gone}, stages ${stages}`); }
      return { name: `halted-${halted}`, pid: child.pid, stages, joinedClose: closed, processGone: gone, scratchRemoved: true };
    }));
  }
  yield* writeTextFile(join(evidence, "tool-controls.json"), JSON.stringify(results, null, 2) + "\n");
}

/** The migrated lock replays offline from a cache one online install filled, and runs no hook. */
function* replayControls(evidence: string, { recipe, source }: Inputs): Operation<void> {
  const root = join(evidence, "replay");
  for (const directory of ["home", "tmp", "cache", "empty-cache", "upstream", "online", "cold", "warm", "hook", "enabled"]) { yield* ensureDir(join(root, directory)); }
  const env = (cache: string): Record<string, string> => ({ PATH: process.env.PATH ?? "", HOME: join(root, "home"), TMPDIR: join(root, "tmp"), BUN_INSTALL_CACHE_DIR: join(root, cache) });
  const bun = (name: string, cache: string, args: string[]): Operation<void> => child([process.execPath, ...args], join(root, name), env(cache), join(root, `${name}-${args.includes("--lockfile-only") ? "migrate" : "install"}`));
  yield* until(writeFile(join(root, "source.tgz"), source));
  yield* child(["tar", "-xzf", "source.tgz", "--strip-components=1", "-C", "upstream"], root, env("cache"), join(root, "extract"));
  const manifest = yield* readTextFile(join(root, "upstream/package.json"));
  const packageLock = yield* readTextFile(join(root, "upstream/package-lock.json"));
  yield* writeTextFile(join(root, "online/package.json"), manifest);
  yield* writeTextFile(join(root, "online/package-lock.json"), packageLock);
  yield* bun("online", "empty-cache", MIGRATE);
  const lock = yield* readTextFile(join(root, "online/bun.lock"));
  const hooked = JSON.parse(manifest); hooked.scripts = { ...hooked.scripts, preinstall: "echo ran > hook-witness" };
  for (const [name, text] of [["cold", manifest], ["warm", manifest], ["hook", JSON.stringify(hooked)]] as const) {
    yield* writeTextFile(join(root, name, "package.json"), text);
    yield* writeTextFile(join(root, name, "package-lock.json"), packageLock);
    yield* writeTextFile(join(root, name, "bun.lock"), lock);
  }
  yield* bun("online", "cache", FROZEN);
  let cold: unknown;
  try { yield* bun("cold", "empty-cache", [...FROZEN, "--offline"]); } catch (error) { cold = error; }
  if (!(cold instanceof Error)) { throw new Error("A cold offline install succeeded"); }
  yield* bun("warm", "cache", [...FROZEN, "--offline"]);
  yield* bun("hook", "cache", [...FROZEN, "--offline"]);
  yield* writeTextFile(join(root, "enabled/package.json"), JSON.stringify({ name: "enabled", private: true, scripts: { preinstall: "echo ran > hook-witness" } }));
  yield* bun("enabled", "empty-cache", ["install", "--offline"]);
  if (yield* exists(join(root, "hook/hook-witness"))) { throw new Error("An install script ran"); }
  if (!(yield* exists(join(root, "enabled/hook-witness")))) { throw new Error("The enabled hook did not run, so its absence proves nothing"); }
  const locks: Record<string, unknown> = {};
  for (const name of ["online", "cold", "warm", "hook"]) {
    const seen = { packageLock: sha256(yield* readTextFile(join(root, name, "package-lock.json"))), bunLock: sha256(yield* readTextFile(join(root, name, "bun.lock"))) };
    if (seen.packageLock !== recipe.sourceLockSha256 || seen.bunLock !== DERIVED_LOCK_SHA256) { throw new Error(`${name} changed a lock`); }
    locks[name] = seen;
  }
  const anthropic: Record<string, string[]> = {};
  for (const name of ["online", "warm", "hook"]) {
    anthropic[name] = (yield* readdir(join(root, name, "node_modules/@anthropic-ai"))).sort();
    if (anthropic[name].join() !== "claude-agent-sdk,sdk") { throw new Error(`${name} installed ${anthropic[name]}`); }
  }
  yield* writeTextFile(join(evidence, "replay-controls.json"), JSON.stringify({ locks, anthropic, coldRefused: cold.message, hookWitness: false, enabledHookWitness: true }, null, 2) + "\n");
}

/** `--bun-controls`: what the real tools refuse, run in a tree `scripts/setup-bun-deps.ts` installed. */
function* bunControls(evidence: string): Operation<void> {
  const recipe = ClaudeRecipe.parse(JSON.parse(yield* readTextFile(new URL("packages/acp/vendor/adapters/claude/recipe.json", repo))));
  const inputs = { recipe, source: yield* downloadClaudeInput(recipe.source), sdk: yield* downloadClaudeInput(recipe.sdk) };
  const useTools = bunClaudeTools({ executable: process.execPath, platform: process.platform, environment: process.env, lockSha256: DERIVED_LOCK_SHA256 });
  yield* ensureDir(join(evidence, "negative"));
  const sibling = join(evidence, "negative/claude.ts.sibling.staged");
  yield* writeTextFile(sibling, "owned elsewhere");
  yield* negativeControls(evidence, inputs, yield* readTextFile(new URL(CLAUDE_OUTPUT, repo)), useTools);
  if ((yield* readTextFile(sibling)) !== "owned elsewhere") { throw new Error("A control touched another invocation's staging"); }
  yield* toolControls(evidence, inputs, useTools);
  yield* replayControls(evidence, inputs);
}

main(function* (args) {
  if ((args[0] !== "--artifacts" && args[0] !== "--bun-controls") || !args[1]) { throw new Error("usage: claude-preparation-driver.ts --artifacts|--bun-controls <private destination>"); }
  const evidence = resolve(args[1]);
  yield* ensureDir(evidence);
  if (args[0] === "--bun-controls") {
    yield* bunControls(evidence);
    console.log(`Claude preparation controls: ${evidence}`);
    return;
  }
  const tracked = yield* exec("git", { arguments: ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], cwd: fileURLToPath(repo) }).expect();
  const paths = tracked.stdout.split("\0").filter(Boolean);
  const inputs: Record<string, string> = {};
  for (const path of paths) {
    if (yield* exists(new URL(path, repo))) { inputs[path] = sha256(yield* until(readFile(new URL(path, repo)))); }
  }
  yield* writeTextFile(join(evidence, "candidate.json"), JSON.stringify(inputs, null, 2) + "\n");
  const recipe = ClaudeRecipe.parse(JSON.parse(yield* readTextFile(new URL("packages/acp/vendor/adapters/claude/recipe.json", repo))));
  const outputs: unknown[] = [];
  for (const index of [1, 2]) {
    const root = join(evidence, `fresh-${index}`);
    if (yield* exists(root)) { throw new Error(`Fresh destination already exists: ${root}`); }
    yield* ensureDir(root);
    for (const path of Object.keys(inputs)) {
      yield* ensureDir(dirname(join(root, path)));
      yield* copyFile(new URL(path, repo), join(root, path));
    }
    const env = { ...inherited, HOME: join(evidence, `home-${index}`), DENO_DIR: join(evidence, `deno-${index}`), npm_config_cache: join(evidence, `npm-${index}`), npm_config_store_dir: join(evidence, `pnpm-${index}`) };
    yield* ensureDir(env.HOME);
    if (yield* exists(join(root, "packages/acp/generated/claude-snapshot.ts"))) { throw new Error("Fresh tree contains prepared Claude output"); }
    yield* child([Deno.execPath(), "task", "setup"], root, env, join(evidence, `setup-${index}`));
    const source = yield* readTextFile(join(root, "packages/acp/generated/claude-snapshot.ts"));
    if (sha256(source) !== recipe.expected.moduleSha256) { throw new Error(`Fresh module ${index} differs`); }
    outputs.push({ index, moduleSha256: sha256(source), expected: recipe.expected });
  }
  yield* writeTextFile(join(evidence, "fresh-output-correspondence.json"), JSON.stringify(outputs, null, 2) + "\n");
  const pinned = { recipe, source: yield* downloadClaudeInput(recipe.source), sdk: yield* downloadClaudeInput(recipe.sdk) };
  yield* negativeControls(evidence, pinned, "previous complete module\n");
  console.log(`Claude preparation evidence: ${evidence}`);
});
