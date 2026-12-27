import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import {
  all,
  createSignal,
  ensure,
  race,
  resource,
  scoped,
  sleep,
  spawn,
  suspend,
  until,
  withResolvers,
} from "effection";
import type { Operation } from "effection";
import {
  ensureDir,
  exists,
  FsApi,
  readTextFile,
  rm,
  stat,
  writeTextFile,
  readdir,
} from "@effectionx/fs";
import { once } from "@effectionx/node/events";
import { ProcessApi, Stdio } from "@effectionx/process";
import type { Process } from "@effectionx/process";
import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { createServer as createHttpServer } from "node:http";
import { createServer } from "node:net";
import type { Server, Socket } from "node:net";
import { dirname, join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { Buffer } from "node:buffer";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ClaudeRecipe, recipeInputsSha256 } from "../lib/claude-recipe.ts";
import {
  buildClaudePayload,
  packClaude,
  prepareClaude,
  publishClaude,
  verifyHash,
} from "../lib/prepare-claude.ts";
import { FileRenames, FileWrites } from "../lib/staged-write.ts";
import { claudeSnapshotModule, sha256 } from "../lib/claude-snapshot-module.ts";
import type { ClaudePayload } from "../lib/claude-snapshot-module.ts";
import { bunClaudeTools, prepareClaudeWithBun } from "../prepare-claude-bun.ts";

/** What a preparation of `bytes` would publish: that adapter, beside one dependency. */
function payloadOf(bytes: Uint8Array): ClaudePayload {
  return { adapter: bytes, dependencies: Buffer.from("dependencies") };
}

function recipe(payload: ClaudePayload): ClaudeRecipe {
  const parsed = ClaudeRecipe.parse({
    format: 1,
    inputsSha256: "0".repeat(64),
    metadata: {},
    source: { url: "https://example.com/source", sha256: "0".repeat(64), bytes: 1 },
    sdk: { url: "https://example.com/sdk", sha256: "0".repeat(64), bytes: 1, integrity: "test" },
    upstreamCommit: "test",
    upstreamTree: "test",
    reviewedProducer: "test",
    compiler: { version: "6.0.3", resolved: "https://example.com/ts", integrity: "test" },
    sourceLockSha256: "0".repeat(64),
    patchSha256: "0".repeat(64),
    transformSha256: "0".repeat(64),
    preimages: {},
    postimages: {},
    runtime: {},
    sdkModuleSha256: "0".repeat(64),
    sdkDeclarationsSha256: "0".repeat(64),
    noticeSha256: "0".repeat(64),
    files: [],
    dependencies: {},
    expected: {
      sha256: sha256(payload.adapter),
      byteLength: payload.adapter.length,
      dependencies: {
        sha256: sha256(payload.dependencies),
        byteLength: payload.dependencies.length,
      },
      moduleSha256: sha256(claudeSnapshotModule(payload)),
    },
  });
  parsed.inputsSha256 = recipeInputsSha256(parsed);
  return parsed;
}

function* directoryInputs() {
  const value = ClaudeRecipe.parse(
    JSON.parse(yield* readTextFile("packages/acp/vendor/adapters/claude/recipe.json")),
  );
  const source = Buffer.from("directory source input");
  const sdk = Buffer.from("directory SDK input");
  value.source = { ...value.source, sha256: sha256(source), bytes: source.length };
  value.sdk = {
    ...value.sdk,
    sha256: sha256(sdk),
    bytes: sdk.length,
    integrity: `sha512-${createHash("sha512").update(sdk).digest("base64")}`,
  };
  value.inputsSha256 = recipeInputsSha256(value);
  return { recipe: value, source, sdk };
}

describe("Claude preparation directory ownership", () => {
  it("joins held directory creation before removing scratch and returning from halt", function* () {
    const root = yield* useTempDirectory("claude-mkdir-sibling-");
    const sibling = join(root, "sibling");
    yield* writeTextFile(sibling, "owned elsewhere");
    const inputs = yield* directoryInputs();
    const entered = withResolvers<void>();
    let release = (): void => {};
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    let native: Promise<void> = Promise.resolve();
    let scratch = "";
    const events: string[] = [];
    yield* ensure(() =>
      until(
        native.then(
          () => {},
          () => {},
        ),
      ),
    );
    yield* FsApi.around({
      *ensureDir([path], next) {
        if (typeof path === "string" && path.endsWith("/source")) {
          scratch = dirname(path);
          events.push("mkdir:start");
          native = released
            .then(() => mkdir(path, { recursive: true }))
            .then(() => {
              events.push("mkdir:settle");
            });
          entered.resolve();
          yield* until(native);
        } else {
          yield* next(path);
        }
      },
      *rm([path, options], next) {
        yield* next(path, options);
        if (path === scratch) {
          events.push("scratch:removed");
        }
      },
    });
    try {
      const task = yield* spawn(() =>
        scoped(() => buildClaudePayload(new URL("../../", import.meta.url), inputs.recipe, inputs)),
      );
      yield* race([entered.operation, task]);
      let halted = false;
      const halting = yield* spawn(function* () {
        yield* task.halt();
        halted = true;
        events.push("halt:return");
      });
      yield* race([halting, sleep(250)]);
      const returnedBeforeRelease = halted;
      const presentBeforeRelease = yield* exists(scratch);
      release();
      yield* until(native);
      yield* halting;
      expect(returnedBeforeRelease).toBe(false);
      expect(presentBeforeRelease).toBe(true);
      expect(events).toEqual(["mkdir:start", "mkdir:settle", "scratch:removed", "halt:return"]);
      expect(yield* exists(scratch)).toBe(false);
      expect(yield* readTextFile(sibling)).toBe("owned elsewhere");
    } finally {
      release();
    }
  });

  it("completes both initial directories and retains a later setup failure", function* () {
    const inputs = yield* directoryInputs();
    const failure = new Error("stop before extraction");
    let scratch = "";
    const completed: string[] = [];
    yield* FsApi.around({
      *ensureDir([path], next) {
        yield* next(path);
        if (typeof path === "string") {
          completed.push(path);
          scratch = dirname(path);
          expect(yield* exists(path)).toBe(true);
          if (path.endsWith("/sdk")) {
            throw failure;
          }
        }
      },
    });
    let observed: unknown;
    try {
      yield* scoped(() =>
        buildClaudePayload(new URL("../../", import.meta.url), inputs.recipe, inputs),
      );
    } catch (error) {
      observed = error;
    }
    expect(observed).toBe(failure);
    expect(completed).toEqual([join(scratch, "source"), join(scratch, "sdk")]);
    expect(yield* exists(scratch)).toBe(false);
  });

  it("propagates a native mkdir failure after scratch cleanup", function* () {
    const inputs = yield* directoryInputs();
    let scratch = "";
    let nativeFailure: unknown;
    yield* FsApi.around({
      *ensureDir([path], next) {
        if (typeof path === "string") {
          scratch = dirname(path);
          yield* writeTextFile(path, "blocks directory creation");
          try {
            yield* next(path);
          } catch (error) {
            nativeFailure = error;
            throw error;
          }
        } else {
          yield* next(path);
        }
      },
    });
    let observed: unknown;
    try {
      yield* scoped(() =>
        buildClaudePayload(new URL("../../", import.meta.url), inputs.recipe, inputs),
      );
    } catch (error) {
      observed = error;
    }
    expect(observed).toBe(nativeFailure);
    expect(observed).toMatchObject({ code: "EEXIST" });
    expect(yield* exists(scratch)).toBe(false);
  });

  it("retains scratch cleanup failure after directory creation", function* () {
    const inputs = yield* directoryInputs();
    const cleanupFailure = new Error("scratch removal failed");
    let scratch = "";
    yield* FsApi.around({
      *ensureDir([path], next) {
        yield* next(path);
        if (typeof path === "string") {
          scratch = dirname(path);
          throw new Error("stop after directory creation");
        }
      },
      *rm([path, options], next) {
        yield* next(path, options);
        if (path === scratch) {
          throw cleanupFailure;
        }
      },
    });
    let observed: unknown;
    try {
      yield* scoped(() =>
        buildClaudePayload(new URL("../../", import.meta.url), inputs.recipe, inputs),
      );
    } catch (error) {
      observed = error;
    }
    expect(observed).toBe(cleanupFailure);
    expect(yield* exists(scratch)).toBe(false);
  });
});

