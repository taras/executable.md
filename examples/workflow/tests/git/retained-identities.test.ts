/**
 * What each execution of a retained run can see of another run's history.
 *
 * What a Git-host record needs in order to replay is the run it was written
 * under. That is carried by journal admissions, which canonical core applies
 * inside each execution's own journal read. The value an admission installs is
 * derived from the snapshot that execution was handed, and from no other.
 */

import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { Ok, scoped } from "effection";
import type { Operation, Result } from "effection";
import { InMemoryStream } from "@executablemd/durable-streams";
import type { DurableEvent } from "@executablemd/durable-streams";
import { collect, inlineSource, registerComponents } from "@executablemd/core";
import { executeInstalled } from "@executablemd/core/host";
import type { ExecutionInstallation } from "@executablemd/core/host";
import { retainedWorkflowInstallation } from "../../src/run.ts";
import type { WorkflowRun } from "../../src/run.ts";
import { gitHostIdentityAdmission, issueIdentityAdmission } from "../../src/git/identities.ts";
import { reconcileGitHostEffect } from "../../src/git/git-host-effect.ts";
import {
  retainedGitHostIdentitiesHere,
  retainedIssueIdentitiesHere,
} from "../../src/git/identities.ts";
import { GIT_HOST_EFFECT } from "../../../../packages/git/src/git-host/effect.ts";
import { withGitHostProvider } from "@executablemd/git/api";
import type { GitHostProvider } from "@executablemd/git/api";
import type { GitHostEffectRequest } from "../../../../packages/git/src/git-host/records.ts";
import type {
  CompleteGitHostEffectRequest,
  GitHostCompletion,
  GitHostObservation,
} from "@executablemd/git/api";

const SOURCE = "<Effect />\n";

const PUSH: GitHostEffectRequest = Object.freeze({
  kind: "git-push",
  inputs: { remote: "origin", branch: "release-1.4", commit: "9fceb02" },
  naturalKey: { ref: "refs/heads/release-1.4" },
});

const ABSENT: GitHostObservation = Object.freeze({ state: "absent", preState: { ref: null } });

const PERFORMED: GitHostCompletion = Object.freeze({
  observations: { ref: "refs/heads/release-1.4", commit: "9fceb02" },
  result: { ref: "refs/heads/release-1.4", commit: "9fceb02", updated: true },
});

function run(runId: string): WorkflowRun {
  return Object.freeze({
    runId,
    bundleHash: "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef",
  });
}

/** The two runs whose histories these cases keep apart. */
const SOURCE_A = run("run-identity-source-a");
const SOURCE_B = run("run-identity-source-b");

/** What one execution saw, at the observable boundaries. */
interface Seen {
  readonly gitHost: (readonly { runId: string; claimed: boolean }[] | undefined)[];
  readonly issue: (readonly unknown[] | undefined)[];
  readonly failures: unknown[];
}

function seen(): Seen {
  return { gitHost: [], issue: [], failures: [] };
}

/** A provider that fails the test if any phase reaches it. */
const FORBIDDEN: GitHostProvider = {
  // deno-lint-ignore require-yield
  *observe(): Operation<Result<GitHostObservation>> {
    throw new Error("the Git host was observed where nothing may be observed");
  },
  // deno-lint-ignore require-yield
  *perform(): Operation<Result<GitHostCompletion>> {
    throw new Error("the Git host performed where nothing may be performed");
  },
};

/** A provider that answers absent and performs, for the recording pass only. */
const LIVE: GitHostProvider = {
  // deno-lint-ignore require-yield
  *observe(_request: CompleteGitHostEffectRequest): Operation<Result<GitHostObservation>> {
    return Ok(ABSENT);
  },
  // deno-lint-ignore require-yield
  *perform(): Operation<Result<GitHostCompletion>> {
    return Ok(PERFORMED);
  },
};

/**
 * One `<Effect />` that reports what its execution admitted before it
 * reconciles.
 *
 * Reading a context journals nothing, so the recording pass and every replay
 * expand the same document and retain the same events.
 */
function useEffectComponent(observed: Seen): Operation<void> {
  return registerComponents([
    {
      name: "Effect",
      origin: "retained-identity-tests",
      props: { type: "object", properties: {}, additionalProperties: false },
      *fn() {
        // Copied at the moment of reading. The list is a copy but its entries
        // are not, and the reconciliation below claims one of them — so an
        // entry held onto here would report what this execution did rather
        // than what it was handed.
        observed.gitHost.push(
          (yield* retainedGitHostIdentitiesHere())?.map((identity) => ({
            runId: identity.runId,
            claimed: identity.claimed,
          })),
        );
        observed.issue.push(yield* retainedIssueIdentitiesHere());
        yield* reconcileGitHostEffect(PUSH);
        return "";
      },
    },
  ]);
}

