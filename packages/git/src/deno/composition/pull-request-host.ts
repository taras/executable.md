/**
 * The pull-request work a retaining host asks for, and nothing it owns.
 *
 * Two operations. One performs an admitted evidence read, handing the host its
 * own retention callback for the moment the read is admitted and no earlier.
 * The other answers with a provider for one upsert attempt. Both keep this
 * adapter's configuration, its endpoint and its credential on this side of the
 * boundary: a caller never receives a source, an access session or a token, and
 * never a configuration reader it could point somewhere else.
 *
 * ## Why the read takes a callback rather than returning a session
 *
 * Matching, URL validation and the operator's read ceiling are this adapter's
 * decisions and happen before anything is opened, so a target this host never
 * authorized leaves no trace. What happens to an *admitted* read is the host's
 * — an ordinary run performs it afresh, a retained run retains it per run, a
 * REPL entry retains it per occurrence. Handing the host a transport instead
 * would make it decide admission too, and would put the credential in its
 * hands to do it with.
 *
 * ## Independent read and publication settings
 *
 * Each operation resolves its own configuration and transport on first use. Neither the
 * callback nor the continuation a call supplies is kept on the handle: they
 * belong to that one call, so two concurrent reads cannot reach each other's.
 */

import { SEARCH_ELEMENT } from "../../composition/components/GitHubSearch.ts";
import { useGitHubSearch } from "./github-search.ts";
// Supplies the workflow-run adapter this host gives the REPL policy.
import { useGitHubActionsRuns } from "./github-actions-runs.ts";
import { retainGitHubSearch } from "./pull-request-operations.ts";
import { PullRequestReadExecution } from "../../composition/pull-request-read-execution.ts";
import type { RepositorySelection } from "../../composition/selection.ts";
import { useGitHubCheckLogs } from "./github-check-log.ts";
import type { Operation } from "effection";
import { hostFilesHandler } from "@executablemd/runtime";
import type { HostFilesAccess } from "@executablemd/runtime";
import {
  gitHubPullRequestAccess,
  gitHubPullRequestReadHandler,
  gitHubPullRequestReadResolver,
} from "./pull-request-reads.ts";
import type { AdmittedReadExecution } from "./pull-request-reads.ts";
import type { GitHubSource } from "./github.ts";
import { replGitHubBaseUrl } from "../issue/configuration.ts";
import { denoGitHubSource } from "./github-host.ts";
import { pullRequestProvider } from "./github-pull-request.ts";
import type { PullRequestReadOptions } from "../../composition/pull-request-api.ts";
import type { PullRequestReadResult } from "../../composition/pull-request-read-records.ts";
import type { PullRequestInputs } from "../../composition/pull-request-records.ts";
import type { GitHostProvider } from "../../git-host/api.ts";

export interface DenoPullRequestOperations {
  read(
    url: string,
    options: PullRequestReadOptions,
    execute: AdmittedReadExecution,
    next: (url: string, options: PullRequestReadOptions) => Operation<PullRequestReadResult>,
  ): Operation<PullRequestReadResult>;

  provider(origin: string, inputs: PullRequestInputs): Operation<GitHostProvider>;
}

export function replGitHubPullRequestReadResolver(
  host: (endpoint?: string) => GitHubSource = denoGitHubSource,
) {
  return gitHubPullRequestReadResolver({ host }, function* () {
    return { endpoint: yield* replGitHubBaseUrl() };
  });
}

/**
 * One inert handle per installation.
 *
 * Naming it reads no configuration and opens nothing; the shipped platform
 * source is constructed on first use, inside this closure, and reaches no
 * caller.
 */
export function denoPullRequestOperations(): DenoPullRequestOperations {
  const reads = replGitHubPullRequestReadResolver();
  const publication = gitHubPullRequestAccess({ host: denoGitHubSource });

  return {
    read(
      url: string,
      options: PullRequestReadOptions,
      execute: AdmittedReadExecution,
      next: (url: string, options: PullRequestReadOptions) => Operation<PullRequestReadResult>,
    ): Operation<PullRequestReadResult> {
      // Built for this call, so what is admitted reaches this caller's own
      // callback and nothing on the shared handle holds it.
      return gitHubPullRequestReadHandler(reads, execute)([url, options], next);
    },

    *provider(origin: string, inputs: PullRequestInputs): Operation<GitHostProvider> {
      // Opened inside the attempt that asked, so the session ends with it. Publication
      // uses the configured GitHub endpoint.
      const access = yield* (yield* publication()).open();
      return pullRequestProvider(access, origin, inputs);
    },
  };
}

export function useReplGitHubCheckLogs(project: string, access?: HostFilesAccess): Operation<void> {
  return useGitHubCheckLogs(project, replGitHubPullRequestReadResolver(), {
    // This effect owns the receipt. Passing the body through the entry file
    // recorder would retain the payload and introduce a second effect.
    write: hostFilesHandler({ access }).writeTextFile,
  });
}

/** Install the workflow-run reads for one REPL entry, retained in that entry. */
export function useReplGitHubActionsRuns(
  entryOwner: string,
  locator: (selection: RepositorySelection, element: string) => Operation<string | undefined>,
): Operation<void> {
  // Uses the REPL's API base and authentication, with no repository list.
  return useGitHubActionsRuns(
    replGitHubPullRequestReadResolver(),
    locator,
    // Names the entry as the history each read belongs to.
    // deno-lint-ignore require-yield
    function* () {
      // Answers with the owner this installation was given.
      return { entryOwner };
    },
  );
}

export function* useReplGitHubSearch(
  entryOwner: string,
  locator: (selection: RepositorySelection) => Operation<string | undefined>,
): Operation<void> {
  // The REPL read policy: the same resolver, API base and authentication as
  // this host's pull-request reads, and no repository list.
  yield* useGitHubSearch(
    {},
    locator,
    (message) => new Error(SEARCH_ELEMENT + ": " + message),
    replGitHubPullRequestReadResolver(),
  );
  yield* PullRequestReadExecution.around({
    search: ([repository, request, transport, validate]) =>
      retainGitHubSearch({ entryOwner }, repository, request, transport, validate),
  });
}