describe("Claude preparation publication", () => {
  it("hashes recipe inputs independently of expected outputs", function* () {
    const value = recipe(payloadOf(Buffer.from("input")));
    const expected = value.inputsSha256;
    value.expected.moduleSha256 = "f".repeat(64);
    expect(recipeInputsSha256(value)).toBe(expected);
    value.metadata.description = "changed";
    expect(recipeInputsSha256(value)).not.toBe(expected);
  });
  it("refuses mismatched output before replacing a complete module", function* () {
    const root = yield* useTempDirectory("claude-refusal-");
    const output = pathToFileURL(`${root}/claude.ts`);
    yield* writeTextFile(output, "previous complete module");
    let failure: unknown;
    try {
      yield* publishClaude(
        output,
        payloadOf(Buffer.from("bad")),
        recipe(payloadOf(Buffer.from("good"))),
      );
    } catch (error) {
      failure = error;
    }
    expect(String(failure)).toContain("Claude archive: expected SHA-256");
    expect(yield* readTextFile(output)).toBe("previous complete module");
    expect(yield* readdir(root)).toEqual(["claude.ts"]);
    expect(() => verifyHash("input", "changed", sha256("original"))).toThrow(
      "input: expected SHA-256",
    );
  });
  it("joins a cancelled staged write and preserves a sibling's staging", function* () {
    const root = yield* useTempDirectory("claude-held-write-");
    const output = pathToFileURL(`${root}/claude.ts`);
    yield* writeTextFile(output, "previous");
    yield* writeTextFile(`${root}/sibling.staged`, "owned elsewhere");
    const started = withResolvers<void>();
    let release = (): void => {};
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const settled = withResolvers<void>();
    const payload = payloadOf(Buffer.from("complete"));
    const order: string[] = [];
    yield* FileWrites.with(
      (path, text) => {
        order.push("write:start");
        started.resolve();
        return held
          .then(() => writeFile(path, text))
          .then(() => {
            order.push("write:settle");
            settled.resolve();
          });
      },
      function* () {
        try {
          const task = yield* spawn(() =>
            scoped(() => publishClaude(output, payload, recipe(payload))),
          );
          yield* started.operation;
          const haltStarted = withResolvers<void>();
          let halted = false;
          const halt = yield* spawn(function* () {
            const completion = task.halt();
            order.push("halt:start");
            haltStarted.resolve();
            yield* completion;
            order.push("halt:return");
            halted = true;
          });
          yield* haltStarted.operation;
          expect(halted).toBe(false);
          expect(order).toEqual(["write:start", "halt:start"]);
          release();
          yield* halt;
          yield* settled.operation;
        } finally {
          release();
        }
      },
    );
    expect(order).toEqual(["write:start", "halt:start", "write:settle", "halt:return"]);
    expect(yield* readTextFile(output)).toBe("previous");
    expect((yield* readdir(root)).sort()).toEqual(["claude.ts", "sibling.staged"]);
    expect(yield* readTextFile(`${root}/sibling.staged`)).toBe("owned elsewhere");
  });
  it("leaves complete output without readiness when halted after publication", function* () {
    const root = yield* useTempDirectory("claude-published-");
    const output = pathToFileURL(`${root}/claude.ts`);
    const published = withResolvers<void>();
    const payload = payloadOf(Buffer.from("complete"));
    const task = yield* spawn(function* () {
      yield* publishClaude(output, payload, recipe(payload));
      published.resolve();
      yield* suspend();
      yield* writeTextFile(`${root}/ready`, "ready");
    });
    yield* published.operation;
    yield* task.halt();
    expect(yield* readTextFile(output)).toBe(claudeSnapshotModule(payload));
    expect(yield* readdir(root)).toEqual(["claude.ts"]);
  });
});

