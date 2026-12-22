/**
 * Tier WF — `<Git.Add>` as a document writes it.
 *
 * What is under test is staging that survives in the run's own Workspace: which
 * pathspecs Git received, which checkout received them, and which directory it
 * read them relative to. The discriminating observation is the retained
 * checkout's index, read back through a disposable export the way the provider
 * reads it — an index-tree digest says something changed, and only the index
 * says what.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { registerComponents } from "@executablemd/core";
import { collect, execute, inlineSource } from "@executablemd/core";
import type { ComponentRegistration } from "@executablemd/core";
import type { Json } from "@executablemd/durable-streams";
import { scoped, sleep, spawn, until, withResolvers } from "effection";
import { tmpdir } from "node:os";
import type { Operation } from "effection";
import { exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { chmod } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { pathToFileURL } from "node:url";
import { cwd } from "@executablemd/runtime";
import { useTempDirectory } from "@executablemd/test-support/temp";
import {
  GitCompositionProviderError,
  GitOperationAdmissionError,
  GitOperationError,
  GitOperationInfrastructureError,
} from "../../../../packages/git/src/composition/errors.ts";
import { currentRepository, RepositoryContext } from "@executablemd/git/api";
import { Git } from "@executablemd/git/api";
import { parseGitAddResult } from "../../../../packages/git/src/composition/git-records.ts";
import type { GitAddExpectation } from "../../../../packages/git/src/composition/git-records.ts";
import { useCompositionComponents } from "../../../../packages/git/src/composition/installation.ts";
import { canonicalPaths } from "../../../../packages/git/src/composition/components/GitAdd.ts";
import type { RepositoryRecord } from "../../../../packages/git/src/composition/records.ts";
import { denoRepositoryHost } from "../../../../packages/git/src/deno/composition/host.ts";
import type {
  GitInvocation,
  GitOutcome,
} from "../../../../packages/git/src/deno/composition/host.ts";
import { gitOperationFingerprint } from "../../../../packages/git/src/deno/composition/operations.ts";
import { gitWorkspaceAttachment } from "../../src/git/attachment.ts";
import { withWorkflowWorkspace } from "../../src/deno/workspace/host.ts";
import type { GitWorkspaceOptions } from "../../src/git/attachment.ts";
import type { WorkflowRunDatabase } from "../../src/storage/api.ts";
import { createRun, useStorageRoot, withStorage } from "../support/storage.ts";
import { useBareRemote } from "../../../../packages/git/tests/support/git-remotes.ts";
import type { RepositorySelection } from "@executablemd/git/api";
import {
  causedBy,
  countingHost,
  countingOptions,
  gitEvents,
  gitOutcomes,
  hosted,
  raised,
  removeWorkspacePath,
  retainedRepositories,
  retainedWorktrees,
  runDocument,
  stagedPaths,
  subcommands,
} from "./support/composition.ts";
import { gitPluginAdmissions } from "./support/composition.ts";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";

const OWNER = "packages/git/tests/git-add.test.ts";

/**
 * A tracked file at the root, one in a subdirectory, and one more of each.
 *
 * The subdirectory is what makes cwd-relative `"."` a real question: staging
 * from inside it must reach `nested/` and nothing above it.
 */
const REMOTE = {
  commits: [
    {
      message: "first",
      entries: [
        { path: "which.txt", content: "main\n" },
        { path: "shared.txt", content: "shared\n" },
        { path: "nested/note.md", content: "note\n" },
        { path: "nested/deep/leaf.md", content: "leaf\n" },
        { path: ".gitignore", content: "ignored.txt\n" },
      ],
    },
  ],
} as const;

const FORGED: RepositorySelection = Object.freeze({
  selection: "forged",
  name: "ghost",
  identity: Object.freeze({
    name: "ghost",
    locatorFingerprint: "0".repeat(64),
    requestedBase: null,
    creationCommit: "0".repeat(40),
    primaryBranch: "main",
    objectFormat: "sha1" as const,
  }),
  checkoutPath: "/repositories/ghost",
});

function isGitFailure(value: unknown): value is GitOperationError {
  return value instanceof GitOperationError;
}

function isAdmissionFailure(value: unknown): value is GitOperationAdmissionError {
  return value instanceof GitOperationAdmissionError;
}

function isProviderError(value: unknown): value is GitCompositionProviderError {
  return value instanceof GitCompositionProviderError;
}

function document(locator: string, ...lines: string[]): string {
  return [`<Repository name="project" url="${locator}">`, ...lines, "</Repository>"].join("\n");
}

