/**
 * Tier PB, PB1 — no public Core entry's resolved module graph reaches the Agent
 * package.
 *
 * Two graphs answer together. Bun's bundler resolves what an entry loads,
 * through npm packages as well as workspace ones, but erases type-only imports
 * and drops unused ones. The source graph follows every import the repository's
 * modules write, types included, through TypeScript's resolver. Either one
 * fails the row when it cannot resolve an import, rather than hiding an edge.
 *
 * Bun-only because the bundler is Bun's; the rest of Tier PB is runtime-neutral
 * and lives in package-boundary.test.ts.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { COMPUTED, moduleSpecifiers } from "@executablemd/test-support/host-boundary";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { readTextFile, writeTextFile } from "@effectionx/fs";
import { scoped, until } from "effection";
import type { Operation } from "effection";
import { exec, useQuietProcessOutput } from "@executablemd/runtime";
import { realpath } from "node:fs/promises";
import { isBuiltin } from "node:module";
import * as path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { z } from "zod";

const REPOSITORY = fileURLToPath(new URL("../../../", import.meta.url));
const AGENT_PACKAGE = slashed(path.join(REPOSITORY, "packages/agent/"));
const OLD_AGENT_SOURCE = slashed(path.join(REPOSITORY, "packages/core/src/agent/"));

/**
 * The Agent package as a registry resolves it: a bare or `npm:`/`jsr:` name, an
 * installed copy, and a jsr.io module URL. A Core entry that imported a
 * published Agent instead of the workspace copy reaches no workspace path, so
 * the workspace prefixes alone would pass it.
 */
const REGISTRY_AGENT = /^(?:(?:npm|jsr):\/?)?@executablemd\/agent(?:$|[@/])/;
const INSTALLED_AGENT = /\/node_modules\/(?:@executablemd\/agent|@jsr\/executablemd__agent)\//;
const JSR_AGENT_MODULE = "https://jsr.io/@executablemd/agent/";

const Manifest = z.object({ exports: z.record(z.string(), z.string()) });

const Metafile = z.object({
  inputs: z.record(
    z.string(),
    z.object({
      imports: z.array(z.object({ path: z.string(), original: z.string().optional() })),
    }),
  ),
});

const RESOLUTION: ts.CompilerOptions = {
  module: ts.ModuleKind.Preserve,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  customConditions: ["bun"],
  allowImportingTsExtensions: true,
  noEmit: true,
};

interface Graph {
  /** Absolute paths of the modules the graph contains. */
  modules: string[];
  /** Those paths, and every specifier written to reach one. */
  names: string[];
}

function slashed(name: string): string {
  return name.replaceAll("\\", "/");
}

function located(name: string): string {
  return isBuiltin(name) || /^[a-z]{2,}:/.test(name)
    ? name
    : slashed(path.resolve(REPOSITORY, name));
}

/** What Bun's bundler loads for one entry. */
function* bundledGraph(entry: string): Operation<Graph> {
  const directory = yield* useTempDirectory("xmd-core-graph-");
  const metafile = path.join(directory, "graph.json");
  const result = yield* scoped(function* () {
    yield* useQuietProcessOutput();
    return yield* exec({
      command: [
        process.execPath,
        "--no-install",
        "--no-env-file",
        "build",
        "--target=bun",
        "--outdir",
        path.join(directory, "out"),
        `--metafile=${metafile}`,
        entry,
      ],
      cwd: REPOSITORY,
    });
  });
  if (result.exitCode !== 0) {
    throw new Error(`bun build failed for ${entry}:\n${result.stderr}`);
  }
  const { inputs } = Metafile.parse(JSON.parse(yield* readTextFile(metafile)));
  const modules = Object.keys(inputs).map(located);
  if (!modules.includes(located(entry))) {
    throw new Error(`bun build reported no module for ${entry}`);
  }
  const requested = Object.values(inputs).flatMap(({ imports }) =>
    imports.flatMap((one) =>
      one.original === undefined ? [located(one.path)] : [located(one.path), one.original],
    ),
  );
  return { modules, names: [...modules, ...requested] };
}

/** What one entry and the repository modules beneath it import, types included. */
function* sourceGraph(entry: string): Operation<Graph> {
  const modules = new Set([located(entry)]);
  const names: string[] = [];
  // A Set visits members added while it is iterated, so this walks the closure.
  for (const module of modules) {
    if (module.includes("/node_modules/") || !/\.[cm]?tsx?$/.test(module)) {
      continue;
    }
    const source = ts.createSourceFile(module, yield* readTextFile(module), ts.ScriptTarget.Latest);
    for (const specifier of moduleSpecifiers(source)) {
      if (specifier === COMPUTED || isBuiltin(specifier) || specifier.startsWith("bun:")) {
        continue;
      }
      names.push(specifier);
      const { resolvedModule } = ts.resolveModuleName(specifier, module, RESOLUTION, ts.sys);
      if (resolvedModule === undefined) {
        throw new Error(`${module} imports ${specifier}, which does not resolve`);
      }
      modules.add(slashed(resolvedModule.resolvedFileName));
    }
  }
  return { modules: [...modules], names: [...modules, ...names] };
}

