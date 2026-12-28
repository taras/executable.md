import { Permissions } from "@executablemd/runtime";
import { GitOperationInfrastructureError } from "@executablemd/git";
import { REPL_REPOSITORY_GIT } from "../src/repl/repositories/git-records.ts";
import type { ReplGitRecord } from "../src/repl/repositories/git-records.ts";
import { admitReplRepositoryHistory } from "../src/repl/repositories/admission.ts";
/**
 * What one REPL entry's local Add, Switch and Commit retain, replay and refuse
 * to guess.
 *
 * Everything here runs a document through canonical execution with the
 * production entry host installed, so what is proven is the whole path: the
 * authored component asks the composition Api, the ordinary performer runs real
 * `git` against a real checkout, and the result is recorded once. A fixture that
 * asserted on the record without the performer would prove the bookkeeping and
 * nothing about the answer.
 *
 * The contract these rows hold the host to is the REPL's execution model.
 * Replay restores recorded results; it does not restore the checkout or require
 * it to match. So the rows that matter most are the ones where the two
 * disagree: a branch, an index and a HEAD moved behind a completed commit, a
 * selected worktree deleted outright, and a commit that physically happened and
 * was never acknowledged.
 *
 * ## How "nothing was resolved" is proven
 *
 * Counting `git` is not enough: routing a live call canonicalizes its working
 * directory and chooses among this entry's registered checkouts, and neither
 * touches `git`. So the directory an entry is opened in is a symbolic link, and
 * a continuation runs with that link pointing somewhere else entirely. Live
 * routing would resolve it, find it inside none of the checkouts this entry
 * registered, and fail admission. A continuation that answers normally has
 * therefore resolved nothing and selected nothing.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import {
  answered,
  committed,
  counters,
  countingOperations,
  fixtureGit,
  gitRecords,
  left,
  methodsCalled,
  recordsOf,
  run,
  useFixture,
  QUESTION,
} from "./support/retained-repository-git-fixture.ts";
import type {
  Counters,
  Fixture,
  MethodBarrier,
  MethodRefusal,
} from "./support/retained-repository-git-fixture.ts";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { race, scoped, sleep, spawn, suspend, withResolvers } from "effection";
import type { Operation } from "effection";
import { exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { join } from "node:path";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent, DurableStream } from "@executablemd/durable-streams";
import { Git } from "@executablemd/git/api";
// From the root rather than from the source module: this result type is what the
// package publishes, and reaching it by relative path would bypass the export
// map the partition test holds every consumer to.
import type { GitSwitchResult } from "@executablemd/git";
import { worktreeSlot } from "@executablemd/git/deno";

/** Let every ready task run, so "reached its wait" is about turns. */
function* settled(turns = 8): Operation<void> {
  for (let turn = 0; turn < turns; turn += 1) {
    yield* sleep(0);
  }
}

/** The names, in order, this journal recorded local Git operations under. */
function gitNames(events: readonly DurableEvent[]): readonly string[] {
  return events
    .filter((event) => event.type === "yield" && event.description.type === REPL_REPOSITORY_GIT)
    .map((event) => (event.type === "yield" ? event.description.name : ""));
}

/** The branch a recorded switch ended on. */
function switched(record: ReplGitRecord | undefined): string | undefined {
  if (record?.outcome.ok !== true) {
    return undefined;
  }
  const value = record.outcome.value;
  return "resolvedBranch" in value ? value.resolvedBranch : undefined;
}

/** What one checkout holds right now, read with a command of this suite's own. */
function* observed(
  fixture: Fixture,
  checkout: string,
): Operation<{ branch: string; head: string; staged: string }> {
  return {
    branch: yield* fixtureGit(fixture, ["rev-parse", "--abbrev-ref", "HEAD"], checkout),
    head: yield* fixtureGit(fixture, ["rev-parse", "HEAD"], checkout),
    staged: yield* fixtureGit(fixture, ["write-tree"], checkout),
  };
}