/** What a retained result is read back for. */
function* expectation(
  database: WorkflowRunDatabase,
  paths: readonly string[],
  within = "",
): Operation<GitAddExpectation> {
  const [repository] = yield* retainedRepositories(database);
  if (repository === undefined) {
    throw new Error("the run retained no repository to read a result against");
  }
  return {
    repository: repository.record,
    workingDirectory: `${repository.record.checkoutPath}${within}`,
    paths,
  };
}

/**
 * One `<Git.Add>` under a Repository context the run did not install.
 *
 * A self-closing `<Repository>` installs no context, so the record the component
 * observes is exactly the one supplied here — which is what a replaced context
 * is.
 */
function runForged(
  database: WorkflowRunDatabase,
  record: RepositorySelection,
  source: string,
  options: GitWorkspaceOptions,
): Operation<Json> {
  return scoped(function* () {
    yield* gitPluginAdmissions();
    return yield* withWorkflowWorkspace(
      database,
      scoped(function* () {
        yield* RepositoryContext.around({ current: () => record }, { at: "min" });
        return yield* collect(
          yield* execute({ ...inlineSource(source), stream: database.journal }),
        );
      }),
      { attachments: [gitWorkspaceAttachment(options)] },
    );
  });
}

/** The primary checkout's Workspace path, once this run has retained one. */
function* checkout(database: WorkflowRunDatabase): Operation<string> {
  const [repository] = yield* retainedRepositories(database);
  if (repository === undefined) {
    throw new Error("the run retained no repository");
  }
  return repository.record.checkoutPath;
}

describe("workflow Git.Add staging", () => {
  it("stages one pathspec written as a string", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const counting = countingHost();
      const output = yield* runDocument(
        database,
        document(
          remote.locator,
          `<File path="added.txt">`,
          "fresh",
          "</File>",
          `<Git.Add paths="added.txt" />`,
        ),
        countingOptions(counting),
      );

      // It renders nothing and binds nothing.
      expect(String(output).trim()).toBe("");
      expect(subcommands(counting.counters)).toContain("add");
      expect(counting.counters.effects).toEqual(["repository:project", "git:add"]);
      expect(yield* stagedPaths(database, yield* checkout(database))).toEqual(["added.txt"]);

      const [outcome] = yield* gitOutcomes(database);
      expect(outcome?.status).toBe("ok");
      const retained = parseGitAddResult(
        outcome?.record,
        yield* expectation(database, ["added.txt"]),
      );
      expect(retained?.paths).toEqual(["added.txt"]);
      expect(retained?.checkout.worktreeName).toBe(null);
      // Staging moves the index and nothing else.
      expect(retained?.before.branch).toBe(retained?.after.branch);
      expect(retained?.before.commit).toBe(retained?.after.commit);
      expect(retained?.before.headTree).toBe(retained?.after.headTree);
      expect(retained?.before.indexTree).not.toBe(retained?.after.indexTree);
    });
  });

  it("stages an array in the order it was written, repetitions included", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const paths = ["nested/note.md", "which.txt", "nested/note.md"];
      yield* runDocument(
        database,
        document(
          remote.locator,
          `<File path="which.txt">`,
          "changed",
          "</File>",
          `<File path="nested/note.md">`,
          "revised",
          "</File>",
          `<Git.Add paths={${JSON.stringify(paths)}} />`,
        ),
      );

      expect(yield* stagedPaths(database, yield* checkout(database))).toEqual([
        "nested/note.md",
        "which.txt",
      ]);
      const [outcome] = yield* gitOutcomes(database);
      const retained = parseGitAddResult(outcome?.record, yield* expectation(database, paths));
      // What the document wrote, not what Git made of it.
      expect(retained?.paths).toEqual(paths);
    });
  });

  it("reads a string and its one-element array the same way", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const written = ["string", "array"] as const;
      const trees: string[] = [];
      for (const form of written) {
        const database = yield* createRun({ runId: form });
        yield* runDocument(
          database,
          document(
            remote.locator,
            `<File path="added.txt">`,
            "fresh",
            "</File>",
            form === "string"
              ? `<Git.Add paths="added.txt" />`
              : `<Git.Add paths={["added.txt"]} />`,
          ),
        );
        expect(yield* stagedPaths(database, yield* checkout(database))).toEqual(["added.txt"]);
        const [outcome] = yield* gitOutcomes(database);
        const retained = parseGitAddResult(
          outcome?.record,
          yield* expectation(database, ["added.txt"]),
        );
        expect(retained?.paths).toEqual(["added.txt"]);
        trees.push(String(retained?.after.indexTree));
      }
      expect(trees[0]).toBe(trees[1]);
    });
  });

  it("stages a modification and a deletion", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    // No component deletes a file yet, so the deletion is arranged between two
    // executions of one run. The first execution's staging fails, which retains
    // nothing and leaves the run partial; the Workspace fixture then removes the
    // file, and the identical document runs again — which is also what "the
    // operation may run again from the previous retained root" means.
    const source = document(
      remote.locator,
      `<File path="which.txt">`,
      "changed",
      "</File>",
      `<Git.Add paths={["which.txt", "shared.txt"]} />`,
    );

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const inner = denoRepositoryHost();
      const failing = {
        *git(invocation: GitInvocation): Operation<GitOutcome> {
          if (invocation.args[0] === "add") {
            return { code: 1, stdout: "", stderr: "fatal: a fixture refusal\n" };
          }
          return yield* inner.git(invocation);
        },
        useDirectory: inner.useDirectory,
      };

      expect(
        yield* raised(runDocument(database, source, { composition: hosted(failing) })),
      ).not.toBe(undefined);
      expect(yield* gitEvents(database)).toHaveLength(0);

      yield* removeWorkspacePath(database, `${yield* checkout(database)}/shared.txt`);

      const counting = countingHost();
      yield* runDocument(database, source, countingOptions(counting));

      expect(subcommands(counting.counters)).toContain("add");
      expect(yield* stagedPaths(database, yield* checkout(database))).toEqual([
        "shared.txt",
        "which.txt",
      ]);
      expect(yield* gitEvents(database)).toHaveLength(1);
    });
  });

  it("stages only what its pathspecs select", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* runDocument(
        database,
        document(
          remote.locator,
          `<File path="which.txt">`,
          "changed",
          "</File>",
          `<File path="shared.txt">`,
          "also changed",
          "</File>",
          `<Git.Add paths="which.txt" />`,
        ),
      );

      expect(yield* stagedPaths(database, yield* checkout(database))).toEqual(["which.txt"]);
    });
  });

  it("reads `.` as the directory the element was written in", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const nested = yield* createRun({ runId: "nested" });
      yield* runDocument(
        nested,
        document(
          remote.locator,
          `<File path="which.txt">`,
          "changed",
          "</File>",
          `<File path="nested/note.md">`,
          "revised",
          "</File>",
          `<Dir path="nested">`,
          `<Git.Add paths="." />`,
          "</Dir>",
        ),
      );

      // The pathspec is relative to the working directory, so the change above
      // the directory is untouched.
      expect(yield* stagedPaths(nested, yield* checkout(nested))).toEqual(["nested/note.md"]);
      const [outcome] = yield* gitOutcomes(nested);
      const retained = parseGitAddResult(
        outcome?.record,
        yield* expectation(nested, ["."], "/nested"),
      );
      expect(retained?.paths).toEqual(["."]);
      // The checkout is the Repository's; the directory is where Git ran.
      expect(retained?.checkout.checkoutPath).toBe(yield* checkout(nested));

      // The same document at the checkout root stages both, which is what makes
      // the reading above a claim about the working directory.
      const rooted = yield* createRun({ runId: "rooted" });
      yield* runDocument(
        rooted,
        document(
          remote.locator,
          `<File path="which.txt">`,
          "changed",
          "</File>",
          `<File path="nested/note.md">`,
          "revised",
          "</File>",
          `<Git.Add paths="." />`,
        ),
      );
      expect(yield* stagedPaths(rooted, yield* checkout(rooted))).toEqual([
        "nested/note.md",
        "which.txt",
      ]);
    });
  });
});

