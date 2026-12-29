/**
 * Which checkout a REPL Git element acts on (#1720, DEC-023).
 *
 * Outside a lexical `<Repository>`, an element acts on the checkout its own
 * working directory is in, as Git reports it, rather than on the checkout the
 * REPL was started in. These rows hold that rule to the production session: the
 * real entry factory, the real selector and native Git against repositories on
 * disk. Every destination is read back with `git --git-dir` directly, so a row
 * proves what the remote holds rather than what the component or its journal
 * says it did.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped, spawn, until } from "effection";
import type { Operation } from "effection";
import { rm } from "@effectionx/fs";
import { mkdir, symlink } from "node:fs/promises";
import { join } from "node:path";
import { DivergenceError } from "@executablemd/durable-streams";
import { GIT_HOST_EFFECT } from "@executablemd/git";
import { REPL_REPOSITORY_PUSH_REQUEST } from "../src/repl/repositories/push-records.ts";
import { ordinaryGeneratedSelection } from "../src/evaluation-profile.ts";
import { openReplSession, submitReplEntry } from "../src/repl/session.ts";
import type { ReplExecution } from "../src/repl/journal.ts";
import {
  BRANCH,
  useRoot,
  git,
  bareRef,
  bareRefs,
  useLaunch,
  useWork,
  Counted,
  counted,
  replInstallations,
  useHost,
  opened,
  execution,
  Ran,
  entryInstallation,
  submit,
  waitForQuestion,
  types,
  bindings,
  pathsOf,
  failure,
  errorName,
  errorText,
  PUSH_IN_WORK,
} from "./support/repl-directory-repository-fixture.ts";

describe("a REPL Git element acts on the checkout its directory is in (#1720)", () => {
  it("D1: publishes a nested repository's branch to its absolute-path origin, creating it", function* () {
    const root = yield* useRoot();
    const { launch, origin: launchOrigin } = yield* useLaunch(root);
    const bare = join(root, "work-origin.git");
    yield* git(root, root, "init", "-q", "--bare", bare);
    const { tip } = yield* useWork(root, launch, bare);
    const launchBefore = yield* bareRefs(root, launchOrigin);
    expect(yield* bareRef(root, bare, BRANCH)).toBe("absent");

    const ran = yield* submit({ root, launch, seen: counted() }, PUSH_IN_WORK, execution("d1"));

    expect(ran.outcome?.ok).toBe(true);
    // The destination branch exists, at exactly the nested repository's HEAD.
    expect(yield* bareRef(root, bare, BRANCH)).toBe(tip);
    // The launch checkout's own origin was not touched.
    expect(yield* bareRefs(root, launchOrigin)).toBe(launchBefore);
    expect(types(ran.events)).toContain(GIT_HOST_EFFECT);
  });

  it("D2: fast-forwards a nested repository's branch over a file:// origin", function* () {
    const root = yield* useRoot();
    const { launch, origin: launchOrigin } = yield* useLaunch(root);
    const bare = join(root, "work-origin.git");
    yield* git(root, root, "init", "-q", "--bare", bare);
    const { work, base, tip } = yield* useWork(root, launch, `file://${bare}`);
    // Seeded at the ancestor from the bare side, so only the work repository
    // holds the newer commit.
    yield* git(root, root, "--git-dir", bare, "fetch", "-q", work, `${base}:refs/heads/${BRANCH}`);
    const launchBefore = yield* bareRefs(root, launchOrigin);
    expect(yield* bareRef(root, bare, BRANCH)).toBe(base);

    const ran = yield* submit({ root, launch, seen: counted() }, PUSH_IN_WORK, execution("d2"));

    expect(ran.outcome?.ok).toBe(true);
    expect(yield* bareRef(root, bare, BRANCH)).toBe(tip);
    expect(yield* bareRefs(root, launchOrigin)).toBe(launchBefore);
  });

  it("D3: refuses a relative origin before any request or credential", function* () {
    const root = yield* useRoot();
    const { launch, origin: launchOrigin } = yield* useLaunch(root);
    yield* git(root, root, "init", "-q", "--bare", join(launch, "origin.git"));
    yield* useWork(root, launch, "../origin.git");
    const launchBefore = yield* bareRefs(root, launchOrigin);
    const seen = counted();

    const ran = yield* submit({ root, launch, seen }, PUSH_IN_WORK, execution("d3"));

    expect(errorText(failure(ran))).toContain("no usable origin");
    expect(types(ran.events)).not.toContain(REPL_REPOSITORY_PUSH_REQUEST);
    expect(types(ran.events)).not.toContain(GIT_HOST_EFFECT);
    expect(seen.calls).not.toContain("pushProvider");
    expect(yield* bareRef(root, join(launch, "origin.git"), BRANCH)).toBe("absent");
    expect(yield* bareRefs(root, launchOrigin)).toBe(launchBefore);
  });

  it("D4: one entry's identical reads answer for the two repositories their directories are in", function* () {
    const root = yield* useRoot();
    const { launch } = yield* useLaunch(root);
    yield* useWork(root, launch, join(root, "unused.git"));

    const ran = yield* submit(
      { root, launch, seen: counted() },
      [
        '<Git.Files limit={100} as="outer" />',
        "",
        '<Dir path="work">',
        '<Git.Files limit={100} as="inner" />',
        "</Dir>",
        "",
      ].join("\n"),
      execution("d4"),
    );

    expect(ran.outcome?.ok).toBe(true);
    const bound = bindings(ran.events);
    expect(pathsOf(bound["outer"])).toContain("seed.md");
    expect(pathsOf(bound["outer"])).not.toContain("work.md");
    expect(pathsOf(bound["inner"])).toEqual(["work.md"]);
  });

  it("D7: a continuation restores an answer inside a Dir without Git, and refuses another directory", function* () {
    const root = yield* useRoot();
    // Started outside any checkout, so the only retained Git answer is the one
    // the element inside `<Dir>` recorded. `work` is a link, so the authored
    // path stays the same while the directory it reaches changes.
    const launch = join(root, "launch");
    const link = join(launch, "work");
    for (const directory of [join(launch, "first"), join(launch, "second")]) {
      yield* until(mkdir(directory, { recursive: true }));
    }
    const first = yield* useWork(root, join(launch, "first"), join(root, "unused.git"));
    const second = yield* useWork(root, join(launch, "second"), join(root, "unused.git"));
    const asking = [
      '<Dir path="work">',
      '<Git.Files limit={100} as="files" />',
      "</Dir>",
      "",
      '<Elicit as="answer"><Form.Input name="decision" label="decision" required />Continue?</Elicit>',
      "",
      "Answered {answer.decision} with {files.paths.length} paths.",
      "",
    ].join("\n");

    function* pointAt(target: string): Operation<void> {
      yield* rm(link, { force: true });
      yield* until(symlink(target, link));
    }

    /** Leave one entry at its question. */
    function* leftAtQuestion(run: ReplExecution): Operation<void> {
      yield* scoped(function* () {
        yield* useHost(run.id, launch);
        const session = opened(
          yield* submitReplEntry({
            execution: run,
            source: asking,
            installations: [...(yield* replInstallations())],
            generated: ordinaryGeneratedSelection(),
            entryInstallation: entryInstallation({ root, launch, seen: counted() }),
          }),
        );
        yield* waitForQuestion(session);
      });
    }

    /** Continue it, answering the question if it gets that far. */
    function continued(run: ReplExecution, seen: Counted): Operation<Ran> {
      return scoped(function* (): Operation<Ran> {
        yield* useHost(run.id, launch);
        const reopened = yield* openReplSession({
          execution: run,
          installations: [...(yield* replInstallations())],
          generated: ordinaryGeneratedSelection(),
          entryInstallation: entryInstallation({ root, launch, seen }),
        });
        if (!reopened.ok) {
          return { events: yield* run.stream.readAll(), outcome: reopened };
        }
        const session = reopened.value;
        // A refused continuation settles before it reaches the question, and
        // the answerer is halted with this scope.
        yield* spawn(function* () {
          yield* waitForQuestion(session);
          session.elicitation.pending?.submit({ decision: "go" });
        });
        const outcome = yield* session.join();
        return { events: yield* run.stream.readAll(), outcome };
      });
    }

    yield* pointAt(first.work);
    const resumed = execution("d7-same");
    yield* leftAtQuestion(resumed);
    const seen = counted();
    const same = yield* continued(resumed, seen);
    expect(same.outcome?.ok).toBe(true);
    // The read inside the Dir came back from its record: no discovery and no
    // read ran to restore it.
    expect(seen.calls).toEqual([]);
    expect(bindings(same.events)["answer"]).toEqual({ decision: "go" });
    expect(pathsOf(bindings(same.events)["files"])).toEqual(["work.md"]);

    const moved = execution("d7-moved");
    yield* leftAtQuestion(moved);
    yield* pointAt(second.work);
    const refused = failure(yield* continued(moved, counted()));
    // Stopped at the saved answer itself: the history holds an answer about
    // another directory at this position, so it does not describe this request.
    expect(refused).toBeInstanceOf(DivergenceError);
    expect(errorText(refused)).toContain('"placement",1,"ambient-owner"');
  });

  it("D8: an element whose directory is in no checkout refuses with the root-level sentence", function* () {
    const root = yield* useRoot();
    const { launch } = yield* useLaunch(root);
    const plain = join(root, "plain");
    yield* until(mkdir(plain, { recursive: true }));

    const ran = yield* submit(
      { root, launch, seen: counted() },
      [
        '<Git.Files limit={100} as="outer" />',
        "",
        `<Dir path=${JSON.stringify(plain)}>`,
        '<Git.Files limit={100} as="inner" />',
        "</Dir>",
        "",
      ].join("\n"),
      execution("d8"),
    );

    expect(errorName(failure(ran))).toBe("NoAmbientRepositoryError");
  });
});