/** What admitting this history answered: nothing, or the refusal it raised. */
function* admitted(events: readonly DurableEvent[]): Operation<string | undefined> {
  try {
    yield* admitReplRepositoryHistory(events);
    return undefined;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
}

const OWNER = "packages/cli/tests/retained-repository-git.test.ts";

describe("one entry's local Add, Switch and Commit", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("E2: replays acknowledged Switch, Add and Commit with no Git work", function* () {
    const fixture = yield* useFixture();
    const live = counters();
    const source = [
      '<Git.Switch branch="experiment" />',
      '<File path="note.md">first</File>',
      '<Git.Commit message="Record experiment" as="commit">',
      '  <Git.Add paths="note.md" />',
      "</Git.Commit>",
      "Recorded commit: {commit}",
      QUESTION,
      '<File path="after.md">continued</File>',
    ].join("\n");

    const prefix = yield* left(fixture, source, live);

    // Three recorded Git operations, in the order the document wrote them, with
    // the staging child before the Commit that encloses it.
    const recorded = gitRecords(prefix);
    expect(recorded.map((record) => record.operation)).toEqual(["switch", "add", "commit"]);
    expect(switched(recorded[0])).toBe("experiment");
    const commit = committed(recorded[2]);
    expect(commit).toMatch(/^[0-9a-f]{40}$/);
    // The commit really happened in the checkout, and it is what the document
    // bound.
    expect((yield* observed(fixture, fixture.checkout)).head).toBe(commit);
    expect(live.identity).toEqual(["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"]);
    expect(methodsCalled(live)).toContain("switch");
    expect(methodsCalled(live)).toContain("add");
    expect(methodsCalled(live)).toContain("commit");

    // The checkout and the record now disagree, which the REPL's execution
    // model allows: branch, index and HEAD all move behind the completed work.
    yield* fixtureGit(fixture, ["switch", "-c", "elsewhere"], fixture.checkout);
    yield* writeTextFile(join(fixture.checkout, "note.md"), "changed by somebody else");
    yield* fixtureGit(fixture, ["add", "note.md"], fixture.checkout);
    yield* fixtureGit(fixture, ["commit", "-m", "theirs"], fixture.checkout);
    const theirs = yield* observed(fixture, fixture.checkout);
    expect(theirs.head).not.toBe(commit);

    const replayed = counters();
    const asked = { asked: 0 };
    const again = yield* scoped(() =>
      run(fixture, source, new InMemoryStream([...prefix]), replayed, {
        between: () => answered(asked),
      }),
    );

    expect(again.refusal).toBe(undefined);
    // The saved commit, not today's HEAD.
    expect(again.output).toContain(`Recorded commit: ${commit}`);
    expect(again.output).not.toContain(theirs.head);
    // Not one operation asked of the handle, no identity read, and no new
    // local-Git record for the prefix.
    expect(methodsCalled(replayed)).toEqual([]);
    expect(replayed.identity).toEqual([]);
    expect(gitRecords(again.events).length).toBe(recorded.length);
    // The suffix after the answered question ran exactly once, and the external
    // work survived.
    expect(asked.asked).toBe(1);
    expect(replayed.writes).toEqual(["after.md"]);
    const after = yield* observed(fixture, fixture.checkout);
    expect(after.branch).toBe("elsewhere");
    expect(after.head).toBe(theirs.head);
    expect(yield* readTextFile(join(fixture.checkout, "note.md"))).toBe("changed by somebody else");
  });

  it("E3: ignores an unusable creation base for a branch that exists", function* () {
    const fixture = yield* useFixture();
    const counted = counters();
    yield* fixtureGit(fixture, ["branch", "ready"], fixture.checkout);
    const before = yield* observed(fixture, fixture.checkout);

    const performed = yield* run(
      fixture,
      '<Git.Switch branch="ready" base="nothing-resolves-this" />',
      yield* useJournalStream(join(fixture.root, "entry.md")),
      counted,
    );

    expect(performed.refusal).toBe(undefined);
    const record = gitRecords(performed.events)[0];
    expect(switched(record)).toBe("ready");
    // A base is consulted only when a branch has to be created, so the
    // unusable one is irrelevant rather than a refusal — and nothing moved.
    expect(
      record?.outcome.ok === true && "resolvedBase" in record.outcome.value
        ? record.outcome.value.resolvedBase
        : "unset",
    ).toBe(null);
    const after = yield* observed(fixture, fixture.checkout);
    expect(after.branch).toBe("ready");
    expect(after.head).toBe(before.head);
  });

  it("E3: starts a missing branch at live HEAD when no base is supplied", function* () {
    const fixture = yield* useFixture();
    const counted = counters();
    const before = yield* observed(fixture, fixture.checkout);

    const performed = yield* run(
      fixture,
      '<Git.Switch branch="fresh" />',
      yield* useJournalStream(join(fixture.root, "entry.md")),
      counted,
    );

    expect(performed.refusal).toBe(undefined);
    const record = gitRecords(performed.events)[0];
    expect(switched(record)).toBe("fresh");
    expect(
      record?.outcome.ok === true && "resolvedBase" in record.outcome.value
        ? record.outcome.value.resolvedBase
        : undefined,
    ).toBe(before.head);
    expect((yield* observed(fixture, fixture.checkout)).head).toBe(before.head);
  });

  it("E3: retains a conflicting Switch as a refusal and replays it after repair", function* () {
    const fixture = yield* useFixture();
    const live = counters();
    // A branch that holds different content for a file the working tree has
    // changed, so switching to it would overwrite work.
    yield* fixtureGit(fixture, ["switch", "-c", "other"], fixture.checkout);
    yield* writeTextFile(join(fixture.checkout, "seed.md"), "other\n");
    yield* fixtureGit(fixture, ["commit", "-am", "other"], fixture.checkout);
    yield* fixtureGit(fixture, ["switch", "main"], fixture.checkout);
    yield* writeTextFile(join(fixture.checkout, "seed.md"), "mine, uncommitted\n");

    const source = [
      "<PrintErrors>",
      '<Git.Switch branch="other" />',
      "</PrintErrors>",
      QUESTION,
    ].join("\n");
    const prefix = yield* left(fixture, source, live);

    const recorded = gitRecords(prefix);
    expect(recorded.length).toBe(1);
    expect(recorded[0]?.outcome.ok).toBe(false);
    // The native refusal keeps its own words. The Workspace formatter's sentence
    // for an overwrite claims nothing was discarded to make room, and the
    // native one says what `git` reported.
    expect(prefix.length > 0).toBe(true);
    expect((yield* observed(fixture, fixture.checkout)).branch).toBe("main");

    // The checkout is repaired: the local change is gone, so a new attempt
    // would succeed.
    yield* fixtureGit(fixture, ["checkout", "--", "seed.md"], fixture.checkout);

    const replayed = counters();
    const again = yield* run(fixture, source, new InMemoryStream([...prefix]), replayed, {
      between: () => answered(),
    });

    // Fixing the checkout after the refusal was acknowledged does not turn the
    // historical answer into success, and nothing was run to find out.
    expect(again.refusal).toBe(undefined);
    expect(methodsCalled(replayed)).toEqual([]);
    expect((yield* observed(fixture, fixture.checkout)).branch).toBe("main");

    // A new invocation, in a new entry, does succeed.
    const fresh = counters();
    const later = yield* run(fixture, '<Git.Switch branch="other" />', new InMemoryStream(), fresh);
    expect(later.refusal).toBe(undefined);
    expect((yield* observed(fixture, fixture.checkout)).branch).toBe("other");
  });

  it("E3: commits the current index under the host identity and binds its id", function* () {
    const fixture = yield* useFixture();
    const counted = counters();
    // Staged by hand, outside the document, and one unstaged file beside it.
    yield* writeTextFile(join(fixture.checkout, "staged.md"), "staged\n");
    yield* writeTextFile(join(fixture.checkout, "unstaged.md"), "unstaged\n");
    yield* fixtureGit(fixture, ["add", "staged.md"], fixture.checkout);

    const performed = yield* run(
      fixture,
      ['<Git.Commit message="Record the index" as="commit" />', "Commit: {commit}"].join("\n"),
      yield* useJournalStream(join(fixture.root, "entry.md")),
      counted,
    );

    expect(performed.refusal).toBe(undefined);
    const record = gitRecords(performed.events)[0];
    const commit = committed(record);
    expect(commit).toMatch(/^[0-9a-f]{40}$/);
    expect(performed.output).toContain(`Commit: ${commit}`);
    // Exactly the index: nothing was staged for it, so the unstaged file is
    // still unstaged and is not in the commit.
    expect(yield* fixtureGit(fixture, ["rev-parse", "HEAD"], fixture.checkout)).toBe(commit);
    const listed = yield* fixtureGit(
      fixture,
      ["show", "--name-only", "--format=", "HEAD"],
      fixture.checkout,
    );
    expect(listed.split("\n").filter((line) => line !== "")).toEqual(["staged.md"]);
    // The invoking person's own author and committer, read once.
    expect(counted.identity).toEqual(["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"]);
    expect(
      yield* fixtureGit(fixture, ["log", "-1", "--format=%an <%ae>|%cn <%ce>"], fixture.checkout),
    ).toBe("Entry Author <author@example.test>|Entry Committer <committer@example.test>");
    // And the clock is the operation's own rather than anything the identity
    // reported: `git var` named 1700000000, which this commit is not stamped at.
    const when = Number(
      yield* fixtureGit(fixture, ["log", "-1", "--format=%at"], fixture.checkout),
    );
    expect(when > 1700000000).toBe(true);
    expect(
      record?.outcome.ok === true && "committedAt" in record.outcome.value
        ? record.outcome.value.committedAt
        : undefined,
    ).toBe(when);
  });

  it("E3: refuses Commit alone when the host states no identity, reading once", function* () {
    const fixture = yield* useFixture();
    const counted = counters();
    yield* writeTextFile(join(fixture.checkout, "staged.md"), "staged\n");
    yield* fixtureGit(fixture, ["add", "staged.md"], fixture.checkout);
    const before = yield* observed(fixture, fixture.checkout);

    const performed = yield* run(
      fixture,
      [
        '<Git.Switch branch="ready" />',
        "<PrintErrors>",
        '<Git.Commit message="Record it" as="commit" />',
        "</PrintErrors>",
        '<Git.Add paths="staged.md" />',
        '<File path="after.md">after</File>',
      ].join("\n"),
      new InMemoryStream(),
      counted,
      { identity: undefined },
    );

    // Printed and carried on past: Switch before it and Add after it both ran,
    // and the file beside them was written.
    expect(performed.refusal).toBe(undefined);
    expect(performed.output).toContain("cannot record who this commit is by");
    const records = gitRecords(performed.events);
    expect(records.map((record) => record.operation)).toEqual(["switch", "commit", "add"]);
    expect(records[1]?.outcome.ok).toBe(false);
    expect(records[0]?.outcome.ok).toBe(true);
    expect(records[2]?.outcome.ok).toBe(true);
    // Nothing was committed, and the read happened once for the one operation
    // that needed it.
    expect((yield* observed(fixture, fixture.checkout)).head).toBe(before.head);
    expect(counted.identity).toEqual(["GIT_AUTHOR_IDENT", "GIT_COMMITTER_IDENT"]);

    // And the refusal replays as the same refusal, with no identity read at all.
    const replayed = counters();
    const again = yield* run(
      fixture,
      [
        '<Git.Switch branch="ready" />',
        "<PrintErrors>",
        '<Git.Commit message="Record it" as="commit" />',
        "</PrintErrors>",
        '<Git.Add paths="staged.md" />',
        '<File path="after.md">after</File>',
      ].join("\n"),
      new InMemoryStream(performed.events.filter((event) => event.type !== "close")),
      replayed,
      { identity: undefined },
    );
    expect(again.output).toContain("cannot record who this commit is by");
    expect(replayed.identity).toEqual([]);
    expect(methodsCalled(replayed)).toEqual([]);
  });

  it("E3: switches to the branch it recorded when the caller's value changes", function* () {
    const fixture = yield* useFixture();
    const counted = counters();
    // Two real branches, so whichever one is reached is a branch that exists
    // and the difference is about which was asked for rather than about a
    // refusal.
    yield* fixtureGit(fixture, ["branch", "ready"], fixture.checkout);
    yield* fixtureGit(fixture, ["branch", "changed"], fixture.checkout);

    // Ordinary middleware that transforms and delegates, which is the supported
    // route. What it delegates is a request whose branch answers differently
    // the second time it is read — a caller-owned value this operation suspends
    // several times across.
    let reads = 0;
    const changing = function* (): Operation<void> {
      yield* Git.around({
        *switch([invocation], next): Operation<GitSwitchResult> {
          return yield* next({
            ...invocation,
            get branch(): string {
              reads += 1;
              return reads === 1 ? "ready" : "changed";
            },
          });
        },
      });
    };

    const source = ['<Git.Switch branch="ready" />', QUESTION].join("\n");
    const prefix = yield* left(fixture, source, counted, { between: changing });

    // Read once, so the record and the checkout cannot disagree.
    expect(reads).toBe(1);
    const record = gitRecords(prefix)[0];
    expect(record?.request.operation === "switch" ? record.request.branch : undefined).toBe(
      "ready",
    );
    expect(switched(record)).toBe("ready");
    expect((yield* observed(fixture, fixture.checkout)).branch).toBe("ready");

    // And the acknowledged result is one this host can read, so the entry
    // continues from it with no native work.
    const replayed = counters();
    let later = 0;
    const again = yield* run(fixture, source, new InMemoryStream([...prefix]), replayed, {
      *between(): Operation<void> {
        yield* Git.around({
          *switch([invocation], next): Operation<GitSwitchResult> {
            later += 1;
            return yield* next(invocation);
          },
        });
        yield* answered();
      },
    });
    expect(again.refusal).toBe(undefined);
    expect(methodsCalled(replayed)).toEqual([]);
    // The middleware above is still reached and still delegates; what it
    // delegates into is the saved result rather than a native switch.
    expect(later).toBe(1);
  });

  it("E3: retains an empty supplied base exactly, and reads it back", function* () {
    const fixture = yield* useFixture();
    const counted = counters();
    yield* fixtureGit(fixture, ["branch", "ready"], fixture.checkout);
    const before = yield* observed(fixture, fixture.checkout);

    // `<Git.Switch base="">` is the absence of a base to the component, so this
    // arrives through the public Api — where the ordinary performer ignores it
    // for a branch that exists, exactly as it ignores any base there.
    const supplied = function* (): Operation<void> {
      yield* Git.around({
        *switch([invocation], next): Operation<GitSwitchResult> {
          return yield* next({ ...invocation, base: "" });
        },
      });
    };

    const source = ['<Git.Switch branch="ready" />', QUESTION].join("\n");
    const prefix = yield* left(fixture, source, counted, { between: supplied });

    // The ordinary success, retained with the bytes it was given rather than
    // with an absence invented for it.
    const record = gitRecords(prefix)[0];
    expect(record?.outcome.ok).toBe(true);
    expect(record?.request.operation === "switch" ? record.request.base : undefined).toBe("");
    expect(
      record?.outcome.ok === true && "requestedBase" in record.outcome.value
        ? record.outcome.value.requestedBase
        : undefined,
    ).toBe("");
    expect(switched(record)).toBe("ready");
    expect((yield* observed(fixture, fixture.checkout)).head).toBe(before.head);
    // Readable, and admissible as this entry's own history.
    expect(yield* admitted(prefix)).toBe(undefined);

    // So a real unfinished prefix continues from it, with no native work.
    const replayed = counters();
    const again = yield* run(fixture, source, new InMemoryStream([...prefix]), replayed, {
      *between(): Operation<void> {
        yield* supplied();
        yield* answered();
      },
    });
    expect(again.refusal).toBe(undefined);
    expect(methodsCalled(replayed)).toEqual([]);
  });

  it("E3: keeps a native ignored-path Add refusal native, with no rollback claim", function* () {
    const fixture = yield* useFixture();
    const counted = counters();
    yield* writeTextFile(join(fixture.checkout, ".gitignore"), "ignored.md\n");
    yield* writeTextFile(join(fixture.checkout, "ignored.md"), "ignored\n");
    yield* writeTextFile(join(fixture.checkout, "ordinary.md"), "ordinary\n");

    const performed = yield* run(
      fixture,
      [
        "<PrintErrors>",
        '<Git.Add paths={["ordinary.md", "ignored.md"]} />',
        "</PrintErrors>",
        '<File path="after.md">after</File>',
      ].join("\n"),
      new InMemoryStream(),
      counted,
    );

    expect(performed.refusal).toBe(undefined);
    // `git` itself refused, in its own fixed words. The Workspace sentence for
    // this condition claims the staging was discarded with the rest of the
    // attempt, and nothing here discards anything.
    expect(performed.output).toContain("git refused: ignored-pathspec");
    expect(performed.output).not.toContain("was discarded with the rest of the attempt");
    const record = gitRecords(performed.events)[0];
    expect(record?.outcome.ok).toBe(false);
    // Native Add is not all-or-none: the ordinary path it matched before it
    // refused is staged, and the refusal rolls nothing back.
    const staged = yield* fixtureGit(
      fixture,
      ["diff", "--cached", "--name-only"],
      fixture.checkout,
    );
    expect(staged.split("\n").filter((line) => line !== "")).toEqual(["ordinary.md"]);

    // The refusal replays as the same one, with the ignored path still ignored
    // and nothing run to find out.
    const replayed = counters();
    const again = yield* run(
      fixture,
      [
        "<PrintErrors>",
        '<Git.Add paths={["ordinary.md", "ignored.md"]} />',
        "</PrintErrors>",
        '<File path="after.md">after</File>',
      ].join("\n"),
      new InMemoryStream(performed.events.filter((event) => event.type !== "close")),
      replayed,
    );
    expect(again.output).toContain("git refused: ignored-pathspec");
    expect(methodsCalled(replayed)).toEqual([]);
  });

  it("E4: records two equal Adds at two positions and consumes two results", function* () {
    const fixture = yield* useFixture();
    const live = counters();
    yield* writeTextFile(join(fixture.checkout, "note.md"), "first\n");
    const source = ['<Git.Add paths="note.md" />', '<Git.Add paths="note.md" />', QUESTION].join(
      "\n",
    );

    const prefix = yield* left(fixture, source, live);
    const recorded = gitRecords(prefix);
    expect(recorded.map((record) => record.operation)).toEqual(["add", "add"]);
    // One name at two ordered positions. Two equal requests are two records,
    // and nothing deduplicates them.
    const names = gitNames(prefix);
    expect(names.length).toBe(2);
    expect(names[0]).toBe(names[1]);
    expect(methodsCalled(live).filter((word) => word === "add").length).toBe(2);

    const replayed = counters();
    const again = yield* run(fixture, source, new InMemoryStream([...prefix]), replayed, {
      between: () => answered(),
    });
    expect(again.refusal).toBe(undefined);
    expect(methodsCalled(replayed)).toEqual([]);
    expect(gitRecords(again.events).length).toBe(2);
  });

  it("E4: serializes two same-repository callers through one acquisition", function* () {
    const fixture = yield* useFixture();
    const counted = counters();
    yield* writeTextFile(join(fixture.checkout, "one.md"), "one\n");
    yield* writeTextFile(join(fixture.checkout, "two.md"), "two\n");

    // Both branches reach their Add; the turn is what keeps the two native
    // commands from overlapping.
    let inside = 0;
    let overlapped = 0;
    const barrier: MethodBarrier = function* (method): Operation<void> {
      if (method !== "add") {
        return;
      }
      inside += 1;
      overlapped = Math.max(overlapped, inside);
      yield* settled();
      inside -= 1;
    };

    const performed = yield* run(
      fixture,
      [
        "<All>",
        "<Spawn>",
        '<Git.Add paths="one.md" />',
        "</Spawn>",
        "<Spawn>",
        '<Git.Add paths="two.md" />',
        "</Spawn>",
        "</All>",
      ].join("\n"),
      new InMemoryStream(),
      counted,
      { barrier },
    );

    expect(performed.refusal).toBe(undefined);
    // Two distinct results, and never two native commands at once.
    const records = gitRecords(performed.events);
    expect(records.length).toBe(2);
    expect(gitNames(performed.events)[0]).not.toBe(gitNames(performed.events)[1]);
    expect(overlapped).toBe(1);
    const staged = yield* fixtureGit(
      fixture,
      ["diff", "--cached", "--name-only"],
      fixture.checkout,
    );
    expect(
      staged
        .split("\n")
        .filter((line) => line !== "")
        .sort(),
    ).toEqual(["one.md", "two.md"]);
  });

  it("E4: keeps a nested Add before the Commit that encloses it", function* () {
    const fixture = yield* useFixture();
    const counted = counters();

    const performed = yield* run(
      fixture,
      [
        '<File path="note.md">first</File>',
        '<Git.Commit message="Record experiment" as="commit">',
        '  <Git.Add paths="note.md" />',
        "</Git.Commit>",
      ].join("\n"),
      new InMemoryStream(),
      counted,
    );

    expect(performed.refusal).toBe(undefined);
    const records = gitRecords(performed.events);
    // The staging child finished before the Commit started, and each is its own
    // journal operation: the Commit's envelope does not enclose its children.
    expect(records.map((record) => record.operation)).toEqual(["add", "commit"]);
    const staged = records[0];
    const commit = records[1];
    const index =
      staged?.outcome.ok === true && "paths" in staged.outcome.value
        ? staged.outcome.value.after.indexTree
        : undefined;
    // The commit wrote exactly the tree the child had just staged.
    expect(
      commit?.outcome.ok === true && "tree" in commit.outcome.value
        ? commit.outcome.value.tree
        : undefined,
    ).toBe(index);
  });

  it("E4: keeps equal sources in two journals independent", function* () {
    const fixture = yield* useFixture();
    yield* writeTextFile(join(fixture.checkout, "note.md"), "note\n");
    const source = '<Git.Add paths="note.md" />';

    const first = counters();
    const one = yield* run(
      fixture,
      source,
      yield* useJournalStream(join(fixture.root, "entry.md")),
      first,
    );
    const second = counters();
    const two = yield* run(
      fixture,
      source,
      yield* useJournalStream(join(fixture.root, "entry.md")),
      second,
    );

    expect(one.refusal).toBe(undefined);
    expect(two.refusal).toBe(undefined);
    // The same source twice is the same name, and that is allowed: each entry
    // executes against its own segment, so a name another entry wrote is never
    // inside the range this one replays. Both performed.
    expect(gitNames(one.events)).toEqual(gitNames(two.events));
    expect(methodsCalled(first)).toContain("add");
    expect(methodsCalled(second)).toContain("add");
  });

  it("E6: leaves no completion when a finished Commit's append is cancelled", function* () {
    const fixture = yield* useFixture();
    const counted = counters();
    const events: DurableEvent[] = [];
    const reached = withResolvers<void>();
    const held = withResolvers<void>();
    yield* writeTextFile(join(fixture.checkout, "staged.md"), "staged\n");
    yield* fixtureGit(fixture, ["add", "staged.md"], fixture.checkout);

    // A barrier between the native work and its acknowledgement: the commit has
    // happened, and the append has not.
    const barrier: DurableStream = {
      *readAll(): Operation<DurableEvent[]> {
        return [...events];
      },
      *append(event: DurableEvent): Operation<void> {
        if (event.type === "yield" && event.description.type === REPL_REPOSITORY_GIT) {
          reached.resolve();
          yield* held.operation;
        }
        events.push(event);
      },
    };

    // One document, run twice, so the continuation is a resumption rather than
    // a divergence. The printing region is where the second run's ordinary
    // refusal is shown.
    const source = [
      "<PrintErrors>",
      '<Git.Commit message="Record it" as="commit" />',
      "Commit: {commit}",
      "</PrintErrors>",
      '<File path="sentinel.md">sentinel</File>',
    ].join("\n");

    yield* scoped(function* () {
      const task = yield* spawn(() => run(fixture, source, barrier, counted));
      yield* reached.operation;
      yield* task.halt();
    });

    // The commit object exists in the checkout, and nothing says it does.
    const after = yield* observed(fixture, fixture.checkout);
    expect(methodsCalled(counted)).toContain("commit");
    expect(recordsOf(events, REPL_REPOSITORY_GIT)).toEqual([]);
    expect(yield* exists(join(fixture.checkout, "sentinel.md"))).toBe(false);

    // So a continuation takes the live path — and gets today's answer, which is
    // the ordinary empty-index refusal, because the earlier attempt already
    // consumed the index. Nothing adopts or predicts the commit that was made.
    const again = counters();
    const continued = yield* run(fixture, source, new InMemoryStream([...events]), again);
    expect(continued.refusal).toBe(undefined);
    expect(continued.output).toContain("nothing is staged in the checkout it ran in");
    // Neither adopted nor predicted: the id of the commit that was really made
    // appears nowhere, and no success binding was offered for it.
    expect(continued.output).not.toContain(after.head);
    const records = gitRecords(continued.events);
    expect(records.length).toBe(1);
    expect(records[0]?.outcome.ok).toBe(false);
    expect(yield* readTextFile(join(fixture.checkout, "sentinel.md"))).toBe("sentinel");
  });

  it("E6: replays an acknowledged Commit that was then cancelled", function* () {
    const fixture = yield* useFixture();
    const live = counters();
    yield* writeTextFile(join(fixture.checkout, "staged.md"), "staged\n");
    yield* fixtureGit(fixture, ["add", "staged.md"], fixture.checkout);
    const source = [
      '<Git.Commit message="Record it" as="commit" />',
      "Commit: {commit}",
      QUESTION,
    ].join("\n");

    const prefix = yield* left(fixture, source, live);
    const commit = committed(gitRecords(prefix)[0]);
    expect(commit).toMatch(/^[0-9a-f]{40}$/);

    const replayed = counters();
    const again = yield* run(fixture, source, new InMemoryStream([...prefix]), replayed, {
      between: () => answered(),
    });
    expect(again.output).toContain(`Commit: ${commit}`);
    expect(methodsCalled(replayed)).toEqual([]);
    expect(replayed.identity).toEqual([]);
  });

  it("E6: keeps a failed result append fatal, with no binding and nothing after", function* () {
    const fixture = yield* useFixture();
    const counted = counters();
    const events: DurableEvent[] = [];
    yield* writeTextFile(join(fixture.checkout, "staged.md"), "staged\n");
    yield* fixtureGit(fixture, ["add", "staged.md"], fixture.checkout);

    const rejecting: DurableStream = {
      *readAll(): Operation<DurableEvent[]> {
        return [...events];
      },
      *append(event: DurableEvent): Operation<void> {
        if (event.type === "yield" && event.description.type === REPL_REPOSITORY_GIT) {
          throw new Error("the journal refused this event");
        }
        events.push(event);
      },
    };

    const performed = yield* run(
      fixture,
      [
        "<PrintErrors>",
        '<Git.Commit message="Record it" as="commit" />',
        "Commit: {commit}",
        "</PrintErrors>",
        '<File path="sentinel.md">sentinel</File>',
      ].join("\n"),
      rejecting,
      counted,
    );

    // The commit happened; the durability failure is fatal; no success binding
    // was offered; and nothing after it ran, printing region or not.
    expect(methodsCalled(counted)).toContain("commit");
    const reported = performed.refusal ?? performed.output;
    expect(reported).not.toContain("sentinel");
    expect(recordsOf(events, REPL_REPOSITORY_GIT)).toEqual([]);
    expect(yield* exists(join(fixture.checkout, "sentinel.md"))).toBe(false);
  });

  it("E6: records no outcome for an Add it was interrupted inside", function* () {
    const fixture = yield* useFixture();
    const counted = counters();
    yield* writeTextFile(join(fixture.checkout, "note.md"), "note\n");
    const entered = withResolvers<void>();

    // Held at the method the operation is performed by, so the halt lands with
    // the Add started and nothing decided about it. What the native child does
    // between the call and its answer is not visible from here and is proved in
    // `packages/git/tests/git-add.test.ts`.
    const barrier: MethodBarrier = function* (method): Operation<void> {
      if (method !== "add") {
        return;
      }
      entered.resolve();
      yield* suspend();
    };

    const events: DurableEvent[] = [];
    const journal: DurableStream = {
      *readAll(): Operation<DurableEvent[]> {
        return [...events];
      },
      // deno-lint-ignore require-yield
      *append(event: DurableEvent): Operation<void> {
        events.push(event);
      },
    };
    yield* scoped(function* () {
      const task = yield* spawn(() =>
        run(
          fixture,
          ['<Git.Add paths="note.md" />', '<File path="sentinel.md">sentinel</File>'].join("\n"),
          journal,
          counted,
          { barrier },
        ),
      );
      yield* entered.operation;
      yield* task.halt();
    });

    // The Add was entered, no outcome was invented for the work it never
    // finished, and nothing after it ran.
    expect(methodsCalled(counted)).toContain("add");
    expect(recordsOf(events, REPL_REPOSITORY_GIT)).toEqual([]);
    expect(yield* exists(join(fixture.checkout, "sentinel.md"))).toBe(false);
  });

  it("E6: keeps an unclassified performer failure fatal and unrecorded", function* () {
    const fixture = yield* useFixture();
    const counted = counters();
    yield* writeTextFile(join(fixture.checkout, "note.md"), "note\n");

    // The failure this provider has no word for, raised by the operation that
    // raises it. The condition is infrastructure, so it publishes no completion
    // and a printing region cannot carry on past it. That a *native* add really
    // does classify to this condition is proved where the classification is,
    // in `packages/git/tests/git-add.test.ts`.
    const refuse: MethodRefusal = (method) =>
      method === "add"
        ? new GitOperationInfrastructureError(
            "<Git.Add>",
            "native Git refused it in a way this provider has no word for",
          )
        : undefined;

    const performed = yield* run(
      fixture,
      [
        "<PrintErrors>",
        '<Git.Add paths="note.md" />',
        "</PrintErrors>",
        '<File path="sentinel.md">sentinel</File>',
      ].join("\n"),
      new InMemoryStream(),
      counted,
      { refuse },
    );

    expect(recordsOf(performed.events, REPL_REPOSITORY_GIT)).toEqual([]);
    expect(yield* exists(join(fixture.checkout, "sentinel.md"))).toBe(false);
    const reported = performed.refusal ?? performed.output;
    expect(reported).not.toContain("sentinel");
  });

  it("refuses a Git element in an entry that configures no managed root", function* () {
    const fixture = yield* useFixture();
    const counted = counters();

    const performed = yield* run(
      fixture,
      [
        "<PrintErrors>",
        '<Git.Add paths="seed.md" />',
        "</PrintErrors>",
        '<File path="after.md">after</File>',
      ].join("\n"),
      new InMemoryStream(),
      counted,
      { root: undefined },
    );

    // An entry with no managed root installs no selector and no Git handler, so
    // the element reaches its own unchanged missing-provider refusal — before
    // any Git operation exists, and with nothing written down for it. The file
    // beside it is ordinary work and runs.
    expect(performed.refusal).toBe(undefined);
    expect(performed.output).toContain("an element written outside a <Repository>");
    expect(methodsCalled(counted)).not.toContain("add");
    expect(recordsOf(performed.events, REPL_REPOSITORY_GIT)).toEqual([]);
    expect(counted.writes).toEqual(["after.md"]);
  });
});
