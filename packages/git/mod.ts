/**
 * @module
 *
 * The Git Plugin for Executable.md.
 *
 * Repositories, worktrees, Git operations, pull requests and issues, as
 * vocabulary a document writes and as durable effects a run retains. The
 * default export is the Plugin itself; everything beside it is the surface a
 * provider adapter composes against.
 *
 * **The contextual Apis are not here.** `Repository`, `RepositoryContext`,
 * `Git`, `GitQuery`, `PullRequestAPI`, `IssueApi`,
 * `IssueTrackerContext` and `GitHost` — with their interfaces, identities,
 * direct operations and the types those interfaces are written in — publish
 * from `@executablemd/git/api`. A seam a consumer can answer is a different
 * kind of thing from a record it can read, and one route to each is what
 * keeps that legible. What stays here is the Plugin and its profile
 * predicate, the component registrations and definitions, the workflow
 * installation, the durable effect identifiers, the errors, and the record
 * parsers and their types.
 *
 * ```md
 * <Repository name="site" url="https://github.com/octo/site.git">
 *   <Git.Switch branch="topic" />
 *   <File path="notes.md">what this run decided</File>
 *   <Git.Commit message="record the decision" />
 * </Repository>
 * ```
 *
 * A `<Repository>` is retained in the run's Workspace: its bytes, the row that
 * names it, and the Workspace root they were published against all commit
 * together or not at all. So a resumed run continues from the checkout it
 * recorded rather than from whatever is on the machine now, and a replay
 * performs no Git at all.
 *
 * ## Git-host effects
 *
 * A **Git host** is an external service that owns remote Git repositories and
 * associated collaboration objects such as branches, pull requests and issues.
 * GitHub is one Git-host adapter; a Git host is not the local Git capability
 * and not the trusted workflow host.
 *
 * A Git host owns state no local transaction can enclose, so pushing, opening a
 * pull request and filing an issue all face the same question after an
 * interruption: did the previous attempt already succeed?
 * `reconcileGitHostEffect()` answers it once, for all three. A live attempt
 * observes under an identity derived from the run and the expansion, then
 * adopts a proven compatible completion, performs a proven absence exactly
 * once, or refuses.
 *
 * `withGitHostProvider()` installs the provider that answers those phases. A
 * provider need not implement every kind: a plain Git server may support
 * `git-push` and refuse pull requests and issues. Routing is one contextual
 * operation that settles no completion — middleware may inspect, narrow or
 * refuse a request, and nothing it can hold or combine can answer one.
 *
 * ## Durable identity does not move with the source
 *
 * These components were published by `@executablemd/workflow` before this
 * package existed, and every journal, database row and artifact a released
 * build wrote names that origin. Those strings identify retained history rather
 * than current source ownership, so the `@executablemd/workflow/composition`
 * origin is preserved exactly here. What a generated `<Dir>` runs as is not
 * among them: that is stated by core's own declaration, which owns the
 * implementation.
 */

export { default } from "./src/plugin.ts";
export { gitCompositionInstallation, gitPlugin } from "./src/plugin.ts";
/**
 * `<Dir>`'s entry in a workflow run's generated-XMD write table.
 *
 * Published because the component is this package's and the table is
 * Workflow's: a host assembling the generated-evaluation profile asks the
 * owner for the entry rather than either package writing the identity twice.
 */
export { gitDirectorySelection } from "./src/composition/definitions.ts";
/**
 * Whether *this* Plugin declares anything for a command.
 *
 * Published because a host that bundles it has to decide, before it assembles
 * a profile, whether the command it is about to run is one this vocabulary
 * belongs to. Carrying the value where it declares nothing would still put it
 * in the active list, and being in the active list *is* having the default
 * prefix — so the host asks rather than guesses, and asks the same predicate
 * `install()` itself uses.
 *
 * Named for the Plugin it classifies. A bare `declaresFor` at a package root
 * reads like a general question about Plugins, and this answers only for the
 * one this package ships.
 */
export { declaresFor as gitPluginDeclaresFor } from "./src/plugin.ts";
/**
 * Whether this command's executions install their own policy under the six
 * operations no local transaction encloses, rather than registering them.
 *
 * Named for the Plugin it classifies, for the same reason as the predicate
 * above: a host assembling a command needs this answer and the vocabulary's own
 * gating to agree.
 */
