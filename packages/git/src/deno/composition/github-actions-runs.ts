/** Workflow-run reads over the host's GitHub read policy. */

// Supplies the retained effect's occurrence and source position.
import { getExpansion, sourceDescription } from "@executablemd/core";
// Supplies the JSON types a retained request and result are held to.
import type { Json, JsonObject } from "@executablemd/core";
// Supplies the durable effect, and the error for a record that cannot be restored.
import { createDurableOperation, StaleInputError } from "@executablemd/durable-streams";
// Closes each read's GitHub session with the read.
import { scoped } from "effection";
// Types every read as an Effection operation.
import type { Operation } from "effection";
// Supplies the seam this adapter answers and the names its errors carry.
import {
  GitHubActionsRuns,
  RUN_ELEMENT,
  RUNS_ELEMENT,
} from "../../composition/components/GitHubActionsRuns.ts";
// Supplies the records and request this adapter produces and admits.
import type {
  WorkflowRun,
  WorkflowRunsPage,
  WorkflowRunsRequest,
} from "../../composition/components/GitHubActionsRuns.ts";
// Types the opaque selection the host's locator authenticates.
import type { RepositorySelection } from "../../composition/selection.ts";
// Supplies the shared GitHub protocol helpers.
import {
  authorizedHeaders,
  type GitHubAccess,
  type GitHubHttpResponse,
  type GitHubSource,
  member,
  nonEmpty,
  parseGitHubRepository,
  readJson,
} from "./github.ts";
// Names a retained effect by its request.
import { gitOperationFingerprint } from "./operations.ts";
// Publishes a retained result only after its session has closed.
import { joinedReadCoordinator } from "./pull-request-read-retention.ts";
// Applies the same authorization the host's other GitHub reads use.
import { type GitHubReadResolver, pullRequestAllowed } from "./pull-request-reads.ts";

/** The history a retained read belongs to. */
type ReadOwner = { readonly runId: string } | { readonly entryOwner: string };

/** One read, reduced to what differs between the listing and the single read. */
interface RunRead<T extends Json> {
  // Names the element in errors.
  readonly element: string;
  // Identifies the question in a retained record.
  readonly request: JsonObject;
  // Addresses the resource beneath `/repos/OWNER/REPOSITORY/actions`.
  readonly path: string;
  // Maps GitHub's body onto the record's members, unvalidated.
  readonly project: (body: unknown, repository: string) => unknown;
  // Validates a live or restored record against the request.
  readonly parse: (value: unknown) => T | undefined;
}

/**
 * Install both workflow-run reads.
 *
 * `locator` authenticates the selection and answers its origin. Authorization is
 * decided before a credential or transport is opened. With `owner`, an admitted
 * read is retained in that history; without it, every read is performed afresh.
 */
