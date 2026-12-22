/**
 * Git-host reconciliation under a workflow run's identity.
 *
 * The run and the engine's expansion name the effect. A position this run
 * already retains a record at is named by the identity that record holds, which
 * is what lets a fork replay the history it inherited. A borrowed name that
 * reaches the live path refuses to observe or perform.
 */

import type { Operation } from "effection";
import { getExpansion } from "@executablemd/core";
import { getWorkflowRun } from "../run.ts";
import { reconcileCompleteGitHostEffect } from "../../../../packages/git/src/git-host/effect.ts";
import { GitHostProviderError, parseCompleteGitHostEffectRequest } from "@executablemd/git";
import { reconcileOwnedGitHostEffect } from "@executablemd/git/api";
import type { GitHostProvider } from "@executablemd/git/api";
import type {
  CompleteGitHostEffectRequest,
  GitHostEffectRequest,
  GitHostReconciliationRecord,
} from "@executablemd/git";
import {
  claimRetainedGitHostIdentity,
  exhaustRetainedGitHostIdentities,
} from "./git-host-identities.ts";
import { retainedGitHostIdentitiesHere } from "./identities.ts";

/** The request, named by the run and expansion whose effect it is. */
function named(
  runId: string,
  expansionId: string,
  request: GitHostEffectRequest,
): CompleteGitHostEffectRequest {
  const complete = parseCompleteGitHostEffectRequest({
    identity: { runId, expansionId },
    kind: request.kind,
    inputs: request.inputs,
    naturalKey: request.naturalKey,
  });
  if (complete === undefined) {
    throw new Error("a Git-host effect needs a non-empty kind and JSON inputs and natural key.");
  }
  return complete;
}

/**
 * Reconcile one external Git-host effect through a provider the attempt owns.
 *
 * `provider` is called once, by a live attempt, and what it opens is closed
 * before the result is published. A completed replay does not call it.
 */
export function* reconcileOwnedByRun(
  request: GitHostEffectRequest,
  provider: () => Operation<GitHostProvider>,
): Operation<GitHostReconciliationRecord> {
  const run = yield* getWorkflowRun();
  const expansion = yield* getExpansion();
  const held = yield* retainedGitHostIdentitiesHere();
  const retained = claimRetainedGitHostIdentity(held, named(run.runId, expansion.id, request));
  // What the record means for its own effect kind is the caller's to read, from
  // a live result and a replayed one alike.
  const validate = () => {};
  if (retained === undefined) {
    return yield* reconcileOwnedGitHostEffect(
      { owner: run.runId, site: expansion.id, request },
      { provider, validate },
    );
  }
  try {
    return yield* reconcileOwnedGitHostEffect(
      { owner: retained, site: expansion.id, request },
      {
        // Reached only when the retained record was not replayed. Its name
        // belongs to the run that wrote it, so nothing is asked under it.
        // deno-lint-ignore require-yield
        *provider(): Operation<GitHostProvider> {
          throw new GitHostProviderError("a retained identity names no live Git-host request");
        },
        validate,
      },
    );
  } catch (error) {
    exhaustRetainedGitHostIdentities(held);
    throw error;
  }
}

/**
 * Reconcile one external Git-host effect through the provider installed around
 * this call, and answer with what the run retains.
 */
export function* reconcileGitHostEffect(
  request: GitHostEffectRequest,
): Operation<GitHostReconciliationRecord> {
  const run = yield* getWorkflowRun();
  const expansion = yield* getExpansion();
  const live = named(run.runId, expansion.id, request);
  const held = yield* retainedGitHostIdentitiesHere();
  const retained = claimRetainedGitHostIdentity(held, live);
  if (retained === undefined) {
    return yield* reconcileCompleteGitHostEffect(live);
  }
  return yield* reconcileCompleteGitHostEffect(named(retained, expansion.id, request), {
    exhaust: () => exhaustRetainedGitHostIdentities(held),
  });
}
