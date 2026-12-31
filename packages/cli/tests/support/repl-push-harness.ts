import { testManagedGitLockOptions } from "../../../git/tests/support/managed-lock.ts";
/** Shared production-path harness for the REPL push capability suites. */
import { ensure, resource, scoped, until } from "effection";
import type { Operation, Result } from "effection";
import { rm } from "@effectionx/fs";
import { appendFile, mkdtemp, open, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API, useHostFiles } from "@executablemd/runtime";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";
import { Execution } from "@executablemd/core/api";
import type { ExecutionInstallation } from "@executablemd/core/host";
import { gitPlugin } from "@executablemd/git";
import { runGit } from "./fixture-git.ts";
import { replRepositoryPlugin } from "../../src/repl/repositories/plugin.ts";
import { replRepositoryInstallation } from "../../src/repl/repositories/deno/provider.ts";
import { REPL_REPOSITORY_PUSH_REQUEST } from "../../src/repl/repositories/push-records.ts";
import { ordinaryGeneratedSelection } from "../../src/evaluation-profile.ts";
import { ReplHost } from "../../src/repl/host.ts";
import { openReplSession, submitReplEntry } from "../../src/repl/session.ts";
import type { ReplSession } from "../../src/repl/session.ts";
import type { ReplExecution } from "../../src/repl/journal.ts";

export interface Fixture {
  readonly root: string;
  readonly checkout: string;
  readonly origin: string;
  readonly managed: string;
}

/** One checkout and one bare remote, which is all these rows need. */
export function useFixture(): Operation<Fixture> {
  return resource<Fixture>(function* (provide) {
    const root = yield* until(realpath(yield* until(mkdtemp(join(tmpdir(), "repl-push-cli-")))));
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    const checkout = join(root, "checkout");
    const origin = join(root, "origin.git");
    yield* runGit(root, ["init", "--bare", "-b", "main", origin], { home: root });
    yield* runGit(root, ["init", "-b", "main", checkout], { home: root });
    yield* until(writeFile(join(checkout, "seed.md"), "seed\n"));
    yield* runGit(checkout, ["add", "seed.md"], { home: root });
    yield* runGit(checkout, ["commit", "-m", "seed"], { home: root });
    yield* runGit(checkout, ["push", origin, "main:refs/heads/main"], { home: root });
    yield* provide({ root, checkout, origin, managed: join(root, "repositories") });
  });
}

/**
 * The author and committer this suite's host states.
 *
 * `<Git.Commit>` borrows the *invoking person's* identity, which the production
 * reader asks native Git for in the environment the command was started in. On
 * a developer's machine Git auto-detects one from the operating-system user; a
 * continuous-integration runner whose hostname carries no domain can detect
 * nothing, `git var` fails, and the commit in these entries would report its
 * ordinary missing-identity refusal — failing the row for a reason that is
 * about the runner rather than about the assembly these rows are measuring.
 */
const STATED_IDENTITY: Record<string, string> = {
  GIT_AUTHOR_IDENT: "Entry Author <author@example.test> 1700000000 +0000",
  GIT_COMMITTER_IDENT: "Entry Committer <committer@example.test> 1700000000 +0000",
};

/** That identity, as the host reads one. */
// deno-lint-ignore require-yield
function* statedIdentity(variable: string): Operation<string | undefined> {
  return STATED_IDENTITY[variable];
}

