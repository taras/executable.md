/**
 * The two workflow-run reads: a page of runs, and one run by its numeric ID.
 *
 * Both bind the same closed run record, so a document can take `id` from a
 * listing and pass it to the single read. The selected Repository supplies the
 * target; no prop names one.
 */

// Supplies the authored-form dispatcher and the descriptions `xmd syntax` renders.
import { documented, formDispatcher } from "@executablemd/core";
// Supplies the JSON and registration types these declarations are checked against.
import type {
  ComponentRegistration,
  FunctionComponent,
  Json,
  JsonObject,
} from "@executablemd/core";
// Supplies the contextual seam a host answers the reads through.
import { createApi } from "@effectionx/context-api";
// Types every read as an Effection operation.
import type { Operation } from "effection";
// Resolves the enclosing or ambient Repository a read targets.
import { selectedRepository } from "../context.ts";
// Gives both components the package's stable origin.
import { COMPOSITION_ORIGIN } from "../definitions.ts";
// Reports an invocation refused before a provider is asked.
import { GitOperationAdmissionError } from "../errors.ts";
// Types the opaque selection a provider authenticates.
import type { RepositorySelection } from "../selection.ts";

// Names the listing in every refusal it raises.
export const RUNS_ELEMENT = "<GitHub.Actions.Runs>";
// Names the single read in every refusal it raises.
export const RUN_ELEMENT = "<GitHub.Actions.Runs.Get>";
// Bounds a filtered listing to the results the service makes accessible.
export const FILTERED_RUNS_CEILING = 1000;

/** One workflow run, holding only the members the contract names. */
export type WorkflowRun = {
  // Identifies the run, and is what the single read takes.
  id: number;
  // Counts attempts from 1, or is null when none is reported.
  runAttempt: number | null;
  // Carries the number people see beside the workflow's name.
  runNumber: number;
  // Identifies the workflow the run belongs to.
  workflowId: number;
  // Carries the workflow's name, or null when none is reported.
  name: string | null;
  // Carries the workflow file's path as reported.
  path: string;
  // Names the event that triggered the run.
  event: string;
  // Reports progress, such as `queued` or `completed`, or null when none is reported.
  status: string | null;
  // Reports the outcome, and is null until there is one.
  conclusion: string | null;
  // Pins the exact commit the run tested.
  headSha: string;
  // Names the head branch, or null when none is reported.
  headBranch: string | null;
  // Links to the run's page.
  url: string;
  // Records when the run was created.
  createdAt: string;
  // Records when the run last changed.
  updatedAt: string;
};

/** One page of runs. */
export type WorkflowRunsPage = {
  // Counts every matching run, which tells a caller whether to read on.
  totalCount: number;
  // Holds this page's runs in the provider's order.
  runs: WorkflowRun[];
};

// Describes one page by default and an ordered page array for a walk.
export type WorkflowRunsResult = WorkflowRunsPage | WorkflowRunsPage[];

/** An admitted listing, with its paging made explicit. */
export type WorkflowRunsRequest = JsonObject & {
  // Limits the listing to one workflow, by ID or filename.
  workflow?: number | string;
  // Limits the listing to one head branch.
  branch?: string;
  // Limits the listing to one triggering event.
  event?: string;
  // Limits the listing to one exact head commit.
  headSha?: string;
  // Selects the page, counted from 1.
  page: number;
  // Sizes the page.
  perPage: number;
  // Distinguishes a retained walk from the original single-page request.
  paginate?: true;
};

/** What a host answers the two reads with. */
interface GitHubActionsRunsApi {
  // Reads the requested page or page walk of the selected repository's runs.
  list(
    repository: RepositorySelection,
    request: WorkflowRunsRequest,
  ): Operation<WorkflowRunsResult>;
  // Reads one of the selected repository's runs.
  get(repository: RepositorySelection, id: number): Operation<WorkflowRun>;
}

// Builds the refusal a host with no provider gives.
function noProvider(element: string): Error {
  // Names the element, so a document's author can tell which read was refused.
  return new Error(`${element} could not run because this host has no workflow run provider.`);
}

// Publishes the seam under a stable name, refusing until a host installs a provider.
export const GitHubActionsRuns = createApi<GitHubActionsRunsApi>(
  // Lets separately loaded copies of this module compose through one identity.
  "executablemd.git.github.actions.runs",
  {
    // Refuses a listing on a host that installed no provider.
    *list(): Operation<WorkflowRunsResult> {
      // Ends the read before anything is contacted.
      throw noProvider(RUNS_ELEMENT);
    },
    // Refuses a single read on a host that installed no provider.
    *get(): Operation<WorkflowRun> {
      // Ends the read before anything is contacted.
      throw noProvider(RUN_ELEMENT);
    },
  },
);

