/** ORC15 verifies that a diagnostic trace grants no authority. */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { exists, readTextFile } from "@effectionx/fs";
import { type Operation } from "effection";
import { join } from "node:path";
import { git, runOrdinary, useAmbient, useRemote } from "./support/run-composition-fixtures.ts";

describe("ORC15 — a trace is not evidence", () => {
  it("refuses a PullRequest handed the trace of an execution that really published", function* () {
    const remote = yield* useRemote();
    const first = yield* useAmbient(remote);
    const trace = join(first.root, "..", "published.jsonl");

    // A real publication, written into a real diagnostic trace.
    yield* runOrdinary(
      [
        `<Git.Switch branch="traced-push" />`,
        `<File path="pushed.md">pushed</File>`,
        `<Git.Add paths="pushed.md" />`,
        `<Git.Commit message="Pushed" as="commit" />`,
        `<Git.Push />`,
      ].join("\n"),
      { root: first.root, cwd: first.checkout, journal: trace },
    );
    const published = git(["rev-parse", "HEAD"], first.checkout, first.home);
    expect(git(["rev-parse", "traced-push"], remote, first.home)).toBe(published);
    expect(yield* exists(trace)).toBe(true);
    const written = yield* readTextFile(trace);
    // The trace holds this run's own events, and none of them is the
    // publication: an ordinary run journals no repository effect at all, so
    // there is not even a record for a later run to misread as evidence.
    expect(written.length).toBeGreaterThan(0);
    expect(written).toContain("import_component");
    expect(written).not.toContain("git-push");
    expect(written).not.toContain("git_host");

    // A new execution, on the same checkout, on the same branch, at the same
    // commit — handed that exact file as its journal, and containing only a
    // pull request.
    const failure = yield* raisedValue(
      runOrdinary(`<PullRequest title="Traced" as="pullRequest"></PullRequest>`, {
        root: first.root,
        cwd: first.checkout,
        journal: trace,
      }),
    );
    expect(String(failure)).toContain("holds no successful <Git.Push> result");

    // The second run wrote its own events after the first run's, which is what
    // a trace is: a file appended to, never a file read back. Nothing in it
    // authorized anything, and there is still no publication recorded anywhere
    // in it.
    const after = yield* readTextFile(trace);
    expect(after.startsWith(written)).toBe(true);
    expect(after.length).toBeGreaterThan(written.length);
    expect(after).not.toContain("git-push");
    expect(after).not.toContain("git_host");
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
