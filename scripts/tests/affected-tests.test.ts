/**
 * Which test files a change selects, asked of a small workspace in a real Git
 * repository. Each source has one known set of consumers, so a selection that
 * misses an edge or follows one that is not there names a different set.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, rm, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { until } from "effection";
import type { Operation } from "effection";
import { symlink } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";

import { affectedTests } from "../lib/affected-tests.ts";
import type { Selector } from "../lib/affected-tests.ts";
import { affectedBunFiles, parseSelector } from "../lib/runtime-tests.ts";
import { memberOf } from "../lib/test-files.ts";
import { exclusions } from "../runtime-test-exclusions.ts";

// Real paths are assembled, because selection reads a literal that names a
// repository file as a dependency and this suite would follow every CLI change.
const T = "packages/beta/tests/";
const CLI = "packages/cli/";
const SUPPORT = "packages/test-support/";
const RUNNER = "scripts/lib/";
const SCRIPTS = "scripts/tests/";
const ACP = "packages/acp/";
const AGENT = "packages/test-agent/";
const COMPONENT = "components/BootstrapNpmPackage/";
const WORKFLOWS = ".github/workflows/";
const DOCUMENTS = `${CLI}tests/document-suites/`;
const PROPS = `${DOCUMENTS}props/Props.test.md`;
const SYNTAX = `${DOCUMENTS}syntax/Syntax.test.md`;
const DELIVERY = "examples/adversarial-implementation/tests/Delivery.test.md";
const FRICTION = "examples/adversarial-implementation/tests/Friction.test.md";
const SUITES = [DELIVERY, FRICTION, PROPS, SYNTAX];
const EXCLUDED = exclusions.bun[0].path;

const FILES: Record<string, string> = {
  ".gitignore": "node_modules\n",
  "deno.json": `{ "workspace": ["packages/*"] }\n`,
  "tsconfig.bun-base.json": `{
  "compilerOptions": {
    "module": "Preserve",
    "moduleResolution": "Bundler",
    "customConditions": ["bun"],
    "allowImportingTsExtensions": true,
    "noEmit": true
  },
  "files": []
}
`,
  "notes.md": "notes\n",
  "settings.json": "{}\n",
  [`${WORKFLOWS}ci.yml`]: "name: ci\n",
  "packages/alpha/package.json": `{
  "name": "@executablemd/alpha",
  "exports": { ".": { "bun": "./src/bun.ts", "default": "./src/node.ts" } }
}
`,
  "packages/alpha/src/bun.ts": "export const host = 1;\n",
  "packages/alpha/src/node.ts": "export const host = 2;\n",
  "packages/beta/src/value.ts": "export const value = 1;\n",
  "packages/beta/src/barrel.ts": `export * from "./value.ts";\n`,
  "packages/beta/src/shape.ts": "export interface Shape {}\n",
  "packages/beta/src/lazy.ts": "export const lazy = 1;\n",
  "packages/beta/src/behind-child.ts": "export const behind = 1;\n",
  "packages/beta/src/loaded-by-name.ts": "export const loaded = 1;\n",
  "packages/beta/src/loader.ts":
    "export const at = (name: string) => new URL(`./documents/${name}`, import.meta.url);\n",
  "packages/beta/src/documents/guide.md": "guide\n",
  "components/Whole.md": "<Whole.Part />\n",
  "components/Whole/Part.md": "part\n",
  [`${T}direct.test.ts`]: `import { value } from "../src/value.ts";\nvalue;\n`,
  [`${T}reexport.test.ts`]: `import { value } from "../src/barrel.ts";\nvalue;\n`,
  [`${T}types.test.ts`]: `import type { Shape } from "../src/shape.ts";\nlet shape: Shape;\n`,
  [`${T}dynamic.test.ts`]: `await import("../src/lazy.ts");\n`,
  [`${T}package.test.ts`]: `import { host } from "@executablemd/alpha";\nhost;\n`,
  [`${T}child.test.ts`]: `new URL("./fixtures/child.ts", import.meta.url);\n`,
  [`${T}directory.test.ts`]: `new URL("./fixtures/data/", import.meta.url);\n`,
  [`${T}workflow.test.ts`]: `new URL("../../../.github/workflows/ci.yml", import.meta.url);\n`,
  [`${T}settings.test.ts`]: `new URL("settings.json", "file:///");\n`,
  [`${T}loader.test.ts`]: `import "../src/loader.ts";\n`,
  [`${T}component.test.ts`]: `new URL("../../../components/Whole.md", import.meta.url);\n`,
  [`${T}unrelated.test.ts`]: "export {};\n",
  [`${T}fixtures/child.ts`]: `import "../../src/behind-child.ts";\n`,
  [`${T}fixtures/data/one.json`]: "{}\n",
  [`${CLI}src/bun.ts`]: `import "./cli.ts";\n`,
  [`${CLI}src/cli.ts`]: "export {};\n",
  [`${CLI}tests/launched.test.ts`]: `import "../../test-support/launch.ts";\n`,
  [`${SUPPORT}launch.ts`]: "export {};\n",
  [EXCLUDED]: `import "../../beta/src/lazy.ts";\n`,
  [PROPS]: "props\n",
  [`${DOCUMENTS}props/hello.md`]: "hello\n",
  [SYNTAX]: "syntax\n",
  [`${DOCUMENTS}xmd.json`]: "{}\n",
  [DELIVERY]: "delivery\n",
  [FRICTION]: "friction\n",
  "examples/adversarial-implementation/components/Role.md": "role\n",
};

const BETA = Object.keys(FILES).filter((file) => file.startsWith(T) && file.endsWith(".test.ts"));
const EVERY = [...BETA, `${CLI}tests/launched.test.ts`, EXCLUDED, ...SUITES].sort();

interface Repository {
  root: URL;
  write(files: Record<string, string>): Operation<void>;
  remove(path: string): Operation<void>;
  git(...args: string[]): Operation<void>;
  commit(): Operation<void>;
}

function* useRepository(): Operation<Repository> {
  const directory = yield* useTempDirectory("affected-tests-");
  const root = pathToFileURL(`${directory}/`);
  const repository: Repository = {
    root,
    *write(files) {
      for (const [file, text] of Object.entries(files)) {
        yield* ensureDir(new URL("./", new URL(file, root)));
        yield* writeTextFile(new URL(file, root), text);
      }
    },
    remove: (path) => rm(new URL(path, root)),
    *git(...args) {
      const identity = ["user.name=Test", "user.email=test@example.com", "commit.gpgsign=false"];
      yield* exec("git", {
        arguments: [...identity.flatMap((setting) => ["-c", setting]), ...args],
        cwd: directory,
      }).expect();
    },
    *commit() {
      yield* repository.git("add", "--all");
      yield* repository.git("commit", "--quiet", "--message", "change");
    },
  };
  yield* repository.write(FILES);
  yield* ensureDir(new URL("node_modules/@executablemd/", root));
  yield* until(
    symlink(
      fileURLToPath(new URL("packages/alpha", root)),
      fileURLToPath(new URL("node_modules/@executablemd/alpha", root)),
      "junction",
    ),
  );
  yield* repository.git("init", "--quiet", "--initial-branch=main");
  yield* repository.commit();
  return repository;
}

/** Each path selects exactly its files, through the graph rather than by widening. */
function* expectReached(root: URL, expected: Record<string, string[]>): Operation<void> {
  for (const [path, files] of Object.entries(expected)) {
    const affected = yield* affectedTests({ by: "related", path }, root);
    expect({ path, ...affected }).toEqual({ path, files, notes: [] });
  }
}

