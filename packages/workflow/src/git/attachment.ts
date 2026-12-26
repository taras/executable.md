/**
 * What one workflow run's Workspace gets for Git: the Repository and Git
 * composition providers, the retained lifecycles for the two service-reaching
 * vocabularies, the component registrations and the Git-host middleware this
 * platform can reach. They sit beneath the run's own effect coordinator.
 *
 * It is a `WorkflowWorkspaceInstaller`, so the host names it and Workflow
 * decides when it runs. What it is handed is the run's database and nothing
 * else: every durable thing it does goes through one published boundary — a
 * Workspace effect, or a read-only inspection.
 *
 * A completed replay never reaches this path, which is why it contacts no
 * remote and spawns no Git: the providers that could are never installed.
 */

import type { Operation } from "effection";
import {
  createWorkflowWorkspaceEffect,
  readWorkflowWorkspace,
  writeWorkspaceTextFile,
  type WorkflowWorkspaceAttachment,
} from "../../deno.ts";
import { sameRepositoryRecord } from "@executablemd/git";
import { GitOperationAdmissionError } from "@executablemd/git";
import { agreedStored } from "./identity.ts";
import { readWorkspaceMetadata } from "./repositories.ts";
import { getWorkflowRun } from "../run.ts";
import { useRetainedIssueOperations } from "./issue-effect.ts";
import { useGitHubPullRequests, type PullRequestPublication } from "./pull-request.ts";
import {
  denoPullRequestOperations,
  type RetainedGitHubReads,
  useProjectItems,
  useRetainedGitHubReads,
} from "@executablemd/git/deno";
import { cwd } from "@executablemd/runtime";
import type { HelperAssembly } from "@executablemd/git/credential-helper";
import {
  scratchOf,
  operationsOf,
  useGitComposition,
  useRepositoryComposition,
  workflowSelections,
  type CompositionProviderOptions,
} from "./provider.ts";
import { useRetainedPullRequestOperations } from "./pull-request-operations.ts";
import { useDenoGitHubIssues, type GitHubIssuesOptions } from "@executablemd/git/deno";

import { retainedProjectReads } from "./project-items.ts";

/**
 * Installation options a host owns and a document cannot reach.
 *
 * Supplied where the provider is installed, which is before any document
 * exists. A suite substitutes the leaf host dependencies here — the Git
 * subprocess and the temporary directory — because those are the two things a
 * repository arranged on disk cannot make behave deterministically.
 */
export interface GitWorkspaceOptions {
  readonly composition?: CompositionProviderOptions;
  /**
   * What GitHub issue handling this host installs, and what it may reach.
   *
   * Separate from `composition` because `<Issue>` is not Repository
   * composition: it reaches a service that need not own a Git repository, so
   * its middleware, its ceiling and its credentials are configured on their
   * own. Absent installs none, and a document that writes `<Issue>` then
   * reaches `IssueApi`'s own base error.
   */
  readonly gitHubIssues?: GitHubIssuesOptions;
  /**
   * How pull-request reads, repository search, workflow-run reads and check logs
   * are installed.
   *
   * A suite supplies one to read its own GitHub. Absent, the Git package's
   * installer is used, under the list and endpoint the operator configured. It
   * does not reach `<PullRequest>`, whose admission is this run's own Push
   * evidence rather than a configured URL.
   */
  readonly gitHubReads?: (retained: RetainedGitHubReads) => Operation<void>;
  /**
   * How `<PullRequest>` publishes.
   *
   * A suite supplies one to publish to its own GitHub. `gitHubReads` does not
   * reach it. Absent, the shipped publication is used, at the endpoint
   * the operator configured.
   */
  readonly publication?: PullRequestPublication;
  /**
   * How this host writes and starts its own credential helper.
   *
   * Supplied by the runtime entrypoint, which is the only place that knows
   * whether this is Deno source or a compiled binary and which platform it is
   * standing on.
   */
  readonly helper?: HelperAssembly;
}

/**
 * The attachment a host names to give a workflow run this vocabulary's
 * providers.
 *
 * Providers and per-run durable state, and not the declarations: what names
 * `<Repository>` is the Plugin, installed once per command in the scope that
 * encloses everything the command does. A Workspace attachment is nested
 * inside that scope, so declaring here would register the same names a second
 * time, one scope deeper — which is not a collision but a shadow, and a shadow
 * of the defaults is exactly the position a document's own registration is
 * entitled to.
 */
export function gitWorkspaceAttachment(
  options: GitWorkspaceOptions = {},
): (attachment: WorkflowWorkspaceAttachment) => Operation<void> {
  return function* ({ database }): Operation<void> {
    // One registry for the whole attachment: `<Git.Add>` is handed what
    // `<Repository>` minted, and two registries would be two providers that
    // could not recognize each other's selections.
    const selections = options.composition?.selections ?? workflowSelections();
    const composition = {
      ...options.composition,
      ...(options.helper === undefined ? {} : { helper: options.helper }),
      selections,
    };
    yield* useRepositoryComposition(database, composition);
    yield* useGitComposition(database, composition);
    // Installed whether or not this deployment authorized any tracker. What
    // absence decides is what the adapter answers, not whether it is present:
    // it matches a destination from the request alone, reads configuration only
    // once a destination is its own, and passes an unauthorized one on to
    // `IssueApi`'s base — the same answer installing nothing used to give.
    yield* useProjectItems(retainedProjectReads);
    yield* useDenoGitHubIssues(options.gitHubIssues);
    // The retained lifecycle for both service-reaching vocabularies, above
    // whichever transport middleware this host installed for them.
    yield* useRetainedIssueOperations();
    yield* useRetainedPullRequestOperations();
    // Installed on every live or partial attachment, configured or not: the
    // configuration governs these reads, and `<PullRequest>` must keep working
    // on a host that authorizes none.
    yield* (options.gitHubReads ?? useRetainedGitHubReads)({
      *owner() {
        return { runId: (yield* getWorkflowRun()).runId };
      },
      // Authenticates a selection for search or a workflow-run read.
      *repository(selection, element) {
        const refuse = () =>
          new GitOperationAdmissionError(
            // Names the element that asked.
            element,
            "the Repository in scope is not an authenticated selection.",
          );
        const record = selections.authenticate(selection, refuse);
        // deno-lint-ignore require-yield
        const result = yield* readWorkflowWorkspace(database, {}, function* (workspace) {
          const stored = readWorkspaceMetadata(workspace.storage).readRepository(record.name);
          if (stored === undefined || !sameRepositoryRecord(stored.record, record)) {
            throw refuse();
          }
          // Answers with the retained locator, naming the asking element on disagreement.
          return agreedStored(stored, element).locator;
        });
        if (!result.ok) {
          throw result.error;
        }
        return result.value;
      },
      logs: {
        project: yield* cwd(),
        // One Workspace effect, so the file and its receipt commit or roll
        // back together.
        retain: (description, publish) =>
          createWorkflowWorkspaceEffect(database, description, (transaction) =>
            publish((input) => writeWorkspaceTextFile(transaction, input)),
          ),
      },
    });
    yield* useGitHubPullRequests(
      database,
      scratchOf(composition),
      operationsOf(composition),
      options.publication ?? denoPullRequestOperations(),
      selections,
    );
  };
}