describe("workflow Git.Add invocation", () => {
  /**
   * A malformed `paths` is refused before anything is staged.
   *
   * The schema refuses most of these on the engine's own terms, which is why
   * the assertion here concerns the run rather than which error arrives:
   * nothing ran, and nothing was recorded. `canonicalPaths()` below is what
   * holds the same line for a caller that reaches the Api directly.
   */
  const MALFORMED = [
    { name: "omits paths", written: `<Git.Add />` },
    { name: "writes an empty pathspec", written: `<Git.Add paths="" />` },
    { name: "writes an empty array", written: `<Git.Add paths={[]} />` },
    { name: "writes an empty array member", written: `<Git.Add paths={["a", ""]} />` },
    { name: "writes a member that is not a string", written: `<Git.Add paths={["a", 1]} />` },
    {
      name: "gives it content",
      written: [`<Git.Add paths="which.txt">`, "text", "</Git.Add>"].join("\n"),
    },
  ];

  for (const { name, written } of MALFORMED) {
    it(`refuses an invocation that ${name}`, function* () {
      const root = yield* useStorageRoot();
      const remote = yield* useBareRemote(REMOTE);

      yield* withStorage(root, function* () {
        const database = yield* createRun();
        const counting = countingHost();
        const failure = yield* raised(
          runDocument(database, document(remote.locator, written), countingOptions(counting)),
        );

        expect(failure).not.toBe(undefined);
        expect(subcommands(counting.counters)).not.toContain("add");
        expect(yield* gitEvents(database)).toHaveLength(0);
      });
    });
  }

  it("canonicalizes a string and refuses everything a pathspec is not", function* () {
    expect(canonicalPaths("which.txt")).toEqual(["which.txt"]);
    expect(canonicalPaths(["a", "a"])).toEqual(["a", "a"]);
    for (const malformed of [undefined, "", [], ["a", ""], ["a", 1], 1, true, { a: 1 }]) {
      const refused = yield* raised(
        // deno-lint-ignore require-yield
        (function* () {
          return canonicalPaths(malformed as Json);
        })(),
      );
      expect(causedBy(refused, isGitFailure)?.reason).toBe("invalid-invocation");
    }
  });
});

