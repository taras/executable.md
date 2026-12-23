/**
 * A workflow run's pull-request lifecycle.
 *
 * The four components ask `PullRequestOperations`; this is what a workflow host
 * installs behind it. Both members pass straight through to the transport, and
 * what makes each durable lives underneath.
 *
 * A read becomes one durable effect, but not from here: retaining around the
 * whole transport would wrap the adapter's own decisions — whether it matches
 * the request, whether the host ceiling authorizes the target, whether the URL
 * names something it can read — and a target the host never authorized would
 * leave a failed read in the history, a record of a question this run was never
 * permitted to ask.
 *
 * So the durability is one layer down, in the Git package's
 * `useRetainedGitHubReads()`, which `attachment.ts` installs. It retains a read
 * only after the adapter has admitted it, under the run that installation
 * names.
 *
 * An upsert passes through for a different reason: the Git-host reconciliation
 * beneath it is already durable and already holds this run's own Push evidence,
 * so a second envelope would retain one answer under two identities.
 *
 * ## What one read retains
 *
 * Its input is the whole normalized request — operation, canonical URL,
 * provider discriminator, collection, run and expansion — so a reader of the
 * history knows what was asked, and a document edited to read a different URL
 * or collection at that position is a different effect rather than one
 * replaying the first answer.
 *
 * It is not a reconciled Git-host effect. There is no natural key, no pre-state
 * and nothing to adopt: repeating a read is safe in the way repeating a write
 * is not.
 */

import { createApi } from "@effectionx/context-api";
import type { Operation } from "effection";
import { PULL_REQUEST_OPERATIONS, PullRequestAPI } from "@executablemd/git/api";
import type {
  PullRequestOperationsApi,
  PullRequestReadInvocation,
  PullRequestUpsertInvocation,
} from "@executablemd/git/api";
import type { PullRequestReadResult } from "@executablemd/git/api";
import type { PullRequestResult } from "@executablemd/git";

/**
 * The Git package's own Api, reached by the name it publishes.
 *
 * Only middleware is installed through it. The components ask the package's
 * copy, whose refusal is the one a document sees, so these are never reached.
 */
const PullRequestOperations = createApi<PullRequestOperationsApi>(PULL_REQUEST_OPERATIONS, {
  // deno-lint-ignore require-yield
  *read(): Operation<PullRequestReadResult> {
    throw new Error("this run's pull-request reads are asked through the Git package");
  },
  // deno-lint-ignore require-yield
  *upsert(): Operation<PullRequestResult> {
    throw new Error("this run's pull requests are asked for through the Git package");
  },
});

/** Install the retained pull-request lifecycle for the current scope and below. */
export function useRetainedPullRequestOperations(): Operation<void> {
  return PullRequestOperations.around(
    {
      // Straight through, so the adapter beneath decides when a read is
      // admitted and retains it from there. Wrapping it here would put the
      // ceiling and URL refusals inside the effect.
      *read([invocation]: [PullRequestReadInvocation]): Operation<PullRequestReadResult> {
        return yield* PullRequestAPI.operations.read(invocation.url, {
          kind: invocation.kind,
          ...(invocation.provider === null ? {} : { provider: invocation.provider }),
        });
      },

      // Straight through for its own reason: the Git-host reconciliation
      // underneath is already a durable effect keyed by this run, and wrapping
      // it in a second envelope would retain one answer under two identities.
      *upsert([invocation]: [PullRequestUpsertInvocation]): Operation<PullRequestResult> {
        return yield* PullRequestAPI.operations.upsert(invocation.pullRequest, {
          repository: invocation.repository,
          workingDirectory: invocation.workingDirectory,
        });
      },
    },
    { at: "min" },
  );
}
