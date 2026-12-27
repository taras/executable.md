/** Workflow-run reads over the host's GitHub read policy. */

import { getExpansion, sourceDescription } from "@executablemd/core";
import type { Json, JsonObject } from "@executablemd/core";
import { createDurableOperation, StaleInputError } from "@executablemd/durable-streams";
import { scoped } from "effection";
import type { Operation } from "effection";
import {
  FILTERED_RUNS_CEILING,
  GitHubActionsRuns,
  RUN_ELEMENT,
  RUNS_ELEMENT,
} from "../../composition/components/GitHubActionsRuns.ts";
import type {
  WorkflowRun,
  WorkflowRunsPage,
  WorkflowRunsRequest,
  WorkflowRunsResult,
} from "../../composition/components/GitHubActionsRuns.ts";
import type { RepositorySelection } from "../../composition/selection.ts";
import {
  authorizedHeaders,
  type GitHubAccess,
  type GitHubHttpResponse,
  type GitHubSource,
  member,
  nextPage,
  nonEmpty,
  parseGitHubRepository,
  readJson,
  sameNumberedPage,
} from "./github.ts";
import { gitOperationFingerprint } from "./operations.ts";
import { joinedReadCoordinator } from "./pull-request-read-retention.ts";
import { type GitHubReadResolver, pullRequestAllowed } from "./pull-request-reads.ts";

/** The history a retained read belongs to. */
type ReadOwner = { readonly runId: string } | { readonly entryOwner: string };

/** One read, reduced to what differs between the listing and the single read. */
interface RunRead<T extends Json> {
  readonly element: string;
  readonly request: JsonObject;
  readonly read: (session: ReadSession, repository: string) => Operation<T>;
  // Validates a live or restored record against the request.
  readonly parse: (value: unknown) => T | undefined;
}

interface ReadSession {
  readonly endpoint: string;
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
  function* perform<T extends Json>(
    selection: RepositorySelection,
    read: RunRead<T>,
  ): Operation<T> {
    const { element, request, parse } = read;
    const origin = yield* locator(selection, element);
    const repository = origin === undefined ? undefined : parseGitHubRepository(origin);
    if (repository === undefined) {
      throw new Error(
        `${element}: GitHub Actions runs require a GitHub repository. Use a GitHub URL in \`Repository\`.`,
      );
    }
    const name = `${repository.owner}/${repository.repository}`;
    const url = `https://github.com/${name}`;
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
    if (owner === undefined) {
      return yield* scoped(live);
    }
    const stored = yield* retain(yield* owner(), url, request, live);
    const restored = parse(stored);
    if (restored === undefined) {
      throw new StaleInputError(
        `${element}: XMD couldn’t reuse the saved GitHub Actions result. Run the document again to fetch a fresh result.`,
      );
    }
    return restored;
  }

  return GitHubActionsRuns.around({
    list: ([selection, request]) => perform(selection, listing(request)),
    get: ([selection, id]) => perform(selection, singleRun(id)),
  });
}

function singleRun(id: number): RunRead<WorkflowRun> {
  // Rejects an answer about another run both live and on replay.
  const parse = (value: unknown) => {
    const run = parseRun(value);
    return run?.id === id ? run : undefined;
  };
  return {
    element: RUN_ELEMENT,
    request: { id },
    *read(session, repository) {
      const { body } = yield* session.get(
        `${session.endpoint}/repos/${repository}/actions/runs/${id}`,
      );
      return validResponse(parse(projectRun(body, repository)), RUN_ELEMENT);
    },
    parse,
  };
}

