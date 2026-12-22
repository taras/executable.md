/**
 * Tier WF — what a `<Repository>` replays, refuses and leaves behind.
 *
 * Every replay here happens after the remote has been deleted, so what
 * continues the run is what the run retained or nothing does. The discriminating
 * observations are the Git subcommands a run issued — a replay that clones did
 * the work again — and the composition events in the journal, which say whether
 * an effect was appended a second time. Rendered text proves neither: an
 * element's own expansion is journaled too.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { ensure, resource, scoped, sleep, spawn, suspend, until, withResolvers } from "effection";
import type { Operation } from "effection";
import { readdirSync } from "node:fs";
import {
  chmod,
  mkdtemp,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import type { FileHandle } from "node:fs/promises";
import { exists, lstat, readTextFile, writeTextFile } from "@effectionx/fs";
import { tmpdir } from "node:os";
import process from "node:process";
import { join } from "node:path";
import { StaleInputError } from "@executablemd/durable-streams";
import {
  RepositoryCompositionError,
  RepositoryStaleStateError,
} from "../../../../packages/git/src/composition/errors.ts";
import type { WorkflowRunDatabase } from "../../src/storage/api.ts";
import { exportTree, importTree } from "../../src/git/materialize.ts";
import { useScratchDirectory } from "../../src/git/scratch.ts";
import { denoRepositoryHost } from "../../../../packages/git/src/deno/composition/host.ts";
import { writeMetadata } from "../../../../packages/git/src/deno/run-composition/checkouts.ts";
import { metadataOf } from "../../../../packages/git/src/deno/run-composition/checkout-layout.ts";
import { METADATA_VERSION } from "../../../../packages/git/src/deno/run-composition/metadata.ts";
import type { ManagedRepositoryMetadata } from "../../../../packages/git/src/deno/run-composition/metadata.ts";
import type {
  GitInvocation,
  GitOutcome,
} from "../../../../packages/git/src/deno/composition/host.ts";
import { transactWorkspaceRoots } from "../../src/deno/workspace/private.ts";
import type { DenoWorkspaceFilesystem } from "../../src/deno/workspace/filesystem.ts";
import { throwWorkspaceFilesystemFailure } from "../../src/deno/workspace/errors.ts";
import { createRun, runPath, tamper, useStorageRoot, withStorage } from "../support/storage.ts";
import { git, useBareRemote } from "../../../../packages/git/tests/support/git-remotes.ts";
import {
  causedBy,
  compositionEvents,
  countingHost,
  countingOptions,
  hosted,
  linkWorkspacePath,
  raised,
  removeWorkspacePath,
  replaceWorkspaceTree,
  retainedRepositories,
  retainedWorktrees,
  runDocument,
  subcommands,
  survivingRoots,
  workspaceEntry,
  workspaceText,
  writeWorkspaceFile,
} from "./support/composition.ts";
import {
  committedCompositionEvents,
  compositionResults,
  committedRoot,
  changedExactlyOne,
  damageCheckoutPath,
  dropRootClose,
  isStale,
  latestRoot,
  publishedRoots,
  REMOTE,
  source,
  substitute,
} from "./support/replay.ts";

describe("workflow Repository replay", () => {
  it("reattaches a partial run without recreating anything", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* runDocument(database, source(remote.locator));

      const before = (yield* compositionEvents(database)).length;
      expect(before).toBe(2);
      const [repository] = yield* retainedRepositories(database);
      const [worktree] = yield* retainedWorktrees(database, "project");

      dropRootClose(runPath(root, "release-1.4"));
      // Nothing outside the run's database survives: no remote to clone from,
      // and every materialization the first execution used is already gone.
      yield* remote.remove();

      const counting = countingHost();
      const output = yield* runDocument(
        database,
        source(remote.locator),
        countingOptions(counting),
      );

      expect(String(output)).toContain("inside: first");
      expect(subcommands(counting.counters)).not.toContain("clone");
      expect(subcommands(counting.counters)).not.toContain("worktree");
      expect((yield* compositionEvents(database)).length).toBe(before);

      // Attachment still happened, and it is what rebuilt the facade.
      expect(counting.counters.attachments).toEqual([
        "repository:project",
        "worktree:implementation",
      ]);

      const [repositoryAgain] = yield* retainedRepositories(database);
      const [worktreeAgain] = yield* retainedWorktrees(database, "project");
      expect(repositoryAgain?.record).toEqual(repository?.record);
      expect(worktreeAgain).toEqual(worktree);
      expect(yield* survivingRoots(counting.counters)).toEqual([]);
    });
  });

  it("attaches nothing when the root result is already recorded", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const first = yield* runDocument(database, source(remote.locator));

      yield* remote.remove();

      const counting = countingHost();
      const replayed = yield* runDocument(
        database,
        source(remote.locator),
        countingOptions(counting),
      );

      expect(String(replayed)).toBe(String(first));
      expect(counting.counters.commands).toEqual([]);
      expect(counting.counters.roots).toEqual([]);
      expect(counting.counters.effects).toEqual([]);
      expect(counting.counters.attachments).toEqual([]);
    });
  });

  it("fails closed when the retained checkout is gone", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* runDocument(database, source(remote.locator));
      const [repository] = yield* retainedRepositories(database);

      dropRootClose(runPath(root, "release-1.4"));
      yield* removeWorkspacePath(database, repository?.record.checkoutPath ?? "");

      const counting = countingHost();
      const failure = yield* raised(
        runDocument(database, source(remote.locator), countingOptions(counting)),
      );

      const stale = causedBy(failure, isStale);
      expect(stale?.subject).toBe('repository "project"');
      // A durability failure, so no printing boundary may downgrade it.
      expect(stale).toBeInstanceOf(StaleInputError);
      // Nothing was recloned to make the run continue.
      expect(subcommands(counting.counters)).not.toContain("clone");
      expect(yield* survivingRoots(counting.counters)).toEqual([]);
    });
  });

  it("fails closed when the retained record no longer matches", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* runDocument(database, source(remote.locator));

      dropRootClose(runPath(root, "release-1.4"));
      tamper(runPath(root, "release-1.4"), (raw) => {
        raw
          .prepare("UPDATE workspace_repositories SET creation_commit = ? WHERE name = ?")
          .run("0000000000000000000000000000000000000000", "project");
      });

      const counting = countingHost();
      const failure = yield* raised(
        runDocument(database, source(remote.locator), countingOptions(counting)),
      );

      expect(causedBy(failure, isStale)?.subject).toBe('repository "project"');
      expect(subcommands(counting.counters)).not.toContain("clone");
    });
  });

  it("stops a stale run before its children and its later siblings", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* runDocument(database, source(remote.locator));
      const [repository] = yield* retainedRepositories(database);

      dropRootClose(runPath(root, "release-1.4"));
      yield* removeWorkspacePath(database, repository?.record.checkoutPath ?? "");

      const failure = yield* raised(
        runDocument(
          database,
          [
            "<PrintErrors>",
            `<Repository name="project" url="${remote.locator}">`,
            "child marker",
            "</Repository>",
            "later sibling marker",
            "</PrintErrors>",
          ].join("\n"),
        ),
      );

      // `<PrintErrors>` covers the region and still does not print this: a
      // durability failure is not a decision about what the document reports.
      expect(causedBy(failure, isStale)).toBeInstanceOf(RepositoryStaleStateError);
    });
  });
});

describe("workflow Repository effect transaction", () => {
  it("leaves the frontier untouched when retention fails part-way", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);
    const path = runPath(root, "release-1.4");

    yield* withStorage(
      root,
      function* () {
        const database = yield* createRun();
        const events = committedCompositionEvents(path);
        const rootBefore = committedRoot(path);

        const counting = countingHost();
        const failure = yield* raised(
          runDocument(
            database,
            `<Repository name="project" url="${remote.locator}" as="repository" />`,
            countingOptions(counting),
          ),
        );

        expect(failure).not.toBe(undefined);
        // The import got as far as the repository's own files, which land after
        // its `.git` administration: the failure is genuinely part-way through.
        expect(subcommands(counting.counters)).toContain("clone");

        // Nothing crossed the boundary. No metadata, no new root, no event.
        expect(yield* retainedRepositories(database)).toHaveLength(0);
        expect(committedCompositionEvents(path)).toBe(events);
        expect(committedRoot(path)).toBe(rootBefore);
        expect(yield* survivingRoots(counting.counters)).toEqual([]);
      },
      {
        decorateFilesystem: (filesystem: DenoWorkspaceFilesystem) => ({
          ...filesystem,
          *writeFile(target: string, content: string | Uint8Array, mode?: number) {
            if (target.endsWith("/which.txt")) {
              return throwWorkspaceFilesystemFailure(
                Object.assign(new Error("refused"), {
                  name: "WorkspaceFsError",
                  code: "EACCES",
                }),
              );
            }
            yield* filesystem.writeFile(target, content, mode);
          },
        }),
      },
    );
  });

  it("leaves the frontier untouched when a blocked Git command is halted", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);
    const path = runPath(root, "release-1.4");

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const events = committedCompositionEvents(path);
      const rootBefore = committedRoot(path);

      const inner = denoRepositoryHost();
      const blocked = withResolvers<void>();
      const roots: string[] = [];
      const host = {
        *git(invocation: GitInvocation): Operation<GitOutcome> {
          if (invocation.args[0] === "clone") {
            blocked.resolve();
            yield* suspend();
          }
          return yield* inner.git(invocation);
        },
        *useDirectory(): Operation<string> {
          const directory = yield* inner.useDirectory();
          roots.push(directory);
          return directory;
        },
      };

      yield* scoped(function* () {
        const task = yield* spawn(() =>
          runDocument(
            database,
            `<Repository name="project" url="${remote.locator}" as="repository" />`,
            { composition: hosted(host) },
          ),
        );
        yield* blocked.operation;
        yield* task.halt();
      });

      expect(yield* retainedRepositories(database)).toHaveLength(0);
      expect(committedCompositionEvents(path)).toBe(events);
      expect(committedRoot(path)).toBe(rootBefore);
      const surviving: string[] = [];
      for (const directory of roots) {
        if (yield* exists(directory)) {
          surviving.push(directory);
        }
      }
      expect(surviving).toEqual([]);
    });
  });
});

describe("workflow Repository refusal durability", () => {
  it("fails the run on a refusal, leaving one err outcome and the root unmoved", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);
    const path = runPath(root, "release-1.4");

    yield* withStorage(root, function* () {
      const database = yield* createRun();

      // One Repository that succeeds, then one that refuses. The successful one
      // is what makes the claim discriminating: this run does publish a root,
      // so "no root moved" is about the refusal rather than about a run that
      // never wrote anything.
      let rendered = "";
      let failure: unknown;
      try {
        rendered = String(
          yield* runDocument(
            database,
            [
              `<Repository name="project" url="${remote.locator}" />`,
              `<Repository name="second" url="${remote.locator}" base="no-such-ref" />`,
              "",
              "later sibling marker",
            ].join("\n"),
          ),
        );
      } catch (error) {
        failure = error;
      }

      // Written plainly, so the refusal is what it is: a failure of the run,
      // reported with the fixed word, with nothing after it executed.
      expect(failure).toBeInstanceOf(RepositoryCompositionError);
      expect(String(failure)).toContain("does not name a commit");
      expect(rendered).not.toContain("later sibling marker");

      // And retained as a failure. This is the claim the plan makes: the run's
      // own history says the operation did not succeed.
      const results = yield* compositionResults(database);
      expect(results).toHaveLength(2);
      expect(results[0]?.status).toBe("ok");
      expect(results[1]?.status).toBe("err");
      expect(results[1]?.name).toBe("RepositoryCompositionRefusal:unresolved-base");

      // The diagnostic the journal carries is the component's own sentence:
      // nothing Git printed, no locator, no host path.
      expect(results[1]?.message).toContain("could not be prepared");
      expect(results[1]?.message).not.toContain(remote.locator);

      // Exactly one root was published, by the effect that succeeded. A refusal
      // that had published its own would leave a second, and the run would be
      // pointing at a Workspace no successful effect produced.
      expect(publishedRoots(path)).toBe(1);
      expect(committedRoot(path)).toBe(latestRoot(path));

      // And it retained nothing of its own.
      expect(yield* retainedRepositories(database)).toHaveLength(1);
    });
  });

  it("prints a refusal once inside <PrintErrors> and continues without repeating it", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);
    const path = runPath(root, "release-1.4");

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const rendered = String(
        yield* runDocument(
          database,
          [
            "<PrintErrors>",
            `<Repository name="second" url="${remote.locator}" base="no-such-ref" />`,
            "",
            "later sibling marker",
            "</PrintErrors>",
          ].join("\n"),
        ),
      );

      // The region decided: printed once, and what follows it ran.
      expect(rendered.match(/<!-- ERROR:[^]*?-->/g)).toHaveLength(1);
      expect(rendered).toContain("does not name a commit");
      expect(rendered).toContain("later sibling marker");

      // Printing changed what the document reports and nothing about what was
      // retained: one failed effect, no root published, no row.
      const results = yield* compositionResults(database);
      expect(results).toHaveLength(1);
      expect(results[0]?.status).toBe("err");
      expect(publishedRoots(path)).toBe(0);
      expect(yield* retainedRepositories(database)).toHaveLength(0);
    });
  });

  it("reconstructs the same refusal on replay without reaching a remote", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);
    const path = runPath(root, "release-1.4");
    const document = [
      "<PrintErrors>",
      `<Repository name="project" url="${remote.locator}" base="no-such-ref" />`,
      "</PrintErrors>",
    ].join("\n");

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const first = String(yield* runDocument(database, document));
      const live = yield* compositionResults(database);
      const rootAfterLive = committedRoot(path);

      // Without this the second run replays to the recorded close and performs
      // nothing at all, which would make every claim below vacuously true.
      dropRootClose(path);
      const counting = countingHost();
      const second = String(yield* runDocument(database, document, countingOptions(counting)));

      // The same sentence, from a restored failure rather than a fresh one —
      // and it is a sentence, so neither run is quietly rendering nothing.
      expect(first).toContain("does not name a commit");
      expect(second).toBe(first);

      // Replay performed nothing: no clone, and no second effect appended.
      expect(subcommands(counting.counters)).not.toContain("clone");
      expect(yield* compositionResults(database)).toEqual(live);
      expect(committedRoot(path)).toBe(rootAfterLive);
    });
  });
});

describe("workflow Repository retained integrity", () => {
  it("refuses to join a traversal-shaped path to a materialization root", function* () {
    const root = yield* useStorageRoot();
    const host = join(yield* useStorageRoot(), "materialization");

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const escaped = join(host, "..", "..", "etc");

      // Straight at the join itself, because this is the one operation that
      // turns a retained string into a host location. Every route that reads a
      // damaged row is refused somewhere, but only this proves the refusal is
      // containment rather than some earlier check happening to notice.
      const attempted = yield* transactWorkspaceRoots(database, function* (workspace) {
        return yield* raised(exportTree(workspace.filesystem, host, "/../../etc", "a probe"));
      });
      expect(attempted.ok).toBe(true);
      expect(attempted.ok && attempted.value).toBeInstanceOf(RepositoryStaleStateError);

      const imported = yield* transactWorkspaceRoots(database, function* (workspace) {
        return yield* raised(importTree(workspace.filesystem, host, "/repositories/../../etc"));
      });
      expect(imported.ok).toBe(true);
      expect(imported.ok && imported.value).toBeInstanceOf(RepositoryStaleStateError);

      // And the refusal came before anything was created outside the root.
      expect(yield* exists(escaped)).toBe(false);
      expect(yield* exists(host)).toBe(false);
    });
  });

  it("refuses a traversal-shaped retained path before any host work", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);
    const path = runPath(root, "release-1.4");

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* runDocument(database, `<Repository name="project" url="${remote.locator}" />`);

      // A retained path that is not the one this identity's own path gives it.
      // Concatenated with a materialization root it would name a directory
      // outside the run's own tree entirely.
      dropRootClose(path);
      damageCheckoutPath(path, "project", "/../../etc");

      const counting = countingHost();
      const failure = yield* raised(
        runDocument(
          database,
          [
            "<PrintErrors>",
            `<Repository name="project" url="${remote.locator}">`,
            "child marker",
            "</Repository>",
            "later sibling marker",
            "</PrintErrors>",
          ].join("\n"),
          countingOptions(counting),
        ),
      );

      // Damaged retained state, not a refusal: fatal, and `<PrintErrors>` does
      // not get to downgrade it.
      const stale = causedBy(failure, isStale);
      expect(stale).toBeInstanceOf(RepositoryStaleStateError);
      expect(stale?.subject).toBe('repository "project"');

      // Refused before host work rather than after it: nothing was exported and
      // no Git ran against a path outside the materialization.
      expect(subcommands(counting.counters)).toEqual([]);
      expect(yield* survivingRoots(counting.counters)).toEqual([]);
    });
  });

  it("detects a mutated retained locator before children and later siblings", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);
    const other = yield* useBareRemote({
      commits: [{ message: "other", entries: [{ path: "which.txt", content: "other\n" }] }],
    });
    const path = runPath(root, "release-1.4");

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* runDocument(database, `<Repository name="project" url="${remote.locator}" />`);

      // Only the stored url changes. The fingerprint beside it — the identity
      // every comparison uses — is left as it was, which is what makes this a
      // disagreement rather than a different Repository.
      dropRootClose(path);
      changedExactlyOne(path, "UPDATE workspace_repositories SET locator = ? WHERE name = ?", [
        other.locator,
        "project",
      ]);

      const counting = countingHost();
      const failure = yield* raised(
        runDocument(
          database,
          [
            "<PrintErrors>",
            `<Repository name="project" url="${remote.locator}">`,
            "child marker",
            "</Repository>",
            "later sibling marker",
            "</PrintErrors>",
          ].join("\n"),
          countingOptions(counting),
        ),
      );

      const stale = causedBy(failure, isStale);
      expect(stale).toBeInstanceOf(RepositoryStaleStateError);

      // Nothing ran against the substituted remote, and no child or later
      // sibling reached the document.
      expect(subcommands(counting.counters)).not.toContain("clone");
      expect(String(failure)).not.toContain("child marker");
      expect(String(failure)).not.toContain("later sibling marker");
    });
  });
});

/**
 * Substituting one repository's checkout for another's.
 *
 * The bytes at a retained path are not the run's word by the time they are read
 * back. A valid checkout of a different repository is a perfectly readable Git
 * repository, so attachment that asked only "can Git read this" accepted one
 * identity's retained history against another identity's content: the document
 * carried on restoring recorded reads that no longer described what was there,
 * and every later live effect ran against the substitute.
 *
 * Each of these builds a real, valid checkout that differs from the retained one
 * in exactly one dimension of creation identity, so a passing test says which
 * check caught it rather than that something did.
 */