describe("workflow Git.Add selection", () => {
  beforeEach(journalBeforeEach(OWNER));
  it("stages inside the linked Worktree the working directory selects", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* runDocument(
        database,
        document(
          remote.locator,
          `<Worktree name="implementation" branch="feature/new" as="worktree" />`,
          "<Dir path={worktree}>",
          `<File path="added.txt">`,
          "fresh",
          "</File>",
          `<Git.Add paths="added.txt" />`,
          "</Dir>",
        ),
      );

      const [worktree] = yield* retainedWorktrees(database, "project");
      expect(yield* stagedPaths(database, String(worktree?.checkoutPath))).toEqual(["added.txt"]);
      // The Repository's own checkout staged nothing.
      expect(yield* stagedPaths(database, yield* checkout(database))).toEqual([]);

      const [outcome] = yield* gitOutcomes(database);
      const identity = Object(Reflect.get(Object(outcome?.record), "checkout"));
      expect(identity.worktreeName).toBe("implementation");
      expect(identity.checkoutPath).toBe(worktree?.checkoutPath);
    });
  });

  it("reads `.` inside a linked Worktree's own subdirectory", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* runDocument(
        database,
        document(
          remote.locator,
          `<Worktree name="implementation" branch="feature/new" as="worktree" />`,
          "<Dir path={worktree}>",
          `<File path="which.txt">`,
          "changed",
          "</File>",
          `<File path="nested/note.md">`,
          "revised",
          "</File>",
          `<Dir path="nested">`,
          `<Git.Add paths="." />`,
          "</Dir>",
          "</Dir>",
        ),
      );

      const [worktree] = yield* retainedWorktrees(database, "project");
      expect(yield* stagedPaths(database, String(worktree?.checkoutPath))).toEqual([
        "nested/note.md",
      ]);
    });
  });

  it("fails on a working directory inside no checkout, without staging", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const counting = countingHost();
      const failure = yield* raised(
        runDocument(
          database,
          document(remote.locator, `<Dir path="/somewhere">`, `<Git.Add paths="." />`, "</Dir>"),
          countingOptions(counting),
        ),
      );

      expect(causedBy(failure, isAdmissionFailure)).toBeInstanceOf(GitOperationAdmissionError);
      expect(causedBy(failure, isGitFailure)).toBe(undefined);
      expect(subcommands(counting.counters)).not.toContain("add");
      expect(yield* gitEvents(database)).toHaveLength(0);
    });
  });

  it("gives a forged Repository context no admission to stage", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    const source = [
      `<Repository name="project" url="${remote.locator}" as="repository" />`,
      "<Dir path={repository}>",
      `<Git.Add paths="which.txt" />`,
      "</Dir>",
    ].join("\n");

    yield* withStorage(root, function* () {
      const unretained = yield* createRun({ runId: "ghost" });
      const counting = countingHost();
      const ghost = yield* raised(runForged(unretained, FORGED, source, countingOptions(counting)));
      expect(causedBy(ghost, isAdmissionFailure)).toBeInstanceOf(GitOperationAdmissionError);
      expect(yield* gitEvents(unretained)).toHaveLength(0);

      // A real name carrying a substituted member is refused for the member.
      const substituted = yield* createRun({ runId: "substituted" });
      const failure = yield* raised(
        runForged(substituted, { ...FORGED, name: "project" }, source, countingOptions(counting)),
      );
      expect(causedBy(failure, isAdmissionFailure)).toBeInstanceOf(GitOperationAdmissionError);
      expect(yield* retainedRepositories(substituted)).toHaveLength(1);
      expect(yield* gitEvents(substituted)).toHaveLength(0);
      expect(subcommands(counting.counters)).not.toContain("add");
    });
  });

  it("fails outside a Repository, past every region", function* () {
    const root = yield* useStorageRoot();

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const printed = yield* raised(
        runDocument(
          database,
          ["<PrintErrors>", `<Git.Add paths="." />`, "", "later", "</PrintErrors>"].join("\n"),
        ),
      );

      expect(causedBy(printed, isAdmissionFailure)).toBeInstanceOf(GitOperationAdmissionError);
      expect(yield* gitEvents(database)).toHaveLength(0);
    });
  });

  it("does not turn a missing provider into a refusal", function* () {
    const failure = yield* raised(
      scoped(function* () {
        yield* useCompositionComponents();
        yield* RepositoryContext.around({ current: () => FORGED }, { at: "min" });
        return yield* collect(
          yield* execute({
            ...inlineSource(`<Git.Add paths="." />`),
            stream: yield* useJournalStream("<eval>"),
          }),
        );
      }),
    );

    expect(causedBy(failure, isProviderError)).toBeInstanceOf(GitCompositionProviderError);
    expect(causedBy(failure, isGitFailure)).toBe(undefined);
  });

  it("is an ordinary default a nested registration shadows", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const counting = countingHost();
      const output = yield* scoped(function* () {
        yield* gitPluginAdmissions();
        return yield* withWorkflowWorkspace(
          database,
          scoped(function* () {
            yield* registerComponents([
              {
                name: "Git.Add",
                origin: "test",
                props: { type: "object", additionalProperties: true },
                // deno-lint-ignore require-yield
                *fn(): Operation<string> {
                  return "shadowed";
                },
              },
            ]);
            return yield* collect(
              yield* execute({
                ...inlineSource(document(remote.locator, `<Git.Add paths="." />`)),
                stream: database.journal,
              }),
            );
          }),
          { attachments: [gitWorkspaceAttachment(countingOptions(counting))] },
        );
      });

      expect(String(output)).toContain("shadowed");
      expect(yield* gitEvents(database)).toHaveLength(0);
      expect(subcommands(counting.counters)).not.toContain("add");
    });
  });
});

