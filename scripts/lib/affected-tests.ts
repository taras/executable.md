/**
 * Which test files a change reaches, for `bun run test:bun --changed` and
 * `--related`.
 *
 * Both selectors ask one reverse import graph. It starts at every discovered
 * test file and follows imports, re-exports, type imports and literal dynamic
 * imports, resolved by the locked TypeScript under the Bun conditions. What an
 * import cannot show is added where the repository already states it: a string
 * literal that names a repository file or directory, the directory a template
 * loads files from by name, the CLI entrypoint the test launcher runs, and the
 * files each Markdown suite runs with.
 *
 * A computed import, or a path assembled at run time, stays invisible. When
 * that could hide a consumer the selection widens and says so, rather than
 * passing with too few tests.
 */
import { scoped, until } from "effection";
import type { Operation } from "effection";
import { exists, lstat, readTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { realpath } from "node:fs/promises";
import { join, posix, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

import { COMPUTED, moduleSpecifiers } from "../../packages/test-support/host-boundary.ts";
import { parseNameStatus, parsePorcelain } from "./changed-paths.ts";
import { DOCUMENT_SUITES } from "./markdown-suites.ts";
import {
  isMarkdownSuite,
  listMemberPatterns,
  listTestFiles,
  MARKDOWN_SUITES,
  memberOf,
} from "./test-files.ts";
import { exclusions } from "../runtime-test-exclusions.ts";

/** What `--changed`, `--changed=REF` or `--related=PATH` asks for. */
export type Selector = { by: "changed"; since?: string } | { by: "related"; path: string };

export interface AffectedTests {
  /** Discovered test files, sorted, whichever runtimes run them. */
  files: string[];
  /** Why the selection is wider or narrower than the paths alone suggest. */
  notes: string[];
}

/** Manifests, locks and configuration at the root that every test resolves through. */
const ROOT_INPUTS = [
  ".npmrc",
  "bun.lock",
  "bunfig.toml",
  "deno.json",
  "deno.lock",
  "package.json",
  "pnpm-lock.yaml",
  "pnpm-workspace.yaml",
  "tsconfig.bun-base.json",
  "tsconfig.node.json",
];

/** The modules that decide which test files exist and how each one is launched. */
const RUNNER_INPUTS = [
  "scripts/runtime-test-exclusions.ts",
  "scripts/runtime-tests.ts",
  "scripts/lib/markdown-suites.ts",
  "scripts/lib/runtime-tests.ts",
  "scripts/lib/test-files.ts",
  "scripts/lib/workspace.ts",
];

const BUN_CLI = "packages/cli/src/bun.ts";
/** Starts the CLI by a path it assembles, for every suite that imports it. */
const LAUNCHER = "packages/test-support/launch.ts";
const DOCUMENTS = "packages/cli/tests/document-suites/";

/**
 * What a Markdown suite runs with. A name ending in `/` is a directory and
 * covers everything beneath it. A suite kept beside sources has only the
 * `files` that share its name.
 */
function suiteInputs(suite: string, files: Set<string>): string[] {
  if (suite.startsWith(DOCUMENTS)) {
    return [BUN_CLI, `${posix.dirname(suite)}/`, `${DOCUMENTS}xmd.json`, `${DOCUMENTS}fixtures/`];
  }
  if (DOCUMENT_SUITES.has(suite)) {
    const name = suite.slice(0, -"test.md".length);
    return [BUN_CLI, ...[...files].filter((file) => file.startsWith(name))];
  }
  return [
    BUN_CLI,
    "packages/cli/src/deno.ts",
    "packages/cli/tests/fixtures/workflow-test-permissions.mjs",
    "examples/adversarial-implementation/",
    ".agents/",
    "AGENTS.md",
  ];
}

const MODULE = /\.[cm]?[jt]sx?$/;
const RELATIVE = /^\.\.?\//;
const CONFIGURATION = /^[^/]+\.(json|ya?ml|toml)$/;

/** Every directory `path` is beneath, each with a trailing slash. */
function directoriesOf(path: string): string[] {
  const directories: string[] = [];
  for (let at = posix.dirname(path); at !== "."; at = posix.dirname(at)) {
    directories.push(`${at}/`);
  }
  return directories;
}

function* git(root: string, args: string[]): Operation<{ code: number; stdout: string }> {
  const decoder = new TextDecoder();
  let stdout = "";
  return yield* scoped(function* () {
    const child = yield* exec("git", { arguments: args, cwd: root });
    yield* child.around({
      *stdout([bytes]) {
        stdout += decoder.decode(bytes, { stream: true });
      },
      *stderr() {},
    });
    const status = yield* child.join();
    return { code: status.code ?? 1, stdout };
  });
}

function* gitOutput(root: string, args: string[]): Operation<string> {
  const { code, stdout } = yield* git(root, args);
  if (code !== 0) {
    throw new Error(`\`git ${args.join(" ")}\` exited ${code}`);
  }
  return stdout;
}

/**
 * Uncommitted paths, tracked and untracked, and with `since` also every path
 * the branch changed after it left that ref.
 */
function* changedPaths(root: string, since: string | undefined): Operation<string[]> {
  const local = parsePorcelain(
    yield* gitOutput(root, [
      "--no-optional-locks",
      "status",
      "--porcelain=v1",
      "-z",
      "--untracked-files=all",
    ]),
  );
  if (since === undefined) {
    return local;
  }
  const commit = yield* git(root, [
    "rev-parse",
    "--verify",
    "--quiet",
    "--end-of-options",
    `${since}^{commit}`,
  ]);
  if (commit.code !== 0) {
    throw new Error(`--changed=${since} does not name a commit`);
  }
  const base = yield* git(root, ["merge-base", "HEAD", commit.stdout.trim()]);
  if (base.code !== 0) {
    throw new Error(`--changed=${since} shares no history with HEAD`);
  }
  const range = [base.stdout.trim(), "HEAD"];
  const branch = parseNameStatus(
    yield* gitOutput(root, ["diff", "--no-relative", "--name-status", "-z", "-M", "-C", ...range]),
  );
  return [...branch, ...local];
}

/** The one repository file `path` names. A directory or a dependency is refused. */
function* relatedPath(root: string, path: string): Operation<string> {
  const file = path.replace(/^\.\//, "");
  const inside =
    file === posix.normalize(file) &&
    !posix.isAbsolute(file) &&
    !file.startsWith("../") &&
    !file.split("/").includes("node_modules");
  const at = join(root, file);
  if (!inside || !(yield* exists(at)) || !(yield* lstat(at)).isFile()) {
    throw new Error(`--related=${path} does not name a repository file`);
  }
  return file;
}

interface Graph {
  /** Test files that `paths` are, or that reach them. */
  reaching(paths: string[]): string[];
  /** The same without scans, which say nothing about any one file. */
  consuming(path: string): string[];
  /** The same for everything the graph knows beneath `directory`. */
  reachingInto(directory: string): string[];
}

/**
 * Read every module the tests reach and record who refers to what.
 *
 * `named` are the paths being asked about. They count as repository files even
 * when they are deleted or ignored, so a literal that still names one is seen.
 */
function* readGraph(
  root: string,
  tests: string[],
  named: string[],
  patterns: string[],
): Operation<Graph> {
  const listed = yield* gitOutput(root, [
    "ls-files",
    "--cached",
    "--others",
    "--exclude-standard",
    "-z",
  ]);
  const files = new Set([...listed.split("\0").filter((file) => file.length > 0), ...named]);
  const directories = new Set([...files].flatMap(directoriesOf));
  const discovered = new Set(tests);
  const importers = new Map<string, Set<string>>();
  // Directories a module reads as a whole, kept apart from what it is known to use.
  const scanners = new Map<string, Set<string>>();
  const pending = [...tests];
  const visited = new Set(tests);

  function visit(file: string): void {
    if (!visited.has(file)) {
      visited.add(file);
      pending.push(file);
    }
  }

  function refer(from: string, to: string, edges = importers): void {
    const known = edges.get(to);
    if (known === undefined) {
      edges.set(to, new Set([from]));
    } else {
      known.add(from);
    }
    if (!to.endsWith("/")) {
      visit(to);
      // A Markdown component keeps its parts in the directory named after it.
      const parts = to.replace(/\.md$/, "/");
      if (parts !== to && directories.has(parts)) {
        refer(to, parts);
      }
      return;
    }
    for (const file of files) {
      if (file.startsWith(to)) {
        visit(file);
      }
    }
  }

  const project = join(root, "tsconfig.bun-base.json");
  const { config, error } = ts.readConfigFile(project, ts.sys.readFile);
  if (error !== undefined) {
    throw new Error(ts.flattenDiagnosticMessageText(error.messageText, "\n"));
  }
  const { options } = ts.parseJsonConfigFileContent(config, ts.sys, root);
  const cache = ts.createModuleResolutionCache(root, (name) => name, options);

  function resolve(from: string, specifier: string): string | undefined {
    const { resolvedModule } = ts.resolveModuleName(
      specifier,
      join(root, from),
      options,
      ts.sys,
      cache,
    );
    if (resolvedModule === undefined) {
      return undefined;
    }
    const file = relative(root, resolvedModule.resolvedFileName).replaceAll("\\", "/");
    return file.startsWith("../") || file.split("/").includes("node_modules") ? undefined : file;
  }

  function referImports(from: string, specifiers: Set<string>): void {
    for (const specifier of specifiers) {
      const local = RELATIVE.test(specifier);
      if (local) {
        // Kept even when nothing is there, so a deleted file still has its importers.
        refer(from, posix.join(posix.dirname(from), specifier));
      }
      if (local || specifier.startsWith("@executablemd/")) {
        const file = resolve(from, specifier);
        if (file !== undefined) {
          refer(from, file);
        } else if (!local) {
          throw new UnresolvedImport(from, specifier);
        }
      }
    }
  }

  function referLiteral(from: string, text: string): void {
    const local = RELATIVE.test(text);
    if (!local && !text.includes("/") && !CONFIGURATION.test(text)) {
      return;
    }
    const path = posix.normalize(local ? posix.join(posix.dirname(from), text) : text);
    if (files.has(path)) {
      // Suites name test files to report or list them, which is not a dependency.
      if (!discovered.has(path)) {
        refer(from, path);
      }
      return;
    }
    if (local) {
      referDirectory(from, path, false);
    }
  }

  /** `named` when `from` loads files there by a name it computes. */
  function referDirectory(from: string, path: string, named: boolean): void {
    const directory = path.endsWith("/") ? path : `${path}/`;
    // A directory the module is itself beneath is where it builds other paths from.
    if (directories.has(directory) && !from.startsWith(directory)) {
      refer(from, directory, isScan(directory, named, patterns) ? scanners : importers);
    }
  }

  function referTemplate(from: string, head: string): void {
    if (RELATIVE.test(head)) {
      const prefix = head.slice(0, head.lastIndexOf("/") + 1);
      referDirectory(from, posix.join(posix.dirname(from), prefix), true);
    }
  }

  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (file === LAUNCHER) {
      refer(file, BUN_CLI);
    }
    if (discovered.has(file) && isMarkdownSuite(file)) {
      for (const input of suiteInputs(file, files)) {
        refer(file, input);
      }
    }
    const at = join(root, file);
    if (!MODULE.test(file) || !(yield* exists(at))) {
      continue;
    }
    const source = ts.createSourceFile(file, yield* readTextFile(at), ts.ScriptTarget.Latest, true);
    const specifiers = new Set(moduleSpecifiers(source));
    specifiers.delete(COMPUTED);
    referImports(file, specifiers);
    const from = file;
    const literals = (node: ts.Node): void => {
      if (ts.isStringLiteralLike(node) && !specifiers.has(node.text)) {
        referLiteral(from, node.text);
      } else if (ts.isTemplateExpression(node)) {
        referTemplate(from, node.head.text);
      }
      ts.forEachChild(node, literals);
    };
    literals(source);
  }

  function follow(paths: string[], kinds: Map<string, Set<string>>[]): string[] {
    const reached = new Set(paths);
    const next = [...paths];
    for (let path = next.pop(); path !== undefined; path = next.pop()) {
      // A test file belongs to no other suite, even inside a directory one covers.
      const names = isTestPath(path, patterns) ? [path] : [path, ...directoriesOf(path)];
      for (const importer of names.flatMap((name) =>
        kinds.flatMap((edges) => [...(edges.get(name) ?? [])]),
      )) {
        if (!reached.has(importer)) {
          reached.add(importer);
          next.push(importer);
        }
      }
    }
    return tests.filter((file) => reached.has(file));
  }

  const reaching = (paths: string[]) => follow(paths, [importers, scanners]);
  return {
    reaching,
    consuming: (path) => follow([path], [importers]),
    reachingInto: (directory) =>
      reaching([...visited].filter((file) => file.startsWith(directory))),
  };
}

/**
 * Whether naming `directory` reads whatever is in it rather than known inputs.
 *
 * A member, its `src/` and its `tests/` hold unrelated files, so they always
 * do. Any other source directory does unless files are loaded from it by name.
 * A fixture directory, or one outside every member, does not.
 */
function isScan(directory: string, named: boolean, patterns: string[]): boolean {
  const member = memberOf(`${directory}file`, patterns);
  if (member === undefined) {
    return false;
  }
  return (
    [`${member}/`, `${member}/src/`, `${member}/tests/`].includes(directory) ||
    (!named && !directory.startsWith(`${member}/tests/`))
  );
}

/** A workspace import nothing answers, which leaves its real target unknown. */
class UnresolvedImport extends Error {
  constructor(from: string, specifier: string) {
    super(`${from} imports ${specifier}, which does not resolve`);
  }
}

/** Whether discovery finds `path`, or would if it had not been deleted. */
function isTestPath(path: string, patterns: string[]): boolean {
  if (!isMarkdownSuite(path)) {
    const member = memberOf(path, patterns);
    return member !== undefined && path.startsWith(`${member}/tests/`) && path.endsWith(".test.ts");
  }
  return DOCUMENT_SUITES.has(path) || `${posix.dirname(path)}/` === MARKDOWN_SUITES;
}

/** Why a change to `path` can affect every test, when it can. */
function sharedInput(path: string, patterns: string[]): string | undefined {
  const member = memberOf(path, patterns);
  const manifest =
    member !== undefined && [`${member}/package.json`, `${member}/deno.json`].includes(path);
  if (manifest || ROOT_INPUTS.includes(path)) {
    return `${path} is a manifest, lock or resolver input`;
  }
  return RUNNER_INPUTS.includes(path) ? `${path} decides which tests run and how` : undefined;
}

/** The part of the workspace answerable for `path`: a member's tests, or the member. */
function ownerOf(path: string, patterns: string[]): string | undefined {
  const member = memberOf(path, patterns);
  if (member === undefined) {
    return undefined;
  }
  return path.startsWith(`${member}/tests/`) ? `${member}/tests/` : `${member}/`;
}

/**
 * The tests `selector` selects in the checkout at `root`.
 *
 * Raises when the selector itself is wrong: a ref that names no commit, a ref
 * without shared history, or a related path that is not a repository file.
 */
export function* affectedTests(selector: Selector, root: URL): Operation<AffectedTests> {
  const at = yield* until(realpath(fileURLToPath(root)));
  const paths =
    selector.by === "related"
      ? [yield* relatedPath(at, selector.path)]
      : [...new Set(yield* changedPaths(at, selector.since))].sort();
  if (paths.length === 0) {
    return { files: [], notes: ["nothing changed"] };
  }

  const tests = yield* listTestFiles(root);
  const patterns = yield* listMemberPatterns(root);
  const everything = (reasons: string[]): AffectedTests => ({
    files: tests,
    notes: reasons.map((reason) => `${reason}, so every test is selected`),
  });
  const shared = paths.flatMap((path) => sharedInput(path, patterns) ?? []);
  if (shared.length > 0) {
    return everything(shared);
  }

  let graph: Graph;
  try {
    graph = yield* readGraph(at, tests, paths, patterns);
  } catch (error) {
    if (error instanceof UnresolvedImport) {
      return everything([error.message]);
    }
    throw error;
  }

  const excluded = new Set(exclusions.bun.map((entry) => entry.path));
  const files = new Set<string>();
  const notes: string[] = [];
  for (const path of paths) {
    const reached = graph.reaching([path]);
    const deleted = !(yield* exists(join(at, path)));
    const known = !deleted && graph.consuming(path).some((file) => !excluded.has(file));
    const settled = isTestPath(path, patterns) || known;
    const owner = settled ? undefined : ownerOf(path, patterns);
    const widened = owner === undefined ? [] : graph.reachingInto(owner);
    for (const file of [...reached, ...widened]) {
      files.add(file);
    }
    if (widened.length > 0) {
      notes.push(
        `${path} ${deleted ? "was deleted" : "has no known test that Bun runs"}, so every test that reaches ${owner} is selected`,
      );
    } else if (reached.length === 0) {
      notes.push(`no test is known to reach ${path}`);
    }
  }
  return { files: tests.filter((file) => files.has(file)), notes };
}