function listing(request: WorkflowRunsRequest): RunRead<WorkflowRunsResult> {
  const { workflow, branch, event, headSha, page, perPage } = request;
  // Always states the page, so GitHub's own defaults never apply.
  const parameters = new URLSearchParams({ page: String(page), per_page: String(perPage) });
  for (const [parameter, value] of [
    ["branch", branch],
    ["event", event],
    ["head_sha", headSha],
  ] as const) {
    if (value !== undefined) {
      parameters.set(parameter, value);
    }
  }
  const scope = workflow === undefined ? "" : `/workflows/${encodeURIComponent(String(workflow))}`;
  const resource = `/actions${scope}/runs`;
  // Bounds filtered walks to pages that can start within GitHub's accessible window.
  const last =
    branch !== undefined || event !== undefined || headSha !== undefined
      ? Math.ceil(FILTERED_RUNS_CEILING / perPage)
      : Number.MAX_SAFE_INTEGER;
  function parsePage(value: unknown): WorkflowRunsPage | undefined {
    const totalCount = member(value, "totalCount");
    const entries = member(value, "runs");
    if (
      typeof totalCount !== "number" ||
      !Number.isSafeInteger(totalCount) ||
      !Array.isArray(entries) ||
      entries.length > perPage ||
      totalCount < entries.length
    ) {
      return undefined;
    }
    const runs: WorkflowRun[] = [];
    for (const entry of entries) {
      const run = parseRun(entry);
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
      runs.push(run);
    }
    return { totalCount, runs };
  }
  return {
    element: RUNS_ELEMENT,
    request,
    *read(session, repository) {
      const first = new URL(`${session.endpoint}/repos/${repository}${resource}?${parameters}`);
      let url = first.href;
      // Keeps the repository ID proved by a response from the admitted route.
      let repositoryId: number | undefined;
      const pages: WorkflowRunsPage[] = [];
      for (let current = page; current <= last; current += 1) {
        const { body, link } = yield* session.get(url);
        const runs = member(body, "workflow_runs");
        const value = validResponse(
          parsePage({
            totalCount: member(body, "total_count"),
            runs: Array.isArray(runs) ? runs.map((run) => projectRun(run, repository)) : undefined,
          }),
          RUNS_ELEMENT,
        );
        // Keeps the original result shape and ignores Link in manual mode.
        if (!request.paginate) {
          return value;
        }
        pages.push(value);
        if (current === last) {
          break;
        }
        const walk = nextPage(link, session.endpoint);
        if (walk.kind === "complete") {
          break;
        }
        if (Array.isArray(runs)) {
          // Checks all reported IDs before trusting any numeric route.
          for (const run of runs) {
            // Reads the owning repository ID, never the fork's head repository ID.
            const id = positive(member(member(run, "repository"), "id"));
            if (id !== undefined && repositoryId !== undefined && id !== repositoryId) {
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
        if (
          walk.kind === "unfollowable" ||
          !sameNumberedPage(walk.url, first, current + 1, alternatePath)
        ) {
          throw invalidNextPage();
        }
        url = walk.url;
      }
      // A walk always binds an array, even if GitHub returned only one page.
      return pages;
    },
    parse: (value) => {
      if (!request.paginate) {
        return parsePage(value);
      }
      // Rejects storage that cannot answer this start page within the accessible window.
      if (!Array.isArray(value) || value.length === 0 || value.length > last - page + 1) {
        return undefined;
      }
      const pages: WorkflowRunsPage[] = [];
      for (const entry of value) {
        const result = parsePage(entry);
        if (result === undefined) {
          return undefined;
        }
        pages.push(result);
      }
      return pages;
    },
  };
}

// Reports an unfollowable next link without revealing its contents.
function invalidNextPage(): Error {
  return new Error(
    `${RUNS_ELEMENT}: XMD couldn’t follow GitHub’s next-page link. Remove \`paginate\` and use \`page\` to read one page at a time.`,
  );
}

function validResponse<T>(value: T | undefined, element: string): T {
  if (value === undefined) {
    // Withholds the response body.
    throw new Error(`${element}: GitHub returned unexpected data for this Actions request.`);
  }
  return value;
}

function* observe<T extends Json>(
  source: GitHubSource,
  repository: string,
  { element, read }: RunRead<T>,
): Operation<T> {
  let access: GitHubAccess;
  let headers: Record<string, string> | undefined;
  try {
    access = yield* source.open();
    headers = yield* authorizedHeaders(access, false);
  } catch {
    // Withholds the credential source's own text.
    throw new Error(`${element}: XMD couldn’t load a GitHub credential.`);
  }
  if (headers === undefined) {
    throw new Error(
      `${element}: XMD has no GitHub credential. Configure one with read access to Actions runs.`,
    );
  }
  const authorized = headers;
  return yield* read(
    {
      endpoint: access.endpoint,
      get: (url) => readResponse(access, authorized, element, url),
    },
    repository,
  );
}

function* readResponse(
  access: GitHubAccess,
  headers: Record<string, string>,
  element: string,
  url: string,
): Operation<{ body: unknown; link: string | undefined }> {
  let response: GitHubHttpResponse;
  try {
    // Sends the request, refusing redirects so the credential stays at this address.
    response = yield* access.send({
      method: "GET",
      url,
      headers,
      redirect: "error",
    });
  } catch {
    // Withholds the transport's own text, which can carry private detail.
    throw new Error(
      `${element}: XMD couldn’t complete the request to GitHub. Run the document again to retry.`,
    );
  }
  // Treats every other status as no answer, including a 404 that hides a permission.
  if (response.status !== 200) {
    // Gives the status and withholds the provider's body.
    throw new Error(`${element}: GitHub returned HTTP ${response.status}.`);
  }
  return { body: readJson(response.body), link: response.link };
}

function projectRun(payload: unknown, repository: string): unknown {
  const owner = nonEmpty(member(member(payload, "repository"), "full_name"));
  // Refuses a run from another repository; GitHub ignores case in these names.
  if (owner?.toLowerCase() !== repository.toLowerCase()) {
    return undefined;
  }
  return {
    id: member(payload, "id"),
    // Carries the attempt number, writing null when GitHub omits this optional member.
    runAttempt: member(payload, "run_attempt") ?? null,
    runNumber: member(payload, "run_number"),
    workflowId: member(payload, "workflow_id"),
    // Carries the workflow's name, writing null when GitHub omits this optional member.
    name: member(payload, "name") ?? null,
    path: member(payload, "path"),
    event: member(payload, "event"),
    // Carries the progress state, leaving a missing required member to fail validation.
    status: member(payload, "status"),
    conclusion: member(payload, "conclusion"),
    headSha: member(payload, "head_sha"),
    headBranch: member(payload, "head_branch"),
    url: member(payload, "html_url"),
    createdAt: member(payload, "created_at"),
    updatedAt: member(payload, "updated_at"),
  };
}

function positive(value: unknown): number | undefined {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0 ? value : undefined;
}

function nullable(value: unknown): string | null | undefined {
  return value === null || typeof value === "string" ? value : undefined;
}

function parseRun(value: unknown): WorkflowRun | undefined {
  const id = positive(member(value, "id"));
  const attempt = member(value, "runAttempt");
  const runAttempt = attempt === null ? null : positive(attempt);
  const runNumber = positive(member(value, "runNumber"));
  const workflowId = positive(member(value, "workflowId"));
  const name = nullable(member(value, "name"));
  const path = nonEmpty(member(value, "path"));
  const event = nonEmpty(member(value, "event"));
  const state = member(value, "status");
  const status = state === null ? null : nonEmpty(state);
  const conclusion = nullable(member(value, "conclusion"));
  const headSha = nonEmpty(member(value, "headSha"));
  const headBranch = nullable(member(value, "headBranch"));
  const url = nonEmpty(member(value, "url"));
  const createdAt = nonEmpty(member(value, "createdAt"));
  const updatedAt = nonEmpty(member(value, "updatedAt"));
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
  return yield* scoped(function* () {
    return yield createDurableOperation<T>(
      {
        // Names both reads' effect in history; the request tells them apart.
        type: "github_actions_runs",
        name: `${expansion.id}:${configuration}`,
        input: { repository, request, ...owner, expansionId: expansion.id },
        configuration,
        ...sourceDescription(expansion.position),
      },
      live,
      // Holds the outcome until the session has closed.
      { coordinator: joinedReadCoordinator },
    );
  });
}
