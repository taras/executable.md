/**
 * The two workflow-run reads: a page of runs, and one run by its numeric ID.
 *
 * Both return the same closed run record — bound with `as` or rendered as JSON
 * without it — so a document can take `id` from a listing and pass it to the
 * single read. The selected Repository supplies the target; no prop names one.
 */

import { documented, formDispatcher, hasBinding } from "@executablemd/core";
import type {
  ComponentRegistration,
  FunctionComponent,
  Json,
  JsonObject,
} from "@executablemd/core";
import { createApi } from "@effectionx/context-api";
import type { Operation } from "effection";
import { selectedRepository } from "../context.ts";
import { COMPOSITION_ORIGIN } from "../definitions.ts";
import { GitOperationAdmissionError } from "../errors.ts";
import type { RepositorySelection } from "../selection.ts";

export const RUNS_ELEMENT = "<GitHub.Actions.Runs>";
export const RUN_ELEMENT = "<GitHub.Actions.Runs.Get>";
export const FILTERED_RUNS_CEILING = 1000;

/** One workflow run, holding only the members the contract names. */
export type WorkflowRun = {
  id: number;
  runAttempt: number | null;
  runNumber: number;
  workflowId: number;
  name: string | null;
  path: string;
  event: string;
  status: string | null;
  conclusion: string | null;
  headSha: string;
  headBranch: string | null;
  url: string;
  createdAt: string;
  updatedAt: string;
};

/** One page of runs. */
export type WorkflowRunsPage = {
  totalCount: number;
  runs: WorkflowRun[];
};

export type WorkflowRunsResult = WorkflowRunsPage | WorkflowRunsPage[];

/** An admitted listing, with its paging made explicit. */
export type WorkflowRunsRequest = JsonObject & {
  workflow?: number | string;
  branch?: string;
  event?: string;
  headSha?: string;
  page: number;
  perPage: number;
  // Distinguishes a retained walk from the original single-page request.
  paginate?: true;
};

/** What a host answers the two reads with. */
interface GitHubActionsRunsApi {
  list(
    repository: RepositorySelection,
    request: WorkflowRunsRequest,
  ): Operation<WorkflowRunsResult>;
  get(repository: RepositorySelection, id: number): Operation<WorkflowRun>;
}

function noProvider(element: string): Error {
  return new Error(
    `${element}: This XMD environment can’t read GitHub Actions runs. Install the Git plugin with GitHub Actions support.`,
  );
}

export const GitHubActionsRuns = createApi<GitHubActionsRunsApi>(
  "executablemd.git.github.actions.runs",
  {
    *list(): Operation<WorkflowRunsResult> {
      throw noProvider(RUNS_ELEMENT);
    },
    *get(): Operation<WorkflowRun> {
      throw noProvider(RUN_ELEMENT);
    },
  },
);

function* target(element: string): Operation<RepositorySelection> {
  const repository = yield* selectedRepository();
  if (repository === undefined) {
    throw new GitOperationAdmissionError(
      element,
      "Place this component inside a `Repository` block",
    );
  }
  return repository;
}

function* list(props: Record<string, Json>): Operation<WorkflowRunsResult> {
  const { workflow, branch, event, headSha, page = 1, perPage = 20, paginate } = props;
  if (typeof page !== "number" || typeof perPage !== "number") {
    throw new GitOperationAdmissionError(
      RUNS_ELEMENT,
      "Use a positive integer for `page` and an integer from 1 to 100 for `perPage`",
    );
  }
  const filtered = branch !== undefined || event !== undefined || headSha !== undefined;
  if (filtered && (page - 1) * perPage >= FILTERED_RUNS_CEILING) {
    // Refuses, because an empty answer there would look like the end of the list.
    throw new GitOperationAdmissionError(
      RUNS_ELEMENT,
      "GitHub limits runs filtered by `branch`, `event`, or `headSha` to the first 1,000 results. Choose an earlier `page`",
    );
  }
  return yield* GitHubActionsRuns.operations.list(yield* target(RUNS_ELEMENT), {
    ...(typeof workflow === "number" || typeof workflow === "string" ? { workflow } : {}),
    ...(typeof branch === "string" ? { branch } : {}),
    ...(typeof event === "string" ? { event } : {}),
    ...(typeof headSha === "string" ? { headSha } : {}),
    // States the page explicitly, so a retained request records the default too.
    page,
    perPage,
    // Leaves the original request identity intact when pagination is off.
    ...(paginate === true ? { paginate } : {}),
  });
}

function* get({ id }: Record<string, Json>): Operation<WorkflowRun> {
  if (typeof id !== "number") {
    throw new GitOperationAdmissionError(RUN_ELEMENT, "Use a positive integer for `id`");
  }
  return yield* GitHubActionsRuns.operations.get(yield* target(RUN_ELEMENT), id);
}

const ID: JsonObject = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
const TEXT: JsonObject = { type: "string", minLength: 1 };
const COMMIT: JsonObject = { type: "string", pattern: "^(?:[0-9a-f]{40}|[0-9a-f]{64})$" };

function selfClosing(
  element: string,
  read: (props: Record<string, Json>) => Operation<Json>,
): FunctionComponent {
  return formDispatcher({
    forms: "self-closing",
    *fn(props: Record<string, Json>): Operation<Json> {
      const bound = yield* hasBinding();
      const result = yield* read(props);
      return bound ? result : JSON.stringify(result, null, 2);
    },
    refuse: () => new GitOperationAdmissionError(element, "Use a single tag ending in `/>`"),
  });
}

/** Both reads, as ordinary registered defaults with separate contracts. */
export const githubActionsRunsRegistrations: readonly ComponentRegistration[] = [
  {
    name: "GitHub.Actions.Runs",
    origin: COMPOSITION_ORIGIN,
    props: {
      type: "object",
      properties: {
        workflow: {
          // Accepts an ID or a filename; a path or a numeric string is neither.
          anyOf: [ID, { type: "string", pattern: "^[^/\\\\]+\\.ya?ml$" }],
          description: "Filter by workflow ID or filename, such as `ci.yml`.",
        },
        branch: TEXT,
        event: TEXT,
        headSha: COMMIT,
        page: ID,
        perPage: { type: "integer", minimum: 1, maximum: 100 },
        paginate: {
          type: "boolean",
          description: "Return all available pages in order, starting at `page`.",
        },
      },
      additionalProperties: false,
    },
    forms: ["self-closing"],
    fn: selfClosing(RUNS_ELEMENT, list),
    ...documented({
      description:
        "List GitHub Actions runs for the current repository. " +
        '`<GitHub.Actions.Runs workflow="ci.yml" branch="main" paginate as="pages" />` ' +
        "reads all available pages of CI runs on `main`, starting at the first page.",
      as:
        "Optional. Binds one page with the total count and runs, or an ordered array of pages " +
        "with paginate enabled. Omit `as` to display the result as JSON.",
      context: null,
    }),
  },
  {
    name: "GitHub.Actions.Runs.Get",
    origin: COMPOSITION_ORIGIN,
    props: {
      type: "object",
      properties: { id: ID },
      required: ["id"],
      additionalProperties: false,
    },
    forms: ["self-closing"],
    fn: selfClosing(RUN_ELEMENT, get),
    ...documented({
      description:
        "Get a GitHub Actions run by ID in the current repository. " +
        '`<GitHub.Actions.Runs.Get id={30433642} as="run" />` returns the latest attempt for run `30433642`.',
      as: "Optional. Binds the run record. Omit `as` to display the record as JSON.",
      context: null,
    }),
  },
];