describe("Claude preparation tool ownership", () => {
  it("retains scratch until a failed real tool closes and starts no later work", function* () {
    const connected = withResolvers<Socket>();
    const address = yield* useGate(connected.resolve);
    let scratch = "";
    let calls = 0;
    yield* ProcessApi.around({
      *exec([_command, options], next) {
        calls++;
        scratch = options.cwd ?? "";
        return yield* next("node", {
          cwd: scratch,
          arguments: [
            "-e",
            `require("node:net").connect(${address}, "127.0.0.1").on("data", function() { this.end(); process.exitCode = 7; });`,
          ],
        });
      },
    });
    let failure: unknown;
    const task = yield* spawn(function* () {
      try {
        yield* scoped(() =>
          buildClaudePayload(
            new URL("../../", import.meta.url),
            recipe(payloadOf(Buffer.from("x"))),
          ),
        );
      } catch (error) {
        failure = error;
      }
    });
    const socket = yield* connected.operation;
    expect(yield* exists(scratch)).toBe(true);
    socket.end("release");
    yield* task;
    expect(failure).toBeInstanceOf(Error);
    expect(calls).toBe(1);
    expect(yield* exists(scratch)).toBe(false);
  });
});

const SDK = "@anthropic-ai/claude-agent-sdk";
const PRODUCER_VENDOR = "packages/acp/vendor/adapters/claude";

const UPSTREAM = {
  name: "@agentclientprotocol/claude-agent-acp",
  version: "0.0.0",
  description: "fixture",
  main: "dist/lib.js",
  bin: { "claude-agent-acp": "dist/index.js" },
  type: "module",
  exports: { ".": { import: "./dist/lib.js" }, "./*": "./*" },
  keywords: [],
  homepage: "https://example.com",
  bugs: { url: "https://example.com/bugs" },
  repository: { type: "git", url: "https://example.com/repository" },
  author: "fixture",
  license: "Apache-2.0",
  engines: { node: ">=22" },
  dependencies: { "@fixture/protocol": "1.0.0", zod: "^4.0.0" },
};

const PATCH = `--- a/src/index.ts
+++ b/src/index.ts
@@ -1 +1 @@
-export const before = 1;
+export const after = 1;
`;

const COMPILED = "export const after = 1;\n";

/** What the packages the adapter depends on install, and the part of it that is carried. */
const PROTOCOL = {
  LICENSE: "protocol terms\r\n",
  "package.json": '{"version":"1.0.0","peerDependencies":{"zod":"^4.0.0"}}',
  "dist/index.js": 'export * from "zod";\n',
};
const ZOD = { LICENSE: "zod terms\n", "package.json": '{"version":"4.0.0"}', "index.cjs": "" };
const NEVER_LOADED = ["index.d.ts", "index.d.cts", "index.js.map", "src/index.ts"];
const CARRIED: Record<string, string> = Object.fromEntries(
  Object.entries({ "@fixture/protocol": PROTOCOL, zod: ZOD }).flatMap(([name, files]) =>
    Object.entries(files).map(([path, text]) => [`${name}/${path}`, text]),
  ),
);
const DECLARATIONS = "export declare const sdk: string;\n";

function sri(bytes: Uint8Array | string): string {
  return `sha512-${createHash("sha512").update(bytes).digest("base64")}`;
}

function pack(files: Record<string, string>): Operation<Uint8Array> {
  return packClaude(
    Object.entries(files).map(([path, text]) => ({ path, bytes: Buffer.from(text) })),
  );
}

/** Starts a real program where Bun was asked for, given a script for Node. */
type Start = (script: string) => Operation<Process>;

/** What Bun does for one command: an exit code to answer, or a program to be. */
type BunCommand = (source: string, start: Start) => Operation<number | Process>;

interface FakeBun {
  migrate: BunCommand;
  install: BunCommand;
  compile: BunCommand;
}

interface Call {
  stage: string;
  command: string;
  args: string[];
  cwd: string;
  env: Record<string, string>;
}

interface Producer {
  /** Edit upstream's files before they are packed and pinned. */
  source?: (files: Record<string, string>) => void;
  /** Edit the recipe after everything else is pinned. */
  recipe?: (recipe: ClaudeRecipe) => void;
  /** Leave the recipe's own input hash behind an edit. */
  drift?: boolean;
  /** Replace or remove vendor files after they are pinned. */
  vendor?: Record<string, string | null>;
  /** Answer a download with something else. */
  respond?: (path: string, bytes: Uint8Array) => { status: number; bytes: Uint8Array };
  /** Edit the lock Bun derives, before it is pinned. */
  lock?: (text: string) => string;
  platform?: string;
  bun?: Partial<FakeBun>;
}

function close(server: { close(done: () => void): unknown }): Operation<void> {
  return until(new Promise<void>((resolve) => server.close(() => resolve())));
}

function port(address: ReturnType<Server["address"]>): number {
  if (!address || typeof address === "string") {
    throw new Error("No port");
  }
  return address.port;
}

/** A local port that hands over the first program to connect. */
function useGate(connected: (socket: Socket) => void): Operation<number> {
  return resource(function* (provide) {
    const server = createServer(connected);
    yield* ensure(() => close(server));
    server.listen(0, "127.0.0.1");
    yield* once(server, "listening");
    yield* provide(port(server.address()));
  });
}

/** Serves both archives, as the recipe's URLs name them. */
function useArchives(
  answer: (path: string) => { status: number; bytes: Uint8Array },
): Operation<string> {
  return resource(function* (provide) {
    const server = createHttpServer((request, response) => {
      const { status, bytes } = answer(request.url ?? "");
      response.writeHead(status, { connection: "close" }).end(bytes);
    });
    yield* ensure(() => close(server));
    server.listen(0, "127.0.0.1");
    yield* once(server, "listening");
    yield* provide(`http://127.0.0.1:${port(server.address())}`);
  });
}

function ended(code: number): Process {
  const silent = createSignal<Uint8Array, void>();
  return {
    pid: 0,
    stdin: { send() {} },
    stdout: silent,
    stderr: silent,
    *join() {
      return { code };
    },
    *expect() {
      return { code };
    },
    around: Stdio.around,
  };
}

