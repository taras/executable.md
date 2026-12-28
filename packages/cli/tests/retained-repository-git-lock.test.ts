import { Permissions } from "@executablemd/runtime";
import { Elicitation } from "@executablemd/core";
import type { ElicitationRequest } from "@executablemd/core";
import { REPL_REPOSITORY_GIT } from "../src/repl/repositories/git-records.ts";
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
  run,
  useFixture,
  QUESTION,
} from "./support/retained-repository-git-fixture.ts";
import type { Counters, Fixture } from "./support/retained-repository-git-fixture.ts";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import {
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
import { exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { join } from "node:path";
import { InMemoryStream } from "@executablemd/durable-streams";

import { Git } from "@executablemd/git/api";
// From the root rather than from the source module: this result type is what the
// package publishes, and reaching it by relative path would bypass the export
// map the partition test holds every consumer to.
import { worktreeSlot } from "@executablemd/git/deno";

/** Let every ready task run, so "reached its wait" is about turns. */
function* settled(turns = 8): Operation<void> {
  for (let turn = 0; turn < turns; turn += 1) {
    yield* sleep(0);
  }
}

/** The canonical common Git directory the repository owning this checkout has. */
function commonOf(fixture: Fixture, checkout: string): Operation<string> {
  return fixtureGit(fixture, ["rev-parse", "--path-format=absolute", "--git-common-dir"], checkout);
}

const OWNER = "packages/cli/tests/retained-repository-git-lock.test.ts";

describe("managed retained Git under the advisory lock", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("E2: answers a saved managed prefix with the selected worktree removed", function* () {
    yield* Permissions.around(
      { files: ([operation], next) => (operation === "absolute" ? true : next(operation)) },
      { at: "min" },
    );
    const fixture = yield* useFixture();
    const live = counters();
    const source = [
      `<Repository name="project" url=${JSON.stringify(fixture.origin)}>`,
      '<Worktree name="experiment" branch="experiment" as="worktree" />',
      "<Dir path={worktree}>",
      '<File path="note.md">first</File>',
      '<Git.Commit message="Record it" as="commit">',
      '  <Git.Add paths="note.md" />',
      "</Git.Commit>",
      "Recorded commit: {commit}",
      QUESTION,
      "</Dir>",
      "</Repository>",
    ].join("\n");

    const prefix = yield* left(fixture, source, live);
    const recorded = gitRecords(prefix);
    expect(recorded.map((record) => record.operation)).toEqual(["add", "commit"]);
    const commit = committed(recorded[1]);
    expect(commit).toMatch(/^[0-9a-f]{40}$/);

    // The commit ran in the selected worktree rather than in the Repository's
    // own checkout, which is what the `<Dir>` around it selected.
    const where = recorded[1]?.outcome.ok === true ? recorded[1].outcome.value.checkout : undefined;
    expect(where?.worktreeName).toBe("experiment");
    expect(where?.checkoutPath).toBe(
      `${worktreeSlot(fixture.managed, yield* commonOf(fixture, where?.checkoutPath ?? ""), "experiment")}/checkout`,
    );

    // The selected worktree is removed outright — the state a selector would
    // refuse and a repair would recreate.
    yield* rm(where?.checkoutPath ?? "", { recursive: true, force: true });

    const replayed = counters();
    const again = yield* run(fixture, source, new InMemoryStream([...prefix]), replayed, {
      between: () => answered(),
    });

    expect(again.refusal).toBe(undefined);
    expect(again.output).toContain(`Recorded commit: ${commit}`);
    // Nothing was selected, cloned, added, recreated or repaired.
    expect(methodsCalled(replayed)).toEqual([]);
    expect(replayed.identity).toEqual([]);
    expect(yield* exists(where?.checkoutPath ?? "")).toBe(false);
  });

  it("E4: resumes two spawned branches' Git in reverse order, sharing nothing", function* () {
    const fixture = yield* useFixture();
    const live = counters();
    // Two branches, two different managed repositories, two questions. Each
    // branch stages at its own position in its own coroutine.
    const branch = (name: string) =>
      [
        `<Spawn><Repository name=${JSON.stringify(name)} url=${JSON.stringify(fixture.origin)}>`,
        `<File path="${name}.md">${name}</File>`,
        `<Git.Add paths="${name}.md" />`,
        `<Elicit as="answer"><Form.Input name="note" label="Note" />Question for ${name}</Elicit>`,
        `<Git.Add paths="${name}.md" />`,
        "</Repository></Spawn>",
      ].join("\n");
    const source = ["<All>", branch("alpha"), branch("beta"), "</All>"].join("\n");

    const prefix = yield* scoped(function* () {
      const stream = new InMemoryStream();
      const waiting = withResolvers<void>();
      let asked = 0;
      const task = yield* spawn(() =>
        run(fixture, source, stream, live, {
          *between(): Operation<void> {
            yield* Elicitation.around({
              *elicit(): Operation<unknown> {
                asked += 1;
                if (asked === 2) {
                  waiting.resolve();
                }
                return yield* suspend();
              },
            });
          },
        }),
      );
      yield* race([
        waiting.operation,
        (function* (): Operation<never> {
          yield* sleep(30_000);
          throw new Error("both branches never reached their questions");
        })(),
      ]);
      const held = [...(yield* stream.readAll())];
      yield* task.halt();
      return held;
    });

    // Two staged operations, on two different coroutines, and neither branch's
    // record is in the other's.
    const staged = prefix.filter(
      (event) => event.type === "yield" && event.description.type === REPL_REPOSITORY_GIT,
    );
    expect(staged.length).toBe(2);
    expect(
      new Set(staged.map((event) => (event.type === "yield" ? event.coroutineId : ""))).size,
    ).toBe(2);

    // Continued with the answers arriving in the other order: `alpha` reached
    // its question first and is answered last here.
    const replayed = counters();
    const again = yield* run(fixture, source, new InMemoryStream([...prefix]), replayed, {
      *between(): Operation<void> {
        yield* Elicitation.around({
          *elicit([request]: [ElicitationRequest]): Operation<unknown> {
            yield* sleep(request.message.includes("alpha") ? 30 : 0);
            return {};
          },
        });
      },
    });

    expect(again.refusal).toBe(undefined);
    // Each branch replayed its own saved staging and performed its own suffix
    // once: four records in all, and no cursor or result shared between them.
    expect(gitRecords(again.events).length).toBe(4);
    expect(methodsCalled(replayed).filter((word) => word === "add").length).toBe(2);
  });
});
