import { testManagedGitLockOptions } from "../../../git/tests/support/managed-lock.ts";
import { it } from "@executablemd/test-support/bdd";
import { ensure, resource, scoped, until } from "effection";
import type { Operation, Result } from "effection";
import { rm } from "@effectionx/fs";
import { appendFile, mkdtemp, open, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API, Permissions, useHostFiles } from "@executablemd/runtime";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";
import type { Json } from "@executablemd/core";
import type { ExecutionInstallation } from "@executablemd/core/host";
import { gitPlugin } from "@executablemd/git";
import type { HelperAssembly } from "@executablemd/git/credential-helper";
import { useDenoRepositoryOperations } from "@executablemd/git/deno";
import type { DenoRepositoryOperations } from "@executablemd/git/deno";
import { runGit } from "./fixture-git.ts";
import { replRepositoryPlugin } from "../../src/repl/repositories/plugin.ts";
import { replRepositoryInstallation } from "../../src/repl/repositories/deno/provider.ts";
import { ordinaryGeneratedSelection } from "../../src/evaluation-profile.ts";
import { ReplHost } from "../../src/repl/host.ts";
import { submitReplEntry } from "../../src/repl/session.ts";
import type { ReplSession } from "../../src/repl/session.ts";
import type { ReplExecution } from "../../src/repl/journal.ts";
import { projectRepl } from "../../src/repl/model.ts";

/** The credential-helper assembly this suite's host selects. Never invoked. */
const SUITE_HELPER: HelperAssembly = Object.freeze({
  runtime: "source",
  platform: "unix",
  execPath: "/nonexistent/xmd",
});

/** The branch every publication in this suite names. */
export const BRANCH = "repl-push-check";

const STATED_IDENTITY: Record<string, string> = {
  GIT_AUTHOR_IDENT: "Entry Author <author@example.test> 1700000000 +0000",
  GIT_COMMITTER_IDENT: "Entry Committer <committer@example.test> 1700000000 +0000",
};

// deno-lint-ignore require-yield
function* statedIdentity(variable: string): Operation<string | undefined> {
  return STATED_IDENTITY[variable];
}

/** A scratch directory, canonical so every path compares as Git reports it. */
export function useRoot(): Operation<string> {
  return resource<string>(function* (provide) {
    const root = yield* until(realpath(yield* until(mkdtemp(join(tmpdir(), "repl-dir-repo-")))));
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    yield* provide(root);
  });
}

export function git(root: string, cwd: string, ...args: string[]): Operation<string> {
  return runGit(cwd, args, { home: root });
}

/** A bare repository's branch, read without any component or journal. */
export function* bareRef(root: string, bare: string, branch: string): Operation<string> {
  const listed = yield* git(root, root, "--git-dir", bare, "for-each-ref", `refs/heads/${branch}`);
  return listed === "" ? "absent" : (listed.split(" ")[0] ?? "");
}

/** Every ref a bare repository holds, as one comparable string. */
export function bareRefs(root: string, bare: string): Operation<string> {
  return git(root, root, "--git-dir", bare, "for-each-ref");
}

/**
 * The checkout a REPL is started in, with an origin of its own.
 *
 * Seeded and published, so a publication that wrongly chose this checkout would
 * have somewhere to go and the row could see it arrive.
 */
export function* useLaunch(root: string): Operation<{ launch: string; origin: string }> {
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
export function* useWork(root: string, parent: string, origin: string): Operation<Work> {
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

export interface Counted {
  /** Every native repository operation the entry asked for, by method. */
  readonly calls: string[];
}

export function counted(): Counted {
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
export function* replInstallations(): Operation<readonly ExecutionInstallation[]> {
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
export function* useHost(name: string, launch: string): Operation<void> {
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

export function opened(result: Result<ReplSession>): ReplSession {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

export function execution(id: string): ReplExecution {
  return { id, stream: new InMemoryStream([]) };
}

export interface Ran {
  readonly events: readonly DurableEvent[];
  readonly outcome: Result<unknown> | undefined;
}

interface Session {
  readonly root: string;
  readonly launch: string;
  readonly seen: Counted;
}

/** The per-entry capability the production selector builds, counted. */
export function entryInstallation(session: Session) {
  return (owner: string) =>
    replRepositoryInstallation(owner, {
      ...testManagedGitLockOptions(),
      identity: statedIdentity,
      root: join(session.root, "repositories"),
      operations: countingOperations(session.seen),
    });
}

/** One submitted entry, run to completion through the production session. */
export function submit(session: Session, source: string, run: ReplExecution): Operation<Ran> {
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
export function* waitForQuestion(session: ReplSession): Operation<void> {
  const changes = yield* session.elicitation.changes;
  if (session.elicitation.pending !== undefined) {
    return;
  }
  yield* changes.next();
}

/** The durable types one history holds, in order. */
export function types(events: readonly DurableEvent[]): string[] {
  return events.flatMap((event) => (event.type === "yield" ? [event.description.type] : []));
}

/** The settled bindings of this history's first entry. */
export function bindings(events: readonly DurableEvent[]): Record<string, Json> {
  const projected = projectRepl(events);
  if (!projected.ok) {
    throw projected.error;
  }
  const terminal = projected.value.entries[0]?.terminal;
  return Object.fromEntries((terminal?.bindings ?? []).map((one) => [one.name, one.value]));
}

/** The paths one `<Git.Files>` page names. */
export function pathsOf(page: Json | undefined): readonly Json[] {
  if (typeof page !== "object" || page === null || Array.isArray(page)) {
    throw new Error(`not a Git.Files page: ${JSON.stringify(page)}`);
  }
  const paths = page["paths"];
  if (!Array.isArray(paths)) {
    throw new Error(`a Git.Files page with no paths: ${JSON.stringify(page)}`);
  }
  return paths;
}

export function failure(ran: Ran): unknown {
  if (ran.outcome === undefined || ran.outcome.ok) {
    throw new Error(`the entry did not fail: ${JSON.stringify(ran.outcome)}`);
  }
  return ran.outcome.error;
}

export function errorName(error: unknown): string {
  return error instanceof Error ? error.name : String(error);
}

export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export const PUSH_IN_WORK = ['<Dir path="work">', "<Git.Push />", "</Dir>", ""].join("\n");