describe("workflow Git.Add refusals", () => {
  /**
   * The four conditions a document can act on, driven through real Git.
   *
   * Each is something the pathspecs themselves caused, and each arrives as a
   * fixed word rather than as whatever Git printed: the sentence a document sees
   * names the condition and never the path that produced it.
   */
  const REFUSALS = [
    {
      name: "a pathspec that matched nothing",
      written: `<Git.Add paths="missing.txt" />`,
      reason: "unmatched-pathspec",
      sentence: "matched no files",
    },
    {
      name: "a pathspec the repository ignores",
      written: `<Git.Add paths="ignored.txt" />`,
      reason: "ignored-pathspec",
      sentence: "no force control",
    },
    {
      name: "a pathspec outside the checkout",
      written: `<Git.Add paths="../escape.txt" />`,
      reason: "outside-checkout-pathspec",
      sentence: "leave the checkout",
    },
    {
      name: "a pathspec whose magic is invalid",
      written: `<Git.Add paths=":(bogus)which.txt" />`,
      reason: "invalid-pathspec-magic",
      sentence: "invalid Git pathspec magic",
    },
    // Git prints the pathspec inside its own diagnostic, so a document can write
    // one condition's wording into another condition's message. What the run
    // reports is the condition that happened, not the text that was written.
    {
      name: "a pathspec outside the checkout that reads like another condition",
      written: `<Git.Add paths="../did not match any files" />`,
      reason: "outside-checkout-pathspec",
      sentence: "leave the checkout",
    },
    {
      name: "invalid magic that reads like another condition",
      written: `<Git.Add paths=":(did not match any files)which.txt" />`,
      reason: "invalid-pathspec-magic",
      sentence: "invalid Git pathspec magic",
    },
    // A pathspec is any non-empty string, newlines included, and Git embeds it
    // verbatim — so this one's diagnostic spans two lines and is still one
    // message. Nothing about the component rejects or respells it.
    {
      name: "a pathspec that matched nothing and holds a newline",
      written: `<Git.Add paths={${JSON.stringify("missing\nfile")}} />`,
      reason: "unmatched-pathspec",
      sentence: "matched no files",
    },
  ];

  for (const { name, written, reason, sentence } of REFUSALS) {
    it(`refuses ${name}`, function* () {
      const root = yield* useStorageRoot();
      const remote = yield* useBareRemote(REMOTE);

      yield* withStorage(root, function* () {
        const database = yield* createRun();
        const counting = countingHost();
        const failure = yield* raised(
          runDocument(
            database,
            document(
              remote.locator,
              `<File path="ignored.txt">`,
              "ignored content",
              "</File>",
              written,
            ),
            countingOptions(counting),
          ),
        );

        const refusal = causedBy(failure, isGitFailure);
        expect(refusal?.reason).toBe(reason);
        expect(refusal?.operation).toBe("<Git.Add>");
        expect(String(refusal)).toContain(sentence);
        // The sentence says which condition happened, not what was written or
        // what Git found.
        expect(String(refusal)).not.toContain("fatal");
        expect(String(refusal)).not.toContain(tmpdir());

        // A refusal is the effect's failed outcome, and Git really ran.
        expect(subcommands(counting.counters)).toContain("add");
        const [outcome] = yield* gitOutcomes(database);
        expect(outcome?.status).toBe("err");
        expect(yield* stagedPaths(database, yield* checkout(database))).toEqual([]);
      });
    });
  }

  it("keeps nothing a refused command had already staged", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      // Native Git stages what it matched before refusing an ignored path, so
      // this is the case where all-or-none is the effect's doing rather than
      // Git's: the file that would have been staged must not be.
      const failure = yield* raised(
        runDocument(
          database,
          document(
            remote.locator,
            `<File path="added.txt">`,
            "fresh",
            "</File>",
            `<File path="ignored.txt">`,
            "ignored content",
            "</File>",
            `<Git.Add paths={["added.txt", "ignored.txt"]} />`,
          ),
        ),
      );

      expect(causedBy(failure, isGitFailure)?.reason).toBe("ignored-pathspec");
      expect(yield* stagedPaths(database, yield* checkout(database))).toEqual([]);
    });
  });
});