export function useGitHubActionsRuns(
  resolved: GitHubReadResolver,
  locator: (selection: RepositorySelection, element: string) => Operation<string | undefined>,
  owner?: () => Operation<ReadOwner>,
): Operation<void> {
  // Admits one read, then performs or restores it.
  function* perform<T extends Json>(
    selection: RepositorySelection,
    read: RunRead<T>,
  ): Operation<T> {
    // Keeps the element's name at hand for each refusal.
    const { element, request, parse } = read;
    // Asks the host for the authenticated selection's origin.
    const origin = yield* locator(selection, element);
    // Accepts only an origin that plainly names a github.com repository.
    const repository = origin === undefined ? undefined : parseGitHubRepository(origin);
    // Stops a read whose selection is not a GitHub repository.
    if (repository === undefined) {
      // Reports the selection as the problem, before any configuration is read.
      throw new Error(`${element}: the selected Repository does not name a GitHub repository.`);
    }
    // Writes the repository the way the API and `full_name` do.
    const name = `${repository.owner}/${repository.repository}`;
    // Writes the canonical address that the host's list is matched against.
    const url = `https://github.com/${name}`;
    // Reads the host's policy once, on first use.
    const configuration = yield* resolved.authorized();
    // Stops a repository the host does not admit; a REPL policy states no list.
    if (
      configuration === undefined ||
      (configuration.allowed !== undefined && !pullRequestAllowed(configuration.allowed, url))
    ) {
      // Refuses before a credential is read, leaving no record.
      throw new Error(`${element}: this host has not authorized reads in the selected Repository.`);
    }
    // Defers the request, so restoring a record never opens a session.
    const live = () => observe(resolved.transport(configuration), name, read);
    // Handles a host that retains nothing.
    if (owner === undefined) {
      // Reads afresh and closes the session before answering.
      return yield* scoped(live);
    }
    // Performs the read once, or restores the recorded answer.
    const stored = yield* retain(yield* owner(), url, request, live);
    // Holds the recorded answer to the same contract as a live one.
    const restored = parse(stored);
    // Catches a record that does not answer this request.
    if (restored === undefined) {
      // Stops the continuation rather than binding altered evidence.
      throw new StaleInputError(`${element}: the retained workflow run result is invalid.`);
    }
    // Binds the validated record.
    return restored;
  }

  // Answers the seam for this scope and everything below it.
  return GitHubActionsRuns.around({
    // Answers a listing.
    list: ([selection, request]) => perform(selection, listing(request)),
    // Answers a single read.
    get: ([selection, id]) =>
      perform(selection, {
        // Names the single read in errors.
        element: RUN_ELEMENT,
        // Records the run asked for.
        request: { id },
        // Addresses that run's latest attempt.
        path: `/runs/${id}`,
        // Reads the body as one run.
        project: projectRun,
        // Accepts only the run that was asked for.
        parse: (value) => {
          // Reads the record's members.
          const run = parseRun(value);
          // Refuses a well-formed answer about another run.
          return run?.id === id ? run : undefined;
        },
      }),
  });
}

// Describes a listing as one read.
function listing(request: WorkflowRunsRequest): RunRead<WorkflowRunsPage> {
  // Takes the filters apart once, for the address and the validation.
  const { workflow, branch, event, headSha, page, perPage } = request;
  // Always states the page, so GitHub's own defaults never apply.
  const parameters = new URLSearchParams({ page: String(page), per_page: String(perPage) });
  // Pairs each optional filter with GitHub's name for it.
  for (const [parameter, value] of [
    // Filters by head branch.
    ["branch", branch],
    // Filters by triggering event.
    ["event", event],
    // Filters by exact head commit.
    ["head_sha", headSha],
  ] as const) {
    // Leaves out a filter nobody wrote.
    if (value !== undefined) {
      // Encodes the value as query data.
      parameters.set(parameter, value);
    }
  }
  // Selects the repository's runs, or one workflow's; the name is one encoded segment.
  const scope = workflow === undefined ? "" : `/workflows/${encodeURIComponent(String(workflow))}`;
  // Hands back the complete description.
  return {
    // Names the listing in errors.
    element: RUNS_ELEMENT,
    // Records every filter and the page.
    request,
    // Addresses the filtered page.
    path: `${scope}/runs?${parameters}`,
    // Maps GitHub's page onto this contract's page.
    project: (body, repository) => {
      // Reads the page's run list.
      const runs = member(body, "workflow_runs");
      // Produces the page, leaving a missing list to fail validation.
      return {
        // Carries GitHub's count across.
        totalCount: member(body, "total_count"),
        // Maps each run, preserving order.
        runs: Array.isArray(runs) ? runs.map((run) => projectRun(run, repository)) : undefined,
      };
    },
    // Validates the page and that every run matches the filters.
    parse: (value) => {
      // Reads the count.
      const totalCount = member(value, "totalCount");
      // Reads the run list.
      const entries = member(value, "runs");
      // Refuses a page whose count or size cannot answer this request.
      if (
        typeof totalCount !== "number" ||
        !Number.isSafeInteger(totalCount) ||
        !Array.isArray(entries) ||
        entries.length > perPage ||
        totalCount < entries.length
      ) {
        // Reports the page as unusable.
        return undefined;
      }
      // Collects the validated runs in order.
      const runs: WorkflowRun[] = [];
      // Checks every run, so one bad entry fails the whole page.
      for (const entry of entries) {
        // Reads the run's members.
        const run = parseRun(entry);
        // Refuses an unreadable run, or one outside the filters.
        if (
          run === undefined ||
          (typeof workflow === "number" && run.workflowId !== workflow) ||
          (branch !== undefined && run.headBranch !== branch) ||
          (event !== undefined && run.event !== event) ||
          (headSha !== undefined && run.headSha !== headSha)
        ) {
          // Reports the page as unusable rather than dropping the run.
          return undefined;
        }
        // Keeps the accepted run.
        runs.push(run);
      }
      // Hands back the validated page.
      return { totalCount, runs };
    },
  };
}