// Resolves the target Repository, or refuses in the element's own name.
function* target(element: string): Operation<RepositorySelection> {
  // Prefers the enclosing Repository and falls back to the ambient checkout.
  const repository = yield* selectedRepository();
  // Stops a read that has no repository to ask about.
  if (repository === undefined) {
    // Tells the author what to add.
    throw new GitOperationAdmissionError(element, "select a Repository before reading runs");
  }
  // Hands back the selection for the provider to authenticate.
  return repository;
}

// Admits a listing's props and asks the provider for a page or a walk.
function* list(props: Record<string, Json>): Operation<WorkflowRunsResult> {
  // Applies the paging defaults and leaves absent filters undefined.
  const { workflow, branch, event, headSha, page = 1, perPage = 20, paginate } = props;
  // Narrows the paging values the schema has already checked.
  if (typeof page !== "number" || typeof perPage !== "number") {
    // Refuses rather than sending a page nobody asked for.
    throw new GitOperationAdmissionError(RUNS_ELEMENT, "the page arguments are invalid");
  }
  // Detects the filters that limit how many results are accessible.
  const filtered = branch !== undefined || event !== undefined || headSha !== undefined;
  // Catches a filtered page that starts beyond the accessible results.
  if (filtered && (page - 1) * perPage >= FILTERED_RUNS_CEILING) {
    // Refuses, because an empty answer there would look like the end of the list.
    throw new GitOperationAdmissionError(
      RUNS_ELEMENT,
      "a page filtered by branch, event or headSha must start within the first 1,000 results",
    );
  }
  // Asks the provider about the selected repository, with only the filters written.
  return yield* GitHubActionsRuns.operations.list(yield* target(RUNS_ELEMENT), {
    // Sends the workflow filter only when it was written.
    ...(typeof workflow === "number" || typeof workflow === "string" ? { workflow } : {}),
    // Sends the branch filter only when it was written.
    ...(typeof branch === "string" ? { branch } : {}),
    // Sends the event filter only when it was written.
    ...(typeof event === "string" ? { event } : {}),
    // Sends the commit filter only when it was written.
    ...(typeof headSha === "string" ? { headSha } : {}),
    // States the page explicitly, so a retained request records the default too.
    page,
    // States the page size explicitly for the same reason.
    perPage,
    // Leaves the original request identity intact when pagination is off.
    ...(paginate === true ? { paginate } : {}),
  });
}

// Admits a run ID and asks the provider for that run.
function* get({ id }: Record<string, Json>): Operation<WorkflowRun> {
  // Narrows the ID the schema has already checked.
  if (typeof id !== "number") {
    // Refuses rather than asking about an unnamed run.
    throw new GitOperationAdmissionError(RUN_ELEMENT, "id must be a workflow run's numeric ID");
  }
  // Asks the provider about this run in the selected repository.
  return yield* GitHubActionsRuns.operations.get(yield* target(RUN_ELEMENT), id);
}

// Describes a positive ID that survives JSON without losing precision.
const ID: JsonObject = { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER };
// Describes a required, nonempty text value.
const TEXT: JsonObject = { type: "string", minLength: 1 };
// Describes text the service may report as absent.
const NULLABLE_TEXT: JsonObject = { type: ["string", "null"] };
// Describes a full SHA-1 or SHA-256 commit ID, never an abbreviation.
const COMMIT: JsonObject = { type: "string", pattern: "^(?:[0-9a-f]{40}|[0-9a-f]{64})$" };

// Closes an object schema, so a provider detail cannot reach a binding.
function closed(properties: JsonObject): JsonObject {
  // Requires every declared member and refuses any other.
  return {
    // Admits objects only.
    type: "object",
    // States the members.
    properties,
    // Makes every one of them mandatory.
    required: Object.keys(properties),
    // Refuses undeclared members.
    additionalProperties: false,
  };
}

// Declares the run record both components bind.
const run: JsonObject = closed({
  // Admits the run's ID.
  id: ID,
  // Admits a positive attempt number, or null when none is reported.
  runAttempt: { ...ID, type: ["integer", "null"] },
  // Admits the displayed run number.
  runNumber: ID,
  // Admits the workflow's ID.
  workflowId: ID,
  // Admits a name or null.
  name: NULLABLE_TEXT,
  // Admits the workflow file's path.
  path: TEXT,
  // Admits the triggering event.
  event: TEXT,
  // Admits any nonempty reported status, so a new one does not break the read, or null.
  status: { ...TEXT, type: ["string", "null"] },
  // Admits any reported conclusion, or null before there is one.
  conclusion: NULLABLE_TEXT,
  // Admits a full commit ID.
  headSha: COMMIT,
  // Admits a branch or null.
  headBranch: NULLABLE_TEXT,
  // Admits the run page's address.
  url: TEXT,
  // Admits the creation time.
  createdAt: TEXT,
  // Admits the last update time.
  updatedAt: TEXT,
});

