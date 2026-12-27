import { action, ensure, scoped, until, useAbortSignal } from "effection";
import type { Operation } from "effection";
import { exec } from "@effectionx/process";
import { ensureDir, exists, readTextFile } from "@effectionx/fs";
import { readFile, readdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { Buffer } from "node:buffer";
import { join, relative } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import tar from "tar-stream";
import { z } from "zod";
import { isLoadable } from "../../packages/acp/src/adapter-archive.ts";
import { ClaudeRecipe, LockedPackage, recipeInputsSha256 } from "./claude-recipe.ts";
import { claudeSnapshotModule, gzipStored, sha256 } from "./claude-snapshot-module.ts";
import type { ClaudePayload } from "./claude-snapshot-module.ts";
import { useTempDirectory } from "./temp-directory.ts";
import { replaceThroughStaging } from "./staged-write.ts";

export const CLAUDE_RECIPE = "packages/acp/vendor/adapters/claude/recipe.json";
export const CLAUDE_OUTPUT = "packages/acp/generated/claude-snapshot.ts";
const VENDOR = "packages/acp/vendor/adapters/claude/";
const CLAUDE_SDK = "@anthropic-ai/claude-agent-sdk";
const COMPILER = "node_modules/typescript/bin/tsc";

export function verifyHash(name: string, bytes: Uint8Array | string, expected: string): void {
  const actual = sha256(bytes);
  if (actual !== expected) {
    throw new Error(`${name}: expected SHA-256 ${expected}, actual ${actual}`);
  }
}

export interface ClaudeMember {
  path: string;
  bytes: Uint8Array;
}

export function packClaude(members: readonly ClaudeMember[]): Operation<Uint8Array> {
  return action((resolve, reject) => {
    const pack = tar.pack();
    const chunks: Buffer[] = [];
    const onData = (chunk: Buffer): void => {
      chunks.push(chunk);
    };
    const onEnd = (): void => {
      resolve(gzipStored(Buffer.concat(chunks)));
    };
    const onError = (error: Error): void => {
      reject(error);
    };
    pack.on("data", onData);
    pack.on("end", onEnd);
    pack.on("error", onError);
    try {
      const names = new Set<string>();
      for (const member of [...members].sort((a, b) =>
        a.path < b.path ? -1 : a.path > b.path ? 1 : 0,
      )) {
        if (
          !/^[a-zA-Z0-9_.@\/-]+$/.test(member.path) ||
          member.path.split("/").includes("..") ||
          member.path.startsWith("/") ||
          names.has(member.path)
        ) {
          throw new Error(`Unexpected Claude member: ${member.path}`);
        }
        names.add(member.path);
        pack.entry(
          {
            name: `package/${member.path}`,
            type: "file",
            size: member.bytes.length,
            mode: member.path === "dist/index.js" ? 0o755 : 0o644,
            uid: 0,
            gid: 0,
            uname: "",
            gname: "",
            mtime: new Date(0),
          },
          Buffer.from(member.bytes),
        );
      }
      pack.finalize();
    } catch (error) {
      reject(error instanceof Error ? error : new Error(String(error)));
    }
    return () => {
      pack.off("data", onData);
      pack.off("end", onEnd);
      pack.off("error", onError);
      pack.destroy();
    };
  });
}

export function* downloadClaudeInput(pin: {
  url: string;
  sha256: string;
  bytes: number;
}): Operation<Uint8Array> {
  const signal = yield* useAbortSignal();
  const response = yield* until(fetch(pin.url, { signal }));
  if (!response.ok) {
    throw new Error(`${pin.url}: HTTP ${response.status}`);
  }
  const bytes = new Uint8Array(yield* until(response.arrayBuffer()));
  verifyInput(pin.url, bytes, pin);
  return bytes;
}

function verifyInput(
  name: string,
  bytes: Uint8Array,
  pin: { sha256: string; bytes: number },
): void {
  verifyHash(name, bytes, pin.sha256);
  if (bytes.length !== pin.bytes) {
    throw new Error(`${name}: expected ${pin.bytes} bytes, actual ${bytes.length}`);
  }
}

export function writeScratch(path: string, bytes: string | Uint8Array): Operation<void> {
  return scoped(function* () {
    let writing: Promise<void> = Promise.resolve();
    yield* ensure(() =>
      until(
        writing.then(
          () => {},
          () => {},
        ),
      ),
    );
    writing = writeFile(path, bytes);
    yield* until(writing);
  });
}

export function ensureDirectory(path: string): Operation<void> {
  return scoped(function* () {
    // Teardown joins mkdir even when cancellation stops observing its native promise.
    yield* ensure(() => ensureDir(path));
  });
}

function* command(cwd: string, executable: string, args: string[]): Operation<void> {
  console.log(`Claude preparation: ${executable} ${args.join(" ")}`);
  yield* scoped(() => exec(executable, { arguments: args, cwd }).expect());
}

function verifyPinned(name: string, locked: LockedPackage, pin: LockedPackage): void {
  for (const field of ["version", "resolved", "integrity"] as const) {
    if (locked[field] !== pin[field]) {
      throw new Error(
        `package-lock.json ${name} ${field}: expected ${pin[field]}, actual ${locked[field]}`,
      );
    }
  }
}

/** The packages the recipe pins as well, by name, once the two agree. */
export type PinnedPackages = Readonly<Record<string, LockedPackage>>;

/** The programs one preparation runs. What it verifies does not depend on them. */
export interface ClaudeTools {
  /** Run `git` or `tar`. */
  command(cwd: string, tool: string, args: string[]): Operation<void>;
  /** Install upstream's locked development and runtime packages, and no optional ones. */
  install(source: string, pinned: PinnedPackages): Operation<void>;
  /** Run the compiler that was installed: its path inside `source`, then its arguments. */
  compile(source: string, args: string[]): Operation<void>;
}

/** Refuse a missing program, then hand over the tools that work inside `scratch`. */
export type UseClaudeTools = (scratch: string, recipe: ClaudeRecipe) => Operation<ClaudeTools>;

function* npmClaudeTools(scratch: string): Operation<ClaudeTools> {
  for (const tool of ["node", "npm", "git"]) {
    yield* command(scratch, tool, ["--version"]);
  }
  return {
    command,
    install: (source) =>
      command(source, "npm", [
        "ci",
        "--ignore-scripts",
        "--omit=optional",
        "--no-audit",
        "--no-fund",
        "--cache",
        join(scratch, "npm-cache"),
      ]),
    compile: (source, args) => command(source, "node", args),
  };
}

function* images(root: string, expected: Record<string, string | null>): Operation<void> {
  for (const [name, hash] of Object.entries(expected)) {
    const path = join(root, name);
    if (hash === null) {
      if (yield* exists(path)) {
        throw new Error(`${name}: expected absent patch preimage`);
      }
    } else {
      verifyHash(name, yield* until(readFile(path)), hash);
    }
  }
}

export function* verifyClaudeRuntime(
  root: string,
  expected: Record<string, string>,
): Operation<void> {
  const files = (yield* until(readdir(join(root, "dist"), { recursive: true })))
    .filter((path) => /\.(?:js|mjs)$/.test(path))
    .map((path) => `dist/${path.replaceAll("\\", "/")}`)
    .sort();
  const names = Object.keys(expected).sort();
  for (const name of new Set([...files, ...names])) {
    const hash = expected[name];
    if (!hash || !files.includes(name)) {
      throw new Error(
        `${name}: expected ${hash ?? "absent"}, actual ${files.includes(name) ? "unexpected executable" : "missing"}`,
      );
    }
    verifyHash(name, yield* until(readFile(join(root, name))), hash);
  }
}

const SourcePackage = z.object({
  name: z.string(),
  version: z.string(),
  description: z.string(),
  main: z.string(),
  bin: z.record(z.string(), z.string()),
  type: z.string(),
  keywords: z.array(z.string()),
  homepage: z.string(),
  bugs: z.object({ url: z.string() }),
  repository: z.object({ type: z.string(), url: z.string() }),
  author: z.string(),
  license: z.string(),
  engines: z.record(z.string(), z.string()),
  dependencies: z.record(z.string(), z.string()),
});

function runtimePackage(source: unknown): string {
  const parsed = SourcePackage.parse(source);
  const {
    name,
    version,
    description,
    main,
    bin,
    type,
    keywords,
    homepage,
    bugs,
    repository,
    author,
    license,
    engines,
    dependencies,
  } = parsed;
  const { [CLAUDE_SDK]: _sdk, ...remaining } = dependencies;
  return (
    JSON.stringify(
      {
        name,
        version,
        description,
        main,
        bin,
        type,
        exports: { ".": { import: "./dist/lib.js" }, "./*": "./*" },
        keywords,
        homepage,
        bugs,
        repository,
        author,
        license,
        engines,
        dependencies: remaining,
      },
      null,
      2,
    ) + "\n"
  );
}

const InstalledPackage = z.object({
  version: z.string(),
  dependencies: z.record(z.string(), z.string()).default({}),
  peerDependencies: z.record(z.string(), z.string()).default({}),
});

/**
 * The files the adapter loads from the packages it depends on, exactly as they
 * were installed and named from inside `node_modules`.
 *
 * Every package that the adapter or one of these packages names has to be here:
 * whoever installs the payload has nowhere else to look for one.
 */
function* dependencyMembers(source: string, recipe: ClaudeRecipe): Operation<ClaudeMember[]> {
  const requireCarried = (by: string, names: string[]): void => {
    for (const name of names) {
      if (recipe.dependencies[name] === undefined) {
        throw new Error(`${by} depends on ${name}, which the recipe does not carry`);
      }
    }
  };
  requireCarried(
    "the adapter",
    Object.keys(z.record(z.string(), z.string()).parse(recipe.metadata.dependencies)),
  );
  const modules = join(source, "node_modules");
  const members: ClaudeMember[] = [];
  for (const [name, pin] of Object.entries(recipe.dependencies)) {
    const installed = InstalledPackage.parse(
      JSON.parse(yield* readTextFile(join(modules, name, "package.json"))),
    );
    if (installed.version !== pin.version) {
      throw new Error(`Installed ${name}: expected ${pin.version}, actual ${installed.version}`);
    }
    requireCarried(name, Object.keys({ ...installed.dependencies, ...installed.peerDependencies }));
    const entries = yield* until(
      readdir(join(modules, name), { recursive: true, withFileTypes: true }),
    );
    for (const entry of entries) {
      const path = relative(modules, join(entry.parentPath, entry.name)).replaceAll("\\", "/");
      if (entry.isDirectory() || !isLoadable(path)) {
        continue;
      }
      if (!entry.isFile()) {
        throw new Error(`Installed ${path} is not an ordinary file`);
      }
      members.push({ path, bytes: yield* until(readFile(join(modules, path))) });
    }
  }
  return members;
}

/** Compile only in invocation-private scratch; callers verify the final containers before publication. */
export function* buildClaudePayload(
  repoRoot: URL,
  recipe: ClaudeRecipe,
  inputs?: { source: Uint8Array; sdk: Uint8Array },
  useTools: UseClaudeTools = npmClaudeTools,
): Operation<ClaudePayload> {
  if (recipeInputsSha256(recipe) !== recipe.inputsSha256) {
    throw new Error("Claude recipe input hash mismatch");
  }
  const scratch = yield* useTempDirectory("xmd-claude-prepare-");
  const source = join(scratch, "source");
  const sdk = join(scratch, "sdk");
  const tools = yield* useTools(scratch, recipe);
  const patch = yield* readTextFile(new URL(`${VENDOR}adapter.patch`, repoRoot));
  const transform = yield* readTextFile(new URL(`${VENDOR}sdk-transform.mjs`, repoRoot));
  const notice = yield* readTextFile(new URL(`${VENDOR}SDK-NOTICE.md`, repoRoot));
  verifyHash("adapter.patch", patch, recipe.patchSha256);
  verifyHash("sdk-transform.mjs", transform, recipe.transformSha256);
  verifyHash("SDK-NOTICE.md", notice, recipe.noticeSha256);
  const sourceBytes = inputs?.source ?? (yield* downloadClaudeInput(recipe.source));
  const sdkBytes = inputs?.sdk ?? (yield* downloadClaudeInput(recipe.sdk));
  verifyInput("source archive", sourceBytes, recipe.source);
  verifyInput("SDK archive", sdkBytes, recipe.sdk);
  if (`sha512-${createHash("sha512").update(sdkBytes).digest("base64")}` !== recipe.sdk.integrity) {
    throw new Error("SDK archive SHA-512 integrity mismatch");
  }
  yield* ensureDirectory(source);
  yield* ensureDirectory(sdk);
  yield* writeScratch(join(scratch, "source.tgz"), sourceBytes);
  yield* writeScratch(join(scratch, "sdk.tgz"), sdkBytes);
  yield* tools.command(scratch, "tar", [
    "-xzf",
    "source.tgz",
    "--strip-components=1",
    "-C",
    source,
  ]);
  yield* tools.command(scratch, "tar", ["-xzf", "sdk.tgz", "--strip-components=1", "-C", sdk]);
  verifyHash(
    "package-lock.json",
    yield* readTextFile(join(source, "package-lock.json")),
    recipe.sourceLockSha256,
  );
  const lock = z
    .object({ packages: z.record(z.string(), z.unknown()) })
    .parse(JSON.parse(yield* readTextFile(join(source, "package-lock.json"))));
  const compiler = LockedPackage.parse(lock.packages["node_modules/typescript"]);
  verifyPinned("typescript", compiler, recipe.compiler);
  yield* images(source, recipe.preimages);
  yield* writeScratch(join(scratch, "adapter.patch"), patch);
  yield* tools.command(source, "git", ["apply", "--check", join(scratch, "adapter.patch")]);
  yield* tools.command(source, "git", ["apply", join(scratch, "adapter.patch")]);
  yield* images(source, recipe.postimages);
  verifyHash("SDK module", yield* readTextFile(join(sdk, "sdk.mjs")), recipe.sdkModuleSha256);
  verifyHash(
    "SDK declarations",
    yield* readTextFile(join(sdk, "sdk.d.ts")),
    recipe.sdkDeclarationsSha256,
  );
  const sdkReadme = yield* readTextFile(join(sdk, "README.md"));
  if (!notice.includes(sdkReadme.trim())) {
    throw new Error("SDK-NOTICE.md omits the verified upstream terms");
  }
  const lockedSdk = LockedPackage.parse(lock.packages[`node_modules/${CLAUDE_SDK}`]);
  verifyPinned(CLAUDE_SDK, lockedSdk, {
    version: lockedSdk.version,
    resolved: recipe.sdk.url,
    integrity: recipe.sdk.integrity,
  });
  for (const [name, pin] of Object.entries(recipe.dependencies)) {
    verifyPinned(name, LockedPackage.parse(lock.packages[`node_modules/${name}`]), pin);
  }
  yield* tools.install(source, {
    typescript: compiler,
    [CLAUDE_SDK]: lockedSdk,
    ...recipe.dependencies,
  });
  const installedCompiler = z
    .object({ version: z.string() })
    .parse(JSON.parse(yield* readTextFile(join(source, "node_modules/typescript/package.json"))));
  if (installedCompiler.version !== recipe.compiler.version) {
    throw new Error(
      `Installed TypeScript: expected ${recipe.compiler.version}, actual ${installedCompiler.version}`,
    );
  }
  if (!(yield* exists(join(source, COMPILER)))) {
    throw new Error(`Installed TypeScript: ${COMPILER} is missing`);
  }
  verifyHash(
    "Installed SDK declarations",
    yield* readTextFile(join(source, "node_modules", CLAUDE_SDK, "sdk.d.ts")),
    recipe.sdkDeclarationsSha256,
  );
  yield* ensureDirectory(join(source, "dist/sdk"));
  yield* writeScratch(join(scratch, "sdk-transform.mjs"), transform);
  const module = yield* until(import(pathToFileURL(join(scratch, "sdk-transform.mjs")).href));
  const transformed = z
    .string()
    .parse(module.transformSdk(yield* readTextFile(join(sdk, "sdk.mjs"))));
  verifyHash("repaired SDK", transformed, recipe.runtime["dist/sdk/sdk.mjs"]!);
  yield* writeScratch(join(source, "dist/sdk/sdk.mjs"), transformed);
  yield* writeScratch(
    join(source, "dist/sdk/sdk.d.mts"),
    'export * from "@anthropic-ai/claude-agent-sdk";\n',
  );
  yield* writeScratch(
    join(source, "tsconfig.runtime.json"),
    JSON.stringify({
      extends: "./tsconfig.json",
      compilerOptions: { newLine: "lf" },
      exclude: ["src/tests", "node_modules", "dist"],
    }),
  );
  yield* tools.compile(source, [COMPILER, "--project", "tsconfig.runtime.json"]);
  yield* verifyClaudeRuntime(source, recipe.runtime);
  const members: ClaudeMember[] = [];
  for (const path of recipe.files) {
    let text: string;
    if (path === "package.json") {
      text = runtimePackage(JSON.parse(yield* readTextFile(join(source, path))));
      if (text !== JSON.stringify(recipe.metadata, null, 2) + "\n") {
        throw new Error("Claude runtime package metadata mismatch");
      }
    } else if (path === "SDK-NOTICE.md") {
      text = notice;
    } else {
      text = yield* readTextFile(join(source, path));
    }
    members.push({ path, bytes: new TextEncoder().encode(text.replaceAll("\r\n", "\n")) });
  }
  return {
    adapter: yield* packClaude(members),
    dependencies: yield* packClaude(yield* dependencyMembers(source, recipe)),
  };
}

export function prepareClaude(
  repoRoot: URL,
  output = new URL(CLAUDE_OUTPUT, repoRoot),
  useTools?: UseClaudeTools,
): Operation<void> {
  return scoped(function* () {
    const recipe = ClaudeRecipe.parse(
      JSON.parse(yield* readTextFile(new URL(CLAUDE_RECIPE, repoRoot))),
    );
    const payload = yield* buildClaudePayload(repoRoot, recipe, undefined, useTools);
    yield* publishClaude(output, payload, recipe);
  });
}

function verifyArchive(
  name: string,
  bytes: Uint8Array,
  expected: { sha256: string; byteLength: number },
): void {
  verifyHash(name, bytes, expected.sha256);
  if (bytes.length !== expected.byteLength) {
    throw new Error(`${name}: expected length ${expected.byteLength}, actual ${bytes.length}`);
  }
}

export function* publishClaude(
  output: URL,
  payload: ClaudePayload,
  recipe: ClaudeRecipe,
): Operation<void> {
  verifyArchive("Claude archive", payload.adapter, recipe.expected);
  verifyArchive("Claude dependency archive", payload.dependencies, recipe.expected.dependencies);
  const source = claudeSnapshotModule(payload);
  verifyHash("Claude module", source, recipe.expected.moduleSha256);
  yield* ensureDirectory(fileURLToPath(new URL(".", output)));
  yield* replaceThroughStaging(output, source);
}