function* changed(root: URL, since?: string): Operation<string[]> {
  return (yield* affectedTests({ by: "changed", since }, root)).files;
}

function* refusal(selector: Selector, root: URL): Operation<string> {
  try {
    yield* affectedTests(selector, root);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error(`accepted ${JSON.stringify(selector)}`);
}

describe("the tests one path reaches", () => {
  it("follows every kind of import, and nothing else", function* () {
    const { root } = yield* useRepository();
    yield* expectReached(root, {
      "packages/beta/src/value.ts": [`${T}direct.test.ts`, `${T}reexport.test.ts`],
      "./packages/beta/src/barrel.ts": [`${T}reexport.test.ts`],
      "packages/beta/src/shape.ts": [`${T}types.test.ts`],
      "packages/beta/src/lazy.ts": [`${T}dynamic.test.ts`, EXCLUDED].sort(),
      "packages/alpha/src/bun.ts": [`${T}package.test.ts`],
      [`${T}unrelated.test.ts`]: [`${T}unrelated.test.ts`],
    });
  });

  it("follows a fixture, a child entrypoint and what that child imports", function* () {
    const { root } = yield* useRepository();
    yield* expectReached(root, {
      [`${T}fixtures/child.ts`]: [`${T}child.test.ts`],
      "packages/beta/src/behind-child.ts": [`${T}child.test.ts`],
      [`${T}fixtures/data/one.json`]: [`${T}directory.test.ts`],
      [`${WORKFLOWS}ci.yml`]: [`${T}workflow.test.ts`],
      "settings.json": [`${T}settings.test.ts`],
      "packages/beta/src/documents/guide.md": [`${T}loader.test.ts`],
      "components/Whole/Part.md": [`${T}component.test.ts`],
    });
  });

  it("gives a Markdown suite its own files, and every suite the CLI that runs it", function* () {
    const { root } = yield* useRepository();
    yield* expectReached(root, {
      [PROPS]: [PROPS],
      [FRICTION]: [FRICTION],
      [`${DOCUMENTS}props/hello.md`]: [PROPS],
      [`${DOCUMENTS}xmd.json`]: [PROPS, SYNTAX],
      "examples/adversarial-implementation/components/Role.md": [DELIVERY, FRICTION],
      [`${CLI}src/cli.ts`]: [...SUITES, `${CLI}tests/launched.test.ts`].sort(),
    });
  });

  it("gives a suite beside sources only the files that share its name", function* () {
    const { root, write } = yield* useRepository();
    const suite = `${AGENT}src/SessionConfiguration.test.md`;
    const source = `${AGENT}src/loaded-by-name.ts`;
    yield* write({
      [suite]: "session\n",
      [`${AGENT}src/SessionConfiguration.defaults.md`]: "defaults\n",
      [`${AGENT}src/NativeSessionLaunch.test.md`]: "native\n",
      [source]: "export {};\n",
    });
    yield* expectReached(root, { [`${AGENT}src/SessionConfiguration.defaults.md`]: [suite] });
    expect((yield* affectedTests({ by: "related", path: source }, root)).notes).toEqual([
      `${source} has no known test that Bun runs, so every test that reaches ${AGENT} is selected`,
    ]);
  });

  it("refuses a path that is not one repository file", function* () {
    const { root } = yield* useRepository();
    for (const path of [
      "packages/beta/src/gone.ts",
      "packages/beta/src",
      "../x.ts",
      "/etc/hosts",
    ]) {
      expect(yield* refusal({ by: "related", path }, root)).toEqual(
        `--related=${path} does not name a repository file`,
      );
    }
  });
});

describe("the tests a change reaches", () => {
  it("reads staged, unstaged and untracked files, and nothing when the tree is clean", function* () {
    const { root, write, git } = yield* useRepository();
    expect(yield* affectedTests({ by: "changed" }, root)).toEqual({
      files: [],
      notes: ["nothing changed"],
    });

    yield* write({ "packages/beta/src/shape.ts": "export interface Shape { staged: 1 }\n" });
    yield* git("add", "--all");
    yield* write({
      "packages/beta/src/barrel.ts": `export * from "./value.ts";\nexport {};\n`,
      [`${T}added.test.ts`]: "export {};\n",
    });
    expect(yield* changed(root)).toEqual([
      `${T}added.test.ts`,
      `${T}reexport.test.ts`,
      `${T}types.test.ts`,
    ]);
  });

  it("adds what the branch changed since it left the ref, and not what the ref changed", function* () {
    const { root, write, git, commit } = yield* useRepository();
    yield* git("switch", "--quiet", "--create", "topic");
    yield* write({ "packages/beta/src/shape.ts": "export interface Shape { branch: 1 }\n" });
    yield* commit();
    yield* git("switch", "--quiet", "main");
    yield* write({ "packages/alpha/src/bun.ts": "export const host = 3;\n" });
    yield* commit();
    yield* git("switch", "--quiet", "topic");
    yield* write({ "packages/beta/src/barrel.ts": `export * from "./value.ts";\nexport {};\n` });

    expect(yield* changed(root)).toEqual([`${T}reexport.test.ts`]);
    expect(yield* changed(root, "main")).toEqual([`${T}reexport.test.ts`, `${T}types.test.ts`]);
  });

  it("refuses a ref that names no commit or shares no history", function* () {
    const { root, git } = yield* useRepository();
    expect(yield* refusal({ by: "changed", since: "absent" }, root)).toEqual(
      "--changed=absent does not name a commit",
    );
    expect(yield* refusal({ by: "changed", since: "--all" }, root)).toEqual(
      "--changed=--all does not name a commit",
    );
    yield* git("switch", "--quiet", "--orphan", "elsewhere");
    yield* git("commit", "--quiet", "--allow-empty", "--message", "elsewhere");
    yield* git("switch", "--quiet", "main");
    expect(yield* refusal({ by: "changed", since: "elsewhere" }, root)).toEqual(
      "--changed=elsewhere shares no history with HEAD",
    );
  });
});

function widenedToBeta(path: string): string {
  return `${path} has no known test that Bun runs, so every test that reaches packages/beta/ is selected`;
}

describe("a selection that cannot be narrow", () => {
  it("selects every test for a manifest, a lock or the runner itself", function* () {
    const { root, write } = yield* useRepository();
    for (const path of ["bun.lock", "packages/beta/deno.json", `${RUNNER}test-files.ts`]) {
      yield* write({ [path]: "{}\n" });
      const { files, notes } = yield* affectedTests({ by: "related", path }, root);
      expect({ path, files }).toEqual({ path, files: EVERY });
      expect(notes.length).toEqual(1);
      expect(notes[0]).toContain(path);
      expect(notes[0]).toContain("so every test is selected");
    }
  });

  it("selects every test when a workspace import resolves to nothing", function* () {
    const { root, write } = yield* useRepository();
    yield* write({ [`${T}unrelated.test.ts`]: `import "@executablemd/absent";\n` });
    expect(yield* affectedTests({ by: "changed" }, root)).toEqual({
      files: EVERY,
      notes: [
        `${T}unrelated.test.ts imports @executablemd/absent, which does not resolve, so every test is selected`,
      ],
    });
  });

  it("widens to the owning package for a source no test is known to reach", function* () {
    const { root } = yield* useRepository();
    const path = "packages/beta/src/loaded-by-name.ts";
    expect(yield* affectedTests({ by: "related", path }, root)).toEqual({
      files: [...BETA, EXCLUDED].sort(),
      notes: [widenedToBeta(path)],
    });
  });

  it("does not take a scan of a source directory for a known test", function* () {
    const { root, write } = yield* useRepository();
    const nested = "packages/beta/src/nested/loaded.ts";
    const scan = `${T}scan.test.ts`;
    yield* write({ [nested]: "export {};\n" });
    for (const directory of ["../src", "../src/", "../../beta/", "../src/nested/"]) {
      const from = directory === "../../beta/" ? `${CLI}tests/scan.test.ts` : scan;
      yield* write({ [from]: `new URL("${directory}", import.meta.url);\n` });
      const affected = yield* affectedTests({ by: "related", path: nested }, root);
      expect({ directory, notes: affected.notes }).toEqual({
        directory,
        notes: [widenedToBeta(nested)],
      });
      expect(affected.files).toEqual(expect.arrayContaining([...BETA, from]));
    }
    yield* write({ [scan]: `new URL("../src/", import.meta.url);\n` });
    yield* expectReached(root, {
      "packages/beta/src/shape.ts": [`${CLI}tests/scan.test.ts`, scan, `${T}types.test.ts`].sort(),
    });
  });

  it("does not take a test Bun excludes for coverage, and still skips one named directly", function* () {
    const { root, write } = yield* useRepository();
    const path = "packages/beta/src/loaded-by-name.ts";
    yield* write({ [EXCLUDED]: `import "../../beta/src/loaded-by-name.ts";\n` });
    expect(yield* affectedTests({ by: "related", path }, root)).toEqual({
      files: [...BETA, EXCLUDED].sort(),
      notes: [widenedToBeta(path)],
    });
    expect(yield* affectedBunFiles({ by: "related", path }, root)).toEqual([...BETA].sort());
    yield* expectReached(root, { [EXCLUDED]: [EXCLUDED] });
    expect(yield* affectedBunFiles({ by: "related", path: EXCLUDED }, root)).toEqual([]);
  });

  it("widens to the owner of a deleted source or fixture, and not for a deleted test", function* () {
    const { root, remove, git, commit } = yield* useRepository();
    yield* remove(`${T}unrelated.test.ts`);
    expect(yield* changed(root)).toEqual([]);
    yield* commit();

    const left = BETA.filter((file) => file !== `${T}unrelated.test.ts`);
    yield* remove(`${T}fixtures/data/one.json`);
    expect(yield* affectedTests({ by: "changed" }, root)).toEqual({
      files: [...left].sort(),
      notes: [
        `${T}fixtures/data/one.json was deleted, so every test that reaches ${T} is selected`,
      ],
    });
    yield* git("checkout", "--quiet", "--", ".");

    yield* git("mv", "packages/beta/src/shape.ts", "packages/beta/src/renamed.ts");
    expect(yield* changed(root)).toEqual([...left, EXCLUDED].sort());
  });

  it("says so when nothing is known to reach a path outside the workspace", function* () {
    const { root } = yield* useRepository();
    expect(yield* affectedTests({ by: "related", path: "notes.md" }, root)).toEqual({
      files: [],
      notes: ["no test is known to reach notes.md"],
    });
  });
});

describe("selecting for Bun", () => {
  it("leaves out an affected test that Bun excludes", function* () {
    const { root } = yield* useRepository();
    const path = "packages/beta/src/lazy.ts";
    expect((yield* affectedTests({ by: "related", path }, root)).files).toContain(EXCLUDED);
    expect(yield* affectedBunFiles({ by: "related", path }, root)).toEqual([`${T}dynamic.test.ts`]);
  });

  it("reads one selector and refuses one that is incomplete or combined", function* () {
    expect(parseSelector(["--changed"])).toEqual({ by: "changed" });
    expect(parseSelector(["--changed=origin/main"])).toEqual({
      by: "changed",
      since: "origin/main",
    });
    expect(parseSelector(["--related=a=b.ts"])).toEqual({ by: "related", path: "a=b.ts" });
    for (const names of [[], ["1/14"], [`${T}direct.test.ts`], ["--changed-files"]]) {
      expect(parseSelector(names)).toBeUndefined();
    }
    for (const refused of [
      ["--changed="],
      ["--related"],
      ["--related="],
      ["--changed", `${T}direct.test.ts`],
      ["--changed", "--related=a.ts"],
      ["1/14", "--changed"],
    ]) {
      expect(() => parseSelector(refused)).toThrow();
    }
  });

  it("finds the member of a path by the workspace patterns", function* () {
    const patterns = ["packages/*", "site", "scripts"];
    expect(memberOf("packages/gone/src/a.ts", patterns)).toEqual("packages/gone");
    expect(memberOf("scripts/lib/a.ts", patterns)).toEqual("scripts");
    for (const path of ["packages/a.ts", "scripts", "scripts-old/a.ts", "specs/a.md"]) {
      expect(memberOf(path, patterns)).toBeUndefined();
    }
  });
});

describe("this repository", () => {
  const ROOT = new URL("../../", import.meta.url);
  const PLAN = [`${DOCUMENTS}plan/Plan.test.md`, `${CLI}tests/plan-cli.test.ts`];

  it("reaches the tests of a document its loader names at run time", function* () {
    const { files, notes } = yield* affectedTests(
      { by: "related", path: `${CLI}src/documents/Plan.md` },
      ROOT,
    );
    expect(files).toEqual(expect.arrayContaining(PLAN));
    expect(notes).toEqual([]);
  });

  it("reaches the tests of a Sidekick guide", function* () {
    const { files } = yield* affectedTests(
      { by: "related", path: `${CLI}src/documents/sidekick/entries.md` },
      ROOT,
    );
    expect(files).toContain(`${CLI}tests/repl-sidekick-controls.test.ts`);
  });

  it("reaches exactly the tests of a component's part", function* () {
    yield* expectReached(ROOT, {
      [`${COMPONENT}OneTimePassword.md`]: [
        `${CLI}tests/protected-input-cli.test.ts`,
        `${SCRIPTS}bootstrap-npm-package.test.ts`,
      ],
    });
  });

  it("widens for a source only a directory scan covers", function* () {
    const { files, notes } = yield* affectedTests(
      { by: "related", path: `${ACP}src/ClaudeNativeLaunch.test.md` },
      ROOT,
    );
    expect(notes.length).toEqual(1);
    expect(notes[0]).toContain("so every test that reaches packages/acp/ is selected");
    expect(files).toEqual(expect.arrayContaining(PLAN));
  });
});
