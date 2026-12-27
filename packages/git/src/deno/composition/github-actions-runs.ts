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
  // Shares the same last-page limit as prop admission.
  FILTERED_RUNS_CEILING,
  GitHubActionsRuns,
  RUN_ELEMENT,
  RUNS_ELEMENT,
} from "../../composition/components/GitHubActionsRuns.ts";
// Supplies the records and request this adapter produces and admits.
import type {
  WorkflowRun,
  WorkflowRunsPage,
  WorkflowRunsRequest,
  // Allows a single page or an ordered page array.
  WorkflowRunsResult,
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
  // Reads the next relation under the configured API origin.
  nextPage,
  nonEmpty,
  parseGitHubRepository,
  readJson,
  // Compares the next address against the admitted numbered request.
  sameNumberedPage,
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
  // Reads the resource using the authenticated session.
  readonly read: (session: ReadSession, repository: string) => Operation<T>;
  // Validates a live or restored record against the request.
  readonly parse: (value: unknown) => T | undefined;
}

// Keeps requests in the invocation's authenticated session.
interface ReadSession {
  // Names the authorized API base.
  readonly endpoint: string;
  // Sends one GET and exposes its parsed body and Link header.
  get(url: string): Operation<{ body: unknown; link: string | undefined }>;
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
      throw new Error(
        `${element}: GitHub Actions runs require a GitHub repository. Use a GitHub URL in \`Repository\`.`,
      );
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
      throw new Error(
        `${element}: GitHub Actions reads are blocked for this repository. Allow them in XMD’s repository access settings.`,
      );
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
      throw new StaleInputError(
        // Names the refused read and the new execution that fetches a fresh result.
        `${element}: XMD couldn’t reuse the saved GitHub Actions result. Run the document again to fetch a fresh result.`,
      );
    }
    // Binds the validated record.
    return restored;
  }

  // Answers the seam for this scope and everything below it.
  return GitHubActionsRuns.around({
    // Answers a listing.
    list: ([selection, request]) => perform(selection, listing(request)),
    // Answers a single read.
    get: ([selection, id]) => perform(selection, singleRun(id)),
  });
}

// Describes the unchanged single-run request and its validation.
function singleRun(id: number): RunRead<WorkflowRun> {
  // Rejects an answer about another run both live and on replay.
  const parse = (value: unknown) => {
    // Validates the returned members.
    const run = parseRun(value);
    // Keeps the run only if it is the one requested.
    return run?.id === id ? run : undefined;
  };
  // Supplies the existing single-read identity and endpoint.
  return {
    // Names the single read in errors.
    element: RUN_ELEMENT,
    // Records the run asked for.
    request: { id },
    // Reads the latest attempt once.
    *read(session, repository) {
      // Sends the original request for this run.
      const { body } = yield* session.get(
        `${session.endpoint}/repos/${repository}/actions/runs/${id}`,
      );
      // Projects and validates the same single run.
      return validResponse(parse(projectRun(body, repository)), RUN_ELEMENT);
    },
    // Checks the same ID during replay.
    parse,
  };
}