export { GitObjectError, GitRepositoryError, GitRevisionError } from "./src/git.ts";
export type { GitObjectFormat } from "./src/git.ts";
export {
  GitCompositionProviderError,
  GitOperationError,
  GitOperationProtocolError,
  PullRequestAdmissionError,
  RepositoryCompositionError,
  RepositoryCompositionProtocolError,
  RepositoryCompositionProviderError,
  RepositoryStaleStateError,
  WorktreeCompositionError,
} from "./src/composition/errors.ts";
export type {
  GitFailureReason,
  PullRequestAdmissionReason,
  RepositoryFailureReason,
  WorktreeFailureReason,
} from "./src/composition/errors.ts";
export {
  parseRepositoryRecord,
  parseWorktreeRecord,
  repositoryRecordJson,
  sameRepositoryRecord,
  sameWorktreeRecord,
  worktreeRecordJson,
} from "./src/composition/records.ts";
export type {
  RepositoryCreationRequest,
  RepositoryRecord,
  WorktreeCreationRequest,
  WorktreeRecord,
} from "./src/composition/records.ts";
export type {
  PullRequestInput,
  PullRequestReadOptions,
  PullRequestUpsertOptions,
} from "./src/composition/pull-request-api.ts";
export {
  canonicalPullRequestUrl,
  pullRequestProviderName,
} from "./src/composition/pull-request-target.ts";
export type { PullRequestTarget } from "./src/composition/pull-request-target.ts";
export {
  gitAddResultJson,
  gitCommitResultJson,
  gitSwitchResultJson,
  parseGitAddResult,
  parseGitCheckoutIdentity,
  parseGitCheckoutState,
  parseGitCommitMessageSource,
  parseGitCommitResult,
  parseGitSwitchResult,
} from "./src/composition/git-records.ts";
export type {
  GitAddExpectation,
  GitAddRequest,
  GitAddResult,
  GitCheckoutExpectation,
  GitCheckoutIdentity,
  GitCheckoutState,
  GitCommitExpectation,
  GitCommitMessageSource,
  GitCommitRequest,
  GitCommitResult,
  GitSwitchExpectation,
  GitSwitchRequest,
  GitSwitchResult,
} from "./src/composition/git-records.ts";
export {
  destinationRefFor,
  GIT_PUSH,
  gitPushInputsJson,
  gitPushNaturalKeyJson,
  gitPushObservationsJson,
  gitPushPreStateJson,
  gitPushResultJson,
  parseGitPushInputs,
  parseGitPushNaturalKey,
  parseGitPushObservations,
  parseGitPushPreState,
  parseGitPushRecord,
  parseGitPushResult,
  PUSH_REMOTE,
  pushExpectation,
  refspecFor,
} from "./src/composition/git-push-records.ts";
export type {
  GitPushExpectation,
  GitPushInputs,
  GitPushNaturalKey,
  GitPushObservations,
  GitPushOutcome,
  GitPushPreState,
  GitPushRequest,
  GitPushResult,
} from "./src/composition/git-push-records.ts";
export {
  OPEN,
  parsePullRequestInputs,
  parsePullRequestNaturalKey,
  parsePullRequestObservations,
  parsePullRequestPreState,
  parsePullRequestRecord,
  parsePullRequestResult,
  parsePullRequestSnapshot,
  PULL_REQUEST,
  pullRequestAgrees,
  pullRequestMode,
  pullRequestInputsJson,
  pullRequestNaturalKey,
  pullRequestNaturalKeyJson,
  pullRequestNumber,
  pullRequestObservationsJson,
  pullRequestPreStateJson,
  pullRequestResultJson,
  pullRequestResultOf,
  pullRequestSnapshotJson,
  sameNaturalKey,
  samePullRequestIdentity,
} from "./src/composition/pull-request-records.ts";
export type {
  PullRequestCreateKey,
  PullRequestExpectation,
  PullRequestInputs,
  PullRequestMode,
  PullRequestNaturalKey,
  PullRequestObservations,
  PullRequestOutcome,
  PullRequestPreState,
  PullRequestRequest,
  PullRequestResult,
  PullRequestSnapshot,
  PullRequestUpdateKey,
} from "./src/composition/pull-request-records.ts";
export { admitLocator } from "./src/composition/locator.ts";
export {
  admitChangesInvocation,
  admitCommitReadInvocation,
  admitDiffInvocation,
  admitFileInvocation,
  admitFilesInvocation,
} from "./src/composition/observation-api.ts";
export { admitPushEvidence } from "./src/composition/push-evidence.ts";
export {
  COMPOSITION_REGISTRATIONS,
  compositionDocumentation,
  useCompositionComponents,
} from "./src/composition/installation.ts";
export type {
  IssueDetails,
  IssueInput,
  IssueOperation,
  IssueReadOptions,
  IssueReference,
  IssueUpsertOptions,
} from "./src/issue/api.ts";
export { ISSUE_EFFECT } from "./src/issue/effect-type.ts";
export {
  IssueAmbiguousError,
  IssueConflictError,
  IssueContentError,
  IssueProtocolError,
  IssueTrackerError,
  IssueUnavailableError,
} from "./src/issue/errors.ts";
export type { IssueTrackerReason } from "./src/issue/errors.ts";
export {
  canonicalIssueTarget,
  issueProviderName,
  resolveIssueDestination,
  withinIssueCeiling,
} from "./src/issue/tracker.ts";
export type { IssueDestination, IssueTracker } from "./src/issue/tracker.ts";
export type {
  GitHostCall,
  GitHostPhase,
  GitHostPhaseDetails,
  GitHostProvider,
  GitHostRoutingRequest,
} from "./src/git-host/api.ts";
export {
  GitHostAmbiguousError,
  GitHostConflictError,
  GitHostProtocolError,
  GitHostProviderError,
  GitHostUnavailableError,
} from "./src/git-host/errors.ts";
export {
  completeGitHostEffectRequestJson,
  gitHostReconciliationRecordJson,
  parseCompleteGitHostEffectRequest,
  parseGitHostCompletion,
  parseGitHostEffectIdentity,
  parseGitHostObservation,
  parseGitHostReconciliationRecord,
  sameGitHostEffectRequest,
} from "./src/git-host/records.ts";
export type {
  CompleteGitHostEffectRequest,
  GitHostCompletion,
  GitHostDecision,
  GitHostEffectIdentity,
  GitHostEffectRequest,
  GitHostObservation,
  GitHostReconciliationRecord,
} from "./src/git-host/records.ts";
export { GIT_HOST_EFFECT } from "./src/git-host/effect.ts";
export {
  filteredRepositoryIdentity,
  parseRepositoryIdentity,
  repositoryIdentityJson,
  sameRepositoryIdentity,
} from "./src/composition/selection.ts";
export type { RepositoryIdentity } from "./src/composition/selection.ts";