/**
 * A pathspec has to survive the way to Git unchanged.
 *
 * A JavaScript string is UTF-16 code units, and an unpaired surrogate is one a
 * document can write. The way to Git is UTF-8 — a process argument list — and
 * encoding an unpaired surrogate there replaces it with U+FFFD, so Git would
 * receive a different string from the one the run retained. The checkout below
 * really holds a U+FFFD-named file, which is what makes the substitution
 * observable rather than theoretical: it would have been staged.
 */
describe("workflow Git.Add pathspec text", () => {
  const REPLACEMENT = "\ufffd";

  /** A checkout holding a file whose name is the character a surrogate becomes. */
  function holding(locator: string, ...lines: string[]): string {
    return document(
      locator,
      `<File path={${JSON.stringify(REPLACEMENT)}}>`,
      "replacement",
      "</File>",
      ...lines,
    );
  }

  for (const [name, surrogate] of [
    ["a leading surrogate", "\ud800"],
    ["a trailing surrogate", "\udc00"],
  ] as const) {
    it(`refuses a pathspec holding ${name}`, function* () {
      const root = yield* useStorageRoot();
      const remote = yield* useBareRemote(REMOTE);

      yield* withStorage(root, function* () {
        const database = yield* createRun();
        const counting = countingHost();
        const failure = yield* raised(
          runDocument(
            database,
            holding(remote.locator, `<Git.Add paths={${JSON.stringify(surrogate)}} />`),
            countingOptions(counting),
          ),
        );

        expect(causedBy(failure, isGitFailure)?.reason).toBe("invalid-invocation");
        expect(String(causedBy(failure, isGitFailure))).toContain("unpaired surrogate");
        // Nothing ran, nothing was recorded, and the file that would have been
        // staged in its place is untouched.
        expect(subcommands(counting.counters)).not.toContain("add");
        expect(yield* gitEvents(database)).toHaveLength(0);
        expect(yield* stagedPaths(database, yield* checkout(database))).toEqual([]);
      });
    });
  }

  it("refuses one reaching the Api directly, not only one a document wrote", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const counting = countingHost();
      let refused: unknown;

      const output = yield* scoped(function* () {
        yield* gitPluginAdmissions();
        return yield* withWorkflowWorkspace(
          database,
          scoped(function* () {
            yield* registerComponents([
              {
                name: "Probe",
                origin: "test",
                props: { type: "object", additionalProperties: false },
                *fn(): Operation<string> {
                  const repository = yield* currentRepository();
                  if (repository === undefined) {
                    throw new Error("the probe was written outside a Repository");
                  }
                  refused = yield* raised(
                    Git.operations.add({
                      repository,
                      workingDirectory: yield* cwd(),
                      paths: ["\ud800"],
                    }),
                  );
                  return "";
                },
              },
            ]);
            return yield* collect(
              yield* execute({
                ...inlineSource(holding(remote.locator, "<Probe />")),
                stream: database.journal,
              }),
            );
          }),
          { attachments: [gitWorkspaceAttachment(countingOptions(counting))] },
        );
      });

      expect(String(output).trim()).toBe("");
      expect(causedBy(refused, isGitFailure)?.reason).toBe("invalid-invocation");
      expect(subcommands(counting.counters)).not.toContain("add");
      expect(yield* gitEvents(database)).toHaveLength(0);
      expect(yield* stagedPaths(database, yield* checkout(database))).toEqual([]);
    });
  });

  it("stages the file a well-formed replacement character names", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      // The positive control: U+FFFD is ordinary text, and the refusals above
      // are about the string that would silently become it.
      yield* runDocument(
        database,
        holding(remote.locator, `<Git.Add paths={${JSON.stringify(REPLACEMENT)}} />`),
      );

      expect(yield* stagedPaths(database, yield* checkout(database))).toEqual([REPLACEMENT]);
      const [outcome] = yield* gitOutcomes(database);
      expect(outcome?.status).toBe("ok");
      const retained = parseGitAddResult(
        outcome?.record,
        yield* expectation(database, [REPLACEMENT]),
      );
      expect(retained?.paths).toEqual([REPLACEMENT]);
    });
  });
});

