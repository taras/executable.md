/**
 * Tier ORC — how the command line assembles repository operations.
 *
 * Three requirements, and they are about opposite things. Describing the vocabulary
 * must reach nothing; one runtime *operates* it; and one only *describes* it.
 * All three have to be true at once, so a document written for `xmd run`
 * resolves the same twenty-one names everywhere, and on a runtime that operates
 * none of them every one reports an absent provider before a lock, a
 * credential, a subprocess or a request exists. `<Dir>` is canonical core's
 * rather than the Plugin's, so it is here for the opposite reason: it keeps
 * working where every one of those twenty-one refuses.
 *
 * The declarations are the same array in every case, which is why there is no
 * fourth thing to keep in agreement.
 *
 * Everything here runs under Deno, Node and Bun. The parity requirement is not one to
 * defer to CI: what it asserts is that a runtime with no operational provider
 * still describes and resolves the whole language.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped, suspend, type Operation } from "effection";
import { collect, execute, inlineSource, registerComponents } from "@executablemd/core";
import { API, Service, useHostFiles } from "@executablemd/runtime";
import type { RuntimeFetchResponse } from "@executablemd/runtime";
import { ensureDir, exists, readdir, readTextFile, writeTextFile } from "@effectionx/fs";
import { runCli } from "@executablemd/test-support/launch";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { join } from "node:path";
import { COMPOSITION_REGISTRATIONS } from "@executablemd/git";
import { syntaxSymbols } from "../src/syntax.ts";
import { installPlugins } from "../src/plugin-host.ts";
import type { CommandPlugins } from "../src/plugin-host.ts";
import { BUNDLED_PLUGIN } from "../src/run-profile.ts";
import { DEFAULT_REPOSITORY_ROOT } from "../src/run-repositories.ts";

/** Every element an author can write that needs a repository provider. */
const OPERATIONS: readonly { readonly name: string; readonly source: string }[] = [
  {
    name: "Repository",
    source: `<Repository name="p" url="https://example.invalid/p.git" as="r" />`,
  },
  { name: "Worktree", source: `<Worktree name="w" branch="b" as="w" />` },
  { name: "Git.Switch", source: `<Git.Switch branch="b" />` },
  { name: "Git.Add", source: `<Git.Add paths="a.md" />` },
  { name: "Git.Commit", source: `<Git.Commit message="m" as="c" />` },
  { name: "Git.Push", source: `<Git.Push />` },
  { name: "Git.Files", source: `<Git.Files as="v" />` },
  { name: "Git.Changes", source: `<Git.Changes compare="unstaged" as="v" />` },
  { name: "Git.Diff", source: `<Git.Diff compare="unstaged" as="v" />` },
  { name: "Git.File", source: `<Git.File commit="HEAD" path="README.md" as="v" />` },
  { name: "PullRequest", source: `<PullRequest title="t" as="pr"></PullRequest>` },
  {
    name: "PullRequest.Reviews",
    source: `<PullRequest.Reviews url="https://github.com/o/r/pull/1" as="v" />`,
  },
  {
    name: "PullRequest.Comments",
    source: `<PullRequest.Comments url="https://github.com/o/r/pull/1" as="v" />`,
  },
  {
    name: "PullRequest.Checks",
    source: `<PullRequest.Checks url="https://github.com/o/r/pull/1" as="v" />`,
  },
  // Expects the listing to report an absent provider.
  { name: "GitHub.Actions.Runs", source: `<GitHub.Actions.Runs as="v" />` },
  // Expects the single read to report an absent provider.
  { name: "GitHub.Actions.Runs.Get", source: `<GitHub.Actions.Runs.Get id={1} as="v" />` },
  {
    name: "Project.Fields",
    source: `<Project.Fields url="https://github.com/orgs/acme/projects/7" as="v" />`,
  },
  {
    name: "Project.Items",
    source: `<Project.Items url="https://github.com/orgs/acme/projects/7" as="v" />`,
  },
  { name: "Issue", source: `<Issue url="https://github.com/o/r/issues/1" as="i" />` },
];

/**
 * The twenty-one names that need a provider, as a document writes them.
 *
 * #643 settled twelve; #940 added the four reads beside the four transitions.
 */