export { ADD, admitPathspecs } from "./src/composition/components/GitAdd.ts";
export {
  COMMIT,
  admitCommitMessage,
  admitMessageSource,
} from "./src/composition/components/GitCommit.ts";
export { PUSH, pushDeclaration } from "./src/composition/components/GitPush.ts";
export {
  CHANGES_ELEMENT,
  DIFF_ELEMENT,
  FILES_ELEMENT,
  FILE_ELEMENT,
} from "./src/composition/components/GitReads.ts";
export { SWITCH } from "./src/composition/components/GitSwitch.ts";
export { issueDeclaration } from "./src/composition/components/Issue.ts";
export type { IssueInvocationOperations } from "./src/composition/components/Issue.ts";
export {
  PULL_REQUEST_ELEMENT,
  pullRequestDeclaration,
} from "./src/composition/components/PullRequest.ts";
export { pullRequestReadDeclaration } from "./src/composition/components/PullRequestReads.ts";
export type { PullRequestReadOperations } from "./src/composition/components/PullRequestReads.ts";
export {
  checkWatchResultJson,
  checkWatchState,
  parseCheckWatchResult,
  pinCheckHead,
  settleChecks,
} from "./src/composition/pull-request-checks-watch.ts";
export type {
  CheckWatchProgress,
  CheckWatchReads,
  CheckWatchState,
} from "./src/composition/pull-request-checks-watch.ts";
export {
  GitObservationError,
  GitOperationAdmissionError,
  GitOperationInfrastructureError,
  RepositorySelectionError,
} from "./src/composition/errors.ts";
export type { GitObservationReason } from "./src/composition/errors.ts";
export { parseGitObjectId } from "./src/composition/git-records.ts";
export type { BindOperations } from "./src/composition/invocation-binding.ts";
export {
  gitObservationValueJson,
  parseGitObservationValue,
} from "./src/composition/observation-records.ts";
export { members, optionalText, text } from "./src/composition/parse.ts";
export {
  PULL_REQUEST_READ_KINDS,
  PULL_REQUEST_READ_REQUEST_KINDS,
  parseCompletePullRequestReadResult,
  readRequest,
} from "./src/composition/pull-request-read-records.ts";
export type {
  PullRequestDetails,
  PullRequestReadRequestKind,
} from "./src/composition/pull-request-read-records.ts";
export { gitHostRequestFingerprint } from "./src/git-host/records.ts";
export {
  liveIssueRead,
  liveIssueUpsert,
  ownedUpsertKey,
  readOwnedIssue,
  upsertOwnedIssue,
} from "./src/issue/owned.ts";

export {
  issueRequestFingerprint,
  parseIssueDetails,
  parseIssueRecord,
  parseIssueRequest,
} from "./src/issue/records.ts";
export type { IssueRequest } from "./src/issue/records.ts";

export { GIT_COMPARE_MODES } from "./src/composition/observation-api.ts";