// Sends one authenticated GET and validates its answer.
function* observe<T extends Json>(
  source: GitHubSource,
  repository: string,
  { element, path, project, parse }: RunRead<T>,
): Operation<T> {
  // Holds the session once it opens.
  let access: GitHubAccess;
  // Holds the authenticated headers, or undefined without a credential.
  let headers: Record<string, string> | undefined;
  // Separates a failure to authenticate from the request itself.
  try {
    // Opens a session that ends with the enclosing scope.
    access = yield* source.open();
    // Reads the credential, no earlier than this admitted request.
    headers = yield* authorizedHeaders(access, false);
  } catch {
    // Withholds the credential source's own text.
    throw new Error(`${element} could not authenticate with GitHub.`);
  }
  // Stops a read this host has no credential for.
  if (headers === undefined) {
    // Reports the credential as the problem, distinct from authorization.
    throw new Error(`${element} requires a GitHub credential.`);
  }
  // Holds the one response.
  let response: GitHubHttpResponse;
  // Separates a transport failure from a response GitHub gave.
  try {
    // Sends the request, refusing redirects so the credential stays at this address.
    response = yield* access.send({
      // Reads without changing anything.
      method: "GET",
      // Addresses the admitted repository at the configured API base.
      url: `${access.endpoint}/repos/${repository}/actions${path}`,
      // Authenticates the request.
      headers,
      // Fails on a redirect instead of following it.
      redirect: "error",
    });
  } catch {
    // Withholds the transport's own text, which can carry private detail.
    throw new Error(`${element} could not complete the GitHub request.`);
  }
  // Treats every other status as no answer, including a 404 that hides a permission.
  if (response.status !== 200) {
    // Gives the status and withholds the provider's body.
    throw new Error(`${element}: GitHub returned HTTP ${response.status}.`);
  }
  // Maps and validates the body in one step.
  const value = parse(project(readJson(response.body), repository));
  // Catches a malformed body, another repository's run and a filter mismatch.
  if (value === undefined) {
    // Fails the whole read, so no partial evidence is bound.
    throw new Error(`${element}: GitHub returned an invalid workflow run response.`);
  }
  // Answers with the validated record.
  return value;
}

// Maps one GitHub run onto the record's members, for `parseRun` to validate.
function projectRun(payload: unknown, repository: string): unknown {
  // Reads which repository GitHub says the run belongs to.
  const owner = nonEmpty(member(member(payload, "repository"), "full_name"));
  // Refuses a run from another repository; GitHub ignores case in these names.
  if (owner?.toLowerCase() !== repository.toLowerCase()) {
    // Leaves nothing to validate.
    return undefined;
  }
  // Renames GitHub's members to the contract's.
  return {
    // Carries the run's ID.
    id: member(payload, "id"),
    // Carries the attempt number, writing null when GitHub omits this optional member.
    runAttempt: member(payload, "run_attempt") ?? null,
    // Carries the displayed number.
    runNumber: member(payload, "run_number"),
    // Carries the workflow's ID.
    workflowId: member(payload, "workflow_id"),
    // Carries the workflow's name, writing null when GitHub omits this optional member.
    name: member(payload, "name") ?? null,
    // Carries the workflow file's path.
    path: member(payload, "path"),
    // Carries the triggering event.
    event: member(payload, "event"),
    // Carries the progress state, leaving a missing required member to fail validation.
    status: member(payload, "status"),
    // Carries the outcome.
    conclusion: member(payload, "conclusion"),
    // Carries the head commit.
    headSha: member(payload, "head_sha"),
    // Carries the head branch.
    headBranch: member(payload, "head_branch"),
    // Carries the run page's address.
    url: member(payload, "html_url"),
    // Carries the creation time.
    createdAt: member(payload, "created_at"),
    // Carries the last update time.
    updatedAt: member(payload, "updated_at"),
  };
}