const COMPOSITION_NAMES = [
  "Repository",
  "Worktree",
  "Git.Switch",
  "Git.Add",
  "Git.Commit",
  "Git.Push",
  "Git.Files",
  "Git.Changes",
  "Git.Diff",
  "Git.File",
  "PullRequest",
  "PullRequest.Reviews",
  "PullRequest.Comments",
  "PullRequest.Checks",
  "GitHub.Search",
  // Expects every runtime to register the listing.
  "GitHub.Actions.Runs",
  // Expects every runtime to register the single read.
  "GitHub.Actions.Runs.Get",
  "Project.Fields",
  "Project.Items",
  "IssueTracker",
  "Issue",
] as const;

/**
 * Run one element with the declarations registered and no provider installed —
 * which is exactly what Node and Bun assemble.
 */
function ordinaryWithoutProvider(source: string, cwd: string): Operation<unknown> {
  return scoped(function* () {
    const stream = yield* useJournalStream("<eval>");
    yield* API.Env.around(
      {
        // deno-lint-ignore require-yield
        *cwd(): Operation<string> {
          return cwd;
        },
      },
      { at: "min" },
    );
    yield* useHostFiles();
    yield* registerComponents(COMPOSITION_REGISTRATIONS);
    return yield* collect(yield* execute({ ...inlineSource(source), stream }));
  });
}

/**
 * The bundled run profile, installed the way a command installs it.
 *
 * The repository vocabulary is the Git Plugin's, so a case that wants to
 * describe or resolve it assembles the profile rather than reaching for the
 * registration directly. Assembling installs declarations and admissions and
 * nothing else — no provider, no repository, no subprocess — which is what
 * these cases are about.
 */
function* gitProfile(command: string): Operation<CommandPlugins> {
  return yield* installPlugins([BUNDLED_PLUGIN], { command, args: [command] });
}

describe("ORC1 — describing the vocabulary reaches nothing", () => {
  beforeEach(journalBeforeEach("packages/cli/tests/run-composition.test.ts"));
  it("builds the catalog without a subprocess, a service, a request or a lock", function* () {
    const managed = yield* useTempDirectory("xmd-orc1-managed-");
    const reached: string[] = [];

    const catalog = yield* scoped(function* () {
      // Tripwires at every host boundary the provider would use, installed
      // beneath everything so nothing can answer ahead of them. Each records
      // rather than throwing, so a failure says which boundary was reached.
      yield* API.Env.around(
        {
          // deno-lint-ignore require-yield
          *command(): Operation<string[]> {
            reached.push("command");
            return [];
          },
          // deno-lint-ignore require-yield
          *cwd(): Operation<string> {
            return managed;
          },
        },
        { at: "min" },
      );
      yield* API.Fetch.around(
        {
          // deno-lint-ignore require-yield
          *fetch(): Operation<RuntimeFetchResponse> {
            reached.push("fetch");
            throw new Error("the catalog reached the network");
          },
        },
        { at: "min" },
      );
      yield* Service.around(
        {
          *start(): Operation<never> {
            reached.push("service");
            throw new Error("the catalog started a service");
            // deno-lint-ignore no-unreachable
            yield* suspend();
          },
        },
        { at: "min" },
      );
      return yield* syntaxSymbols([], yield* gitProfile("syntax"));
    });

    // The whole vocabulary is described.
    const builtIn = catalog.categories[1].entries.map((entry) => entry.name);
    for (const name of COMPOSITION_NAMES) {
      expect(builtIn).toContain(name);
    }

    // And nothing was reached to describe it: no command was built for a
    // subprocess, no request was sent, no service was started.
    expect(reached).toEqual([]);
    // No managed root, no slot, no lock sidecar — nothing was created at all.
    expect(yield* readdir(managed)).toEqual([]);
  });

  it("leaves every repository operation unprovided after inspection", function* () {
    const stream = yield* useJournalStream("<eval>");
    // Registering the declarations installs no provider: the Apis still answer
    // with their own defaults, which is what a catalog is allowed to leave
    // behind.
    // Assembled rather than bootstrapped: the vocabulary belongs to the
    // bundled Plugin, and installing it is what a run profile does. Installing
    // it still installs no provider, which is the claim.
    yield* gitProfile("run");
    const failure = yield* raisedValue(
      collect(yield* execute({ ...inlineSource(`<Git.Push />`), stream })),
    );
    // `<Git.Push />` has no lexical Repository, so the first thing it asks for
    // is the ambient one — and that is the Api reporting absence.
    expect(String(failure)).toContain("no Repository composition provider is installed");
  });
});

