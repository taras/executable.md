import { testManagedGitLockOptions } from "../../../git/tests/support/managed-lock.ts";
import { ensure, race, resource, scoped, suspend, until } from "effection";
import type { Operation, Result } from "effection";
import { rm } from "@effectionx/fs";
import { appendFile, mkdir, mkdtemp, open, realpath, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { API, useHostFiles } from "@executablemd/runtime";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";
import type { ExecutionInstallation } from "@executablemd/core/host";
import { gitPlugin, ISSUE_EFFECT } from "@executablemd/git";
import { IssueApi } from "@executablemd/git/api";
import type { HelperAssembly } from "@executablemd/git/credential-helper";
import { locatorFingerprint, useDenoRepositoryOperations } from "@executablemd/git/deno";
import type { DenoRepositoryOperations } from "@executablemd/git/deno";
import { runGit } from "./fixture-git.ts";
import { replRepositoryPlugin } from "../../src/repl/repositories/plugin.ts";
import { replRepositoryInstallation } from "../../src/repl/repositories/deno/provider.ts";
import { ordinaryGeneratedSelection } from "../../src/evaluation-profile.ts";
import { ReplHost } from "../../src/repl/host.ts";
import { openReplSession, submitReplEntry } from "../../src/repl/session.ts";
import type { ReplSession } from "../../src/repl/session.ts";
import type { ReplExecution } from "../../src/repl/journal.ts";

/** The durable type the chosen destination is written down under. */
export const TRACKER_RECORD = "repl_repository_issue_tracker";

/** The repository the launch checkout records, and the URL its issues go to. */
export const LAUNCH_ORIGIN = "git@github.com:octo/project.git";
export const LAUNCH_TRACKER = "https://github.com/octo/project";
export const OTHER_TRACKER = "https://github.com/other/place";

/** What an entry with nowhere to file is told, whatever made it so. */
export const DIAGNOSTIC = 'Write <IssueTracker url="…"> around it.';

export const BARE = '<Issue title="Bare" as="filed">what happened</Issue>';
export const QUESTION =
  '<Elicit as="answer"><Form.Input name="decision" label="decision" required />Continue?</Elicit>';

const SUITE_HELPER: HelperAssembly = Object.freeze({
  runtime: "source",
  platform: "unix",
  execPath: "/nonexistent/xmd",
});

/** One upsert the tracker received. */
interface Upsert {
  readonly target: string;
  readonly provider: string | undefined;
  readonly key: string;
  readonly title: string;
}

interface Tracker {
  readonly upserts: Upsert[];
  readonly reads: string[];
  /** The issue each idempotency key filed. */
  readonly issues: Map<string, string>;
}

/**
 * The controlled tracker, answering every issue request in this scope.
 *
 * `accepted` runs after an upsert is on the books and before this end hears so,
 * which is where an interrupted filing stands.
 */
export function* useTracker(accepted?: () => Operation<void>): Operation<Tracker> {
  const tracker: Tracker = { upserts: [], reads: [], issues: new Map() };
  yield* IssueApi.around({
    // deno-lint-ignore require-yield
    *read([url]) {
      tracker.reads.push(url);
      return {
        url,
        title: `read ${url}`,
        description: "",
        tags: [],
        assignee: null,
      };
    },
    *upsert([issue, options]) {
      tracker.upserts.push({
        target: options.url,
        provider: options.provider,
        key: options.idempotencyKey,
        title: issue.title,
      });
      let url = tracker.issues.get(options.idempotencyKey);
      if (url === undefined) {
        url = `${options.url}/issues/${tracker.issues.size + 1}`;
        tracker.issues.set(options.idempotencyKey, url);
      }
      if (accepted !== undefined) {
        yield* accepted();
      }
      return { url };
    },
  });
  return tracker;
}

export function useRoot(): Operation<string> {
  return resource<string>(function* (provide) {
    const root = yield* until(realpath(yield* until(mkdtemp(join(tmpdir(), "repl-tracker-")))));
    yield* ensure(() => rm(root, { recursive: true, force: true }));
    yield* provide(root);
  });
}

export function git(root: string, cwd: string, ...args: string[]): Operation<string> {
  return runGit(cwd, args, { home: root });
}

/** A committed checkout, recording this origin when one is named. */
export function* useCheckout(root: string, path: string, origin?: string): Operation<string> {
  yield* until(mkdir(path, { recursive: true }));
  yield* git(root, path, "init", "-q", "-b", "main");
  yield* until(writeFile(join(path, "seed.md"), "seed\n"));
  yield* git(root, path, "add", "seed.md");
  yield* git(root, path, "commit", "-q", "-m", "seed");
  if (origin !== undefined) {
    yield* git(root, path, "remote", "add", "origin", origin);
  }
  return path;
}

/** The production handle, noting each question asked about a checkout. */
function noting(place: Place): () => Operation<DenoRepositoryOperations> {
  const asked = place.asked ?? [];
  return function* (): Operation<DenoRepositoryOperations> {
    const real = yield* useDenoRepositoryOperations(SUITE_HELPER);
    return {
      ...real,
      *ambientCheckout(from) {
        asked.push("ambientCheckout");
        return yield* real.ambientCheckout(from);
      },
      *ambientRepository(from) {
        asked.push("ambientRepository");
        return yield* real.ambientRepository(from);
      },
      *selectRepository(slot, request) {
        const from = place.clones?.get(request.locator);
        if (from === undefined) {
          return yield* real.selectRepository(slot, request);
        }
        const managed = yield* real.selectRepository(slot, {
          ...request,
          locator: from,
        });
        const fingerprint = locatorFingerprint(request.locator);
        return {
          ...managed,
          metadata: { ...managed.metadata, locatorFingerprint: fingerprint },
        };
      },
    };
  };
}

function* replInstallations(): Operation<readonly ExecutionInstallation[]> {
  const bundled = replRepositoryPlugin(gitPlugin);
  const installed =
    bundled.install === undefined
      ? undefined
      : yield* bundled.install.call(bundled, { command: "repl", args: [] });
  if (installed === undefined) {
    throw new Error("the bundled Plugin declared nothing for the repl command");
  }
  return [{ admissions: [...(installed.admissions ?? [])] }];
}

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
}

