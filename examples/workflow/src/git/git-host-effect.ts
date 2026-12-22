/**
 * Git-host reconciliation under a workflow run's identity.
 *
 * The run and the engine's expansion name the effect. A position this run
 * already retains a record at is named by the identity that record holds, which
 * is what lets a fork replay the history it inherited. That borrowed name is
 * carried into the live path, where it refuses to observe or perform.
 */

import type { Operation } from "effection";
import { getExpansion } from "@executablemd/core";
import { getWorkflowRun } from "../run.ts";
import { reconcileCompleteGitHostEffect } from "../../../../packages/git/src/git-host/effect.ts";
import { parseCompleteGitHostEffectRequest } from "@executablemd/git";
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

/** Reconcile one external Git-host effect, and answer with what the run retains. */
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