describe("ORC2 — one language, described everywhere and operated somewhere", () => {
  beforeEach(journalBeforeEach("packages/cli/tests/run-composition.test.ts"));
  it("registers the same twenty-one declarations the syntax catalog describes", function* () {
    // The array itself, rather than a second list: the Plugin's own
    // registration and the catalog both consume this one, so there is nothing
    // for a runtime to disagree about.
    expect([...COMPOSITION_REGISTRATIONS].map((registration) => registration.name).sort()).toEqual(
      [...COMPOSITION_NAMES].sort(),
    );

    // And the catalog every runtime builds describes each of them completely,
    // once the profile that owns them is assembled.
    const catalog = yield* scoped(function* () {
      return yield* syntaxSymbols([], yield* gitProfile("syntax"));
    });
    const builtIn = catalog.categories[1].entries;
    for (const name of COMPOSITION_NAMES) {
      const entry = builtIn.find((candidate) => candidate.name === name);
      expect(`${name}: ${entry?.description !== undefined}`).toBe(`${name}: true`);
      expect(`${name}: ${(entry?.forms?.length ?? 0) > 0}`).toBe(`${name}: true`);
    }
  });

  it("reports an absent provider for every repository operation, and mutates nothing", function* () {
    for (const operation of OPERATIONS) {
      // The working directory is this repository's own checkout, so a provider
      // that *did* discover an ambient repository would find one — and the
      // refusal below would then be about something else.
      const failure = yield* raisedValue(ordinaryWithoutProvider(operation.source, "."));
      // The element's name travels with the assertion, so a failure says which
      // element reported something else.
      const reported = `${operation.name}: ${String(failure)}`;
      expect(reported).toMatch(
        /provider is not installed|no Repository composition provider|no Git composition provider|no issue provider|no Issue provider|no pull-request provider|no Project (Items|Fields) provider/,
      );
    }
  });

  it("leaves <Dir> working, because it needs no provider at all", function* () {
    const rendered = yield* ordinaryWithoutProvider(
      ['<Dir path=".">', "", "inside", "", "</Dir>"].join("\n"),
      ".",
    );
    expect(String(rendered)).toContain("inside");
  });
});

describe("ORC2 — Dir is operational where the repository provider is not", () => {
  beforeEach(journalBeforeEach("packages/cli/tests/run-composition.test.ts"));
  // The one composition element that needs no repository provider. Every other
  // name here reports an absent provider on this runtime; `<Dir>` reaches the
  // host `API.Files` provider instead, which all four entrypoints install — so
  // it creates its directory and runs its content on Deno, Node and Bun alike.
  //
  // This runs in the portable suite deliberately: the operation is the same one
  // the tier suites drive under Deno, and the claim being made here is that
  // nothing about it is Deno's.
  it("creates the directory and runs its content with no repository provider", function* () {
    const workspace = yield* useTempDirectory("xmd-orc2-dir-");

    const rendered = String(
      yield* ordinaryWithoutProvider(
        '<Dir path="made/deep">\n\n<File path="inside.md">landed</File>\n\nINSIDE\n\n</Dir>\n',
        workspace,
      ),
    );

    expect(rendered).toContain("INSIDE");
    expect(yield* exists(join(workspace, "made", "deep"))).toBe(true);
    expect(yield* readTextFile(join(workspace, "made", "deep", "inside.md"))).toBe("landed");
  });

  // And the refusal half, on the same runtime: a non-directory is refused
  // rather than answered, so `<Dir>` being operational is not `<Dir>` being
  // permissive.
  it("refuses a non-directory target without a repository provider", function* () {
    const workspace = yield* useTempDirectory("xmd-orc2-dir-refusal-");
    yield* writeTextFile(join(workspace, "occupied"), "a file");

    const rendered = String(
      yield* ordinaryWithoutProvider(
        '<PrintErrors>\n<Dir path="occupied">\n\nINSIDE\n\n</Dir>\n</PrintErrors>\n',
        workspace,
      ),
    );

    expect(rendered).toContain("not a directory");
    expect(rendered).not.toContain("INSIDE");
    expect(yield* readTextFile(join(workspace, "occupied"))).toBe("a file");
  });
});

