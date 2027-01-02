/**
 * What `@executablemd/git/api` has to answer for when a consumer installs its own copy.
 *
 * A run and a Plugin can each load a copy of this package, and the two meet only
 * through the names their contextual Apis were minted under. A renamed identity
 * still exports and still typechecks, so the probe composes through it. A failed check is thrown, because `scripts/verify-npm-bun.ts` runs where no
 * test library is loaded.
 */

import { createApi } from "@effectionx/context-api";
import * as sourceGitApi from "@executablemd/git/api";
import { scoped } from "effection";
import type { Operation } from "effection";
import { deepStrictEqual } from "node:assert/strict";

/** Each composed Api, the identity it composes through, and one operation that reaches it. */
const GIT_APIS: readonly (readonly [name: string, identity: string, operation: string])[] = [
  ["Git", "executablemd.git", "push"],
  ["GitHost", "executablemd.git.host", "route"],
  ["GitQuery", "executablemd.git.query", "root"],
  ["IssueApi", "executablemd.git.issue", "read"],
  ["IssueTrackerContext", "executablemd.git.issue-tracker.current", "current"],
  ["PullRequestAPI", "executablemd.git.pull-request", "read"],
  ["Repository", "executablemd.git.repository", "ambient"],
  ["RepositoryContext", "executablemd.git.repository.current", "current"],
];

const IDENTITY_CONSTANTS = {
  GIT_HOST_API: "executablemd.git.host",
  ISSUE_API: "executablemd.git.issue",
  ISSUE_TRACKER_CONTEXT: "executablemd.git.issue-tracker.current",
  PULL_REQUEST_API: "executablemd.git.pull-request",
};

/** The identity `Git` carried before #835. */
const FORMER_GIT_IDENTITY = "executablemd.workflow.composition.git";

function isCallable(value: unknown): value is (...args: unknown[]) => unknown {
  return typeof value === "function";
}

function isOperation(value: unknown): value is Operation<unknown> {
  return typeof value === "object" && value !== null && Symbol.iterator in value;
}

function operationNames(api: unknown): string[] {
  return Object.keys(Object(Reflect.get(Object(api), "operations"))).toSorted();
}

/**
 * Call one operation by name, without arguments.
 *
 * Middleware here answers without delegating and the base refusal reads no
 * argument, so what a real caller would pass takes no part.
 */
function* asked(api: unknown, operation: string): Operation<unknown> {
  const operations: unknown = Reflect.get(Object(api), "operations");
  const member: unknown = Reflect.get(Object(operations), operation);
  const invoked: unknown = isCallable(member) ? member() : member;
  if (!isOperation(invoked)) {
    throw new Error(`${operation} is not an operation of this Api`);
  }
  return yield* invoked;
}

/** Answer one operation of one Api with `token`, without delegating. */
function* answering(api: unknown, operation: string, token: string): Operation<void> {
  const around: unknown = Reflect.get(Object(api), "around");
  if (!isCallable(around)) {
    throw new Error("this value is not a contextual Api");
  }
  const installed: unknown = around({
    [operation]: function* (): Operation<string> {
      return token;
    },
  });
  if (!isOperation(installed)) {
    throw new Error("around() did not answer with an operation");
  }
  yield* installed;
}

/** The name of the error one operation raised, or `""` when it answered instead. */
function* raisedName(api: unknown, operation: string): Operation<string> {
  try {
    yield* asked(api, operation);
    return "";
  } catch (error) {
    return error instanceof Error ? error.name : String(error);
  }
}

/** A third copy of one Api, minted here under the exact name given. */
function witness(identity: string, operation: string): unknown {
  return createApi<Record<string, () => Operation<string>>>(identity, {
    [operation]: function* (): Operation<string> {
      return "unanswered";
    },
  });
}

/** Hold an installed copy's namespace to the source's exports, identities and composition. */
export function* gitApiProbe(installedApi: object): Operation<void> {
  deepStrictEqual(Object.keys(installedApi).toSorted(), Object.keys(sourceGitApi).toSorted());
  deepStrictEqual(
    Object.fromEntries(
      Object.keys(IDENTITY_CONSTANTS).map((name) => [name, Reflect.get(installedApi, name)]),
    ),
    IDENTITY_CONSTANTS,
  );

  for (const [name, identity, operation] of GIT_APIS) {
    const source: unknown = Reflect.get(sourceGitApi, name);
    const installed: unknown = Reflect.get(installedApi, name);
    // One shared copy would compose with itself under any identity.
    if (installed === source) {
      throw new Error(`Installed ${name} is the source copy`);
    }
    deepStrictEqual([name, operationNames(installed)], [name, operationNames(source)]);

    yield* scoped(function* () {
      const token = `witness:${identity}`;
      yield* answering(witness(identity, operation), operation, token);
      deepStrictEqual([name, yield* asked(source, operation)], [name, token]);
      deepStrictEqual([name, yield* asked(installed, operation)], [name, token]);
    });
    yield* scoped(function* () {
      yield* answering(source, operation, "answered by source");
      deepStrictEqual([name, yield* asked(installed, operation)], [name, "answered by source"]);
    });
    yield* scoped(function* () {
      yield* answering(installed, operation, "answered by npm");
      deepStrictEqual([name, yield* asked(source, operation)], [name, "answered by npm"]);
    });
  }

  // The loop shows that a witness can intercept, so reaching the base refusal
  // here means the former name intercepts nothing.
  yield* scoped(function* () {
    yield* answering(witness(FORMER_GIT_IDENTITY, "push"), "push", "answered by the old name");
    deepStrictEqual(
      yield* raisedName(Reflect.get(installedApi, "Git"), "push"),
      "GitCompositionProviderError",
    );
  });
}