/** The host half a runtime entrypoint owns, installed here by the suite. */
function useNodeReplHost(name: string): Operation<void> {
  return ReplHost.around(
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
}

/** Where every authored path in these entries resolves. */
function useWorkingDirectory(directory: string): Operation<void> {
  return API.Env.around(
    {
      // deno-lint-ignore require-yield
      *cwd(): Operation<string> {
        return directory;
      },
    },
    { at: "min" },
  );
}

/**
 * What the Git Plugin contributes for the `repl` command.
 *
 * Called in the scope the session is opened in, because installing is what
 * registers the vocabulary: `<Git.Push />` resolves in preflight and in the
 * entry through this registry, exactly as it does under the real command, and
 * this harness supplies no component catalog of its own.
 */
function* replInstallations(): Operation<readonly ExecutionInstallation[]> {
  // The command's own assembly of the bundled Plugin, which is what a profile
  // carries: the vocabulary and the domain admissions come from Git, and the
  // admission that reads an entry's own repository history back belongs to this
  // command, so asking the bundled Plugin alone would declare nothing here.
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

/** What one run's assembly did, as these rows read it. */
export interface Counted {
  /** Every owner the session derived and handed to the factory. */
  readonly owners: string[];
  /** How many times core invoked `init` for an execution. */
  initialized: number;
}

export function counted(): Counted {
  return { owners: [], initialized: 0 };
}

function opened(result: Result<ReplSession>): ReplSession {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

export function execution(id: string, events: readonly DurableEvent[] = []): ReplExecution {
  return { id, stream: new InMemoryStream([...events]) };
}

interface Ran {
  readonly events: readonly DurableEvent[];
  readonly outcome: Result<unknown> | undefined;
}

interface RunOptions {
  /** Whether this host selects a managed root at all. */
  readonly root?: string | undefined;
  /** Whether this host selects an entry capability at all. */
  readonly host?: boolean;
}

/**
 * One submitted entry, run through the production session.
 *
 * The factory is the one the production selector selects, and the owner is the
 * one the session derives: what these rows are about is that assembly, so none
 * of it is substituted.
 */
export function submit(
  fixture: Fixture,
  source: string,
  run: ReplExecution,
  seen: Counted,
  options: RunOptions = {},
): Operation<Ran> {
  return scoped(function* (): Operation<Ran> {
    yield* useNodeReplHost(run.id);
    yield* useHostFiles();
    yield* useWorkingDirectory(fixture.checkout);
    // Counted on the same seam core invokes, so "one initialization per
    // executing entry" is measured rather than inferred.
    yield* Execution.around({
      *init(_args, next): Operation<void> {
        seen.initialized += 1;
        yield* next();
      },
    });
    const managed = "root" in options ? options.root : fixture.managed;
    const session = opened(
      yield* submitReplEntry({
        execution: run,
        source,
        installations: [...(yield* replInstallations())],
        generated: ordinaryGeneratedSelection(),
        ...(options.host === false
          ? {}
          : {
              entryInstallation: (owner: string) => {
                seen.owners.push(owner);
                return replRepositoryInstallation(owner, {
                  ...testManagedGitLockOptions(),
                  identity: statedIdentity,
                  ...(managed === undefined ? {} : { root: managed }),
                });
              },
            }),
      }),
    );
    const outcome = yield* session.join();
    return { events: yield* run.stream.readAll(), outcome };
  });
}

/** One reopened session over a history nobody is continuing. */
export function reopen(
  fixture: Fixture,
  run: ReplExecution,
  seen: Counted,
  options: RunOptions = {},
): Operation<Ran> {
  return scoped(function* (): Operation<Ran> {
    yield* useNodeReplHost(run.id);
    yield* useHostFiles();
    yield* useWorkingDirectory(fixture.checkout);
    yield* Execution.around({
      *init(_args, next): Operation<void> {
        seen.initialized += 1;
        yield* next();
      },
    });
    const managed = "root" in options ? options.root : fixture.managed;
    const session = opened(
      yield* openReplSession({
        execution: run,
        installations: [...(yield* replInstallations())],
        generated: ordinaryGeneratedSelection(),
        entryInstallation: (owner: string) => {
          seen.owners.push(owner);
          return replRepositoryInstallation(owner, {
            ...testManagedGitLockOptions(),
            identity: statedIdentity,
            ...(managed === undefined ? {} : { root: managed }),
          });
        },
      }),
    );
    const outcome = yield* session.join();
    return { events: yield* run.stream.readAll(), outcome };
  });
}

/** The durable types one history holds, in order. */
export function types(events: readonly DurableEvent[]): string[] {
  return events.flatMap((event) => (event.type === "yield" ? [event.description.type] : []));
}

export const PUBLISHING = (fixture: Fixture): string =>
  [
    `<Repository name="project" url=${JSON.stringify(fixture.origin)}>`,
    `  <Git.Switch branch="review/cli" />`,
    `  <File path="notes.md">ready</File>`,
    `  <Git.Add paths="notes.md" />`,
    `  <Git.Commit message="Prepare notes" as="commit" />`,
    `  <Git.Push />`,
    `</Repository>`,
    "",
  ].join("\n");