describe("ORC2 — where the managed root is", () => {
  beforeEach(journalBeforeEach("packages/cli/tests/run-composition.test.ts"));
  it("names ~/.xmd/repositories and nothing a document can influence", function* () {
    expect(DEFAULT_REPOSITORY_ROOT.endsWith("/.xmd/repositories")).toBe(true);
    // Describing the vocabulary and refusing an operation both leave it exactly
    // as they found it — including not existing.
    const before = yield* exists(DEFAULT_REPOSITORY_ROOT);
    yield* raisedValue(ordinaryWithoutProvider(`<Git.Push />`, "."));
    expect(yield* exists(DEFAULT_REPOSITORY_ROOT)).toBe(before);
  });
});

/** Whatever this operation raised, as a value. */
function* raisedValue(operation: Operation<unknown>): Operation<unknown> {
  try {
    yield* operation;
  } catch (error) {
    return error;
  }
  throw new Error("the operation did not fail");
}

/**
 * ORC3 — the journey through a real `xmd run`, with the names contested on disk.
 *
 * Everything above drives `execute()` in this process. This launches the actual
 * command instead, because what the move has to survive is the shipped
 * entrypoint: the three filesystem components are canonical core's, a candidate
 * for each one is sitting in the document's own include path, and the Git
 * Plugin the ordinary profile bundles no longer supplies `<Dir>`.
 *
 * Markers rather than implementations. Each candidate is Markdown that renders
 * recognizable text, so a candidate that won selection shows up in stdout
 * instead of the component's effect — which is a stronger signal than an error
 * would be, because winning selection is exactly what must not happen.
 */
describe("ORC3 — the filesystem journey through the shipped command", () => {
  it("runs the whole journey, ignores the local candidates and restores the cwd", function* () {
    const workspace = yield* useTempDirectory("xmd-orc3-");
    yield* writeTextFile(join(workspace, "package.json"), JSON.stringify({ type: "module" }));

    // A candidate for each of the three names. `File.Delete` is probed at
    // `File/Delete.md`, so that one is a directory and a file.
    yield* writeTextFile(join(workspace, "File.md"), "MARKER-FILE\n");
    yield* writeTextFile(join(workspace, "Dir.md"), "MARKER-DIR\n");
    yield* ensureDir(join(workspace, "File"));
    yield* writeTextFile(join(workspace, "File", "Delete.md"), "MARKER-DELETE\n");

    yield* writeTextFile(
      join(workspace, "doc.md"),
      [
        '<Dir path="notes">',
        "",
        '<File path="message.md">first</File>',
        '<File path="message.md" as="message" />',
        "",
        "INSIDE {message}",
        "",
        '<File.Delete path="message.md" />',
        "",
        "</Dir>",
        "",
        '<File path="after.md">after</File>',
        '<File path="after.md" as="after" />',
        "",
        "AFTER {after}",
        "",
      ].join("\n"),
    );

    const result = yield* runCli(["run", "doc.md"], { cwd: workspace }).expect();

    expect(result.code).toBe(0);
    expect(result.stdout).toContain("INSIDE first");
    expect(result.stdout).not.toContain("MARKER");

    // The directory the document entered persists and the file it deleted is
    // gone, so the journey ran rather than being rendered.
    expect(yield* exists(join(workspace, "notes"))).toBe(true);
    expect(yield* exists(join(workspace, "notes", "message.md"))).toBe(false);

    // And the sibling after the region wrote to the enclosing directory, which
    // is the restoration the shipped entrypoint has to preserve too.
    expect(result.stdout).toContain("AFTER after");
    expect(yield* exists(join(workspace, "after.md"))).toBe(true);
    expect(yield* exists(join(workspace, "notes", "after.md"))).toBe(false);
  });
});