// Reads a positive integer that JSON holds exactly.
function positive(value: unknown): number | undefined {
  // Answers undefined for anything else, including numeric text.
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

// Reads text or an explicit null.
function nullable(value: unknown): string | null | undefined {
  // Answers undefined when the member is missing or another type.
  return value === null || typeof value === "string" ? value : undefined;
}

// Validates one run record, whether mapped from GitHub or restored from history.
function parseRun(value: unknown): WorkflowRun | undefined {
  // Reads the run's ID.
  const id = positive(member(value, "id"));
  // Reads the attempt as recorded, before deciding whether it is valid.
  const attempt = member(value, "runAttempt");
  // Keeps an explicit null and otherwise requires a positive integer.
  const runAttempt = attempt === null ? null : positive(attempt);
  // Reads the displayed number.
  const runNumber = positive(member(value, "runNumber"));
  // Reads the workflow's ID.
  const workflowId = positive(member(value, "workflowId"));
  // Reads the workflow's name.
  const name = nullable(member(value, "name"));
  // Reads the workflow file's path.
  const path = nonEmpty(member(value, "path"));
  // Reads the triggering event.
  const event = nonEmpty(member(value, "event"));
  // Reads the progress state as recorded, before deciding whether it is valid.
  const state = member(value, "status");
  // Keeps an explicit null and otherwise requires nonempty text.
  const status = state === null ? null : nonEmpty(state);
  // Reads the outcome.
  const conclusion = nullable(member(value, "conclusion"));
  // Reads the head commit.
  const headSha = nonEmpty(member(value, "headSha"));
  // Reads the head branch.
  const headBranch = nullable(member(value, "headBranch"));
  // Reads the run page's address.
  const url = nonEmpty(member(value, "url"));
  // Reads the creation time.
  const createdAt = nonEmpty(member(value, "createdAt"));
  // Reads the last update time.
  const updatedAt = nonEmpty(member(value, "updatedAt"));
  // Refuses the whole record when any member is missing or malformed.
  if (
    id === undefined ||
    runAttempt === undefined ||
    runNumber === undefined ||
    workflowId === undefined ||
    name === undefined ||
    path === undefined ||
    event === undefined ||
    status === undefined ||
    conclusion === undefined ||
    headSha === undefined ||
    !/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(headSha) ||
    headBranch === undefined ||
    url === undefined ||
    createdAt === undefined ||
    updatedAt === undefined
  ) {
    // Reports the record as unusable.
    return undefined;
  }
  // Rebuilds the record from its validated members, dropping anything else.
  return {
    id,
    runAttempt,
    runNumber,
    workflowId,
    name,
    path,
    event,
    status,
    conclusion,
    headSha,
    headBranch,
    url,
    createdAt,
    updatedAt,
  };
}

// Records one admitted read under the execution that asked it.
function* retain<T extends Json>(
  owner: ReadOwner,
  repository: string,
  request: JsonObject,
  live: () => Operation<T>,
): Operation<unknown> {
  // Identifies the authored occurrence, so two elements keep separate records.
  const expansion = yield* getExpansion();
  // Fingerprints the question, so an edited request does not reuse an old answer.
  const configuration = gitOperationFingerprint([repository, JSON.stringify(request)]);
  // Closes the effect's own scope before the answer is used.
  return yield* scoped(function* () {
    // Performs and records the read, or restores its recorded outcome.
    return yield createDurableOperation<T>(
      {
        // Names both reads' effect in history; the request tells them apart.
        type: "github_actions_runs",
        // Ties the effect to its occurrence and question.
        name: `${expansion.id}:${configuration}`,
        // Records the whole question and who asked it.
        input: { repository, request, ...owner, expansionId: expansion.id },
        // Records the fingerprint for replay comparison.
        configuration,
        // Records where the element was written.
        ...sourceDescription(expansion.position),
      },
      // Performs the read when there is nothing to restore.
      live,
      // Holds the outcome until the session has closed.
      { coordinator: joinedReadCoordinator },
    );
  });
}
