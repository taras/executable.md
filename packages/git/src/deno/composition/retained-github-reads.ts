/**
 * Pull-request reads, repository search, workflow-run reads and check logs for a
 * host that retains them under one run.
 *
 * All of them read GitHub under one operator configuration, so one installer owns
 * it. The host says whose reads these are, which repository a selection names
 * and how a log commits. It is never handed the configuration, a source, a
 * session or a credential, so it cannot widen what the operator allowed.
 */

import type { Operation } from "effection";
import { getExpansion } from "@executablemd/core";
import { PullRequestReadExecution } from "../../composition/pull-request-read-execution.ts";
import { readRequest } from "../../composition/pull-request-read-records.ts";
import type { PullRequestReadResult } from "../../composition/pull-request-read-records.ts";
import type { RepositorySelection } from "../../composition/selection.ts";
import { useGitHubCheckLogs } from "./github-check-log.ts";
import type { CheckLogRetention } from "./github-check-log.ts";
import { denoGitHubSource } from "./github-host.ts";
// Names search to the host when it authenticates a search's selection.
import { SEARCH_ELEMENT } from "../../composition/components/GitHubSearch.ts";
// Installs the workflow-run reads beside the other retained reads.
import { useGitHubActionsRuns } from "./github-actions-runs.ts";
import { useGitHubSearch } from "./github-search.ts";
import { retainGitHubSearch } from "./pull-request-operations.ts";
import { retainPullRequestRead } from "./pull-request-read-retention.ts";
import { gitHubPullRequestReadResolver, useGitHubPullRequestReads } from "./pull-request-reads.ts";
import type { GitHubPullRequestsOptions } from "./pull-request-reads.ts";

/** What a host that retains GitHub reads under a run answers for them. */
export interface RetainedGitHubReads {
  /** The run a read or a search belongs to, asked once each is admitted. */
  owner(): Operation<{ readonly runId: string }>;
  /**
   * The locator this host retains for a selection. Throwing refuses the read, and
   * `element` is what a refusal names.
   */
  repository(selection: RepositorySelection, element: string): Operation<string | undefined>;
  readonly logs: {
    /** The root a log's directory is relative to. It is part of each log effect's name. */
    readonly project: string;
    /** Commit one log's receipt together with the file it describes. */
    readonly retain: CheckLogRetention;
  };
}

/** Install the retained reads for the calling scope and everything below it. */
export function useRetainedGitHubReads(retained: RetainedGitHubReads): Operation<void> {
  return installRetainedGitHubReads(retained, { host: denoGitHubSource });
}

/**
 * The same installation over a stated source and configuration.
 *
 * Not published: `options` can carry a transport and an operator's list, and a
 * host states neither.
 */
export function* installRetainedGitHubReads(
  retained: RetainedGitHubReads,
  options: GitHubPullRequestsOptions,
): Operation<void> {
  const resolved = gitHubPullRequestReadResolver(options);
  // The adapters above admit first and reach this only with an admitted
  // request, so a refused one leaves no record.
  yield* PullRequestReadExecution.around(
    {
      *search([repository, request, transport, validate]): ReturnType<typeof transport> {
        const { runId } = yield* retained.owner();
        return yield* retainGitHubSearch({ runId }, repository, request, transport, validate);
      },
      *perform([admitted, transport]): Operation<PullRequestReadResult> {
        const { runId } = yield* retained.owner();
        const expansion = yield* getExpansion();
        return yield* retainPullRequestRead(
          readRequest(admitted.url, admitted.kind, admitted.provider, runId, expansion.id),
          expansion.position,
          transport,
        );
      },
    },
    { at: "min" },
  );
  yield* useGitHubSearch(
    options,
    // Authenticates a search's selection in the search's own name.
    (selection) => retained.repository(selection, SEARCH_ELEMENT),
    undefined,
    resolved,
  );
  // Retains both workflow-run reads under this run, with the same authorization.
  yield* useGitHubActionsRuns(
    resolved,
    // Authenticates the selection in the name of whichever read asked.
    (selection, element) => retained.repository(selection, element),
    // Asks whose run this is only once a read is admitted.
    () => retained.owner(),
  );
  yield* useGitHubPullRequestReads(options, resolved);
  yield* useGitHubCheckLogs(retained.logs.project, resolved, {
    retain: (description, publish) => retained.logs.retain(description, publish),
  });
}