/** The history a run leaves behind when its root has not closed. */
function partial(events: DurableEvent[]): DurableEvent[] {
  return events.filter((event) => !(event.type === "close" && event.coroutineId === "root"));
}

function gitHostYields(events: DurableEvent[]): DurableEvent[] {
  return events.filter(
    (event) => event.type === "yield" && event.description.type === GIT_HOST_EFFECT,
  );
}

/**
 * One document execution, under one retained run and one installation.
 *
 * `installation` is the same value in every call a case makes, because that is
 * the question: a host builds it once and may run many documents.
 */
function* execute(options: {
  readonly stream: InMemoryStream;
  readonly run: WorkflowRun;
  readonly installation: ExecutionInstallation;
  readonly provider: GitHostProvider;
  readonly observed: Seen;
}): Operation<void> {
  yield* scoped(function* () {
    yield* useEffectComponent(options.observed);
    try {
      yield* withGitHostProvider(options.provider, document(options));
    } catch (error) {
      // A failed document is one of the outcomes under test. What each case
      // measures is what the execution saw and what the journal holds, and both
      // outlive the failure.
      options.observed.failures.push(error);
    }
  });
}

/**
 * The document itself, as an operation the provider scope encloses.
 *
 * Deferred rather than started here: an execution built before
 * {@link withGitHostProvider} runs would look for a provider that is not
 * installed yet.
 */
function* document(options: {
  readonly stream: InMemoryStream;
  readonly run: WorkflowRun;
  readonly installation: ExecutionInstallation;
}): Operation<unknown> {
  return yield* collect(
    yield* executeInstalled({ ...inlineSource(SOURCE), stream: options.stream }, [
      retainedWorkflowInstallation(options.run),
      options.installation,
    ]),
  );
}

/** What a run's host adds to an execution so that it can read its own history back. */
function installed(): ExecutionInstallation {
  return { admissions: [gitHostIdentityAdmission(), issueIdentityAdmission()] };
}

/** A history holding one settled Git-host record, written under `source`. */
function* record(
  source: WorkflowRun,
  installation: ExecutionInstallation,
): Operation<DurableEvent[]> {
  const stream = new InMemoryStream();
  const observed = seen();
  yield* execute({ stream, run: source, installation, provider: LIVE, observed });
  expect(observed.failures).toEqual([]);
  // The recording pass admitted an empty history, so it saw no identity at all
  // and named itself. That is also what makes the replays below meaningful.
  expect(observed.gitHost[0]).toEqual([]);
  const events = partial(stream.snapshot());
  expect(gitHostYields(events)).toHaveLength(1);
  return events;
}

describe("one execution's retained identities", () => {
  it("derives each execution's identities from its own history and no other", function* () {
    // One installation, built once, and used by every execution
    // below — which is what a host running several documents under one command
    // actually holds.
    const installation = installed();

    const historyA = yield* record(SOURCE_A, installation);
    const historyB = yield* record(SOURCE_B, installation);

    // Every replay below runs provider-free, so what it consumes is the
    // retained record and nothing else, and what it reports is the value its
    // own execution's journal read installed.
    const first = seen();
    yield* execute({
      stream: new InMemoryStream(historyA),
      run: SOURCE_A,
      installation,
      provider: FORBIDDEN,
      observed: first,
    });
    expect(first.failures).toEqual([]);
    expect(first.gitHost[0]?.map((identity) => identity.runId)).toEqual([SOURCE_A.runId]);
    expect(first.gitHost[0]?.every((identity) => !identity.claimed)).toBe(true);

    const second = seen();
    yield* execute({
      stream: new InMemoryStream(historyB),
      run: SOURCE_B,
      installation,
      provider: FORBIDDEN,
      observed: second,
    });
    expect(second.failures).toEqual([]);
    // Nothing of the first execution's history is here: not its run, and not
    // an identity it had already consumed.
    expect(second.gitHost[0]?.map((identity) => identity.runId)).toEqual([SOURCE_B.runId]);
    expect(second.gitHost[0]?.every((identity) => !identity.claimed)).toBe(true);

    // And the first history is still its own after both of those ran. A queue
    // shared between executions would be consumed by now.
    const again = seen();
    yield* execute({
      stream: new InMemoryStream(historyA),
      run: SOURCE_A,
      installation,
      provider: FORBIDDEN,
      observed: again,
    });
    expect(again.failures).toEqual([]);
    expect(again.gitHost[0]?.map((identity) => identity.runId)).toEqual([SOURCE_A.runId]);
    expect(again.gitHost[0]?.every((identity) => !identity.claimed)).toBe(true);

    // The Issue admission installed its own value on the same terms: a list
    // this history holds nothing in, rather than the absence that means no
    // admission ran.
    for (const observed of [first, second, again]) {
      expect(observed.issue[0]).toEqual([]);
    }
  });
});