function stageOf(command: string, args: string[]): string {
  if (/\btar(?:\.exe)?$/.test(command)) {
    return `tar ${args[args.indexOf("-xzf") + 1]}`;
  }
  if (command === "git") {
    return `git ${args.slice(0, 2).join(" ").replace(/ \/.*/, "")}`;
  }
  if (args.includes("--lockfile-only")) {
    return "migrate";
  }
  return args[0] === "install" ? "install" : "compile";
}

/** What a correct install leaves for the checks and the compiler. */
function* installed(source: string): Operation<void> {
  const typescript = join(source, "node_modules/typescript");
  yield* ensureDir(join(typescript, "bin"));
  yield* writeTextFile(join(typescript, "package.json"), '{"version":"6.0.3"}');
  yield* writeTextFile(join(typescript, "bin/tsc"), "");
  yield* ensureDir(join(source, "node_modules", SDK));
  yield* writeTextFile(join(source, "node_modules", SDK, "sdk.d.ts"), DECLARATIONS);
  const ignored = NEVER_LOADED.map((path) => [`zod/${path}`, "never loaded\n"] as const);
  for (const [path, text] of [...Object.entries(CARRIED), ...ignored]) {
    yield* ensureDir(dirname(join(source, "node_modules", path)));
    yield* writeTextFile(join(source, "node_modules", path), text);
  }
}

/**
 * A complete producer small enough to run offline: upstream and SDK archives
 * served over HTTP, a recipe that pins them, and the real Git and tar. Only Bun
 * is a double. Every run starts beside a complete previous module and another
 * invocation's staging, and none may touch either before it publishes.
 */
function* useProducer(change: Producer = {}) {
  const root = yield* useTempDirectory("claude-producer-");
  const served = new Map<string, Uint8Array>();
  const origin = yield* useArchives((path) => {
    const bytes = served.get(path) ?? Buffer.from("");
    return change.respond?.(path, bytes) ?? { status: 200, bytes };
  });

  const sdkFiles = {
    "sdk.mjs": 'export const sdk = "original";\n',
    "sdk.d.ts": DECLARATIONS,
    "README.md": "SDK terms\n",
  };
  const sdk = yield* pack(sdkFiles);
  const compiler = {
    version: "6.0.3" as const,
    resolved: "https://example.com/typescript-6.0.3.tgz",
    integrity: sri("typescript"),
  };
  const dependencies = {
    "@fixture/protocol": {
      version: "1.0.0",
      resolved: "https://example.com/protocol-1.0.0.tgz",
      integrity: sri("protocol"),
    },
    zod: {
      version: "4.0.0",
      resolved: "https://example.com/zod-4.0.0.tgz",
      integrity: sri("zod"),
    },
  };
  const repaired = sdkFiles["sdk.mjs"].replace("original", "repaired");
  const { exports: _exports, ...published } = UPSTREAM;
  const files: Record<string, string> = {
    LICENSE: "license\n",
    "README.md": "readme\n",
    "package.json": JSON.stringify({
      ...published,
      dependencies: { [SDK]: "0.3.238", ...UPSTREAM.dependencies },
    }),
    "package-lock.json": JSON.stringify({
      packages: {
        "node_modules/typescript": compiler,
        [`node_modules/${SDK}`]: {
          version: "0.3.238",
          resolved: `${origin}/sdk.tgz`,
          integrity: sri(sdk),
        },
        ...Object.fromEntries(
          Object.entries(dependencies).map(([name, pin]) => [`node_modules/${name}`, pin]),
        ),
      },
    }),
    "src/index.ts": "export const before = 1;\n",
  };
  change.source?.(files);
  const source = yield* pack(files);
  served.set("/source.tgz", source).set("/sdk.tgz", sdk);

  const vendor: Record<string, string> = {
    "adapter.patch": PATCH,
    "sdk-transform.mjs":
      'export function transformSdk(text) {\n  return text.replace("original", "repaired");\n}\n',
    "SDK-NOTICE.md": `Notice\n\n${sdkFiles["README.md"]}`,
  };
  const runtime = { "dist/index.js": COMPILED, "dist/sdk/sdk.mjs": repaired };
  const payload: Record<string, string> = {
    LICENSE: files.LICENSE!,
    "README.md": files["README.md"]!,
    "SDK-NOTICE.md": vendor["SDK-NOTICE.md"]!,
    "package.json": JSON.stringify(UPSTREAM, null, 2) + "\n",
    ...runtime,
  };
  const archives = { adapter: yield* pack(payload), dependencies: yield* pack(CARRIED) };

  const pinned = recipe(archives);
  pinned.metadata = UPSTREAM;
  pinned.dependencies = dependencies;
  pinned.upstreamCommit = "0".repeat(40);
  pinned.source = {
    url: `${origin}/source.tgz`,
    sha256: sha256(source),
    bytes: source.length,
  };
  pinned.sdk = {
    url: `${origin}/sdk.tgz`,
    sha256: sha256(sdk),
    bytes: sdk.length,
    integrity: sri(sdk),
  };
  pinned.compiler = compiler;
  pinned.sourceLockSha256 = sha256(files["package-lock.json"]!);
  pinned.patchSha256 = sha256(PATCH);
  pinned.transformSha256 = sha256(vendor["sdk-transform.mjs"]!);
  pinned.noticeSha256 = sha256(vendor["SDK-NOTICE.md"]!);
  pinned.preimages = { "src/index.ts": sha256(files["src/index.ts"]!) };
  pinned.postimages = { "src/index.ts": sha256(COMPILED) };
  pinned.sdkModuleSha256 = sha256(sdkFiles["sdk.mjs"]);
  pinned.sdkDeclarationsSha256 = sha256(DECLARATIONS);
  pinned.runtime = Object.fromEntries(
    Object.entries(runtime).map(([path, text]) => [path, sha256(text)]),
  );
  pinned.files = Object.keys(payload).sort();
  change.recipe?.(pinned);
  if (!change.drift) {
    pinned.inputsSha256 = recipeInputsSha256(pinned);
  }

  yield* ensureDir(join(root, PRODUCER_VENDOR));
  yield* writeTextFile(join(root, PRODUCER_VENDOR, "recipe.json"), JSON.stringify(pinned));
  for (const [name, text] of Object.entries({ ...vendor, ...change.vendor })) {
    if (text !== null) {
      yield* writeTextFile(join(root, PRODUCER_VENDOR, name), text);
    }
  }

  // Bun writes trailing commas, which JSON refuses.
  const text = `{
  "lockfileVersion": 2,
  "packages": {
    "typescript": ["typescript@6.0.3", "", {}, "${compiler.integrity}"],
    "${SDK}": ["${SDK}@0.3.238", "", {}, "${pinned.sdk.integrity}"],
    "@fixture/protocol": ["@fixture/protocol@1.0.0", "", {}, "${sri("protocol")}"],
    "zod": ["zod@4.0.0", "", {}, "${sri("zod")}"],
  },
}
`;
  const lock = change.lock?.(text) ?? text;
  const bun: FakeBun = {
    *migrate(directory) {
      yield* writeTextFile(join(directory, "bun.lock"), lock);
      return 0;
    },
    *install(directory) {
      yield* installed(directory);
      return 0;
    },
    *compile(directory) {
      yield* writeTextFile(join(directory, "dist/index.js"), COMPILED);
      return 0;
    },
    ...change.bun,
  };

  const executable = join(root, "a directory/bun");
  const calls: Call[] = [];
  yield* ProcessApi.around({
    *exec([command, options], next) {
      const args = options.arguments ?? [];
      const { cwd = "", env = {} } = options;
      const stage = stageOf(command, args);
      calls.push({ stage, command, args, cwd, env });
      if (command !== executable) {
        return yield* next(stage.startsWith("tar ") ? "tar" : command, options);
      }
      if (stage === "migrate" || stage === "install" || stage === "compile") {
        const answer = yield* bun[stage](cwd, (script) =>
          next("node", { cwd, env, arguments: ["-e", script] }),
        );
        return typeof answer === "number" ? ended(answer) : answer;
      }
      throw new Error(`Unexpected Bun command: ${args.join(" ")}`);
    },
  });

  const output = pathToFileURL(join(root, "out/claude.ts"));
  yield* ensureDir(join(root, "out"));
  yield* writeTextFile(output, "previous complete module");
  yield* writeTextFile(join(root, "out/claude.ts.sibling.staged"), "owned elsewhere");

  return {
    calls,
    executable,
    output,
    payload: archives,
    useTools: bunClaudeTools({
      executable,
      platform: change.platform ?? process.platform,
      environment: {
        PATH: process.env.PATH,
        https_proxy: "http://user:secret@127.0.0.1:9",
        BUN_CONFIG_REGISTRY: "https://example.com",
        npm_config_production: "true",
        NODE_PATH: root,
        NODE_OPTIONS: "--no-warnings",
        CI: "true",
      },
      lockSha256: sha256(lock),
    }),
    root: pathToFileURL(`${root}/`),
    *scratch() {
      const [first] = calls;
      return first !== undefined && (yield* exists(first.cwd));
    },
    *beside() {
      const names = (yield* readdir(join(root, "out"))).sort();
      return { names, sibling: yield* readTextFile(join(root, "out/claude.ts.sibling.staged")) };
    },
  };
}

