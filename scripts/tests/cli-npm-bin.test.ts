/**
 * Build packages/cli and run the emitted bin under Bun. The test-agent smoke
 * document drives a full session/prompt path, so the Bun parent must relaunch
 * itself as `xmd test-agent` to pass — the bare `Deno.*` global that kept
 * `@executablemd/cli@0.5.0` off npm compiles fine under Deno and fails only
 * here.
 *
 * The build is the ordinary one a release runs, so packages/cli and every
 * @executablemd sibling it depends on are built from this branch's sources and
 * consumed as artifacts. Nothing here resolves a sibling from npm, which is
 * what used to type-check a branch against the *previous* release — green until
 * a branch changed a shared API, then red for a reason the branch could not fix.
 */
import { beforeAll, beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { runShell, shellQuote } from "@executablemd/test-support/launch";
import { ensure, scoped, until } from "effection";
import { createApi } from "@effectionx/context-api";
import * as sourceAgentApi from "@executablemd/agent/api";
import * as sourceAgentHost from "@executablemd/agent/host";
import * as sourceGitApi from "@executablemd/git/api";
import { HELPER_MODE, HELPER_VARIABLES } from "@executablemd/git/credential-helper";
import { ensureDir, exists, readdir, readTextFile, writeTextFile } from "@effectionx/fs";
import { createHash } from "node:crypto";
import type { Operation } from "effection";
import { exec, Stdio } from "@effectionx/process";
import { readdir as readTree, realpath, symlink } from "node:fs/promises";
import type { ProcessResult } from "@effectionx/process";
import { timebox } from "@effectionx/timebox";
import { useNpmWorkspace } from "./npm-output.ts";
import { LONG, SHORT, TERMINAL_MEASUREMENT } from "../lib/terminal-sample.ts";
import { useTempDirectory } from "@executablemd/test-support/temp";
import path from "node:path";
import { pathToFileURL } from "node:url";

const PKG_DIR = "packages/cli";

/** The module the emitted `xmd` bin names. */
const EMITTED_BIN = "npm/esm/src/bun-npm.js";

/** npm install and a full dnt type-check dominate this; the run itself is quick. */
const TIMEOUT = 600_000;

/**
 * Every contextual Api `@executablemd/git` publishes, the exact stable name it
 * was minted under, and one operation that reaches that name.
 *
 * The identity is the half of a rename that a source-only assertion cannot
 * see. A value renamed without its `createApi()` name still exports, still
 * typechecks, and silently stops meeting the copy an npm consumer loaded — so
 * the string is asserted by composing through it rather than by reading it.
 */
const GIT_APIS: readonly (readonly [name: string, identity: string, operation: string])[] = [
  ["Git", "executablemd.git", "push"],
  ["GitHost", "executablemd.git.host", "route"],
  ["GitQuery", "executablemd.git.query", "root"],
  ["IssueApi", "executablemd.git.issue", "read"],
  ["IssueTrackerContext", "executablemd.git.issue-tracker.current", "current"],
  ["PullRequestAPI", "executablemd.git.pull-request", "read"],
  ["Repository", "executablemd.git.repository", "ambient"],
  ["RepositoryContext", "executablemd.git.repository.current", "current"],
];

/** The identity `GitComposition` carried before #835, used as a negative control. */
const FORMER_GIT_IDENTITY = "executablemd.workflow.composition.git";

function isCallable(value: unknown): value is (...args: unknown[]) => unknown {
  return typeof value === "function";
}

function isOperation(value: unknown): value is Operation<unknown> {
  return typeof value === "object" && value !== null && Symbol.iterator in value;
}

/** The operation names one published Api answers to, sorted. */
function operationNames(api: unknown): string[] {
  const operations: unknown = Reflect.get(Object(api), "operations");
  if (typeof operations !== "object" || operations === null) {
    return [];
  }
  return Object.keys(operations).sort();
}

/**
 * Call one operation by name, whatever shape it has.
 *
 * A function member is invoked with no arguments and a value member is the
 * Operation itself. Every call below runs under middleware that answers
 * without delegating, so the arguments a real caller would pass take no part.
 */
function* asked(api: unknown, operation: string): Operation<unknown> {
  const operations: unknown = Reflect.get(Object(api), "operations");
  const member: unknown = Reflect.get(Object(operations), operation);
  const invoked: unknown = isCallable(member) ? member() : member;
  if (!isOperation(invoked)) {
    throw new Error(`${operation} is not an operation of this Api`);
  }
  return yield* invoked;
}

/** Answer one operation of one Api with `token`, without delegating. */
function* answering(api: unknown, operation: string, token: string): Operation<void> {
  const around: unknown = Reflect.get(Object(api), "around");
  if (!isCallable(around)) {
    throw new Error("this value is not a contextual Api");
  }
  const installed: unknown = around({
    [operation]: function* (): Operation<string> {
      return token;
    },
  });
  if (!isOperation(installed)) {
    throw new Error("around() did not answer with an operation");
  }
  yield* installed;
}

/** The name of the error one operation raised, or `""` when it answered instead. */
function* raisedName(api: unknown, operation: string): Operation<string> {
  try {
    yield* asked(api, operation);
    return "";
  } catch (error) {
    return error instanceof Error ? error.name : String(error);
  }
}

/** A third copy of one Api, minted here under the exact name #835 fixed. */
function witness(identity: string, operation: string): unknown {
  return createApi<Record<string, () => Operation<string>>>(identity, {
    [operation]: function* (): Operation<string> {
      return "unanswered";
    },
  });
}

interface Manifest {
  version?: string;
  dependencies?: Record<string, string>;
}

function* readManifest(root: string, ...segments: string[]): Operation<Manifest> {
  return JSON.parse(yield* readTextFile(path.join(root, ...segments)));
}

function* buildCliPackage(root: string, version: string): Operation<ProcessResult> {
  // The builder narrates every file it emits; only its exit code matters here.
  yield* Stdio.around({
    *stdout() {},
    *stderr() {},
  });

  return yield* exec(Deno.execPath(), {
    arguments: [
      "run",
      "-A",
      "--node-modules-dir=manual",
      "--cached-only",
      "--frozen",
      "scripts/build-npm.ts",
      PKG_DIR,
      version,
    ],
    cwd: root,
    env: {
      ...Deno.env.toObject(),
      // @effectionx/* peer-depend on effection `^3 || ^4`, which npm will not
      // match against the pinned 4.x prerelease — the same allowance
      // publish-one.yml makes.
      NPM_CONFIG_LEGACY_PEER_DEPS: "true",
    },
  }).join();
}

/** The manifest dnt emitted for the published package. */
function* readEmittedManifest(root: string): Operation<Manifest> {
  return JSON.parse(yield* readTextFile(path.join(root, PKG_DIR, "npm/package.json")));
}

/**
 * Run the built bin under Bun, the way an `npm i -g @executablemd/cli` user
 * would, from a working directory the caller chooses.
 */
function* runEmittedBinIn(root: string, cwd: string, args: string[]): Operation<ProcessResult> {
  const result = yield* timebox<ProcessResult>(TIMEOUT, function* () {
    return yield* exec("bun", {
      arguments: [path.join(root, PKG_DIR, EMITTED_BIN), ...args],
      cwd,
      env: Deno.env.toObject(),
    }).join();
  });
  if (result.timeout) {
    throw new Error("the emitted npm bin timed out");
  }
  return result.value;
}

/** The finished build every case reads, and the version its manifest named. */
interface BuiltPackage {
  root: string;
  version?: string;
}

describe("npm CLI package", { sanitizeOps: false, sanitizeResources: false }, () => {
  let built: BuiltPackage | undefined;

  // One build answers every case: each reads the emitted package and writes
  // only beneath directories of its own, so a failed build fails them all
  // rather than being retried by the next.
  beforeAll(function* () {
    yield* ensure(() => {
      built = undefined;
    });
    const root = yield* useNpmWorkspace();
    const { version } = yield* readManifest(root, PKG_DIR, "deno.json");
    const result = yield* scoped(() => buildCliPackage(root, version ?? "0.0.0-dev"));
    if (result.code !== 0) {
      throw new Error(`build-npm.ts exited ${result.code}\n${result.stderr}`);
    }
    built = { root, version };
  });

  // Children narrate as they run; each case reads only their captured results.
  beforeEach(function* () {
    yield* Stdio.around({
      *stdout() {},
      *stderr() {},
    });
  });

  function builtPackage(): BuiltPackage {
    if (!built) {
      throw new Error("the npm CLI package was not built");
    }
    return built;
  }

  it("relaunches its test-agent worker under Bun", function* () {
    const { root } = builtPackage();

    const { bin } = JSON.parse(yield* readTextFile(path.join(root, PKG_DIR, "npm/package.json")));
    expect(path.join("npm", bin.xmd)).toBe(EMITTED_BIN);
    // dnt stamps a Node interpreter on every bin; the builder restores the source's.
    const [interpreter] = (yield* readTextFile(path.join(root, PKG_DIR, EMITTED_BIN))).split("\n");
    expect(interpreter).toBe("#!/usr/bin/env bun");

    const consumer = yield* useTempDirectory("xmd-npm-module-consumer-");
    yield* until(
      symlink(
        path.join(root, PKG_DIR, "npm/node_modules"),
        path.join(consumer, "node_modules"),
        "dir",
      ),
    );
    yield* writeTextFile(
      path.join(consumer, "helper.mjs"),
      'export const value = "npm-typed-component";',
    );
    yield* writeTextFile(
      path.join(consumer, "Typed.ts"),
      'import { value } from "./helper.mjs";\nexport default function*() { const typed: string = value; return typed; }',
    );
    const probe = path.join(consumer, "consumer.mjs");
    yield* writeTextFile(
      probe,
      [
        'import { main } from "effection";',
        'import { collect, execute } from "@executablemd/core";',
        'import { ComponentModuleLoader } from "@executablemd/core/api";',
        'import { InMemoryStream } from "@executablemd/durable-streams";',
        ...["deno", "node", "bun"].map(
          (host) => `import * as ${host} from "@executablemd/core/host/${host}";`,
        ),
        "main(function*() {",
        '  if ((yield* ComponentModuleLoader.get()) !== undefined) throw new Error("adapter import installed a loader");',
        '  if (typeof deno.useDenoComponentModuleLoader !== "function" || typeof bun.useBunComponentModuleLoader !== "function") throw new Error("foreign installer missing");',
        "  yield* node.useNodeComponentModuleLoader();",
        `  console.log(yield* collect(yield* execute({ path: "<eval>", source: "<Typed />", includes: [${JSON.stringify(consumer)}], stream: new InMemoryStream() })));`,
        "});",
      ].join("\n"),
    );
    const moduleResult = yield* exec("node", { arguments: [probe], cwd: consumer }).join();
    expect({ code: moduleResult.code, stderr: moduleResult.stderr }).toMatchObject({ code: 0 });
    expect(moduleResult.stdout).toContain("npm-typed-component");

    const smokeCwd = yield* useTempDirectory("xmd-npm-smoke-");
    const run = yield* runEmittedBinIn(root, smokeCwd, [
      "test",
      path.join(root, "smoke-test/test-agent/README.md"),
    ]);
    if (run.code !== 0) {
      throw new Error(`the emitted npm bin exited ${run.code}\n${run.stderr}`);
    }

    expect(run.stdout).toContain("The review of **packages/core** at `abc123` passed.");
    expect(run.stdout).toContain("The review of **packages/core** passed.");
    // The nested `host="run"` child's own return. It reached a scripted agent
    // and a declared answer through a worker this package relaunched, which is
    // the whole of what a built npm bin has to get right for one.
    expect(run.stdout).toContain("You chose to approve the review.");
    expect(run.stdout).not.toContain("ERROR");

    // PI9 — the same scripted request-to-approved-Plan journey the compiled
    // binary and the source checkout run, through the emitted bin under Bun.
    // A coding agent answers the drafting turn with a read-only XMD program,
    // `<Plan>` evaluates it under the ceiling this package ships, and the
    // findings come back as the next turn's context. The smoke document's own
    // agent is what notices a build that lost any part of that: its second
    // `<WhenPrompt>` answers only a prompt carrying the selected documentation,
    // so a package missing the documentation assets or the protected tier gets
    // no Plan written at all rather than a weaker one.
    const planned = yield* runEmittedBinIn(root, smokeCwd, [
      "test",
      path.join(root, "smoke-test/plan-information/README.md"),
      "--raw",
    ]);
    if (planned.code !== 0) {
      throw new Error(`the emitted npm bin exited ${planned.code}\n${planned.stderr}`);
    }
    expect(planned.stdout).toContain("# Approved program");
    expect(planned.stdout).toContain("the approved Plan ran");
    expect(planned.stdout).not.toContain("ERROR");
    // And nothing ran it: `<Plan>` renders program text, so the file that
    // program names is still nobody's.
    expect(yield* exists(path.join(smokeCwd, "planned.txt"))).toBe(false);

    // The Markdown this package executes itself ships beside the module that
    // reads it. dnt emits the module graph only, so an asset nothing imports is
    // absent from the package unless the build copies it — and the command
    // would then find no program to run, on Node and Bun while Deno stayed
    // green.
    for (const asset of ["plan-command.md", "Plan.md"]) {
      expect(yield* readTextFile(path.join(root, PKG_DIR, "npm/esm/src/documents", asset))).toBe(
        yield* readTextFile(path.join(root, PKG_DIR, "src/documents", asset)),
      );
    }
  });

  /**
   * A Plugin the emitted bin loads, and the `/api` subpath one imports from.
   *
   * dnt emits a package from a module graph and a manifest, and both halves can
   * lose a subpath independently: a missing `exports` entry makes
   * `@executablemd/core/api` unresolvable for every Plugin, and a missing
   * emitted module makes it resolvable and empty. Neither shows up in a Deno
   * run, where the workspace answers for both.
   *
   * The Plugin itself imports nothing, because that is the portable contract —
   * what this proves is that an npm installation with no checkout loads a
   * module an operator named and runs it. It is not the only Plugin this
   * package reaches: `@executablemd/git` is bundled and depended on, and is
   * active for every run without being named. What is proven here is the other
   * route — the one an operator drives.
   */
  it("publishes contextual Git APIs that compose across copies and loads a named Plugin", function* () {
    const { root } = builtPackage();

    // Both halves of the subpath, for both packages a Plugin imports from.
    for (const pkg of ["packages/core", "packages/runtime"]) {
      const emitted: Manifest & { exports?: Record<string, unknown> } = JSON.parse(
        yield* readTextFile(path.join(root, pkg, "npm/package.json")),
      );
      expect([pkg, emitted.exports?.["./api"] !== undefined]).toEqual([pkg, true]);
      expect([pkg, yield* exists(path.join(root, pkg, "npm/esm/api.js"))]).toEqual([pkg, true]);
    }

    const elsewhere = yield* useTempDirectory("xmd-npm-plugin-");
    yield* writeTextFile(path.join(elsewhere, "doc.md"), "document body\n");
    const fixture = path.join(root, "packages/cli/tests/fixtures/plugins/external.mjs");
    const run = yield* runEmittedBinIn(root, elsewhere, ["run", `--plugin=${fixture}`, "doc.md"]);
    if (run.code !== 0) {
      throw new Error(`the emitted npm bin exited ${run.code}\n${run.stderr}`);
    }
    expect(run.stderr).toContain("external-fixture: loaded");
    expect(run.stderr).toContain("external-fixture: installed for run");
    expect(run.stdout).toContain("document body");

    // `@executablemd/git`'s contextual Apis, in the artifact an npm consumer
    // installs. The same build, because a second dnt run would cost minutes to
    // answer a question this one already has the bytes for.
    const gitOut = path.join(root, "packages/git/npm");
    const gitManifest: Manifest & { exports?: Record<string, unknown> } = JSON.parse(
      yield* readTextFile(path.join(gitOut, "package.json")),
    );
    const apiEntry = JSON.stringify(gitManifest.exports?.["./api"] ?? null);
    const declared = [...apiEntry.matchAll(/\.\/[\w./-]+/g)].map((match) => match[0]);
    const emittedModule = declared.find((file) => file.endsWith(".js")) ?? "";
    const emittedTypes = declared.find((file) => file.endsWith(".d.ts")) ?? "";
    // Both halves, because each can be lost on its own: a manifest without the
    // subpath makes `/api` unresolvable, and a manifest naming a module dnt
    // never emitted makes it resolvable and empty.
    expect({ module: emittedModule, types: emittedTypes !== "" }).toEqual({
      module: "./esm/api.js",
      types: true,
    });
    const modulePath = path.join(gitOut, emittedModule);
    const typesPath = path.join(gitOut, emittedTypes);
    expect([yield* exists(modulePath), yield* exists(typesPath)]).toEqual([true, true]);

    const emittedApi: unknown = yield* until(import(pathToFileURL(modulePath).href));
    // The positive control: an import that failed, or a namespace with nothing
    // in it, would satisfy every comparison below by having nothing to differ.
    expect(Object.keys(Object(emittedApi)).length > 0).toBe(true);
    expect(Object.keys(Object(emittedApi)).sort()).toEqual(Object.keys(sourceGitApi).sort());

    const declarations = yield* readTextFile(typesPath);
    for (const published of ["RepositoryApi", "GitApi", "GitQueryApi", "RepositoryContextApi"]) {
      expect([published, declarations.includes(published)]).toEqual([published, true]);
    }
    // Absent from the artifact, not merely from source: an alias left in one
    // entrypoint would publish the old vocabulary to every npm consumer.
    for (const removed of ["RepositoryCompositionApi", "GitCompositionApi"]) {
      expect([removed, declarations.includes(removed)]).toEqual([removed, false]);
    }

    // The four identities that travel as exported constants, read from the
    // emitted module rather than from source.
    expect([
      Reflect.get(Object(emittedApi), "GIT_HOST_API"),
      Reflect.get(Object(emittedApi), "ISSUE_API"),
      Reflect.get(Object(emittedApi), "ISSUE_TRACKER_CONTEXT"),
      Reflect.get(Object(emittedApi), "PULL_REQUEST_API"),
    ]).toEqual([
      "executablemd.git.host",
      "executablemd.git.issue",
      "executablemd.git.issue-tracker.current",
      "executablemd.git.pull-request",
    ]);

    for (const [name, identity, operation] of GIT_APIS) {
      const source: unknown = Reflect.get(sourceGitApi, name);
      const emitted: unknown = Reflect.get(Object(emittedApi), name);
      // Two physical copies, or the composition below proves nothing about
      // loaded copies at all.
      expect([name, emitted === source]).toEqual([name, false]);
      expect([name, operationNames(emitted)]).toEqual([name, operationNames(source)]);

      // The exact identity: a third copy minted here under the string #835
      // fixed answers for both of the other two.
      yield* scoped(function* () {
        yield* answering(witness(identity, operation), operation, `witness:${identity}`);
        expect([name, yield* asked(source, operation)]).toEqual([name, `witness:${identity}`]);
        expect([name, yield* asked(emitted, operation)]).toEqual([name, `witness:${identity}`]);
      });

      // And both directions, which is what a consumer actually does: install
      // through the copy it imported, and be reached by the one the run holds.
      yield* scoped(function* () {
        yield* answering(source, operation, "answered by source");
        expect([name, yield* asked(emitted, operation)]).toEqual([name, "answered by source"]);
      });
      yield* scoped(function* () {
        yield* answering(emitted, operation, "answered by npm");
        expect([name, yield* asked(source, operation)]).toEqual([name, "answered by npm"]);
      });
    }

    // The negative control. `Git` was `GitComposition` under another name, and
    // a provider still installed under it intercepts nothing: the emitted copy
    // reaches its own base refusal instead. The loop above is what shows a
    // witness can intercept at all, so this is absence rather than silence.
    yield* scoped(function* () {
      yield* answering(witness(FORMER_GIT_IDENTITY, "push"), "push", "answered by the old name");
      const reached = yield* raisedName(Reflect.get(Object(emittedApi), "Git"), "push");
      expect(reached).toBe("GitCompositionProviderError");
    });
  });

  /**
   * The Agent package as npm consumers receive it, and Core without it.
   *
   * The dependency points one way: Core's emitted manifest names no Agent
   * dependency, so a Core-only installation carries no Agent code. The Agent
   * artifact publishes both of its entrypoints, which a Node consumer outside
   * the checkout reaches by package name through the emitted export map — the
   * route a Plugin or a host takes, and the one a Deno run cannot exercise
   * because the workspace answers for it.
   */
  it("publishes the Agent package's /api and /host and keeps Agent out of Core", function* () {
    const { root } = builtPackage();

    const core: Manifest & Record<string, unknown> = JSON.parse(
      yield* readTextFile(path.join(root, "packages/core/npm/package.json")),
    );
    const coreDependencies = [
      "dependencies",
      "peerDependencies",
      "optionalDependencies",
      "devDependencies",
    ].flatMap((field) => Object.keys(Object(core[field] ?? {})));
    // The positive control: a manifest that lost its dependencies would have
    // no Agent entry by having no entries.
    expect(coreDependencies).toContain("@executablemd/runtime");
    expect(coreDependencies.filter((name) => name.startsWith("@executablemd/agent"))).toEqual([]);

    const agent: Manifest & { name?: string; exports?: Record<string, unknown> } = JSON.parse(
      yield* readTextFile(path.join(root, "packages/agent/npm/package.json")),
    );
    expect(agent.name).toBe("@executablemd/agent");
    expect(Object.keys(agent.exports ?? {}).toSorted()).toEqual(["./api", "./host"]);

    const consumer = yield* useTempDirectory("xmd-npm-agent-consumer-");
    yield* until(
      symlink(
        path.join(root, PKG_DIR, "npm/node_modules"),
        path.join(consumer, "node_modules"),
        "dir",
      ),
    );
    const probe = path.join(consumer, "agent-entries.mjs");
    yield* writeTextFile(
      probe,
      [
        'const api = await import("@executablemd/agent/api");',
        'const host = await import("@executablemd/agent/host");',
        "console.log(JSON.stringify({ api: Object.keys(api).toSorted(), host: Object.keys(host).toSorted() }));",
      ].join("\n"),
    );
    const loaded = yield* exec("node", { arguments: [probe], cwd: consumer }).join();
    expect({ code: loaded.code, stderr: loaded.stderr }).toMatchObject({ code: 0 });
    const emitted: { api: string[]; host: string[] } = JSON.parse(loaded.stdout);
    expect(emitted.api).toContain("Agent");
    expect(emitted.host).toContain("installAgentComponents");
    expect(emitted).toEqual({
      api: Object.keys(sourceAgentApi).toSorted(),
      host: Object.keys(sourceAgentHost).toSorted(),
    });
  });

  /**
   * A program piped into the emitted bin, through a pipe that really closes.
   *
   * `xmd run -` reads standard input to end of file, and end of file is what a
   * distribution can get wrong while every other test stays green: the shared
   * CLI asks the host for the read, and each runtime entrypoint answers with
   * its own stdin. This is the emitted npm entrypoint's answer, exercised the
   * way a caller composes it rather than through argv.
   */
  /**
   * The terminal engine is a prepared local runtime (#1216), so dnt emits it
   * as part of the CLI's own graph rather than naming an external dependency.
   * The supplied declarations replace dnt's inferred ones, and the notice that
   * no module imports is copied beside the modules it covers.
   */
  it("carries the prepared terminal runtime, its declarations and its notice", function* () {
    const { root } = builtPackage();
    const npm = path.join(root, PKG_DIR, "npm");
    const prepared = path.join(root, PKG_DIR, "generated/tty");
    const emitted = yield* readEmittedManifest(root);
    expect(Object.keys(emitted.dependencies ?? {}).filter((name) => name.includes("tty"))).toEqual(
      [],
    );
    // What only the producer reads: the recipe, the patch, and Bun's encoder and host.
    const packed = yield* until(readTree(npm, { recursive: true }));
    expect(packed).toContain(path.join("esm", "generated", "tty", "wasm.js"));
    const producer = ["clay-text-cache.patch", "Cargo.toml", "Cargo.lock", "lib.rs", "host.mjs"];
    expect(
      packed.filter(
        (name) =>
          name.includes(path.join("vendor", "tty")) || producer.includes(path.basename(name)),
      ),
    ).toEqual([]);
    expect(packed.filter((name) => name.includes("ghostty-vt-NOTICE"))).toEqual([
      path.join("esm", "ghostty-vt-NOTICE.txt"),
    ]);
    expect(yield* readTextFile(path.join(npm, "esm/ghostty-vt-NOTICE.txt"))).toBe(
      yield* readTextFile(path.join(root, PKG_DIR, "ghostty-vt-NOTICE.txt")),
    );
    expect(packed.filter((name) => name.includes(path.join("vendor", "ghostty-vt")))).toEqual([]);
    const names = (yield* readdir(prepared)).sort();
    expect(names.length).toBe(21);
    for (const name of names) {
      const source = yield* readTextFile(path.join(prepared, name));
      if (name.endsWith(".d.ts")) {
        expect(yield* readTextFile(path.join(npm, "types/generated/tty", name))).toBe(source);
      } else if (name === "NOTICE.txt") {
        expect(yield* readTextFile(path.join(npm, "esm/generated/tty", name))).toBe(source);
      } else {
        expect([name, yield* exists(path.join(npm, "esm/generated/tty", name))]).toEqual([
          name,
          true,
        ]);
      }
    }

    const consumer = path.join(root, "tty-consumer");
    yield* ensureDir(consumer);
    // Two texts the published engine measured as one width, and one key.
    yield* writeTextFile(
      path.join(consumer, "smoke.mjs"),
      [
        'import { close, createInput, createTerm, fit, open, text } from "../packages/cli/npm/esm/generated/tty/mod.js";',
        `const short = ${JSON.stringify(SHORT)};`,
        `const long = ${JSON.stringify(LONG)};`,
        "const term = await createTerm({ width: 186, height: 40 });",
        "const natural = { layout: { width: fit(), height: fit() } };",
        'const result = term.render([open("root", { layout: { width: fit(), height: fit(), direction: "ttb" } }), open("short", natural), text(short), close(), open("long", natural), text(long), close(), close()]);',
        "const input = await createInput();",
        'const events = input.scan(new TextEncoder().encode("a")).events;',
        'console.log(JSON.stringify({ errors: result.errors.length, short: result.info.get("short")?.bounds.width, long: result.info.get("long")?.bounds.width, key: events[0]?.type }));',
        "",
      ].join("\n"),
    );
    const smoke = yield* exec("node", { arguments: ["smoke.mjs"], cwd: consumer }).join();
    expect({ code: smoke.code, stderr: smoke.stderr }).toEqual({ code: 0, stderr: "" });
    expect(JSON.parse(smoke.stdout)).toEqual(TERMINAL_MEASUREMENT);

    // A consumer of the supplied declarations typechecks against them, and so
    // do the CLI's own emitted declarations that import them. These two stay
    // inside the CLI: the shared node_modules resolves a sibling package to its
    // workspace source, not to the artifact this build produced.
    yield* writeTextFile(
      path.join(consumer, "types.mts"),
      [
        'import type * as tty from "../packages/cli/npm/types/generated/tty/mod.js";',
        'import type { Input, InputEvent, Op, Term } from "../packages/cli/npm/types/generated/tty/mod.js";',
        "declare const runtime: typeof tty;",
        "export async function measured(): Promise<readonly number[]> {",
        "  const term: Term = await runtime.createTerm({ width: 186, height: 40 });",
        '  const ops: Op[] = [runtime.open("a", { layout: { width: runtime.fit(), height: runtime.fit() } }), runtime.text("a"), runtime.close()];',
        "  const input: Input = await runtime.createInput();",
        "  const events: InputEvent[] = input.scan(new Uint8Array([97])).events;",
        '  return [term.render(ops).info.get("a")?.bounds.width ?? 0, events.length];',
        "}",
        "",
      ].join("\n"),
    );
    const typecheck = yield* exec("node", {
      arguments: [
        path.join(root, "node_modules/typescript/bin/tsc"),
        "--noEmit",
        "--strict",
        "--listFiles",
        "--module",
        "NodeNext",
        "--target",
        "ES2022",
        "--types",
        "node",
        "--typeRoots",
        path.join(root, "node_modules/@types"),
        "types.mts",
        path.join(npm, "types/src/repl/screen.d.ts"),
        path.join(npm, "types/src/repl/input.d.ts"),
      ],
      cwd: consumer,
    }).join();
    const listed = typecheck.stdout.split("\n").filter((line) => line.endsWith(".d.ts"));
    expect({
      code: typecheck.code,
      errors: typecheck.stdout.split("\n").filter((line) => line.includes("error TS")),
    }).toEqual({ code: 0, errors: [] });
    // The declarations that state Term, Op, Input and InputEvent.
    for (const name of ["mod.d.ts", "term.d.ts", "ops.d.ts", "input.d.ts"]) {
      expect([name, listed.some((line) => line.endsWith(`/types/generated/tty/${name}`))]).toEqual([
        name,
        true,
      ]);
    }
  });

  it("runs a complete program piped into the emitted bin", function* () {
    const { root } = builtPackage();

    // Run from a directory that is not the package, so nothing the program
    // renders could have come from a file beside the bin.
    const elsewhere = yield* useTempDirectory("xmd-npm-stdin-");
    const line = `${shellQuote("bun")} ${shellQuote(path.join(root, PKG_DIR, EMITTED_BIN))} run - --raw`;

    const run = yield* runShell(line, {
      cwd: elsewhere,
      inheritEnv: true,
      stdin: "# Piped\n\nNPM_STDIN_MARKER\n",
    }).join();
    if (run.code !== 0) {
      throw new Error(`the emitted npm bin exited ${run.code}\n${run.stderr}`);
    }
    expect(run.stdout).toContain("NPM_STDIN_MARKER");
    expect(run.stdout).not.toContain("ERROR");

    // The origin travels with the text: a positioned diagnostic from this
    // entrypoint names `<stdin>` rather than a path nothing could read back.
    const positioned = yield* runShell(line, {
      cwd: elsewhere,
      inheritEnv: true,
      stdin: "PREFIX\n\n<Else>stray</Else>\n",
    }).join();
    expect(positioned.code).toBe(1);
    expect(positioned.stderr).toContain("(<stdin>:3:1)");
  });

  it("relaunches through the emitted entry, which also answers as Git's credential helper", function* () {
    const { root } = builtPackage();
    const elsewhere = yield* useTempDirectory("xmd-npm-relaunch-");
    const entry = yield* until(realpath(path.join(root, PKG_DIR, EMITTED_BIN)));
    const emitted = `${shellQuote("bun")} ${shellQuote(entry)}`;

    const reported = yield* runShell(`${emitted} run - --raw`, {
      cwd: elsewhere,
      inheritEnv: true,
      stdin: [
        "```js eval",
        'import { command } from "@executablemd/runtime";',
        "const entry = (yield* command()).at(-1);",
        "```",
        "",
        "ENTRY:{entry}",
        "",
      ].join("\n"),
    }).join();
    expect({ code: reported.code, stdout: reported.stdout.trim() }).toEqual({
      code: 0,
      stdout: `ENTRY:${entry}`,
    });

    // The package ships no separate helper module, so the entry has to answer.
    const answered = yield* runShell(`${emitted} ${HELPER_MODE} get`, {
      cwd: elsewhere,
      inheritEnv: true,
      env: {
        [HELPER_VARIABLES.usernameVariable]: "synthetic-user",
        [HELPER_VARIABLES.passwordVariable]: "synthetic-word",
        [HELPER_VARIABLES.protocol]: "https",
        [HELPER_VARIABLES.host]: "git.example.test",
        [HELPER_VARIABLES.path]: "owner/repository.git",
      },
      stdin: "protocol=https\nhost=git.example.test\npath=owner/repository.git\n\n",
    }).join();
    expect({ code: answered.code, stdout: answered.stdout }).toEqual({
      code: 0,
      stdout: "username=synthetic-user\npassword=synthetic-word\n",
    });
  });

  /**
   * The packaged `<Plan>` Component, as the published package reports it.
   *
   * `<Plan>` is packaged Markdown rather than a module, so what a build ships
   * under that name is exactly the kind of thing a module-graph emitter can
   * lose. Asking the built bin what it would let a document write is what makes
   * "the same Component in every distribution" a verified guarantee: the origin names
   * the asset, the digest names the bytes, and a build that shipped different
   * ones — or none — answers differently here rather than at a person's first
   * `xmd plan`.
   *
   * Run from a directory that is not the package, because the lookup must be
   * beside the module and never beside the caller.
   */
  /**
   * N6. The bin above ran against the closure this build produced, and the same
   * closure has to be publishable afterwards — not a verification artifact that
   * works locally and names directories npm would reject.
   */
  it("leaves every manifest in the closure publishable", function* () {
    const { root, version } = builtPackage();

    const source = yield* readManifest(root, PKG_DIR, "package.json");
    const internal = Object.keys(source.dependencies ?? {}).filter((name) =>
      name.startsWith("@executablemd/"),
    );
    // Non-vacuous: the CLI is the deepest closure in the workspace.
    expect(internal.length).toBeGreaterThan(1);

    const emitted = yield* readEmittedManifest(root);
    for (const name of internal) {
      expect({ name, range: emitted.dependencies?.[name] }).toEqual({
        name,
        range: `^${version}`,
      });
    }

    // Every sibling the closure built, not only the root that was requested.
    for (const name of internal) {
      const dir = path.join("packages", name.slice("@executablemd/".length));
      const sibling = yield* readManifest(root, dir, "npm", "package.json");
      for (const [dependency, range] of Object.entries(sibling.dependencies ?? {})) {
        expect({ sibling: name, dependency, local: range.startsWith("file:") }).toEqual({
          sibling: name,
          dependency,
          local: false,
        });
      }
    }
  });

  it("reports the same <Plan> Component identity the source tree ships", function* () {
    const { root } = builtPackage();

    const source = yield* readTextFile(path.join(root, PKG_DIR, "src/documents/Plan.md"));
    const digest = createHash("sha256").update(source, "utf8").digest("hex");

    const elsewhere = yield* useTempDirectory("xmd-npm-plan-");
    const run = yield* runEmittedBinIn(root, elsewhere, [
      "syntax",
      "--json",
      "--include",
      elsewhere,
    ]);
    if (run.code !== 0) {
      throw new Error(`the emitted npm bin exited ${run.code}\n${run.stderr}`);
    }

    const catalog = JSON.parse(run.stdout);
    const entries = catalog.categories.flatMap(
      (category: { entries: unknown[] }) => category.entries,
    );
    const plan = entries.find((entry: { name?: string }) => entry?.name === "Plan");
    expect(plan).toBeDefined();
    expect(plan.sourceKind).toBe("declared-markdown");
    expect(plan.origin).toEqual({
      kind: "declared-markdown",
      origin: "@executablemd/cli/Plan.md",
      digest,
    });
    expect(plan.forms).toEqual(["paired"]);
    // And no private capability is syntax a document may write, in any build.
    for (const name of [
      "PlanInputs",
      "PlanWriter",
      "PlanProgress",
      "CheckDraft",
      "AdmitPlan",
      "ClassifyPlanResponse",
      "PlanInformation",
    ]) {
      expect(entries.map((entry: { name?: string }) => entry?.name)).not.toContain(name);
    }

    // `<Syntax />` is public in every build, and this one describes it exactly
    // once, from the canonical origin, with the approved description. A package
    // that lost the protected tier would either omit it or list it twice.
    const syntax = entries.filter((entry: { name?: string }) => entry?.name === "Syntax");
    expect(syntax).toHaveLength(1);
    expect(syntax[0].origin).toEqual({ kind: "protected", origin: "@executablemd/core" });
    expect(syntax[0].sourceKind).toBe("protected");
    expect(syntax[0].forms).toEqual(["self-closing"]);
    expect(syntax[0].returnMode).toBe("text");
    expect(syntax[0].description).toBe(
      "Inspect available components and control-flow constructs. `<Syntax />` lists the " +
        'symbols available here; `<Syntax names={["Elicit"]} />` renders selected documentation.',
    );

    // FE28. `<Evaluate>` is the tier's second member and is public in every
    // build for the same reason: a package that shipped the protected tier
    // without it would leave a document able to write the name and no
    // implementation able to answer it. This boundary is asserted explicitly
    // because `--changed` cannot discover it: nothing in the emitted package
    // shares a path with the core sources this name is defined in.
    const evaluate = entries.filter((entry: { name?: string }) => entry?.name === "Evaluate");
    expect(evaluate).toHaveLength(1);
    expect(evaluate[0].origin).toEqual({ kind: "protected", origin: "@executablemd/core" });
    expect(evaluate[0].sourceKind).toBe("protected");
    // Both spellings, because the two input forms are two ways of stating one
    // argument.
    expect(evaluate[0].forms).toEqual(["self-closing", "paired"]);
    expect(evaluate[0].description).toBe(
      'Evaluate program text. `<Evaluate text={program} allow={["read"]} />` runs it.',
    );

    // The documentation assets travel with the package, and the emitted binary
    // resolves them from its own tree rather than from a checkout. `Prompt`
    // is documented by the Agent package's own `components.md` rather than
    // core's, so this exercises a second copied asset path: a build that copied
    // only core's would still answer for core's own components and fail here.
    const documented = yield* runEmittedBinIn(root, elsewhere, ["syntax", "Prompt"]);
    expect(documented.code).toBe(0);
    expect(documented.stdout).toContain("### `<Prompt>`");
    expect(documented.stdout).toContain("Sends a prompt and renders the reply");
    expect(documented.stdout).toContain("**Available in this evaluation:** yes");

    // And it is the same answer the source tree gives, whole.
    const fromSource = yield* exec(Deno.execPath(), {
      arguments: [
        "run",
        "-A",
        "--node-modules-dir=manual",
        "--cached-only",
        "--frozen",
        path.join(root, "packages/cli/src/deno.ts"),
        "syntax",
        "Prompt",
      ],
      cwd: elsewhere,
      env: Deno.env.toObject(),
    }).join();
    expect(documented.stdout).toBe(fromSource.stdout);

    // The command's public grammar travels with those bytes. `--run` is gone,
    // and this directory has no agent to reach and no `DEFAULT_AGENT_NAME` that
    // resolves here — so a build that still accepted the switch would fail on
    // the agent instead of answering with the migration, which is what makes
    // this a check on preflight rather than on the exit status.
    const removed = yield* runEmittedBinIn(root, elsewhere, [
      "plan",
      "prepare the release program",
      "--run",
    ]);
    expect(removed.code).toBe(1);
    expect(removed.stdout).toBe("");
    expect(removed.stderr).toContain(
      "xmd plan --run was removed because xmd plan only produces approved source.",
    );
    expect(removed.stderr).toContain('xmd plan "..." | xmd run -');
    expect(removed.stderr).toContain('xmd plan "..." --output release.md && xmd run release.md');
    expect(removed.stderr).not.toContain("unavailable");
    // The same for the upgrade command's program. The npm build discovers the
    // directory rather than listing files, so this is the check that the
    // discovery really covered the second document too.
    expect(
      yield* readTextFile(path.join(root, PKG_DIR, "npm/esm/src/documents/upgrade-command.md")),
    ).toBe(yield* readTextFile(path.join(root, PKG_DIR, "src/documents/upgrade-command.md")));

    // `semver` is imported by the upgrade document's eval block, which nothing
    // in the emitted module graph references. A transitive copy that happens to
    // be installed alongside is not a dependency this package may resolve
    // through: it is declared, so npm installs it.
    expect((yield* readEmittedManifest(root)).dependencies?.semver).toBeDefined();

    // And on this host the command refuses before any of that matters. The
    // provenance refusal runs ahead of the block that imports semver, ahead of
    // any release lookup, and ahead of touching a file — which is what makes
    // the npm package safe to publish without the eval block ever resolving.
    const refused = yield* runEmittedBinIn(root, elsewhere, ["upgrade", "--status"]);
    expect(refused.code).toBe(1);
    // The document is the output, so even a refused host renders its heading.
    // What matters is that the npm package answered at all: the transcript
    // arrived through the same streaming path a compiled binary uses.
    expect(refused.stdout.trim()).toBe("# Upgrade XMD");
    expect(refused.stderr).toContain(
      "npm manages this xmd installation. Run npm install -g @executablemd/cli@latest, or " +
        "replace latest with an exact package version. No release was read, and the binary was " +
        "not changed.",
    );
  });
});