// Describes a listing as one retained read, even when it walks pages.
function listing(request: WorkflowRunsRequest): RunRead<WorkflowRunsResult> {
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
  // Keeps the complete Actions path the same across all pages.
  const resource = `/actions${scope}/runs`;
  // Bounds filtered walks to pages that can start within GitHub's accessible window.
  const last =
    branch !== undefined || event !== undefined || headSha !== undefined
      ? Math.ceil(FILTERED_RUNS_CEILING / perPage)
      : Number.MAX_SAFE_INTEGER;
  // Checks one projected or retained page against the request.
  function parsePage(value: unknown): WorkflowRunsPage | undefined {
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
  }
  // Hands back the complete description.
  return {
    // Names the listing in errors.
    element: RUNS_ELEMENT,
    // Records filters and pagination mode together.
    request,
    // Reads the first page and only walks when requested.
    *read(session, repository) {
      // Pins the initial URL for validation of every next link.
      const first = new URL(`${session.endpoint}/repos/${repository}${resource}?${parameters}`);
      // Starts at the authored page on the authenticated repository route.
      let url = first.href;
      // Keeps the repository ID proved by a response from the admitted route.
      let repositoryId: number | undefined;
      // Collects pages in the order requested.
      const pages: WorkflowRunsPage[] = [];
      // Advances one page at a time and stops at the filtered limit.
      for (let current = page; current <= last; current += 1) {
        // Reads this page with the invocation's credentials.
        const { body, link } = yield* session.get(url);
        // Reads the runs before mapping them into the public page.
        const runs = member(body, "workflow_runs");
        // Checks the whole page, including every run's repository and filters.
        const value = validResponse(
          parsePage({
            // Binds GitHub's count unchanged.
            totalCount: member(body, "total_count"),
            // Preserves run order and refuses a missing list.
            runs: Array.isArray(runs) ? runs.map((run) => projectRun(run, repository)) : undefined,
          }),
          RUNS_ELEMENT,
        );
        // Keeps the original result shape and ignores Link in manual mode.
        if (!request.paginate) {
          // Binds just the requested page.
          return value;
        }
        // Keeps this page private until the whole walk succeeds.
        pages.push(value);
        // Ignores links beyond the accessible window.
        if (current === last) {
          // Completes the walk at the limit.
          break;
        }
        // Reads only the next relation under the authorized endpoint.
        const walk = nextPage(link, session.endpoint);
        // Stops when GitHub reports no next page.
        if (walk.kind === "complete") {
          // Returns the pages already fetched.
          break;
        }
        // Learns the numeric repository spelling from the validated runs.
        if (Array.isArray(runs)) {
          // Checks all reported IDs before trusting any numeric route.
          for (const run of runs) {
            // Reads the owning repository ID, never the fork's head repository ID.
            const id = positive(member(member(run, "repository"), "id"));
            // Refuses conflicting evidence of the repository's identity.
            if (id !== undefined && repositoryId !== undefined && id !== repositoryId) {
              // Prevents an ambiguous repository from authorizing a next link.
              throw invalidNextPage();
            }
            // Retains the verified ID across empty pages.
            repositoryId ??= id;
          }
        }
        // Allows GitHub's numeric route only for the repository proved by the page.
        const alternatePath =
          repositoryId === undefined
            ? undefined
            : new URL(`${session.endpoint}/repositories/${repositoryId}${resource}`).pathname;
        // Rejects changed filters, workflow, origin, credentials or page progression.
        if (
          walk.kind === "unfollowable" ||
          !sameNumberedPage(walk.url, first, current + 1, alternatePath)
        ) {
          // Leaves the response URL unfetched when it changes the question.
          throw invalidNextPage();
        }
        // Requests the validated next URL in the same session.
        url = walk.url;
      }
      // A walk always binds an array, even if GitHub returned only one page.
      return pages;
    },
    // Validates the original or paginated shape during replay.
    parse: (value) => {
      // Preserves the earlier retained page format.
      if (!request.paginate) {
        // Checks the one stored page.
        return parsePage(value);
      }
      // Rejects storage that cannot answer this start page within the accessible window.
      if (!Array.isArray(value) || value.length === 0 || value.length > last - page + 1) {
        // Refuses stale input instead of issuing new requests.
        return undefined;
      }
      // Rebuilds pages in their retained order.
      const pages: WorkflowRunsPage[] = [];
      // Requires every retained page to answer the original filters and size.
      for (const entry of value) {
        // Checks the same shape used for live pages.
        const result = parsePage(entry);
        // Refuses the entire stored walk if one page is invalid.
        if (result === undefined) {
          // Reports invalid retained input to the caller.
          return undefined;
        }
        // Adds the validated page to the ordered result.
        pages.push(result);
      }
      // Restores the whole walk.
      return pages;
    },
  };
}

// Reports an unfollowable next link without revealing its contents.
function invalidNextPage(): Error {
  // Names the listing and directs the author to one-page reads, which ignore the link.
  return new Error(
    // Escapes the backticks so the prop names render as literal code.
    `${RUNS_ELEMENT}: XMD couldn’t follow GitHub’s next-page link. Remove \`paginate\` and use \`page\` to read one page at a time.`,
  );
}

// Preserves the response error for both Actions reads.
function validResponse<T>(value: T | undefined, element: string): T {
  // Rejects an invalid page or run as a whole.
  if (value === undefined) {
    // Withholds the response body.
    throw new Error(`${element}: GitHub returned unexpected data for this Actions request.`);
  }
  // Returns the validated observation.
  return value;
}

// Opens one authenticated session for the entire read.
function* observe<T extends Json>(
  source: GitHubSource,
  repository: string,
  { element, read }: RunRead<T>,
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
    throw new Error(`${element}: XMD couldn’t load a GitHub credential.`);
  }
  // Stops a read this host has no credential for.
  if (headers === undefined) {
    // Tells the author what to configure, distinct from a failed credential lookup.
    throw new Error(
      `${element}: XMD has no GitHub credential. Configure one with read access to Actions runs.`,
    );
  }
  // Captures the proved credential for each request in this session.
  const authorized = headers;
  // Hands the reader the authenticated session.
  return yield* read(
    {
      // Gives the reader the authorized API base.
      endpoint: access.endpoint,
      // Sends one request at the URL the read selected or validated.
      get: (url) => readResponse(access, authorized, element, url),
    },
    repository,
  );
}

// Reads a response without following redirects or revealing transport details.
function* readResponse(
  access: GitHubAccess,
  headers: Record<string, string>,
  element: string,
  url: string,
): Operation<{ body: unknown; link: string | undefined }> {
  // Holds the next response.
  let response: GitHubHttpResponse;
  // Separates a transport failure from a response GitHub gave.
  try {
    // Sends the request, refusing redirects so the credential stays at this address.
    response = yield* access.send({
      // Reads without changing anything.
      method: "GET",
      // Addresses only the selected resource.
      url,
      // Authenticates the request.
      headers,
      // Fails on a redirect instead of following it.
      redirect: "error",
    });
  } catch {
    // Withholds the transport's own text, which can carry private detail.
    throw new Error(
      // Names the failed read and the retry available to the reader.
      `${element}: XMD couldn’t complete the request to GitHub. Run the document again to retry.`,
    );
  }
  // Treats every other status as no answer, including a 404 that hides a permission.
  if (response.status !== 200) {
    // Gives the status and withholds the provider's body.
    throw new Error(`${element}: GitHub returned HTTP ${response.status}.`);
  }
  // Returns parsed JSON and the pagination signal to the authenticated reader.
  return { body: readJson(response.body), link: response.link };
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