function* refusalOf(operation: Operation<void>): Operation<string> {
  try {
    yield* operation;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("The preparation succeeded");
}

const UNTOUCHED = {
  names: ["claude.ts", "claude.ts.sibling.staged"],
  sibling: "owned elsewhere",
};

const STAGES = [
  "git --version",
  "tar source.tgz",
  "tar sdk.tgz",
  "git apply --check",
  "git apply",
  "migrate",
  "install",
  "compile",
];

function* rewrite(path: string, change: (text: string) => string): Operation<void> {
  yield* writeTextFile(path, change(yield* readTextFile(path)));
}

function editLock(name: string, field: string, value: string) {
  return (files: Record<string, string>): void => {
    const lock = JSON.parse(files["package-lock.json"]!);
    lock.packages[name][field] = value;
    files["package-lock.json"] = JSON.stringify(lock);
  };
}

function flipped(bytes: Uint8Array): Uint8Array {
  return bytes.map((byte, index) => (index === 0 ? byte ^ 1 : byte));
}

/** An install that is right in everything but one file inside `node_modules`. */
function installing(path: string, text: string): Partial<FakeBun> {
  return {
    *install(source) {
      yield* installed(source);
      yield* writeTextFile(join(source, "node_modules", path), text);
      return 0;
    },
  };
}

/** Each case is one input or tool that is wrong, and the last program that may run. */
const REFUSALS: Array<Producer & { name: string; refusal: string[]; last: string | undefined }> = [
  {
    name: "a recipe that drifted from its own hash",
    recipe: (value) => {
      value.upstreamTree = "changed";
    },
    drift: true,
    refusal: ["Claude recipe input hash mismatch"],
    last: undefined,
  },
  {
    name: "a missing vendor input",
    vendor: { "adapter.patch": null },
    refusal: ["adapter.patch"],
    last: "git --version",
  },
  {
    name: "an altered patch",
    vendor: { "adapter.patch": `${PATCH}\n` },
    refusal: ["adapter.patch: expected SHA-256"],
    last: "git --version",
  },
  {
    name: "an altered notice",
    vendor: { "SDK-NOTICE.md": "Notice" },
    refusal: ["SDK-NOTICE.md: expected SHA-256"],
    last: "git --version",
  },
  {
    name: "a download the server refuses",
    respond: (_path, bytes) => ({ status: 503, bytes }),
    refusal: ["/source.tgz: HTTP 503"],
    last: "git --version",
  },
  {
    name: "a corrupt source archive",
    respond: (path, bytes) => ({
      status: 200,
      bytes: path === "/source.tgz" ? flipped(bytes) : bytes,
    }),
    refusal: ["/source.tgz: expected SHA-256"],
    last: "git --version",
  },
  {
    name: "a corrupt SDK archive",
    respond: (path, bytes) => ({
      status: 200,
      bytes: path === "/sdk.tgz" ? flipped(bytes) : bytes,
    }),
    refusal: ["/sdk.tgz: expected SHA-256"],
    last: "git --version",
  },
  {
    name: "an SDK archive of another length",
    recipe: (value) => {
      value.sdk.bytes += 1;
    },
    refusal: ["/sdk.tgz: expected ", " bytes, actual "],
    last: "git --version",
  },
  {
    name: "an SDK archive of another integrity",
    recipe: (value) => {
      value.sdk.integrity = sri("another");
    },
    refusal: ["SDK archive SHA-512 integrity mismatch"],
    last: "git --version",
  },
  {
    name: "upstream's compiler at another URL",
    source: editLock("node_modules/typescript", "resolved", "https://example.com/other.tgz"),
    refusal: ["package-lock.json typescript resolved: expected https"],
    last: "tar sdk.tgz",
  },
  {
    name: "upstream's compiler with another integrity",
    source: editLock("node_modules/typescript", "integrity", sri("other")),
    refusal: [`package-lock.json typescript integrity: expected ${sri("typescript")}`],
    last: "tar sdk.tgz",
  },
  {
    name: "upstream's SDK at another URL",
    source: editLock(`node_modules/${SDK}`, "resolved", "https://example.com/other.tgz"),
    refusal: [`package-lock.json ${SDK} resolved: expected http`],
    last: "git apply",
  },
  {
    name: "a dependency upstream locks with another integrity",
    source: editLock("node_modules/zod", "integrity", sri("other")),
    refusal: [`package-lock.json zod integrity: expected ${sri("zod")}`],
    last: "git apply",
  },
  {
    name: "a source that already carries a Bun lock",
    source: (files) => {
      files["bun.lock"] = "{}";
    },
    refusal: ["bun.lock exists before the install"],
    last: "git apply",
  },
  {
    name: "a failed derivation",
    bun: {
      *migrate() {
        return 1;
      },
    },
    refusal: ["--lockfile-only --ignore-scripts exited 1"],
    last: "migrate",
  },
  {
    name: "a derivation that writes no lock",
    bun: {
      *migrate() {
        return 0;
      },
    },
    refusal: ["bun.lock"],
    last: "migrate",
  },
  {
    name: "a derived lock one byte away",
    bun: {
      *migrate(source) {
        yield* writeTextFile(join(source, "bun.lock"), "{}\n");
        return 0;
      },
    },
    refusal: ["derived bun.lock: expected SHA-256"],
    last: "migrate",
  },
  {
    name: "a derivation that rewrites upstream's lock",
    bun: {
      *migrate(source) {
        yield* rewrite(join(source, "package-lock.json"), (text) => `${text}\n`);
        return 0;
      },
    },
    refusal: ["package-lock.json changed during the derivation"],
    last: "migrate",
  },
  {
    name: "a derived compiler of another version",
    lock: (text) => text.replace("typescript@6.0.3", "typescript@5.9.3"),
    refusal: ["derived bun.lock typescript: expected typescript@6.0.3", "typescript@5.9.3"],
    last: "migrate",
  },
  {
    name: "a derived compiler of another integrity",
    lock: (text) => text.replace(sri("typescript"), sri("other")),
    refusal: ["derived bun.lock typescript: expected typescript@6.0.3", sri("other")],
    last: "migrate",
  },
  {
    name: "a derived dependency of another version",
    lock: (text) => text.replace("zod@4.0.0", "zod@4.0.1"),
    refusal: ["derived bun.lock zod: expected zod@4.0.0", "zod@4.0.1"],
    last: "migrate",
  },
  {
    name: "a successful install that changes one lock",
    bun: {
      *install(source) {
        yield* rewrite(join(source, "bun.lock"), (text) => `${text}\n`);
        return 0;
      },
    },
    refusal: ["bun.lock changed during the install"],
    last: "install",
  },
  {
    name: "a failed install that deletes the other",
    bun: {
      *install(source) {
        yield* rm(join(source, "package-lock.json"));
        return 1;
      },
    },
    refusal: [
      "--omit optional exited 1",
      "package-lock.json cannot be read after the install",
      "if a download failed, run it again",
    ],
    last: "install",
  },
  {
    name: "another installed compiler",
    bun: {
      *install(source) {
        yield* ensureDir(join(source, "node_modules/typescript"));
        yield* writeTextFile(
          join(source, "node_modules/typescript/package.json"),
          '{"version":"5.9.3"}',
        );
        return 0;
      },
    },
    refusal: ["Installed TypeScript: expected 6.0.3, actual 5.9.3"],
    last: "install",
  },
  {
    name: "a compiler without its entry",
    bun: {
      *install(source) {
        yield* ensureDir(join(source, "node_modules/typescript"));
        yield* writeTextFile(
          join(source, "node_modules/typescript/package.json"),
          '{"version":"6.0.3"}',
        );
        return 0;
      },
    },
    refusal: ["node_modules/typescript/bin/tsc is missing"],
    last: "install",
  },
  {
    name: "other installed SDK declarations",
    bun: {
      *install(source) {
        yield* installed(source);
        yield* writeTextFile(join(source, "node_modules", SDK, "sdk.d.ts"), "");
        return 0;
      },
    },
    refusal: ["Installed SDK declarations: expected SHA-256"],
    last: "install",
  },
  {
    name: "a failed compilation",
    bun: {
      *compile() {
        return 2;
      },
    },
    refusal: ["tsconfig.runtime.json exited 2"],
    last: "compile",
  },
  {
    name: "a compilation that changes a lock",
    bun: {
      *compile(source) {
        yield* writeTextFile(join(source, "dist/index.js"), COMPILED);
        yield* rewrite(join(source, "bun.lock"), (text) => `${text}\n`);
        return 0;
      },
    },
    refusal: ["bun.lock changed during the compilation"],
    last: "compile",
  },
  {
    name: "a compilation that leaves out an executable",
    bun: {
      *compile() {
        return 0;
      },
    },
    refusal: ["dist/index.js: expected ", "actual missing"],
    last: "compile",
  },
  {
    name: "a compilation that adds an executable",
    bun: {
      *compile(source) {
        yield* writeTextFile(join(source, "dist/index.js"), COMPILED);
        yield* writeTextFile(join(source, "dist/extra.mjs"), "");
        return 0;
      },
    },
    refusal: ["dist/extra.mjs: expected absent, actual unexpected executable"],
    last: "compile",
  },
  {
    name: "a compilation that alters an executable",
    bun: {
      *compile(source) {
        yield* writeTextFile(join(source, "dist/index.js"), `${COMPILED}\n`);
        return 0;
      },
    },
    refusal: ["dist/index.js: expected SHA-256"],
    last: "compile",
  },
  {
    name: "an adapter that depends on a package the recipe does not carry",
    recipe: (value) => {
      delete value.dependencies["@fixture/protocol"];
    },
    refusal: ["the adapter depends on @fixture/protocol, which the recipe does not carry"],
    last: "compile",
  },
  {
    name: "a dependency that depends on a package the recipe does not carry",
    bun: installing("zod/package.json", '{"version":"4.0.0","dependencies":{"more":"1.0.0"}}'),
    refusal: ["zod depends on more, which the recipe does not carry"],
    last: "compile",
  },
  {
    name: "another installed dependency",
    bun: installing("zod/package.json", '{"version":"4.0.1"}'),
    refusal: ["Installed zod: expected 4.0.0, actual 4.0.1"],
    last: "compile",
  },
  {
    name: "a dependency installed with other contents",
    bun: installing("zod/index.cjs", "altered"),
    refusal: ["Claude dependency archive: expected SHA-256"],
    last: "compile",
  },
  {
    name: "a dependency archive of another length",
    recipe: (value) => {
      value.expected.dependencies.byteLength += 1;
    },
    refusal: ["Claude dependency archive: expected length"],
    last: "compile",
  },
  {
    name: "an archive of another hash",
    recipe: (value) => {
      value.expected.sha256 = "f".repeat(64);
    },
    refusal: [`Claude archive: expected SHA-256 ${"f".repeat(64)}`],
    last: "compile",
  },
  {
    name: "an archive of another length",
    recipe: (value) => {
      value.expected.byteLength += 1;
    },
    refusal: ["Claude archive: expected length"],
    last: "compile",
  },
  {
    name: "a module of another hash",
    recipe: (value) => {
      value.expected.moduleSha256 = "f".repeat(64);
    },
    refusal: [`Claude module: expected SHA-256 ${"f".repeat(64)}`],
    last: "compile",
  },
];

describe("Claude preparation with Bun", () => {
  it("derives, installs and compiles with one absolute Bun in a private environment", function* () {
    const producer = yield* useProducer();
    yield* prepareClaude(producer.root, producer.output, producer.useTools);

    expect(yield* readTextFile(producer.output)).toBe(claudeSnapshotModule(producer.payload));
    expect(yield* producer.beside()).toEqual(UNTOUCHED);
    expect(producer.calls.map((call) => call.stage)).toEqual(STAGES);
    const scratch = producer.calls[0]!.cwd;
    expect(yield* exists(scratch)).toBe(false);

    const source = join(scratch, "source");
    expect(
      producer.calls.slice(-3).map(({ command, args, cwd }) => ({ command, args, cwd })),
    ).toEqual(
      [
        ["install", "--offline", "--lockfile-only", "--ignore-scripts"],
        ["install", "--frozen-lockfile", "--ignore-scripts", "--omit", "optional"],
        ["--no-install", "node_modules/typescript/bin/tsc", "--project", "tsconfig.runtime.json"],
      ].map((args) => ({ command: producer.executable, args, cwd: source })),
    );
    for (const { env } of producer.calls) {
      expect(env).toEqual({
        PATH: process.env.PATH,
        https_proxy: "http://user:secret@127.0.0.1:9",
        HOME: join(scratch, "home"),
        USERPROFILE: join(scratch, "home"),
        APPDATA: join(scratch, "config"),
        LOCALAPPDATA: join(scratch, "xdg-cache"),
        XDG_CONFIG_HOME: join(scratch, "config"),
        XDG_CACHE_HOME: join(scratch, "xdg-cache"),
        BUN_INSTALL_CACHE_DIR: join(scratch, "bun-cache"),
        TMPDIR: join(scratch, "tmp"),
        TEMP: join(scratch, "tmp"),
        TMP: join(scratch, "tmp"),
        GIT_CONFIG_NOSYSTEM: "1",
      });
    }
  });

  it("extracts with Windows' own tar, without upstream's one link", function* () {
    const producer = yield* useProducer({ platform: "win32" });
    yield* prepareClaude(producer.root, producer.output, producer.useTools);
    const extractions = producer.calls.filter((call) => call.stage.startsWith("tar "));
    expect(extractions.map(({ command, args }) => ({ command, args: args.slice(0, 3) }))).toEqual(
      ["source.tgz", "sdk.tgz"].map((archive) => ({
        command: "C:\\Windows\\System32\\tar.exe",
        args: [`--exclude=claude-agent-acp-${"0".repeat(40)}/CLAUDE.md`, "-xzf", archive],
      })),
    );
  });

  for (const { name, refusal, last, ...change } of REFUSALS) {
    it(`refuses ${name}`, function* () {
      const producer = yield* useProducer(change);
      const message = yield* refusalOf(
        prepareClaude(producer.root, producer.output, producer.useTools),
      );

      for (const part of refusal) {
        expect(message).toContain(part);
      }
      expect(message).not.toContain("secret");
      expect(producer.calls.map((call) => call.stage)).toEqual(
        last === undefined ? [] : STAGES.slice(0, STAGES.indexOf(last) + 1),
      );
      expect(yield* producer.scratch()).toBe(false);
      expect(yield* readTextFile(producer.output)).toBe("previous complete module");
      expect(yield* producer.beside()).toEqual(UNTOUCHED);
    });
  }

  it("refuses another Bun, another argument or a wrong reference before any tool", function* () {
    const { root } = yield* useProducer();
    const module = new URL("packages/acp/generated/claude-snapshot.ts", root);
    const attempt = (args: string[], bun: string | undefined): Operation<string> =>
      refusalOf(
        prepareClaudeWithBun({
          root,
          args,
          bun,
          useTools: () => {
            throw new Error("a tool was reached");
          },
        }),
      );

    expect(yield* attempt([], undefined)).toBe(
      "this preparation runs under Bun 1.5.0, not another runtime",
    );
    expect(yield* attempt(["--compare"], "1.5.1")).toBe(
      "this preparation runs under Bun 1.5.0, not 1.5.1",
    );
    for (const args of [["--check"], ["--compare", "--compare"]]) {
      expect(yield* attempt(args, "1.5.0")).toContain("usage: ");
    }
    expect(yield* attempt(["--compare"], "1.5.0")).toContain("claude-snapshot.ts is absent");
    yield* ensureDir(new URL(".", module));
    yield* writeTextFile(module, "damaged");
    expect(yield* attempt(["--compare"], "1.5.0")).toContain(
      "claude-snapshot.ts: expected SHA-256",
    );
    expect(yield* readTextFile(module)).toBe("damaged");
  });

  it("rebuilds beside a supplied module without writing to it, and prepares an absent one", function* () {
    const { root, payload, useTools } = yield* useProducer();
    const module = new URL("packages/acp/generated/claude-snapshot.ts", root);
    yield* prepareClaudeWithBun({ root, args: [], bun: "1.5.0", useTools });
    expect(yield* readTextFile(module)).toBe(claudeSnapshotModule(payload));

    const before = (yield* stat(module)).ino;
    yield* prepareClaudeWithBun({ root, args: ["--compare"], bun: "1.5.0", useTools });
    expect((yield* stat(module)).ino).toBe(before);
    expect(yield* readdir(new URL(".", module))).toEqual(["claude-snapshot.ts"]);
  });

  for (const stage of ["install", "compile"] as const) {
    it(`waits for a halted ${stage} to close before it removes scratch`, function* () {
      const events: string[] = [];
      const closed = withResolvers<void>();
      const release = withResolvers<void>();
      const connected = withResolvers<Socket>();
      const address = yield* useGate(connected.resolve);
      let pid = 0;
      const producer = yield* useProducer({
        bun: {
          *[stage](_source: string, start: Start) {
            const child = yield* start(`
              require("node:net").connect(${address}, "127.0.0.1");
              setInterval(() => require("node:fs").writeFileSync("late", ""), 10);
            `);
            pid = child.pid;
            return {
              ...child,
              *join() {
                const status = yield* child.join();
                events.push("close");
                closed.resolve();
                yield* release.operation;
                return status;
              },
            };
          },
        },
      });
      yield* FsApi.around({
        *rm([path, options], next) {
          yield* next(path, options);
          if (path === producer.calls[0]?.cwd) {
            events.push("scratch:removed");
          }
        },
      });

      try {
        const task = yield* spawn(() =>
          prepareClaude(producer.root, producer.output, producer.useTools),
        );
        const socket = yield* connected.operation;
        const terminated = yield* spawn(function* () {
          yield* once(socket, "close");
          events.push("terminated");
        });
        const halting = yield* spawn(function* () {
          events.push("halt");
          yield* task.halt();
          events.push("halt:return");
        });
        // A halt that does not wait for the close returns first, and fails below.
        yield* race([closed.operation, halting]);
        yield* terminated;
        // The program is gone and its streams have ended; only its close is held.
        yield* race([halting, sleep(250)]);
        expect(events[0]).toBe("halt");
        expect([...events].sort()).toEqual(["close", "halt", "terminated"]);
        expect(yield* producer.scratch()).toBe(true);
        release.resolve();
        yield* halting;
      } finally {
        release.resolve();
      }

      expect(events.slice(3)).toEqual(["scratch:removed", "halt:return"]);
      expect(() => process.kill(pid, 0)).toThrow();
      expect(yield* producer.scratch()).toBe(false);
      expect(producer.calls.map((call) => call.stage)).toEqual(
        STAGES.slice(0, STAGES.indexOf(stage) + 1),
      );
      expect(yield* readTextFile(producer.output)).toBe("previous complete module");
      expect(yield* producer.beside()).toEqual(UNTOUCHED);
    });
  }

  it("reports how a real program ended, without its environment, once it closed", function* () {
    for (const [script, outcome] of [
      ["process.exitCode = 7", "--omit optional exited 7"],
      ['process.kill(process.pid, "SIGKILL")', "--omit optional was stopped by SIGKILL"],
    ] as const) {
      const message = yield* scoped(function* () {
        const producer = yield* useProducer({
          bun: { install: (_source, start) => start(script) },
        });
        const refused = yield* refusalOf(
          prepareClaude(producer.root, producer.output, producer.useTools),
        );
        expect(producer.calls.at(-1)?.stage).toBe("install");
        expect(yield* producer.scratch()).toBe(false);
        return refused;
      });
      expect(message).toContain(outcome);
      expect(message).not.toContain("secret");
    }
  });

  it("keeps a failed rename's previous module and a concurrent writer's new one", function* () {
    const root = yield* useTempDirectory("claude-rename-");
    const output = pathToFileURL(`${root}/claude.ts`);
    yield* writeTextFile(output, "previous complete module");
    const payload = payloadOf(Buffer.from("complete"));
    const failure = yield* FileRenames.with(
      () => Promise.reject(new Error("rename refused")),
      () => refusalOf(scoped(() => publishClaude(output, payload, recipe(payload)))),
    );
    expect(failure).toBe("rename refused");
    expect(yield* readTextFile(output)).toBe("previous complete module");
    expect(yield* readdir(root)).toEqual(["claude.ts"]);

    yield* scoped(() =>
      all([
        publishClaude(output, payload, recipe(payload)),
        publishClaude(output, payload, recipe(payload)),
      ]),
    );
    expect(yield* readTextFile(output)).toBe(claudeSnapshotModule(payload));
    expect(yield* readdir(root)).toEqual(["claude.ts"]);
  });
});