describe("workflow Repository substituted checkouts", () => {
  /** A host directory holding `tree`, ready to be imported over `workspacePath`. */
  it("refuses a valid checkout of a different repository", function* () {
    const root = yield* useStorageRoot();
    const a = yield* useBareRemote({
      commits: [{ message: "a", entries: [{ path: "which.txt", content: "repository A\n" }] }],
    });
    const b = yield* useBareRemote({
      commits: [{ message: "b", entries: [{ path: "which.txt", content: "repository B\n" }] }],
    });

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const document = [
        `<Repository name="project" url="${a.locator}">`,
        "child marker",
        "</Repository>",
        "later sibling marker",
      ].join("\n");

      yield* runDocument(database, document);
      const [before] = yield* retainedRepositories(database);
      const checkout = before?.record.checkoutPath ?? "";

      const counting = countingHost();
      const staged = yield* substitute(counting.host, checkout, function* (target, home) {
        git(["clone", "--no-hardlinks", "--", b.locator, target], home, home);
      });
      yield* replaceWorkspaceTree(database, staged, checkout);

      // Taken after the substitution, because the fixture publishes a root of
      // its own: what must not move is the frontier the replay finds.
      const frontier = committedRoot(runPath(root, "release-1.4"));
      const events = committedCompositionEvents(runPath(root, "release-1.4"));

      dropRootClose(runPath(root, "release-1.4"));

      const rendered = yield* raised(
        runDocument(
          database,
          ["<PrintErrors>", document, "</PrintErrors>"].join("\n"),
          countingOptions(counting),
        ),
      );

      // Fatal, and fatal past `<PrintErrors>`: a durability failure is not a
      // decision about what the document reports.
      const failure = causedBy(rendered, isStale);
      expect(failure).toBeInstanceOf(RepositoryStaleStateError);
      expect(failure).toBeInstanceOf(StaleInputError);
      expect(failure?.message).toContain("came from a different repository");

      // Nothing ran under it and nothing followed it.
      expect(String(rendered)).not.toContain("child marker");
      expect(String(rendered)).not.toContain("later sibling marker");

      // Nothing was recloned and nothing was repaired.
      expect(subcommands(counting.counters)).not.toContain("clone");
      expect(subcommands(counting.counters)).not.toContain("fetch");
      expect(subcommands(counting.counters)).not.toContain("checkout");
      expect(subcommands(counting.counters)).not.toContain("worktree");

      // The retained record and the frontier are exactly what they were.
      const [after] = yield* retainedRepositories(database);
      expect(after).toEqual(before);
      expect(committedRoot(runPath(root, "release-1.4"))).toBe(frontier);
      expect(committedCompositionEvents(runPath(root, "release-1.4"))).toBe(events);
    });
  });

  it("refuses a checkout wearing the right origin with the wrong history", function* () {
    const root = yield* useStorageRoot();
    const a = yield* useBareRemote({
      commits: [{ message: "a", entries: [{ path: "which.txt", content: "repository A\n" }] }],
    });
    const b = yield* useBareRemote({
      commits: [{ message: "b", entries: [{ path: "which.txt", content: "repository B\n" }] }],
    });

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const document = `<Repository name="project" url="${a.locator}" as="repository" />`;
      yield* runDocument(database, document);
      const [before] = yield* retainedRepositories(database);
      const checkout = before?.record.checkoutPath ?? "";

      // B's content, carrying A's locator as its origin. The url matches and the
      // object format matches; what is missing is A's creation commit.
      const counting = countingHost();
      const staged = yield* substitute(counting.host, checkout, function* (target, home) {
        git(["clone", "--no-hardlinks", "--", b.locator, target], home, home);
        git(["remote", "set-url", "origin", a.locator], target, home);
      });
      yield* replaceWorkspaceTree(database, staged, checkout);
      dropRootClose(runPath(root, "release-1.4"));

      const failure = causedBy(
        yield* raised(runDocument(database, document, countingOptions(counting))),
        isStale,
      );
      expect(failure?.message).toContain("the commit it was created at is not in the checkout");
      expect(subcommands(counting.counters)).not.toContain("clone");
      expect(yield* retainedRepositories(database)).toEqual([before]);
    });
  });

  it("refuses a checkout that names its objects differently", function* () {
    const root = yield* useStorageRoot();
    const a = yield* useBareRemote({
      commits: [{ message: "a", entries: [{ path: "which.txt", content: "repository A\n" }] }],
    });

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const document = `<Repository name="project" url="${a.locator}" as="repository" />`;
      yield* runDocument(database, document);
      const [before] = yield* retainedRepositories(database);
      expect(before?.record.objectFormat).toBe("sha1");
      const checkout = before?.record.checkoutPath ?? "";

      const counting = countingHost();
      const staged = yield* substitute(counting.host, checkout, function* (target, home) {
        git(["init", "--object-format=sha256", "--initial-branch=main", target], home, home);
        git(["remote", "add", "origin", a.locator], target, home);
        yield* until(writeFile(`${target}/which.txt`, "repository A\n"));
        git(["add", "--all", "--", "."], target, home);
        git(["commit", "--message", "impostor"], target, home);
      });
      yield* replaceWorkspaceTree(database, staged, checkout);
      dropRootClose(runPath(root, "release-1.4"));

      const failure = causedBy(
        yield* raised(runDocument(database, document, countingOptions(counting))),
        isStale,
      );
      expect(failure?.message).toContain("names its objects with a different algorithm");
      expect(subcommands(counting.counters)).not.toContain("clone");
    });
  });

  for (const setting of ["bare = true", "worktree = /nowhere"]) {
    it(`reattaches a checkout configured with \`${setting}\``, function* () {
      const root = yield* useStorageRoot();
      const remote = yield* useBareRemote(REMOTE);

      yield* withStorage(root, function* () {
        const database = yield* createRun();
        const document = `<Repository name="project" url="${remote.locator}">child marker</Repository>`;
        yield* runDocument(database, document);
        const [before] = yield* retainedRepositories(database);
        const config = `${before?.record.checkoutPath ?? ""}/.git/config`;
        const written = yield* workspaceText(database, config);
        yield* writeWorkspaceFile(database, config, `${written}\n[core]\n\t${setting}\n`);
        dropRootClose(runPath(root, "release-1.4"));

        const counting = countingHost();
        const rendered = yield* runDocument(database, document, countingOptions(counting));
        expect(String(rendered)).toContain("child marker");
        // It was asked, rather than answered from the journal.
        expect(subcommands(counting.counters)).toContain("config");
        expect(subcommands(counting.counters)).not.toContain("clone");
      });
    });
  }

  it("reports a damaged checkout before a wrong origin, and names no configured URL", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const document = `<Repository name="project" url="${remote.locator}">child marker</Repository>`;
      yield* runDocument(database, document);
      const [before] = yield* retainedRepositories(database);
      const administration = `${before?.record.checkoutPath ?? ""}/.git`;
      const written = yield* workspaceText(database, `${administration}/config`);
      yield* writeWorkspaceFile(
        database,
        `${administration}/config`,
        `${written}\n[remote "origin"]\n\turl = https://someone:hunter2@example.invalid/x.git\n`,
      );
      dropRootClose(runPath(root, "release-1.4"));

      const elsewhere = yield* raised(runDocument(database, document));
      expect(causedBy(elsewhere, isStale)?.message).toContain("came from a different repository");
      expect(String(elsewhere)).not.toContain("hunter2");
      expect(String(elsewhere)).not.toContain("example.invalid");

      yield* removeWorkspacePath(database, `${administration}/HEAD`);
      const counting = countingHost();
      const damaged = yield* raised(runDocument(database, document, countingOptions(counting)));
      expect(causedBy(damaged, isStale)?.message).toContain("no longer a readable Git checkout");
      expect(String(damaged)).not.toContain("child marker");
      // The first question settled it.
      expect(subcommands(counting.counters)).toEqual(["rev-parse"]);
    });
  });

  it("still attaches after a later Git effect would have moved HEAD", function* () {
    const root = yield* useStorageRoot();
    const a = yield* useBareRemote({
      commits: [
        { message: "a", entries: [{ path: "which.txt", content: "repository A\n" }] },
        {
          message: "later",
          branch: "feature/later",
          entries: [{ path: "which.txt", content: "moved on\n" }],
        },
      ],
    });

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const document = `<Repository name="project" url="${a.locator}" as="repository" />`;
      yield* runDocument(database, document);
      const [before] = yield* retainedRepositories(database);
      const checkout = before?.record.checkoutPath ?? "";

      // What #294 will do: the same repository, on another branch, at another
      // commit. Creation identity is unchanged, so attachment must accept it.
      const counting = countingHost();
      const staged = yield* substitute(counting.host, checkout, function* (target, home) {
        git(["clone", "--no-hardlinks", "--", a.locator, target], home, home);
        git(["checkout", "-B", "feature/later", "origin/feature/later"], target, home);
      });
      yield* replaceWorkspaceTree(database, staged, checkout);
      dropRootClose(runPath(root, "release-1.4"));

      const rendered = yield* raised(runDocument(database, document, countingOptions(counting)));
      expect(causedBy(rendered, isStale)).toBe(undefined);
      expect(subcommands(counting.counters)).not.toContain("clone");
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
 * The production host forwards this to the one place a child exists, which is
 * the only point at which a case can see the process a command really started.
 * The row above this one halts a clone that had not been delegated to yet; what
 * these two need is the other case, where the process is running.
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

/** A script that reports it ran and then waits, holding its pipes open. */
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

/** The production host, observing one named subcommand's child. */
function observingHost(
  watched: WatchedChildren,
  subcommand: string,
  settings: readonly string[],
  roots: string[],
) {
  const inner = denoRepositoryHost();
  return {
    *git(invocation: GitInvocation): Operation<GitOutcome> {
      if (invocation.args.includes(subcommand)) {
        return yield* inner.git({
          ...invocation,
          args: [...settings, ...invocation.args],
          observe: watched.observe,
        });
      }
      return yield* inner.git(invocation);
    },
    *useDirectory(): Operation<string> {
      const directory = yield* inner.useDirectory();
      roots.push(directory);
      return directory;
    },
  };
}

/**
 * What a selector's own child is, and when it is joined.
 *
 * The halted-clone row above cuts *before* the command is delegated to, so it
 * says nothing about a process. These two cut while one is running: the clone
 * inside its own transport, and the `worktree add` inside the hook it runs
 * after the checkout is already on disk. Neither is observable above the
 * invocation — a wrapper around a repository operation sees the call and its
 * answer and never the child between them, so residue inspected afterwards
 * cannot tell an interrupted command from one that never began.
 */
describe("workflow Repository selector child teardown", () => {
  it("joins a running clone's own descendant before the selector finishes", function* () {
    const root = yield* useStorageRoot();
    const home = yield* until(mkdtemp(join(tmpdir(), "xmd-clone-child-")));
    yield* ensure(() => until(rm(home, { recursive: true, force: true })));
    const reached = join(home, "transport-ran");
    const transport = join(home, "transport");
    yield* waitingScript(transport, reached);
    const watched = watchChildren();
    const roots: string[] = [];
    // A locator nothing can answer, reached through a transport that reports it
    // was entered and then waits. Git creates the destination only once the
    // connection succeeds, so this cut leaves no checkout behind — what it
    // discriminates is the teardown.
    const locator = "ssh://example.invalid/repo.git";

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* scoped(function* () {
        const task = yield* spawn(() =>
          runDocument(database, `<Repository name="project" url="${locator}" as="repository" />`, {
            composition: hosted(
              observingHost(watched, "clone", ["-c", `core.sshCommand=${transport}`], roots),
            ),
          }),
        );
        yield* watched.spawned;
        // Not merely spawned: inside its own transport, with a descendant of
        // its own waiting. Halting before that would interrupt a command which
        // had done nothing, which is the hole this row closes.
        yield* appears(reached);
        // The guard against a vacuous row: a clone that had already ended would
        // make everything below true without anything being interrupted.
        expect(watched.closed()).toBe(false);
        // Teardown kills the process group and waits for `close`, so this does
        // not return until the child and its descendant are gone.
        yield* task.halt();
      });

      expect(watched.observed()).toBe(1);
      expect(watched.closed()).toBe(true);
      expect(watched.alive()).toBe(false);
      expect(yield* retainedRepositories(database)).toHaveLength(0);
      const surviving: string[] = [];
      for (const directory of roots) {
        if (yield* exists(directory)) {
          surviving.push(directory);
        }
      }
      expect(surviving).toEqual([]);
    });
  });

  it("joins a running worktree add's own hook before the selector finishes", function* () {
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);
    const home = yield* until(mkdtemp(join(tmpdir(), "xmd-worktree-child-")));
    yield* ensure(() => until(rm(home, { recursive: true, force: true })));
    // `worktree add` runs `post-checkout` in the checkout it has just made, so
    // the marker also says the partial state this row is about is on disk.
    const hooks = join(home, "hooks");
    yield* until(mkdir(hooks, { recursive: true }));
    const checkedOut = join(home, "post-checkout-ran");
    yield* waitingScript(join(hooks, "post-checkout"), checkedOut);
    const watched = watchChildren();
    const roots: string[] = [];

    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* scoped(function* () {
        const task = yield* spawn(() =>
          runDocument(
            database,
            [
              `<Repository name="project" url="${remote.locator}">`,
              '<Worktree name="experiment" branch="experiment" as="worktree" />',
              "</Repository>",
            ].join("\n"),
            {
              composition: hosted(
                observingHost(watched, "worktree", ["-c", `core.hooksPath=${hooks}`], roots),
              ),
            },
          ),
        );
        yield* watched.spawned;
        yield* appears(checkedOut);
        expect(watched.closed()).toBe(false);
        yield* task.halt();
      });

      expect(watched.observed()).toBe(1);
      expect(watched.closed()).toBe(true);
      expect(watched.alive()).toBe(false);
      // The repository was selected; the worktree never became a record.
      expect(yield* retainedRepositories(database)).toHaveLength(1);
      expect(yield* retainedWorktrees(database, "project")).toHaveLength(0);

      // And the checkout the cut left does not block the next attempt. The
      // hook is what makes this window reachable: `worktree add` runs
      // `post-checkout` after the checkout exists, so the next attempt meets a
      // real checkout that no sidecar describes — and still ends with the slot
      // described rather than refusing over it. Whether that attempt proves the
      // bytes or writes them again is the selector's own business and is not
      // asserted here.
      yield* runDocument(
        database,
        [
          `<Repository name="project" url="${remote.locator}">`,
          '<Worktree name="experiment" branch="experiment" as="worktree" />',
          "</Repository>",
        ].join("\n"),
      );
      expect(yield* retainedWorktrees(database, "project")).toHaveLength(1);
    });
  });
});

