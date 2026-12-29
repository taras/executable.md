import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { GIT_HOST_EFFECT } from "@executablemd/git";
import { REPL_REPOSITORY_PUSH_REQUEST } from "../src/repl/repositories/push-records.ts";
import { captureReplEntry } from "./fixtures/repl/failure-journal.ts";
import { INLINE_SOURCE_PATH } from "@executablemd/core";
import {
  counted,
  execution,
  PUBLISHING,
  reopen,
  submit,
  types,
  useFixture,
} from "./support/repl-push-harness.ts";

const OWNER = "packages/cli/tests/repl-push-lock.test.ts";

describe("managed publication holds the production advisory lock", () => {
  it("C1: one executing entry initializes once, and publishes under its own owner", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "C1: one executing entry initializes once, and publishes under its own owner",
      },
      "execution-cli-1",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const fixture = yield* useFixture();
        const seen = counted();
        const run = entry;

        const ran = yield* submit(fixture, PUBLISHING(fixture), run, seen);
        expect(ran.outcome?.ok).toBe(true);

        // Exactly one owner, derived by the session, and exactly one
        // initialization: the factory registers it and core calls it once.
        expect(seen.owners).toHaveLength(1);
        expect(seen.owners[0]).toContain("executablemd.repl");
        expect(seen.initialized).toBe(1);
        // The capability its entry ran with is the whole of what this host selects:
        // the checkouts, the local Git and the publication, in one history.
        const held = types(ran.events);
        expect(held).toContain("repl_repository_placement");
        expect(held).toContain("repl_repository_git");
        expect(held).toContain("repl_repository_local");
        expect(held).toContain(REPL_REPOSITORY_PUSH_REQUEST);
        expect(held).toContain(GIT_HOST_EFFECT);
      },
    ));

  it("C2: a session that only reads a history initializes nothing", () =>
    captureReplEntry(
      { owner: OWNER, name: "C2: a session that only reads a history initializes nothing" },
      "execution-cli-2",
      INLINE_SOURCE_PATH,
      function* (entry) {
        const fixture = yield* useFixture();
        const first = counted();
        const run = entry;
        const ran = yield* submit(fixture, PUBLISHING(fixture), run, first);
        expect(ran.outcome?.ok).toBe(true);
        expect(first.initialized).toBe(1);

        // Reopened over the settled history: a passive view runs no entry, so the
        // factory is never called, nothing is initialized, and no managed root or
        // publication is reached.
        const passive = counted();
        const again = yield* reopen(fixture, execution(run.id, ran.events), passive);
        expect(again.outcome?.ok).toBe(true);
        expect(passive.owners).toEqual([]);
        expect(passive.initialized).toBe(0);
      },
    ));

  it("C3: two entries of one execution are two owners and two initializations", () =>
    captureReplEntry(
      {
        owner: OWNER,
        name: "C3: two entries of one execution are two owners and two initializations",
      },
      "execution-cli-3",
      INLINE_SOURCE_PATH,
      function* (run) {
        const fixture = yield* useFixture();
        const seen = counted();

        const first = yield* submit(fixture, PUBLISHING(fixture), run, seen);
        expect(first.outcome?.ok).toBe(true);
        const second = yield* submit(
          fixture,
          [
            `<Repository name="project" url=${JSON.stringify(fixture.origin)}>`,
            `  <File path="second.md">second</File>`,
            `  <Git.Add paths="second.md" />`,
            `  <Git.Commit message="Second" as="commit" />`,
            `  <Git.Push />`,
            `</Repository>`,
            "",
          ].join("\n"),
          execution(run.id, first.events),
          seen,
        );
        expect(second.outcome?.ok).toBe(true);

        expect(seen.initialized).toBe(2);
        expect(seen.owners).toHaveLength(2);
        expect(new Set(seen.owners).size).toBe(2);
      },
    ));
});
