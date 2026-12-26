/**
 * Produce the CLI's terminal runtime from pinned `@bomb.sh/tty` 0.9.0 source.
 *
 * The published 0.9.0 engine keys its text-measurement cache by hash alone, so
 * two different texts that share a hash share one width (#1216). The readable
 * `clay-text-cache.patch` compares the retained text and measurement inputs
 * after a hash match. Preparation compiles the patched engine with the pinned
 * WASI SDK in invocation-private scratch and assembles it into the published
 * runtime modules: only `wasm.js`'s encoded payload changes, each module gains
 * a Deno self-types directive, and the supplied declarations stay byte for
 * byte. Every input, patch site, compiler identity and output file is checked
 * against `recipe.json`; a host whose compiler yields other bytes refuses.
 */
import { scoped, until } from "effection";
import type { Operation } from "effection";
import { exec } from "@effectionx/process";
import { readTextFile, readdir } from "@effectionx/fs";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { TtyRecipe } from "./tty-recipe.ts";
import {
  downloadClaudeInput,
  ensureDirectory,
  verifyHash,
  writeScratch,
} from "./prepare-claude.ts";
import { useTempDirectory } from "./temp-directory.ts";
import { replaceDirectoryThroughStaging } from "./staged-write.ts";

export const TTY_RECIPE = "packages/cli/vendor/tty/recipe.json";
export const TTY_OUTPUT = "packages/cli/generated/tty";
const VENDOR = "packages/cli/vendor/tty/";

/** Archive bytes a caller already holds; each is verified exactly like a download. */
export interface TtyInputs {
  source: Uint8Array;
  clay: Uint8Array;
  npm: Uint8Array;
  compiler: Uint8Array;
}

/** The verified upstream generator, beside the engine it is about to encode. */
export interface TtyGenerator {
  readonly path: string;
  /** Holds the compiled `clayterm.wasm`. */
  readonly source: string;
  readonly scratch: string;
}

/** What differs between the runtimes that prepare the terminal engine. */
export interface TtyTools {
  /** The recipe key of the WASI SDK archive to run. */
  readonly host: string;
  /** Where scratch is made, when not in the system's temporary directory. */
  readonly directory?: string;
  /** Run one program to its end, and hand back what it printed. */
  command(cwd: string, executable: string, args: string[]): Operation<string>;
  /** Run the generator, and hand back the `wasm.ts` it wrote. */
  generate(generator: TtyGenerator): Operation<Uint8Array>;
}

/** The recipe key of the WASI SDK archive this host runs. */
export function compilerHost(): string {
  const arch =
    process.arch === "x64" ? "x86_64" : process.arch === "arm64" ? "aarch64" : process.arch;
  const platform = process.platform === "win32" ? "windows" : process.platform;
  return `${arch}-${platform}`;
}

export function* readTtyRecipe(repoRoot: URL): Operation<TtyRecipe> {
  return TtyRecipe.parse(JSON.parse(yield* readTextFile(new URL(TTY_RECIPE, repoRoot))));
}

function* run(cwd: string, executable: string, args: string[]): Operation<string> {
  console.log(`tty preparation: ${executable} ${args.join(" ")}`);
  const result = yield* scoped(() => exec(executable, { arguments: args, cwd }).expect());
  return result.stdout;
}

function denoTools(): TtyTools {
  if (!process.versions.deno) {
    throw new Error("the default tty producer requires Deno");
  }
  return {
    host: compilerHost(),
    command: run,
    *generate({ path, source }) {
      yield* run(source, process.execPath, [
        "run",
        "--no-config",
        "--no-lock",
        "--allow-read",
        "--allow-write",
        path,
      ]);
      return yield* until(readFile(join(source, "wasm.ts")));
    },
  };
}

function* images(root: string, expected: Record<string, string>): Operation<void> {
  for (const [name, hash] of Object.entries(expected)) {
    verifyHash(name, yield* until(readFile(join(root, name))), hash);
  }
}