/** Let every ready task run, so "reached its wait" is about turns. */
function* settled(turns = 8): Operation<void> {
  for (let turn = 0; turn < turns; turn += 1) {
    yield* sleep(0);
  }
}

/**
 * A promise a case releases by hand.
 *
 * What makes the two filesystem cuts below deterministic rather than a race: an
 * acquisition is started, the halt is delivered while it is demonstrably still
 * pending, and only then is it allowed to deliver.
 */
function gate(): { readonly released: Promise<void>; release(): void } {
  let open = (): void => {};
  const released = new Promise<void>((resolve) => {
    open = () => resolve();
  });
  return { released, release: () => open() };
}

/** The sidecar the metadata cut below writes, which is ordinary record data. */
const REPOSITORY_SIDECAR: ManagedRepositoryMetadata = Object.freeze({
  kind: "repository" as const,
  version: METADATA_VERSION,
  name: "project",
  locator: "/origin",
  locatorFingerprint: "a".repeat(64),
  requestedBase: null,
  creationCommit: "b".repeat(40),
  primaryBranch: "main",
  objectFormat: "sha1" as const,
  commonDirectory: "/origin/.git",
});

/**
 * What a halt does to an acquisition that has not delivered yet.
 *
 * Both of these are about the leaves this host owns rather than about any
 * entry: a descriptor and a temporary directory are each created by a call that
 * can be interrupted between starting and returning, and a teardown that did
 * not wait would leak exactly what it could not see. Neither window is
 * reachable from above the host — a caller holding a repository operation sees
 * the operation and its answer, and the acquisition happens inside.
 */
