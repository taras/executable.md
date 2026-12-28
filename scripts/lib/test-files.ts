import { each } from "effection";
import type { Operation } from "effection";
import { exists, lstat, readTextFile, toPath, walk } from "@effectionx/fs";
import { DOCUMENT_SUITES } from "./markdown-suites.ts";
import { listWorkspacePaths } from "./workspace.ts";
import { exclusions } from "../runtime-test-exclusions.ts";
import type { Runtime } from "../runtime-test-exclusions.ts";

const EXTRA_MEMBERS = ["scripts"];

/**
 * Adversarial suites are the regular immediate `*.test.md` files here.
 * Nested helpers and failure fixtures stay outside the corpus.
 */
export const MARKDOWN_SUITES = "examples/adversarial-implementation/tests/";

/** The directory target of the REPL Bench journeys, which no runtime corpus includes. */
export const BENCH_JOURNEYS = "examples/repl-bench/journeys/";

/** Workflow test paths omitted from automatic runtime selection during the freeze. */
export const MANUAL_ONLY_TEST_PREFIX = "packages/workflow/tests/";

/** The portable Workflow test retained in automatic runtime selection. */
export const MANUAL_ONLY_TEST_ARTIFACT = `${MANUAL_ONLY_TEST_PREFIX}xmd-artifact.test.ts`;

interface RootManifest {
  workspace: string[];
}

function parseWorkspace(source: string): RootManifest {
  return JSON.parse(source);
}

/** The workspace patterns whose members' `tests/` discovery walks, and `scripts`. */
export function* listMemberPatterns(root: URL): Operation<string[]> {
  const { workspace } = parseWorkspace(yield* readTextFile(new URL("deno.json", root)));
  return [...workspace, ...EXTRA_MEMBERS];
}

/** The member `path` is beneath, whether or not that member still exists. */
export function memberOf(path: string, patterns: string[]): string | undefined {
  for (const pattern of patterns) {
    const depth = pattern.split("/").length;
    const segments = path.split("/");
    const member = segments.slice(0, depth).join("/");
    const matches = pattern.endsWith("/*")
      ? member.startsWith(pattern.slice(0, -1))
      : member === pattern;
    if (matches && segments.length > depth) {
      return member;
    }
  }
  return undefined;
}

/** Whether `file` is a Markdown suite rather than a TypeScript test file. */
export function isMarkdownSuite(file: string): boolean {
  return file.endsWith(".test.md");
}

/** Workflow tests that require an explicit selection instead of a runtime corpus. */
export function isManualOnlyTestFile(file: string): boolean {
  return file.startsWith(MANUAL_ONLY_TEST_PREFIX) && file !== MANUAL_ONLY_TEST_ARTIFACT;
}

/**
 * Every test file in the repository, as sorted repository-relative POSIX paths.
 *
 * TypeScript discovery covers `tests/` beneath each workspace member and
 * `scripts/tests/`, and nothing else. Walking those concrete directories rather
 * than the repository root is what keeps nested worktrees, `site`, and the
 * deliberately malformed `scripts/tests/fixtures` out without naming any of
 * them. Markdown discovery adds the regular immediate `*.test.md` children of
 * `MARKDOWN_SUITES` and the individually registered regular files.
 */
export function* listTestFiles(root: URL): Operation<string[]> {
  const members = yield* listWorkspacePaths(yield* listMemberPatterns(root), root);

  const files: string[] = [];
  for (const member of members) {
    const tests = new URL(`${member}/tests/`, root);
    if (!(yield* exists(tests))) {
      continue;
    }
    for (const entry of yield* each(
      walk(tests, { includeDirs: false, match: [/\.test\.ts$/], skip: [/node_modules/] }),
    )) {
      files.push(`${member}/tests/${within(toPath(tests), entry.path)}`);
      yield* each.next();
    }
  }
  for (const file of DOCUMENT_SUITES.keys()) {
    const path = new URL(file, root);
    if ((yield* exists(path)) && (yield* lstat(path)).isFile()) {
      files.push(file);
    }
  }
  return [...files, ...(yield* listMarkdownSuites(root))].sort();
}

function* listMarkdownSuites(root: URL): Operation<string[]> {
  const directory = new URL(MARKDOWN_SUITES, root);
  if (!(yield* exists(directory))) {
    return [];
  }
  const suites: string[] = [];
  for (const entry of yield* each(walk(directory, { maxDepth: 0, includeDirs: false }))) {
    if (entry.isFile && !entry.isSymlink && isMarkdownSuite(entry.name)) {
      suites.push(`${MARKDOWN_SUITES}${entry.name}`);
    }
    yield* each.next();
  }
  return suites;
}

/**
 * The test files `runtime` runs: everything discovery finds, minus that
 * runtime's recorded exclusions, still sorted.
 *
 * This is the one derivation all three runtimes share. Reading discovery and
 * the manifest separately at each call site is how a runtime comes to run a
 * corpus nobody weighed or partitioned.
 */
export function* applicableTestFiles(runtime: Runtime, root: URL): Operation<string[]> {
  const skip = new Set(exclusions[runtime].map((entry) => entry.path));
  return (yield* listTestFiles(root)).filter(
    (file) => !skip.has(file) && !isManualOnlyTestFile(file),
  );
}

function posix(path: string): string {
  return path.replaceAll("\\", "/");
}

/**
 * `path` relative to `directory`, as POSIX.
 *
 * Compares filesystem paths rather than a URL pathname: on Windows those
 * disagree — `/C:/repo/tests/` against `C:\repo\tests\file.ts` — and a naive
 * match yields an absolute path while reporting it as repository-relative.
 * Anything outside `directory` is a discovery bug, so it throws rather than
 * silently returning an absolute path.
 */
function within(directory: string, path: string): string {
  const base = posix(directory).replace(/\/*$/, "/");
  const target = posix(path);
  if (!target.startsWith(base)) {
    throw new Error(`walked ${target}, which is outside ${base}`);
  }
  return target.slice(base.length);
}

/** Exported for the boundary tests; `listTestFiles` is the supported entry. */
export const relativeWithin = within;