/**
 * Admission takes a snapshot, and the snapshot is what runs.
 *
 * A caller's array is the caller's object, and this operation suspends several
 * times before Git is spawned. If any step read that array again instead of what
 * admission returned, a request could be admitted as one thing and performed as
 * another — including as an unpaired surrogate that had already been refused.
 *
 * The mutation lands at a real point in the operation rather than at a guessed
 * moment: the host performs it when Git reads the index tree, which is the last
 * command before the staging itself and long after the effect's identity was
 * built.
 */
describe("workflow Git.Add request ownership", () => {
  it("performs the pathspecs it admitted, not what the caller changed them to", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);
    const replacement = "�";
    const mutable = ["original.txt"];
    let synchronized = false;

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const inner = denoRepositoryHost();
      const counting = countingHost({
        *git(invocation: GitInvocation): Operation<GitOutcome> {
          if (invocation.args[0] === "write-tree" && !synchronized) {
            synchronized = true;
            mutable[0] = "\ud800";
          }
          return yield* inner.git(invocation);
        },
        useDirectory: inner.useDirectory,
      });

      yield* scoped(function* () {
        yield* gitPluginAdmissions();
        return yield* withWorkflowWorkspace(
          database,
          scoped(function* () {
            yield* registerComponents([
              {
                name: "Probe",
                origin: "test",
                props: { type: "object", additionalProperties: false },
                *fn(): Operation<string> {
                  const repository = yield* currentRepository();
                  if (repository === undefined) {
                    throw new Error("the probe was written outside a Repository");
                  }
                  yield* Git.operations.add({
                    repository,
                    workingDirectory: yield* cwd(),
                    paths: mutable,
                  });
                  return "";
                },
              },
            ]);
            return yield* collect(
              yield* execute({
                ...inlineSource(
                  document(
                    remote.locator,
                    `<File path="original.txt">`,
                    "fresh",
                    "</File>",
                    `<File path={${JSON.stringify(replacement)}}>`,
                    "replacement",
                    "</File>",
                    "<Probe />",
                  ),
                ),
                stream: database.journal,
              }),
            );
          }),
          { attachments: [gitWorkspaceAttachment(countingOptions(counting))] },
        );
      });

      // The premise: the caller's array really changed, at a point the operation
      // really reached.
      expect(synchronized).toBe(true);
      expect(mutable).toEqual(["\ud800"]);

      // Git received what was admitted.
      const staging = counting.counters.commands.find((command) => command[0] === "add");
      expect(staging).toEqual(["add", "--", "original.txt"]);

      // And staged it. The file a substituted surrogate would have named is
      // sitting right there, untouched.
      expect(yield* stagedPaths(database, yield* checkout(database))).toEqual(["original.txt"]);

      // The retained result and the effect's own identity say the same thing.
      const [outcome] = yield* gitOutcomes(database);
      expect(outcome?.status).toBe("ok");
      const retained = parseGitAddResult(
        outcome?.record,
        yield* expectation(database, ["original.txt"]),
      );
      expect(retained?.paths).toEqual(["original.txt"]);

      const [repository] = yield* retainedRepositories(database);
      const record = repository?.record;
      if (record === undefined) {
        throw new Error("the run retained no repository");
      }
      const [event] = yield* gitEvents(database);
      expect(event?.type === "yield" ? event.description.configuration : undefined).toBe(
        gitOperationFingerprint([
          record.name,
          record.locatorFingerprint,
          record.requestedBase,
          record.creationCommit,
          record.primaryBranch,
          record.objectFormat,
          record.checkoutPath,
          record.checkoutPath,
          "original.txt",
        ]),
      );
    });
  });
});

/** What a watched `git` child reported about its own lifetime. */
interface WatchedChildren {
  /** Resolves once a watched child has been spawned. */
  readonly spawned: Operation<void>;
  /** Handed to the host, which forwards it to the one place a child exists. */
  readonly observe: NonNullable<GitInvocation["observe"]>;
  observed(): number;
  /** Whether every observed child has closed both of its pipes. */
  closed(): boolean;
  /** Whether any observed process is still running. */
  alive(): boolean;
}

