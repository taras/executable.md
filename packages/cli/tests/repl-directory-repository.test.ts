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
import { ensure, resource, scoped, spawn, until } from "effection";
import type { Operation, Result } from "effection";
import { rm } from "@effectionx/fs";
import { appendFile, mkdir, mkdtemp, open, realpath, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API, Permissions, useHostFiles } from "@executablemd/runtime";
import { DivergenceError, InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";
import type { Json } from "@executablemd/core";
import type { ExecutionInstallation } from "@executablemd/core/host";
import { gitPlugin, GIT_HOST_EFFECT } from "@executablemd/git";
import type { HelperAssembly } from "@executablemd/git/credential-helper";
import { useDenoRepositoryOperations } from "@executablemd/git/deno";
import type { DenoRepositoryOperations } from "@executablemd/git/deno";
import { runGit } from "./support/fixture-git.ts";
import { replRepositoryPlugin } from "../src/repl/repositories/plugin.ts";
import { replRepositoryInstallation } from "../src/repl/repositories/deno/provider.ts";
import { REPL_REPOSITORY_PUSH_REQUEST } from "../src/repl/repositories/push-records.ts";
import { REPL_REPOSITORY_GIT } from "../src/repl/repositories/git-records.ts";
import { ordinaryGeneratedSelection } from "../src/evaluation-profile.ts";
import { ReplHost } from "../src/repl/host.ts";
import { openReplSession, submitReplEntry } from "../src/repl/session.ts";
import type { ReplSession } from "../src/repl/session.ts";
import type { ReplExecution } from "../src/repl/journal.ts";
import { projectRepl } from "../src/repl/model.ts";

/** The credential-helper assembly this suite's host selects. Never invoked. */
const SUITE_HELPER: HelperAssembly = Object.freeze({
  runtime: "source",
  platform: "unix",
  execPath: "/nonexistent/xmd",
});

/** The branch every publication in this suite names. */
const BRANCH = "repl-push-check";

const STATED_IDENTITY: Record<string, string> = {
  GIT_AUTHOR_IDENT: "Entry Author <author@example.test> 1700000000 +0000",
  GIT_COMMITTER_IDENT: "Entry Committer <committer@example.test> 1700000000 +0000",
};

// deno-lint-ignore require-yield
function* statedIdentity(variable: string): Operation<string | undefined> {
  return STATED_IDENTITY[variable];
}

/** A scratch directory, canonical so every path compares as Git reports it. */
function useRoot(): Operation<string> {
  return resource<string>(function* (provide) {
    const root = yield* until(realpath(yield* until(mkdtemp(join(tmpdir(), "repl-dir-repo-")))));
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    yield* provide(root);
  });
}

function git(root: string, cwd: string, ...args: string[]): Operation<string> {
  return runGit(cwd, args, { home: root });
}

/** A bare repository's branch, read without any component or journal. */
function* bareRef(root: string, bare: string, branch: string): Operation<string> {
  const listed = yield* git(root, root, "--git-dir", bare, "for-each-ref", `refs/heads/${branch}`);
  return listed === "" ? "absent" : (listed.split(" ")[0] ?? "");
}

/** Every ref a bare repository holds, as one comparable string. */
function bareRefs(root: string, bare: string): Operation<string> {
  return git(root, root, "--git-dir", bare, "for-each-ref");
}

/**
 * The checkout a REPL is started in, with an origin of its own.
 *
 * Seeded and published, so a publication that wrongly chose this checkout would
 * have somewhere to go and the row could see it arrive.
 */
function* useLaunch(root: string): Operation<{ launch: string; origin: string }> {
  const launch = join(root, "launch");
  const origin = join(root, "launch-origin.git");
  yield* git(root, root, "init", "-q", "--bare", "-b", "main", origin);
  yield* git(root, root, "init", "-q", "-b", "main", launch);
  yield* until(writeFile(join(launch, "seed.md"), "seed\n"));
  yield* git(root, launch, "add", "seed.md");
  yield* git(root, launch, "commit", "-q", "-m", "seed");
  yield* git(root, launch, "remote", "add", "origin", origin);
  yield* git(root, launch, "push", "-q", origin, "main:refs/heads/main");
  return { launch, origin };
}

interface Work {
  readonly work: string;
  readonly base: string;
  readonly tip: string;
}

/**
 * A scratch repository of its own, two commits deep, on {@link BRANCH}.
 *
 * Made the way the issue's shell made it: `git init` in a directory that may sit
 * inside another checkout, with `origin` set to whatever the row names.
 */
function* useWork(root: string, parent: string, origin: string): Operation<Work> {
  const work = join(parent, "work");
  yield* git(root, parent, "init", "-q", "-b", BRANCH, work);
  yield* until(writeFile(join(work, "work.md"), "work\n"));
  yield* git(root, work, "add", "work.md");
  yield* git(root, work, "commit", "-q", "-m", "base");
  const base = yield* git(root, work, "rev-parse", "HEAD");
  yield* git(root, work, "commit", "-q", "--allow-empty", "-m", "tip");
  const tip = yield* git(root, work, "rev-parse", "HEAD");
  yield* git(root, work, "remote", "add", "origin", origin);
  return { work, base, tip };
}

interface Counted {
  /** Every native repository operation the entry asked for, by method. */
  readonly calls: string[];
}

function counted(): Counted {
  return { calls: [] };
}

/** The production handle, with every native operation it performs counted. */
function countingOperations(seen: Counted): () => Operation<DenoRepositoryOperations> {
  return function* (): Operation<DenoRepositoryOperations> {
    const real = yield* useDenoRepositoryOperations(SUITE_HELPER);
    return {
      *ambientCheckout(from) {
        seen.calls.push("ambientCheckout");
        return yield* real.ambientCheckout(from);
      },
      *ambientRepository(from) {
        seen.calls.push("ambientRepository");
        return yield* real.ambientRepository(from);
      },
      *selectRepository(slot, request) {
        seen.calls.push("selectRepository");
        return yield* real.selectRepository(slot, request);
      },
      *selectWorktree(slot, creation) {
        seen.calls.push("selectWorktree");
        return yield* real.selectWorktree(slot, creation);
      },
      *createWorktree(repositoryDirectory, checkoutDirectory, branch, base) {
        seen.calls.push("createWorktree");
        return yield* real.createWorktree(repositoryDirectory, checkoutDirectory, branch, base);
      },
      *switch(checkout, workingDirectory, branch, base) {
        seen.calls.push("switch");
        return yield* real.switch(checkout, workingDirectory, branch, base);
      },
      *add(checkout, workingDirectory, paths) {
        seen.calls.push("add");
        return yield* real.add(checkout, workingDirectory, paths);
      },
      *commit(checkout, workingDirectory, message, messageSource, identity) {
        seen.calls.push("commit");
        return yield* real.commit(checkout, workingDirectory, message, messageSource, identity);
      },
      *currentBranch(directory) {
        seen.calls.push("currentBranch");
        return yield* real.currentBranch(directory);
      },
      *resolveCommit(directory, revision) {
        seen.calls.push("resolveCommit");
        return yield* real.resolveCommit(directory, revision);
      },
      *commitPresent(directory, commit) {
        seen.calls.push("commitPresent");
        return yield* real.commitPresent(directory, commit);
      },
      *inspectRepository(directory) {
        seen.calls.push("inspectRepository");
        return yield* real.inspectRepository(directory);
      },
      *observe(element, request, place, verifier) {
        seen.calls.push("observe");
        return yield* real.observe(element, request, place, verifier);
      },
      *pushProvider(commonDirectory, origin, inputs) {
        seen.calls.push("pushProvider");
        return yield* real.pushProvider(commonDirectory, origin, inputs);
      },
    };
  };
}

/** What the bundled Git Plugin contributes for the `repl` command. */
function* replInstallations(): Operation<readonly ExecutionInstallation[]> {
  const bundled = replRepositoryPlugin(gitPlugin);
  const install = bundled.install;
  if (install === undefined) {
    throw new Error("the bundled Plugin installs nothing");
  }
  const installed = yield* install.call(bundled, { command: "repl", args: [] });
  if (installed === undefined) {
    throw new Error("the bundled Plugin declared nothing for the repl command");
  }
  return [{ admissions: [...(installed.admissions ?? [])] }];
}

/** The host half a runtime entrypoint owns, the launch directory and its policy. */
function* useHost(name: string, launch: string): Operation<void> {
  yield* ReplHost.around(
    {
      // deno-lint-ignore require-yield
      *identify(): Operation<string> {
        return name;
      },
      *createExclusive([path]): Operation<void> {
        const handle = yield* until(open(path, "wx"));
        yield* until(handle.close());
      },
      *appendRecord([path, record]: [string, string]): Operation<void> {
        yield* until(appendFile(path, record));
      },
    },
    { at: "min" },
  );
  yield* useHostFiles();
  yield* API.Env.around(
    {
      // deno-lint-ignore require-yield
      *cwd(): Operation<string> {
        return launch;
      },
    },
    { at: "min" },
  );
  // A managed Worktree's path is absolute, and these rows enter it.
  yield* Permissions.around({
    files: ([operation], next) => (operation === "absolute" ? true : next(operation)),
  });
}

function opened(result: Result<ReplSession>): ReplSession {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

function execution(id: string): ReplExecution {
  return { id, stream: new InMemoryStream([]) };
}

interface Ran {
  readonly events: readonly DurableEvent[];
  readonly outcome: Result<unknown> | undefined;
}

interface Session {
  readonly root: string;
  readonly launch: string;
  readonly seen: Counted;
}

/** The per-entry capability the production selector builds, counted. */
function entryInstallation(session: Session) {
  return (owner: string) =>
    replRepositoryInstallation(owner, {
      identity: statedIdentity,
      root: join(session.root, "repositories"),
      operations: countingOperations(session.seen),
    });
}

/** One submitted entry, run to completion through the production session. */
function submit(session: Session, source: string, run: ReplExecution): Operation<Ran> {
  return scoped(function* (): Operation<Ran> {
    yield* useHost(run.id, session.launch);
    const entry = opened(
      yield* submitReplEntry({
        execution: run,
        source,
        installations: [...(yield* replInstallations())],
        generated: ordinaryGeneratedSelection(),
        entryInstallation: entryInstallation(session),
      }),
    );
    const outcome = yield* entry.join();
    return { events: yield* run.stream.readAll(), outcome };
  });
}

/** Wait until this session is holding a question. */
function* waitForQuestion(session: ReplSession): Operation<void> {
  const changes = yield* session.elicitation.changes;
  if (session.elicitation.pending !== undefined) {
    return;
  }
  yield* changes.next();
}

/** The durable types one history holds, in order. */
function types(events: readonly DurableEvent[]): string[] {
  return events.flatMap((event) => (event.type === "yield" ? [event.description.type] : []));
}

/** The settled bindings of this history's first entry. */
function bindings(events: readonly DurableEvent[]): Record<string, Json> {
  const projected = projectRepl(events);
  if (!projected.ok) {
    throw projected.error;
  }
  const terminal = projected.value.entries[0]?.terminal;
  return Object.fromEntries((terminal?.bindings ?? []).map((one) => [one.name, one.value]));
}

/** The paths one `<Git.Files>` page names. */
function pathsOf(page: Json | undefined): readonly Json[] {
  if (typeof page !== "object" || page === null || Array.isArray(page)) {
    throw new Error(`not a Git.Files page: ${JSON.stringify(page)}`);
  }
  const paths = page["paths"];
  if (!Array.isArray(paths)) {
    throw new Error(`a Git.Files page with no paths: ${JSON.stringify(page)}`);
  }
  return paths;
}

function failure(ran: Ran): unknown {
  if (ran.outcome === undefined || ran.outcome.ok) {
    throw new Error(`the entry did not fail: ${JSON.stringify(ran.outcome)}`);
  }
  return ran.outcome.error;
}

function errorName(error: unknown): string {
  return error instanceof Error ? error.name : String(error);
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

const PUSH_IN_WORK = ['<Dir path="work">', "<Git.Push />", "</Dir>", ""].join("\n");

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

  it("D5: a lexical Repository still wins in a directory holding a nested repository", function* () {
    const root = yield* useRoot();
    const { launch, origin: launchOrigin } = yield* useLaunch(root);
    const seed = yield* git(root, launch, "rev-parse", "HEAD");
    const nestedOrigin = join(root, "nested-origin.git");
    yield* git(root, root, "init", "-q", "--bare", nestedOrigin);

    const ran = yield* submit(
      { root, launch, seen: counted() },
      [
        `<Repository name="project" url=${JSON.stringify(launchOrigin)}>`,
        "",
        '<Git.Switch branch="lexical-push" />',
        "",
        "```sh exec",
        "set -eu",
        "git init -q -b nested-main nested",
        "git -C nested -c user.name=N -c user.email=n@example.invalid commit -q --allow-empty -m n",
        `git -C nested remote add origin ${JSON.stringify(nestedOrigin)}`,
        "```",
        "",
        '<Dir path="nested">',
        "<Git.Push />",
        "</Dir>",
        "",
        "</Repository>",
        "",
      ].join("\n"),
      execution("d5"),
    );

    expect(ran.outcome?.ok ? "ok" : errorText(failure(ran))).toBe("ok");
    // The managed checkout's branch went to the Repository's origin; the nested
    // repository and its origin were not what the Repository in scope names.
    expect(yield* bareRef(root, launchOrigin, "lexical-push")).toBe(seed);
    expect(yield* bareRefs(root, nestedOrigin)).toBe("");
  });

  it("D6: a Dir into a Worktree this entry selected acts on that selection", function* () {
    const root = yield* useRoot();
    const { launch } = yield* useLaunch(root);

    const ran = yield* submit(
      { root, launch, seen: counted() },
      [
        '<Worktree name="wt" branch="wt-branch" as="wt" />',
        "",
        "<Dir path={wt}>",
        '<Git.Switch branch="wt-next" />',
        "</Dir>",
        "",
        "<Dir path={wt}>",
        '<Git.Switch branch="wt-third" />',
        "</Dir>",
        "",
      ].join("\n"),
      execution("d6"),
    );

    expect(ran.outcome?.ok).toBe(true);
    const switches = ran.events.flatMap((event) =>
      event.type === "yield" && event.description.type === REPL_REPOSITORY_GIT
        ? [JSON.stringify(event.result)]
        : [],
    );
    expect(switches).toHaveLength(2);
    // Under the Worktree's own name, both times: an unheld selection of the same
    // checkout would have answered with no Worktree name, and replaced the
    // routing the second Switch reaches.
    for (const recorded of switches) {
      expect(recorded).toContain('"worktreeName":"wt"');
    }
    const worktree = bindings(ran.events)["wt"];
    expect(typeof worktree).toBe("string");
    expect(yield* git(root, String(worktree), "branch", "--show-current")).toBe("wt-third");
    expect(yield* git(root, launch, "branch", "--show-current")).toBe("main");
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
      '<Elicit schema={{ type: "object", properties: { decision: { type: "string" } }, ' +
        'required: ["decision"], additionalProperties: false }} as="answer">Continue?</Elicit>',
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