function namesAgent(name: string): boolean {
  return (
    name.startsWith(AGENT_PACKAGE) ||
    name.startsWith(OLD_AGENT_SOURCE) ||
    name.startsWith(JSR_AGENT_MODULE) ||
    INSTALLED_AGENT.test(name) ||
    REGISTRY_AGENT.test(name)
  );
}

function* refusal(graph: Operation<Graph>): Operation<string> {
  try {
    yield* graph;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "the graph was accepted";
}

describe("Tier PB — Core resolves no Agent package", () => {
  it("PB1: no public Core entry's module graph reaches the Agent package", function* () {
    // The registry spellings no workspace graph contains, so the predicate the
    // graph rows rely on is checked against them directly.
    for (const spelling of [
      "@executablemd/agent",
      "@executablemd/agent/api",
      "npm:@executablemd/agent@0.14.1/host",
      "npm:/@executablemd/agent@0.14.1/esm/api.js",
      "@executablemd/agent@0.14.1",
      "jsr:@executablemd/agent@^0.14.1/api",
      "jsr:/@executablemd/agent@0.14.1/host",
      "https://jsr.io/@executablemd/agent/0.14.1/api.ts",
      "/repo/node_modules/@executablemd/agent/esm/api.js",
      "/repo/node_modules/@jsr/executablemd__agent/api.js",
    ]) {
      expect([spelling, namesAgent(spelling)]).toEqual([spelling, true]);
    }
    for (const unrelated of [
      "@executablemd/agentic",
      "npm:/@executablemd/core@0.14.1/esm/mod.js",
      "https://jsr.io/@executablemd/core/0.14.1/mod.ts",
      "/repo/node_modules/@executablemd/core/esm/mod.js",
    ]) {
      expect([unrelated, namesAgent(unrelated)]).toEqual([unrelated, false]);
    }

    const core = Manifest.parse(
      JSON.parse(yield* readTextFile(path.join(REPOSITORY, "packages/core/package.json"))),
    );
    const entries = Object.values(core.exports);
    expect(entries).toContain("./mod.ts");
    for (const exported of entries) {
      const entry = path.posix.join("packages/core", exported);
      const bundled = yield* bundledGraph(entry);
      expect([entry, bundled.names.filter(namesAgent)]).toEqual([entry, []]);
      const source = yield* sourceGraph(entry);
      expect([entry, source.names.filter(namesAgent)]).toEqual([entry, []]);
    }

    // The positive control: the same probes see the Agent package, and Core
    // beneath it, where they are actually in the graph.
    for (const graphOf of [bundledGraph, sourceGraph]) {
      const agent = yield* graphOf("packages/agent/host.ts");
      expect(agent.names.filter(namesAgent)).toContain(`${AGENT_PACKAGE}src/components.ts`);
      expect(agent.modules).toContain(located("packages/core/mod.ts"));
      expect(agent.modules.some((one) => one.startsWith(OLD_AGENT_SOURCE))).toBe(false);
    }
  });

  it("PB1: the source graph follows a type-only import the bundler erases", function* () {
    // Bun names modules by real path, and a macOS temporary directory is a link.
    const directory = yield* until(realpath(yield* useTempDirectory("xmd-core-graph-types-")));
    const entry = path.join(directory, "entry.ts");
    yield* writeTextFile(entry, 'export type { Reached } from "./types.ts";\nexport {};\n');
    yield* writeTextFile(
      path.join(directory, "types.ts"),
      `export type Reached = import(${JSON.stringify(`${AGENT_PACKAGE}api.ts`)}).AgentSessionUse;\n`,
    );

    expect((yield* bundledGraph(entry)).names.filter(namesAgent)).toEqual([]);
    expect((yield* sourceGraph(entry)).names.filter(namesAgent)).toContain(
      `${AGENT_PACKAGE}src/session-use.ts`,
    );
  });

  it("PB1: an import that does not resolve fails the graph", function* () {
    const directory = yield* useTempDirectory("xmd-core-graph-missing-");
    const entry = path.join(directory, "entry.ts");
    yield* writeTextFile(entry, 'import "./missing.ts";\n');

    expect(yield* refusal(bundledGraph(entry))).toContain("bun build failed");
    expect(yield* refusal(sourceGraph(entry))).toContain("./missing.ts, which does not resolve");
  });
});