function pinned(
  name: string,
  bytes: Uint8Array,
  pin: { sha256: string; bytes: number },
): Uint8Array {
  verifyHash(name, bytes, pin.sha256);
  if (bytes.length !== pin.bytes) {
    throw new Error(`${name}: expected ${pin.bytes} bytes, actual ${bytes.length}`);
  }
  return bytes;
}

function* extract(
  { command }: TtyTools,
  scratch: string,
  name: string,
  bytes: Uint8Array,
): Operation<string> {
  const directory = join(scratch, name);
  yield* ensureDirectory(directory);
  yield* writeScratch(join(scratch, `${name}.tgz`), bytes);
  yield* command(scratch, "tar", ["-xzf", `${name}.tgz`, "--strip-components=1", "-C", directory]);
  return directory;
}

function onePayload(text: string, pattern: RegExp, name: string): RegExpExecArray {
  const [payload, ...others] = text.matchAll(pattern);
  if (!payload || others.length > 0) {
    const count = payload ? others.length + 1 : 0;
    throw new Error(`${name}: expected one encoded engine payload, found ${count}`);
  }
  return payload;
}

/**
 * Put the generated payload where the published module holds its own. It is
 * replaced through a function, so the Z85 text's `$` characters are never read as
 * replacement syntax.
 */