// Declares the page bound directly or collected by automatic pagination.
const runsPage = closed({
  // Admits a count, including zero.
  totalCount: { type: "integer", minimum: 0 },
  // Admits this page's runs.
  runs: { type: "array", items: run },
});

// Restricts an element to its self-closing form.
function selfClosing(element: string, fn: FunctionComponent): FunctionComponent {
  // Dispatches on the form the document wrote.
  return formDispatcher({
    // Admits only the self-closing form.
    forms: "self-closing",
    // Runs the read for that form.
    fn,
    // Explains the accepted form when content was written.
    refuse: () => new GitOperationAdmissionError(element, "write it as a self-closing element"),
  });
}

/** Both reads, as ordinary registered defaults with separate contracts. */
export const githubActionsRunsRegistrations: readonly ComponentRegistration[] = [
  {
    // Gives the listing its authored name.
    name: "GitHub.Actions.Runs",
    // Attributes it to this package's vocabulary.
    origin: COMPOSITION_ORIGIN,
    // Admits filters and paging, all optional.
    props: {
      // Satisfies the object-root rule for props.
      type: "object",
      // States each accepted prop.
      properties: {
        workflow: {
          // Accepts an ID or a filename; a path or a numeric string is neither.
          anyOf: [ID, { type: "string", pattern: "^[^/\\\\]+\\.ya?ml$" }],
          // Explains the two spellings to a document's author.
          description: "A workflow's numeric ID, or its filename such as `ci.yml`.",
        },
        // Accepts a head branch name.
        branch: TEXT,
        // Accepts an event name such as `push`.
        event: TEXT,
        // Accepts a full commit ID.
        headSha: COMMIT,
        // Accepts a page counted from 1.
        page: ID,
        // Accepts a page of up to 100 runs.
        perPage: { type: "integer", minimum: 1, maximum: 100 },
        // Enables a walk starting from the requested page.
        paginate: {
          // Admits the bare boolean prop and explicit boolean values.
          type: "boolean",
          // Explains the starting page and resulting array.
          description:
            "Follow GitHub's next page links starting at page and bind an ordered array of pages.",
        },
      },
      // Refuses misspelled props, and `id`, which belongs to the single read.
      additionalProperties: false,
    },
    // Requires `as` and documents the two pagination modes.
    returns: {
      // Admits one page or a nonempty ordered array of pages.
      oneOf: [runsPage, { type: "array", minItems: 1, items: runsPage }],
    },
    // Advertises only the form the dispatcher accepts, so `xmd syntax` offers no paired form.
    forms: ["self-closing"],
    // Runs the listing for a self-closing element.
    fn: selfClosing(RUNS_ELEMENT, list),
    // Supplies the prose `xmd syntax` renders.
    ...documented({
      // Says what the component is for and shows one use.
      description:
        "List GitHub Actions runs for the current repository. " +
        '`<GitHub.Actions.Runs workflow="ci.yml" branch="main" paginate as="pages" />` ' +
        "reads all available pages of CI runs on `main`, starting at the first page.",
      // Says what the binding holds.
      as: "Required. Binds one page with the total count and runs, or an ordered array of pages with paginate enabled.",
      // Records that the element takes no content.
      context: null,
    }),
  },
  {
    // Gives the single read its authored name.
    name: "GitHub.Actions.Runs.Get",
    // Attributes it to this package's vocabulary.
    origin: COMPOSITION_ORIGIN,
    // Admits the run's ID and nothing else.
    props: {
      // Satisfies the object-root rule for props.
      type: "object",
      // States the one accepted prop.
      properties: { id: ID },
      // Makes the ID mandatory.
      required: ["id"],
      // Refuses listing filters and misspelled props.
      additionalProperties: false,
    },
    // Requires `as`, and holds the binding to one closed record.
    returns: run,
    // Advertises only the form the dispatcher accepts, so `xmd syntax` offers no paired form.
    forms: ["self-closing"],
    // Runs the single read for a self-closing element.
    fn: selfClosing(RUN_ELEMENT, get),
    // Supplies the prose `xmd syntax` renders.
    ...documented({
      // Says what the component is for and shows one use.
      description:
        "Read one GitHub Actions workflow run from the selected repository. " +
        '`<GitHub.Actions.Runs.Get id={30433642} as="run" />` reads the latest attempt of that run.',
      // Says what the binding holds.
      as: "Required. The run's ID, attempt, head, status and conclusion.",
      // Records that the element takes no content.
      context: null,
    }),
  },
];