/**
 * Watch the real children one invocation spawns.
 *
 * The production host forwards this to `runProcess`, which calls it with the
 * child as it is spawned — the only point at which a case can see the process a
 * command really started. A wrapper around the host sees the call and its
 * answer and never the child between them, so residue observed afterwards
 * cannot tell an interrupted command from one that never began.
 */
function watchChildren(): WatchedChildren {
  const pids: number[] = [];
  let count = 0;
  let closes = 0;
  const first = withResolvers<void>();
  return {
    spawned: first.operation,
    observe(child): void {
      count += 1;
      if (child.pid !== undefined) {
        pids.push(child.pid);
      }
      child.on("close", () => {
        closes += 1;
      });
      first.resolve();
    },
    observed: () => count,
    closed: () => count > 0 && closes === count,
    alive: () =>
      pids.some((pid) => {
        try {
          // Signal 0 asks the operating system whether the process is there.
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      }),
  };
}

/**
 * A script that reports it ran and then waits.
 *
 * What makes a child cut deterministic: the marker says the command really
 * reached this point, and the wait keeps it there until the halt arrives. The
 * process group teardown is what ends it.
 */
function* waitingScript(path: string, marker: string): Operation<void> {
  yield* writeTextFile(path, `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nsleep 120\n`);
  yield* until(chmod(path, 0o755));
}

/** Wait until this path is there, or say what never appeared. */
function* appears(path: string): Operation<void> {
  const deadline = Date.now() + 30_000;
  while (!(yield* exists(path))) {
    if (Date.now() > deadline) {
      throw new Error(`${path} never appeared`);
    }
    yield* sleep(25);
  }
}

/**
 * What a native `add` costs, and what happens when it is cut.
 *
 * Both subjects need the invocation itself: one asks which condition an exit
 * this provider has no word for is classified as, and the other asks what
 * became of the process that exit would have come from. Neither is visible to a
 * caller holding the published repository handle, which sees a method and its
 * answer and never the child between them.
 */
describe("what a native Add classifies to, and what an interrupted one leaves", () => {
  it("classifies an exit it has no word for as an infrastructure condition", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);
    const source = document(remote.locator, `<Git.Add paths="which.txt" />`);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const inner = denoRepositoryHost();
      // An exit with none of the diagnostics this provider reads, which is
      // exactly the case a classification must not invent a refusal for.
      const unclassified = {
        *git(invocation: GitInvocation): Operation<GitOutcome> {
          if (invocation.args[0] === "add") {
            return { code: 128, stdout: "", stderr: "fatal: something else entirely\n" };
          }
          return yield* inner.git(invocation);
        },
        useDirectory: inner.useDirectory,
      };

      const error = yield* raised(
        runDocument(database, source, { composition: hosted(unclassified) }),
      );
      // Named by what this provider was doing, and nothing Git printed travels
      // with it — so a reader is told the run is untouched rather than given a
      // refusal the condition does not support.
      expect(error instanceof GitOperationInfrastructureError).toBe(true);
      expect(String(error)).toContain("no word for");
      expect(String(error)).not.toContain("something else entirely");
      expect(yield* gitEvents(database)).toHaveLength(0);
    });
  });

  it("joins an interrupted Add child's close before the operation settles", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);
    const home = yield* useTempDirectory("xmd-add-interrupt-");
    const marker = join(home, "add-ran");
    const script = join(home, "waiting-hook");
    yield* waitingScript(script, marker);
    const watched = watchChildren();
    const source = document(remote.locator, `<Git.Add paths="which.txt" />`);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const inner = denoRepositoryHost();
      // `git add` runs no hook, so the child that waits is made to wait by a
      // `core.fsmonitor` program: it is consulted before the index is written,
      // and it holds the pipes the parent inherited.
      const held = {
        *git(invocation: GitInvocation): Operation<GitOutcome> {
          if (invocation.args[0] === "add") {
            return yield* inner.git({
              ...invocation,
              args: ["-c", `core.fsmonitor=${script}`, ...invocation.args],
              observe: watched.observe,
            });
          }
          return yield* inner.git(invocation);
        },
        useDirectory: inner.useDirectory,
      };

      yield* scoped(function* () {
        const task = yield* spawn(() =>
          runDocument(database, source, { composition: hosted(held) }),
        );
        // The marker says the descendant really ran and is holding the pipes.
        yield* appears(marker);
        yield* watched.spawned;
        yield* task.halt();
      });

      // The child this operation started closed before it settled, and no
      // outcome was retained for work it never finished.
      expect(watched.observed() > 0).toBe(true);
      expect(watched.closed()).toBe(true);
      expect(watched.alive()).toBe(false);
      expect(yield* gitEvents(database)).toHaveLength(0);
    });
  });
});