export function replaceTtyPayload(published: string, generated: string): string {
  const [, text, length] = onePayload(
    generated,
    /const compressed=d\(("[^"]*"),(\d+)\);/g,
    "wasm.ts",
  );
  const own = /const compressed = d\("[^"]*", \d+\);/g;
  onePayload(published, own, "wasm.js");
  return published.replace(own, () => `const compressed = d(${text}, ${length});`);
}

/** Build the complete runtime file set in private scratch; nothing outside it is written. */
export function* buildTtyRuntime(
  repoRoot: URL,
  recipe: TtyRecipe,
  inputs?: TtyInputs,
  tools: TtyTools = denoTools(),
): Operation<Record<string, string>> {
  const { host, command } = tools;
  const archive = recipe.compiler.archives[host];
  if (!archive) {
    throw new Error(`No pinned WASI SDK archive for ${host}`);
  }
  if (recipe.npm.gitHead !== recipe.source.commit) {
    throw new Error(
      `tty npm archive: expected gitHead ${recipe.source.commit}, actual ${recipe.npm.gitHead}`,
    );
  }
  const patch = yield* readTextFile(new URL(`${VENDOR}clay-text-cache.patch`, repoRoot));
  const notice = yield* readTextFile(new URL(`${VENDOR}NOTICE.txt`, repoRoot));
  verifyHash("clay-text-cache.patch", patch, recipe.patchSha256);
  verifyHash("NOTICE.txt", notice, recipe.noticeSha256);

  const sourceBytes = pinned(
    "tty source archive",
    inputs?.source ?? (yield* downloadClaudeInput(recipe.source)),
    recipe.source,
  );
  const clayBytes = pinned(
    "Clay source archive",
    inputs?.clay ?? (yield* downloadClaudeInput(recipe.clay)),
    recipe.clay,
  );
  const npmBytes = pinned(
    "tty npm archive",
    inputs?.npm ?? (yield* downloadClaudeInput(recipe.npm)),
    recipe.npm,
  );
  if (`sha512-${createHash("sha512").update(npmBytes).digest("base64")}` !== recipe.npm.integrity) {
    throw new Error("tty npm archive: SHA-512 integrity mismatch");
  }
  const compilerBytes = pinned(
    "WASI SDK archive",
    inputs?.compiler ?? (yield* downloadClaudeInput(archive)),
    archive,
  );

  const scratch = yield* useTempDirectory("xmd-tty-prepare-", { dir: tools.directory });
  const source = yield* extract(tools, scratch, "source", sourceBytes);
  const clay = yield* extract(tools, scratch, "clay", clayBytes);
  const npm = yield* extract(tools, scratch, "npm", npmBytes);
  const sdk = yield* extract(tools, scratch, "sdk", compilerBytes);

  const header = yield* until(readFile(join(clay, recipe.clay.header)));
  verifyHash("clay.h", header, recipe.clay.headerSha256);
  yield* ensureDirectory(join(source, "clay"));
  yield* writeScratch(join(source, "clay", recipe.clay.header), header);
  const upstream = join(source, recipe.upstreamPatch.path);
  verifyHash(
    recipe.upstreamPatch.path,
    yield* until(readFile(upstream)),
    recipe.upstreamPatch.sha256,
  );
  const patchDirectory = join(source, recipe.upstreamPatch.directory);
  yield* command(patchDirectory, "git", ["apply", "--check", upstream]);
  yield* command(patchDirectory, "git", ["apply", upstream]);

  yield* images(source, recipe.preimages);
  const local = join(scratch, "clay-text-cache.patch");
  yield* writeScratch(local, patch);
  yield* command(source, "git", ["apply", "--check", local]);
  yield* command(source, "git", ["apply", local]);
  yield* images(source, recipe.postimages);

  const clang = join(sdk, "bin", host.endsWith("-windows") ? "clang.exe" : "clang");
  const version = (yield* command(source, clang, ["--version"])).split("\n")[0]?.trim();
  if (version !== recipe.compiler.version) {
    throw new Error(`WASI SDK compiler: expected ${recipe.compiler.version}, actual ${version}`);
  }
  yield* command(source, clang, recipe.compiler.arguments);
  pinned(
    "clayterm.wasm",
    yield* until(readFile(join(source, "clayterm.wasm"))),
    recipe.expected.wasm,
  );

  const generator = join(source, recipe.generator.path);
  verifyHash(recipe.generator.path, yield* until(readFile(generator)), recipe.generator.sha256);
  const generated = pinned(
    "wasm.ts",
    yield* tools.generate({ path: generator, source, scratch }),
    recipe.expected.wasmSource,
  );
  verifyHash(recipe.generator.path, yield* until(readFile(generator)), recipe.generator.sha256);

  const files: Record<string, string> = { "NOTICE.txt": notice };
  const esm = join(npm, "esm");
  for (const name of (yield* readdir(esm)).sort()) {
    if (name === "package.json") {
      continue;
    }
    let text = yield* readTextFile(join(esm, name));
    if (name.endsWith(".js")) {
      if (name === "wasm.js") {
        text = replaceTtyPayload(text, new TextDecoder().decode(generated));
      }
      text = `// @ts-self-types="./${name.slice(0, -".js".length)}.d.ts"\n${text}`;
    }
    files[name] = text;
  }
  return files;
}

/** Refuse any set that is not exactly the recipe's runtime, byte for byte. */
export function verifyTtyRuntime(
  files: Readonly<Record<string, string | Uint8Array>>,
  expected: Readonly<Record<string, string>>,
): void {
  for (const name of new Set([...Object.keys(files), ...Object.keys(expected)])) {
    // A file may be called what every object already answers to, such as `constructor`.
    const hash = Object.hasOwn(expected, name) ? expected[name] : undefined;
    const content = Object.hasOwn(files, name) ? files[name] : undefined;
    if (hash === undefined || content === undefined) {
      throw new Error(
        `tty runtime ${name}: expected ${hash ?? "absent"}, actual ${content === undefined ? "missing" : "unexpected file"}`,
      );
    }
    verifyHash(`tty runtime ${name}`, content, hash);
  }
}

export function* publishTty(
  output: URL,
  files: Readonly<Record<string, string>>,
  recipe: TtyRecipe,
): Operation<void> {
  verifyTtyRuntime(files, recipe.expected.runtime);
  yield* ensureDirectory(fileURLToPath(new URL(".", output)));
  yield* replaceDirectoryThroughStaging(output, files);
}

export function prepareTty(repoRoot: URL, output = new URL(TTY_OUTPUT, repoRoot)): Operation<void> {
  return scoped(function* () {
    const recipe = yield* readTtyRecipe(repoRoot);
    const files = yield* buildTtyRuntime(repoRoot, recipe);
    yield* publishTty(output, files, recipe);
    console.log(`prepared ${TTY_OUTPUT}`);
  });
}
