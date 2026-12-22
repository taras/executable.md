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
import {
  completeGitHostEffectRequest,
  reconcileCompleteGitHostEffect,
} from "../../../../packages/git/src/git-host/effect.ts";
import type {
  GitHostEffectRequest,
  GitHostReconciliationRecord,
} from "../../../../packages/git/src/git-host/records.ts";
import {
  claimRetainedGitHostIdentity,
  exhaustRetainedGitHostIdentities,
} from "./git-host-identities.ts";
import { retainedGitHostIdentitiesHere } from "./identities.ts";

/** Reconcile one external Git-host effect, and answer with what the run retains. */
export function* reconcileGitHostEffect(
  request: GitHostEffectRequest,
): Operation<GitHostReconciliationRecord> {
  const run = yield* getWorkflowRun();
  const expansion = yield* getExpansion();
  const live = completeGitHostEffectRequest(run.runId, expansion.id, request);
  const held = yield* retainedGitHostIdentitiesHere();
  const retained = claimRetainedGitHostIdentity(held, live);
  if (retained === undefined) {
    return yield* reconcileCompleteGitHostEffect(live);
  }
  return yield* reconcileCompleteGitHostEffect(
    completeGitHostEffectRequest(retained, expansion.id, request),
    { exhaust: () => exhaustRetainedGitHostIdentities(held) },
  );
}