describe("what the repository host's own acquisitions do when halted", () => {
  it("waits for a pending metadata open and closes what it delivers", function* () {
    const parent = yield* until(mkdtemp(join(tmpdir(), "xmd-metadata-slot-")));
    yield* ensure(() => until(rm(parent, { recursive: true, force: true })));
    const slot = join(parent, "metadata-slot");
    yield* until(mkdir(slot, { recursive: true }));

    const asked = withResolvers<string>();
    const held = gate();
    let closed = false;
    let opened = false;
    // The open is started and then held, so the halt below lands in exactly the
    // window this ownership discipline exists for: after the acquisition began
    // and before its descriptor arrived.
    const openExclusive = (path: string): Promise<FileHandle> => {
      asked.resolve(path);
      return held.released
        .then(() => open(path, "wx"))
        .then((handle) => {
          opened = true;
          const close = handle.close.bind(handle);
          return Object.assign(handle, {
            close: (): Promise<void> => {
              closed = true;
              return close();
            },
          });
        });
    };

    let returned = false;
    yield* scoped(function* (): Operation<void> {
      const writing = yield* spawn(() => writeMetadata(slot, REPOSITORY_SIDECAR, openExclusive));
      const temporary = yield* asked.operation;
      const halting = yield* spawn(function* (): Operation<void> {
        yield* writing.halt();
        returned = true;
      });
      yield* settled();
      // Teardown is waiting for the acquisition it armed its release before.
      expect(returned).toBe(false);
      expect(opened).toBe(false);

      held.release();
      yield* halting;
      expect(temporary.startsWith(`${metadataOf(slot)}.`)).toBe(true);
    });

    // It waited for delivery, and closed what was delivered.
    expect(returned).toBe(true);
    expect(opened).toBe(true);
    expect(closed).toBe(true);
    // And published nothing: a sidecar is renamed into place only by a write
    // that finished.
    expect(yield* exists(metadataOf(slot))).toBe(false);
  });

  it("removes the example's scratch directory however its scope ends", function* () {
    // A private temporary root, so everything in it is this case's own.
    const temporary = yield* until(mkdtemp(join(tmpdir(), "xmd-scratch-root-")));
    const inherited = process.env["TMPDIR"];
    yield* ensure(function* () {
      if (inherited === undefined) {
        delete process.env["TMPDIR"];
      } else {
        process.env["TMPDIR"] = inherited;
      }
      yield* until(rm(temporary, { recursive: true, force: true }));
    });
    process.env["TMPDIR"] = temporary;
    const present = () => until(readdir(temporary));

    yield* scoped(function* () {
      const directory = yield* useScratchDirectory();
      expect(directory).toBe(yield* until(realpath(directory)));
      yield* until(writeFile(join(directory, "exported"), "content"));
      // Two attempts in one scope never share one.
      expect(yield* useScratchDirectory()).not.toBe(directory);
      expect(yield* present()).toHaveLength(2);
    });
    expect(yield* present()).toEqual([]);

    const failed = yield* raised(
      scoped(function* () {
        yield* useScratchDirectory();
        throw new Error("the attempt failed");
      }),
    );
    expect(String(failed)).toContain("the attempt failed");
    expect(yield* present()).toEqual([]);

    // Halted once the directory exists and before its path was handed over.
    let delivered = false;
    const taking = yield* spawn(function* () {
      yield* useScratchDirectory();
      delivered = true;
      yield* suspend();
    });
    // Synchronous, because an asynchronous look would let the path be handed over.
    // oxlint-disable-next-line local/no-sync-filesystem
    while (readdirSync(temporary).length === 0) {
      yield* until(Promise.resolve());
    }
    expect(delivered).toBe(false);
    yield* taking.halt();
    expect(delivered).toBe(false);
    expect(yield* present()).toEqual([]);

    // The shipped path, with nothing substituted: one element that succeeds,
    // and one that is refused.
    const root = yield* useStorageRoot();
    const remote = yield* useBareRemote(REMOTE);
    const held = function* (): Operation<string[]> {
      return (yield* present()).filter((name) => name.startsWith("xmd-workflow-git-"));
    };
    yield* withStorage(root, function* () {
      const database = yield* createRun();
      yield* runDocument(database, `<Repository name="kept" url="${remote.locator}" as="kept" />`);
      expect(yield* retainedRepositories(database)).toHaveLength(1);
      expect(yield* held()).toEqual([]);
      yield* raised(
        runDocument(
          database,
          `<Repository name="refused" url="${remote.locator}" base="no-such-ref" as="refused" />`,
        ),
      );
      expect(yield* retainedRepositories(database)).toHaveLength(1);
      expect(yield* held()).toEqual([]);
    });
  });

  it("waits for a pending isolation directory and removes what it delivers", function* () {
    const made: string[] = [];
    const asked = withResolvers<void>();
    const held = gate();
    const create = (prefix: string): Promise<string> => {
      asked.resolve();
      return held.released
        .then(() => mkdtemp(prefix))
        .then((directory) => {
          made.push(directory);
          return directory;
        });
    };
    const host = denoRepositoryHost({ directories: { create } });

    let returned = false;
    yield* scoped(function* (): Operation<void> {
      const taking = yield* spawn(function* (): Operation<void> {
        yield* host.useDirectory();
        yield* suspend();
      });
      yield* asked.operation;
      const halting = yield* spawn(function* (): Operation<void> {
        yield* taking.halt();
        returned = true;
      });
      yield* settled();
      // The creation is still pending, and teardown has not finished over it.
      expect(returned).toBe(false);
      expect(made).toEqual([]);

      held.release();
      yield* halting;
    });

    expect(returned).toBe(true);
    // It waited for the directory to arrive, and removed it.
    expect(made.length).toBe(1);
    expect(yield* exists(made[0] ?? "")).toBe(false);
  });
});