export interface Place {
  readonly root: string;
  readonly launch: string;
  /** Each question this run's entries asked about a checkout. */
  readonly asked?: string[];
  /** Where a locator is really cloned from, so no row reaches a remote. */
  readonly clones?: ReadonlyMap<string, string>;
}

interface Ran {
  readonly events: readonly DurableEvent[];
  readonly outcome: Result<unknown> | undefined;
}

type Until = "settled" | "question" | Operation<void>;

function opened(result: Result<ReplSession>): ReplSession {
  if (!result.ok) {
    throw result.error;
  }
  return result.value;
}

/** Wait until this session is holding a question. */
function* asking(session: ReplSession): Operation<void> {
  const changes = yield* session.elicitation.changes;
  if (session.elicitation.pending === undefined) {
    yield* changes.next();
  }
}

/** Run one session until the entry settles, asks, or reaches this moment. */
function running(
  place: Place,
  run: ReplExecution,
  stop: Until,
  start: (options: {
    execution: ReplExecution;
    installations: readonly ExecutionInstallation[];
    generated: ReturnType<typeof ordinaryGeneratedSelection>;
    entryInstallation: (owner: string) => Operation<ExecutionInstallation>;
  }) => Operation<Result<ReplSession>>,
): Operation<Ran> {
  return scoped(function* (): Operation<Ran> {
    yield* useHost(run.id, place.launch);
    const session = opened(
      yield* start({
        execution: run,
        installations: yield* replInstallations(),
        generated: ordinaryGeneratedSelection(),
        entryInstallation: (owner) =>
          replRepositoryInstallation(owner, {
            ...testManagedGitLockOptions(),
            root: join(place.root, "repositories"),
            operations: noting(place),
          }),
      }),
    );
    if (stop === "settled") {
      const outcome = yield* session.join();
      return { events: yield* run.stream.readAll(), outcome };
    }
    yield* race([
      stop === "question" ? asking(session) : stop,
      (function* (): Operation<void> {
        throw new Error(
          `the entry settled first: ${failure({
            events: [],
            outcome: yield* session.join(),
          })}`,
        );
      })(),
    ]);
    // Leaving this scope halts the entry, which is what interrupting one is.
    return { events: yield* run.stream.readAll(), outcome: undefined };
  });
}

export function submit(
  place: Place,
  source: string,
  run: ReplExecution,
  stop: Until = "settled",
): Operation<Ran> {
  return running(place, run, stop, (options) => submitReplEntry({ ...options, source }));
}

export function reopen(place: Place, run: ReplExecution, stop: Until = "settled"): Operation<Ran> {
  return running(place, run, stop, (options) => openReplSession(options));
}

export function execution(id: string, events: readonly DurableEvent[] = []): ReplExecution {
  return { id, stream: new InMemoryStream([...events]) };
}

export function records(events: readonly DurableEvent[], type: string): readonly DurableEvent[] {
  return events.filter((event) => event.type === "yield" && event.description.type === type);
}

export function failure(ran: Ran): string {
  if (ran.outcome === undefined || ran.outcome.ok) {
    throw new Error(`the entry did not fail: ${JSON.stringify(ran.outcome)}`);
  }
  const { error } = ran.outcome;
  return error instanceof Error ? error.message : String(error);
}
