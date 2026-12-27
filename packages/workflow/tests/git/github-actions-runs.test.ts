/**
 * The two workflow-run reads, driven through ordinary and retained documents.
 *
 * GitHub is a controlled double at the adapter's own `GitHubAccess` boundary.
 * Everything above it is what a command installs.
 */

// Supplies the runtime-neutral test structure.
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
// Supplies the assertions.
import { expect } from "@executablemd/test-support/expect";
// Executes documents directly without installing a host provider.
import { collect, execute, inlineSource } from "@executablemd/core";
// Supplies the error replay raises for a record it cannot restore.
import { StaleInputError } from "@executablemd/durable-streams";
// Saves a failing test's journal for diagnosis.
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
// Supplies directories that are removed with the test.
import { useTempDirectory } from "@executablemd/test-support/temp";
// Supplies the admission error and component registration without a host provider.
import { GitOperationAdmissionError, useCompositionComponents } from "@executablemd/git";
// Supplies the Repository API seams to exercise missing selection and missing provider paths.
import { Repository, RepositoryContext, type RepositorySelection } from "@executablemd/git/api";
// Types the fixture as an Effection operation and scopes isolated component executions.
import { scoped, type Operation } from "effection";
// Builds the GitHub double at the existing transport boundary.
import {
  gitHubSource,
  type GitHubHttpRequest,
  type GitHubHttpResponse,
} from "../../../git/src/deno/composition/github.ts";
// Runs ordinary documents over real checkouts.
import {
  causedBy,
  raised,
  rewritingHost,
  runOrdinaryDocument,
  useNamedOriginCheckout,
} from "../../../git/tests/support/run-composition.ts";
// Supplies a real bare repository to clone.
import { useBareRemote } from "../../../git/tests/support/git-remotes.ts";
// Runs documents under a retained workflow run.
import { hosted, runWorkflowDocument } from "./support/composition.ts";
// Reopens a completed run for replay.
import { dropRootClose, REMOTE } from "./support/replay.ts";
// Supplies run storage and direct edits to it.
import { createRun, runPath, tamper, useStorageRoot, withStorage } from "../support/storage.ts";

// Names the repository every document selects.
const REPOSITORY = "https://github.com/octo/project";
// Names the API base the double answers at.
const ENDPOINT = "https://api.github.com";
// Gives the exact commit the filters ask for.
const HEAD = "a".repeat(40);

// Describes one run as GitHub sends it, with members the contract leaves out.
const PAYLOAD = {
  id: 30433642,
  run_attempt: 2,
  run_number: 562,
  workflow_id: 159038,
  name: "Build",
  path: ".github/workflows/ci.yml",
  event: "push",
  status: "in_progress",
  conclusion: null,
  head_sha: HEAD,
  head_branch: "main",
  html_url: `${REPOSITORY}/actions/runs/30433642`,
  created_at: "2026-01-22T19:33:08Z",
  updated_at: "2026-01-22T19:34:08Z",
  // Identifies the repository by its name and GitHub's numeric route.
  repository: { id: 42, full_name: "Octo/Project" },
  actor: { login: "not-part-of-the-contract" },
};

// Describes the closed record both reads bind for that run.
const RUN = {
  id: 30433642,
  runAttempt: 2,
  runNumber: 562,
  workflowId: 159038,
  name: "Build",
  path: ".github/workflows/ci.yml",
  event: "push",
  status: "in_progress",
  conclusion: null,
  headSha: HEAD,
  headBranch: "main",
  url: `${REPOSITORY}/actions/runs/30433642`,
  createdAt: "2026-01-22T19:33:08Z",
  updatedAt: "2026-01-22T19:34:08Z",
};

// Wraps a value as a successful GitHub response.
function ok(body: unknown): GitHubHttpResponse {
  // Serializes it the way the transport delivers it.
  return { status: 200, body: JSON.stringify(body) };
}

// Supplies a contextual selection when exercising the components with no Actions provider installed.
const CONTEXTUAL_SELECTION: RepositorySelection = Object.freeze({
  selection: "no-provider-selection",
  name: "project",
  identity: Object.freeze({
    name: "project",
    locatorFingerprint: "0".repeat(64),
    requestedBase: null,
    creationCommit: "0".repeat(40),
    primaryBranch: "main",
    objectFormat: "sha1",
  }),
  checkoutPath: "/repositories/project",
});

// Narrows a failure chain to the admission error raised by missing repository selection.
function isAdmissionFailure(value: unknown): value is GitOperationAdmissionError {
  // Matches the exact admission error class preserved by both components.
  return value instanceof GitOperationAdmissionError;
}

// Narrows a failure chain to the error raised for an unusable retained record.
function isStaleInput(value: unknown): value is StaleInputError {
  // Matches the exact error class that replay refuses with.
  return value instanceof StaleInputError;
}

// Wraps runs as one GitHub listing page.
function pageOf(...runs: unknown[]): GitHubHttpResponse {
  // Counts exactly the runs it holds.
  return ok({ total_count: runs.length, workflow_runs: runs });
}

// Builds a GitHub double that records what reached it.
function provider(
  answer: (request: GitHubHttpRequest) => GitHubHttpResponse,
  allowed = [REPOSITORY],
  token: () => string | undefined = () => "private-test-token",
) {
  // Collects every request in order.
  const requests: GitHubHttpRequest[] = [];
  // Collects every credential read.
  const credentials: string[] = [];
  // Opens sessions over the recorded transport.
  const access = gitHubSource({
    endpoint: ENDPOINT,
    // deno-lint-ignore require-yield
    *token() {
      // Records the read before answering it.
      credentials.push("token");
      // Answers with the configured credential.
      return token();
    },
    // deno-lint-ignore require-yield
    *send(request) {
      // Records the request before answering it.
      requests.push(request);
      // Answers as the test stated.
      return answer(request);
    },
  });
  // Hands back the records and the options a host installs.
  return { requests, credentials, options: { access, configuration: { allowed } } };
}

// Clones a checkout whose origin names the given repository.
function* checkoutOf(origin: string): Operation<{ cwd: string; root: string }> {
  // Creates the repository the clone comes from.
  const remote = yield* useBareRemote(REMOTE);
  // Clones it and rewrites the recorded origin.
  const checkout = yield* useNamedOriginCheckout(remote, origin);
  // Gives the document that checkout and an empty managed root.
  return { cwd: checkout.root, root: yield* useTempDirectory("github-actions-runs") };
}

// Groups the cases for both reads.
describe("GitHub Actions workflow runs", () => {
  // Prepares failure diagnostics before each case.
  beforeEach(journalBeforeEach("packages/workflow/tests/git/github-actions-runs.test.ts"));

  // Proves the default listing, the single read and their shared record.
  it("lists the repository's runs and reads one by the listed ID", function* () {
    // Answers the listing and the single read by address.
    const github = provider(({ url }) =>
      new URL(url).pathname.endsWith("/runs") ? pageOf(PAYLOAD) : ok(PAYLOAD),
    );
    // Runs a document that passes a listed ID to the single read.
    const output = yield* runOrdinaryDocument(
      [
        '<GitHub.Actions.Runs as="page" />',
        '<GitHub.Actions.Runs.Get id={page.runs[0].id} as="run" />',
        "<Json value={{ page, run }} />",
      ].join("\n"),
      { ...(yield* checkoutOf(REPOSITORY)), gitHubPullRequests: github.options },
    );
    // Expects the same closed record from both, without GitHub's other members.
    expect(JSON.parse(String(output))).toEqual({ page: { totalCount: 1, runs: [RUN] }, run: RUN });
    // Expects the default page and the run's own address.
    expect(github.requests.map(({ url }) => url)).toEqual([
      `${ENDPOINT}/repos/octo/project/actions/runs?page=1&per_page=20`,
      `${ENDPOINT}/repos/octo/project/actions/runs/30433642`,
    ]);
    // Expects each request to refuse redirects and carry the credential.
    for (const request of github.requests) {
      // Keeps the credential at the admitted address.
      expect(request.redirect).toBe("error");
      // Sends the host's own credential.
      expect(request.headers.Authorization).toBe("Bearer private-test-token");
    }
  });

  // Proves members GitHub may omit or leave null reach both bindings as null.
  it("binds null for an absent name or attempt and a null status", function* () {
    // Omits both optional members and reports no status, as GitHub's schema permits.
    const sparse = { ...PAYLOAD, name: undefined, run_attempt: undefined, status: null };
    // Answers the listing and the single read with that run.
    const github = provider(({ url }) =>
      new URL(url).pathname.endsWith("/runs") ? pageOf(sparse) : ok(sparse),
    );
    // Runs both reads in one document.
    const output = yield* runOrdinaryDocument(
      [
        '<GitHub.Actions.Runs as="page" />',
        '<GitHub.Actions.Runs.Get id={30433642} as="run" />',
        "<Json value={{ page, run }} />",
      ].join("\n"),
      { ...(yield* checkoutOf(REPOSITORY)), gitHubPullRequests: github.options },
    );
    // States the record with an explicit null for each unreported member.
    const run = { ...RUN, name: null, runAttempt: null, status: null };
    // Expects both reads to bind it without inventing an attempt.
    expect(JSON.parse(String(output))).toEqual({ page: { totalCount: 1, runs: [run] }, run });
  });

  // Proves each filter and explicit paging reach GitHub unchanged.
  it("sends workflow, branch, event, head and page filters", function* () {
    // Uses a branch whose slash and ampersand need encoding.
    const branch = "feature/a&b";
    // Answers every listing with a run that satisfies the filters.
    const github = provider(() => pageOf({ ...PAYLOAD, head_branch: branch }));
    // Runs a fully filtered listing by filename and one by numeric ID.
    yield* runOrdinaryDocument(
      [
        `<GitHub.Actions.Runs workflow="ci file.yml" branch={${JSON.stringify(branch)}} event="push" headSha="${HEAD}" page={2} perPage={5} as="named" />`,
        '<GitHub.Actions.Runs workflow={159038} as="numbered" />',
      ].join("\n"),
      { ...(yield* checkoutOf(REPOSITORY)), gitHubPullRequests: github.options },
    );
    // Parses the addresses that were requested.
    const urls = github.requests.map(({ url }) => new URL(url));
    // Expects the filename as one encoded segment, and the ID as written.
    expect(urls.map(({ pathname }) => pathname)).toEqual([
      "/repos/octo/project/actions/workflows/ci%20file.yml/runs",
      "/repos/octo/project/actions/workflows/159038/runs",
    ]);
    // Expects GitHub's own parameter names and the exact values.
    expect(Object.fromEntries(urls[0]?.searchParams ?? [])).toEqual({
      page: "2",
      per_page: "5",
      branch,
      event: "push",
      head_sha: HEAD,
    });
  });

  // Proves a walk starts at the authored page and follows both admitted route spellings.
  it("walks workflow pages under the authorized repository", function* () {
    // Uses the name-based route for the first request and the numeric route for the next.
    const first = `${ENDPOINT}/repos/octo/project/actions/workflows/ci.yml/runs?page=2&per_page=1&branch=main`;
    // Preserves the filters in GitHub's alternate query order.
    const second = `${ENDPOINT}/repositories/42/actions/workflows/ci.yml/runs?branch=main&per_page=1&page=3`;
    // Offers both prev and next relations before the final page.
    const github = provider(({ url }) =>
      url === first
        ? {
            // Reports enough matches for both the starting and final pages.
            ...ok({ total_count: 3, workflow_runs: [PAYLOAD] }),
            // Points to the next page by numeric repository ID.
            link: `<${second}>; rel="next", <${first}>; rel="prev"`,
          }
        : ok({ total_count: 3, workflow_runs: [{ ...PAYLOAD, id: PAYLOAD.id + 1 }] }),
    );
    // Evaluates omitted, explicit false, and automatic modes against the same page.
    const output = yield* runOrdinaryDocument(
      [
        // Omits pagination and binds the original page.
        '<GitHub.Actions.Runs workflow="ci.yml" branch="main" page={2} perPage={1} as="manual" />',
        // Explicit false also binds one page.
        '<GitHub.Actions.Runs workflow="ci.yml" branch="main" page={2} perPage={1} paginate={false} as="off" />',
        // Walks the remaining pages through one component.
        '<GitHub.Actions.Runs workflow="ci.yml" branch="main" page={2} perPage={1} paginate as="pages" />',
        // Makes the result order and shape observable.
        "<Json value={{ manual, off, pages }} />",
      ].join("\n"),
      { ...(yield* checkoutOf(REPOSITORY)), gitHubPullRequests: github.options },
    );
    // Identifies the page returned by both manual forms.
    const page = { totalCount: 3, runs: [RUN] };
    // Checks the original shape alongside the ordered pages of the walk.
    expect(JSON.parse(String(output))).toEqual({
      manual: page,
      off: page,
      pages: [page, { totalCount: 3, runs: [{ ...RUN, id: RUN.id + 1 }] }],
    });
    // Only the automatic read traverses the next link.
    expect(github.requests.map(({ url }) => url)).toEqual([first, first, first, second]);
    // Reuses the credential within a walk.
    expect(github.credentials).toHaveLength(3);
    // Keeps the credential on the admitted API and refuses redirects.
    expect(github.requests.at(-1)).toMatchObject({
      redirect: "error",
      headers: { Authorization: "Bearer private-test-token" },
    });
  });

  // Proves omitting `as` renders exact JSON for Get, one page, and pagination while keeping `as` structured.
  it("renders JSON without as for Get, one page, and paginated walks", function* () {
    // Prepares one checkout for every ordinary document below.
    const place = yield* checkoutOf(REPOSITORY);
    // Names the two paginated page URLs the double answers for.
    const first = `${ENDPOINT}/repos/octo/project/actions/workflows/ci.yml/runs?page=2&per_page=1&branch=main`;
    // Uses GitHub's numeric repository route on the second page.
    const second = `${ENDPOINT}/repositories/42/actions/workflows/ci.yml/runs?page=3&per_page=1&branch=main`;
    // Names the second run returned on the final page.
    const nextRun = { ...RUN, id: RUN.id + 1 };
    // Answers the single read, default listing, and two-page walk from one double.
    const github = provider(({ url }) => {
      // Answers the first paginated page with a link to page 3.
      if (url === first) {
        // Supplies the link relation to advance the walk.
        return {
          ...ok({ total_count: 3, workflow_runs: [PAYLOAD] }),
          link: `<${second}>; rel="next"`,
        };
      }
      // Answers the second paginated page without a next link.
      if (url === second) {
        // Completes the walk with the next run.
        return ok({ total_count: 3, workflow_runs: [{ ...PAYLOAD, id: PAYLOAD.id + 1 }] });
      }
      // Answers the default repository listing and the single run read.
      return new URL(url).pathname.endsWith("/runs") ? pageOf(PAYLOAD) : ok(PAYLOAD);
    });
    // Executes Get without `as` to observe its rendered JSON.
    const renderedRun = String(
      yield* runOrdinaryDocument("<GitHub.Actions.Runs.Get id={30433642} />", {
        ...place,
        gitHubPullRequests: github.options,
      }),
    );
    // Expects Get without `as` to match Query's indented JSON format.
    expect(renderedRun.trim()).toBe(JSON.stringify(RUN, null, 2));
    // Executes the default single-page listing without `as`.
    const renderedPage = String(
      yield* runOrdinaryDocument("<GitHub.Actions.Runs />", {
        ...place,
        gitHubPullRequests: github.options,
      }),
    );
    // Expects the default listing without `as` to render one page as JSON.
    expect(renderedPage.trim()).toBe(JSON.stringify({ totalCount: 1, runs: [RUN] }, null, 2));
    // Executes a paginated walk without `as`.
    const renderedPages = String(
      yield* runOrdinaryDocument(
        '<GitHub.Actions.Runs workflow="ci.yml" branch="main" page={2} perPage={1} paginate />',
        { ...place, gitHubPullRequests: github.options },
      ),
    );
    // States the expected ordered pages for the walk.
    const expectedPages = [
      { totalCount: 3, runs: [RUN] },
      { totalCount: 3, runs: [nextRun] },
    ];
    // Expects the paginated walk without `as` to render the array of pages as JSON.
    expect(renderedPages.trim()).toBe(JSON.stringify(expectedPages, null, 2));
    // Executes all three reads with `as` and verifies the bound structured values stay identical.
    const boundOutput = String(
      yield* runOrdinaryDocument(
        [
          '<GitHub.Actions.Runs as="page" />',
          '<GitHub.Actions.Runs workflow="ci.yml" branch="main" page={2} perPage={1} paginate as="pages" />',
          '<GitHub.Actions.Runs.Get id={30433642} as="run" />',
          "<Json value={{ page, pages, run }} />",
        ].join("\n"),
        { ...place, gitHubPullRequests: github.options },
      ),
    );
    // Expects the bound values to match what the unbound forms rendered as JSON.
    expect(JSON.parse(boundOutput)).toEqual({
      page: JSON.parse(renderedPage),
      pages: JSON.parse(renderedPages),
      run: JSON.parse(renderedRun),
    });
    // Confirms paired forms are still refused without `as` before touching the provider.
    const requestCount = github.requests.length;
    // Checks both components refuse paired bodies.
    for (const paired of [
      "<GitHub.Actions.Runs>body</GitHub.Actions.Runs>",
      "<GitHub.Actions.Runs.Get id={30433642}>body</GitHub.Actions.Runs.Get>",
    ]) {
      // Captures the form refusal through ordinary execution.
      const error = yield* raised(
        runOrdinaryDocument(paired, { ...place, gitHubPullRequests: github.options }),
      );
      // Captures the rendered refusal message for both assertions.
      const message = String(error);
      // Expects the approved self-closing refusal sentence with literal backticks.
      expect(message).toContain("Use a single tag ending in `/>`.");
      // Confirms the admission formatter does not add a second trailing period.
      expect(message).not.toContain("Use a single tag ending in `/>`..");
    }
    // Confirms neither paired refusal contacted GitHub.
    expect(github.requests).toHaveLength(requestCount);
  });

  // Proves the last accessible filtered page binds a one-page array.
  it("stops a filtered walk before the first inaccessible page", function* () {
    // Offers page 11 even though its first result would be beyond the filtered limit.
    const link = `<${ENDPOINT}/repositories/42/actions/runs?page=11&per_page=100&event=push>; rel="next"`;
    // Returns only the last accessible page.
    const github = provider(() => ({
      // Simulates a filtered result count beyond the accessible window.
      ...ok({ total_count: 1500, workflow_runs: [PAYLOAD] }),
      // Advertises the page just beyond that window.
      link,
    }));
    // Starts at the last accessible page.
    const output = yield* runOrdinaryDocument(
      '<GitHub.Actions.Runs event="push" page={10} perPage={100} paginate as="pages" />\n<Json value={pages} />',
      { ...(yield* checkoutOf(REPOSITORY)), gitHubPullRequests: github.options },
    );
    // Keeps the paginated shape even when the walk stops after one page.
    expect(JSON.parse(String(output))).toEqual([{ totalCount: 1500, runs: [RUN] }]);
    // Never requests page 11.
    expect(github.requests.map(({ url }) => url)).toEqual([
      `${ENDPOINT}/repos/octo/project/actions/runs?page=10&per_page=100&event=push`,
    ]);
  });

  // Proves a next link can only advance the admitted question.
  it("rejects next links that change the endpoint, repository, workflow, filters or page", function* () {
    // Uses a real checkout to authenticate the repository in every refusal.
    const place = yield* checkoutOf(REPOSITORY);
    // Uses one admitted query for all invalid links.
    const source = '<GitHub.Actions.Runs workflow="ci.yml" branch="main" paginate as="pages" />';
    // States the authorized workflow and the exact next page's query.
    const route = "/repositories/42/actions/workflows/ci.yml/runs";
    // Names the only next page the first response can authorize.
    const query = "?page=2&per_page=20&branch=main";
    // Exercises changed URLs at the actual GitHub boundary.
    for (const url of [
      // Rejects another origin.
      `https://elsewhere.example${route}${query}`,
      // Rejects another repository ID despite matching everything else.
      `${ENDPOINT}${route.replace("/42/", "/43/")}${query}`,
      // Rejects the same workflow on an unadmitted name-based repository.
      `${ENDPOINT}/repos/octo/other/actions/workflows/ci.yml/runs${query}`,
      // Rejects a change to the workflow.
      `${ENDPOINT}${route.replace("ci.yml", "deploy.yml")}${query}`,
      // Rejects dropping a filter.
      `${ENDPOINT}${route}${query.replace("&branch=main", "")}`,
      // Rejects changing the page size.
      `${ENDPOINT}${route}${query.replace("per_page=20", "per_page=1")}`,
      // Rejects a repeated page.
      `${ENDPOINT}${route}${query.replace("page=2", "page=1")}`,
      // Rejects a skipped page.
      `${ENDPOINT}${route}${query.replace("page=2", "page=3")}`,
    ]) {
      // Returns the invalid link next to a valid first page.
      const github = provider(() => ({ ...pageOf(PAYLOAD), link: `<${url}>; rel="next"` }));
      // Captures the failed read through ordinary XMD execution.
      const error = yield* raised(
        runOrdinaryDocument(source, {
          ...place,
          gitHubPullRequests: github.options,
        }),
      );
      // Distinguishes link validation from a provider failure on an attempted second page.
      expect(String(error)).toContain(
        // States the exact approved refusal, including its component prefix.
        "<GitHub.Actions.Runs>: XMD couldn’t follow GitHub’s next-page link. Remove `paginate` and use `page` to read one page at a time.",
      );
      // Sends credentials only to the original endpoint.
      expect(github.requests).toHaveLength(1);
      // Follows the refusal's advice against the same response and unusable link.
      const output = yield* runOrdinaryDocument(
        // Replaces `paginate` with an explicit page.
        `${source.replace("paginate", "page={1}")}\n<Json value={pages} />`,
        { ...place, gitHubPullRequests: github.options },
      );
      // Binds the one page despite the link.
      expect(JSON.parse(String(output))).toEqual({ totalCount: 1, runs: [RUN] });
      // Repeats only the original address and never contacts the advertised one.
      expect(github.requests.map((request) => request.url)).toEqual([
        // Records the refused walk's only request.
        `${ENDPOINT}/repos/octo/project/actions/workflows/ci.yml/runs${query.replace("page=2", "page=1")}`,
        // Records the one-page read.
        `${ENDPOINT}/repos/octo/project/actions/workflows/ci.yml/runs${query.replace("page=2", "page=1")}`,
      ]);
    }
  });

  // Proves a later page failure fails the walk, even past the filtered-only cap.
  it("fails the unfiltered walk when a later page fails", function* () {
    // Offers the next page after result 1,000 on a repository-wide listing.
    const next = `${ENDPOINT}/repositories/42/actions/runs?page=1001&per_page=1`;
    // Answers the selected page, then fails its successor.
    const github = provider(({ url }) =>
      url === next
        ? { status: 503, body: "private provider text" }
        : {
            // Returns one valid page under the admitted name.
            ...ok({ total_count: 1100, workflow_runs: [PAYLOAD] }),
            // Advertises the next repository-wide page.
            link: `<${next}>; rel="next"`,
          },
    );
    // Captures the invocation failure through ordinary XMD execution.
    const error = yield* raised(
      runOrdinaryDocument('<GitHub.Actions.Runs page={1000} perPage={1} paginate as="pages" />', {
        ...(yield* checkoutOf(REPOSITORY)),
        gitHubPullRequests: github.options,
      }),
    );
    // Reports the later status instead of succeeding with the first page.
    expect(String(error)).toContain("GitHub returned HTTP 503");
    // Keeps provider text out of the document.
    expect(String(error)).not.toContain("private provider text");
    // Confirms the unfiltered link was followed.
    expect(github.requests.map(({ url }) => url)).toEqual([
      `${ENDPOINT}/repos/octo/project/actions/runs?page=1000&per_page=1`,
      next,
    ]);
  });

  // Proves each contract is strict and refuses before any contact.
  it("refuses invalid props and unadmitted repositories before credentials", function* () {
    // Admits only another repository, so valid props reach the authorization check.
    const github = provider(() => pageOf(PAYLOAD), ["https://github.com/octo/other"]);
    // Prepares a checkout that names a GitHub repository.
    const place = yield* checkoutOf(REPOSITORY);
    // Prepares a checkout that names another host.
    const elsewhere = yield* checkoutOf("https://example.com/octo/project");
    // Pairs each refused element with text only its own refusal contains.
    for (const [where, element, diagnostic] of [
      // Refuses the single read's prop on the listing.
      [place, "<GitHub.Actions.Runs id={1}", "additional properties"],
      // Refuses a listing filter on the single read.
      [place, '<GitHub.Actions.Runs.Get id={1} branch="main"', "additional properties"],
      // Refuses automatic pagination on the single read.
      [place, "<GitHub.Actions.Runs.Get id={1} paginate", "additional properties"],
      // Refuses a single read without an ID.
      [place, "<GitHub.Actions.Runs.Get", "required property"],
      // Refuses an ID written as text.
      [place, '<GitHub.Actions.Runs.Get id="1"', "must be integer"],
      // Refuses a workflow written as a path.
      [place, '<GitHub.Actions.Runs workflow="../ci.yml"', "/workflow"],
      // Refuses an abbreviated commit.
      [place, '<GitHub.Actions.Runs headSha="abc1234"', "/headSha"],
      // Refuses a page larger than GitHub serves.
      [place, "<GitHub.Actions.Runs perPage={101}", "/perPage"],
      // Refuses a filtered page beyond the accessible results with the exact rendered wording.
      [
        place,
        '<GitHub.Actions.Runs branch="main" page={51}',
        "<GitHub.Actions.Runs> is not admitted against this run's retained state: GitHub limits runs filtered by `branch`, `event`, or `headSha` to the first 1,000 results. Choose an earlier `page`. The run is left exactly as it was found; no Git ran and no result was recorded for it.",
      ],
      // Admits the same page unfiltered, so only authorization refuses it with the exact rendered wording.
      [
        place,
        "<GitHub.Actions.Runs page={51}",
        "<GitHub.Actions.Runs>: GitHub Actions reads are blocked for this repository. Allow them in XMD’s repository access settings.",
      ],
      // Refuses the single read by the same authorization with the exact rendered wording.
      [
        place,
        "<GitHub.Actions.Runs.Get id={1}",
        "<GitHub.Actions.Runs.Get>: GitHub Actions reads are blocked for this repository. Allow them in XMD’s repository access settings.",
      ],
      // Refuses an origin outside GitHub for the listing with the exact rendered wording.
      [
        elsewhere,
        "<GitHub.Actions.Runs",
        "<GitHub.Actions.Runs>: GitHub Actions runs require a GitHub repository. Use a GitHub URL in `Repository`.",
      ],
      // Refuses an origin outside GitHub for the single read with the exact rendered wording.
      [
        elsewhere,
        "<GitHub.Actions.Runs.Get id={1}",
        "<GitHub.Actions.Runs.Get>: GitHub Actions runs require a GitHub repository. Use a GitHub URL in `Repository`.",
      ],
    ] as const) {
      // Runs the one element and keeps its failure.
      const error = yield* raised(
        runOrdinaryDocument(`${element} as="v" />`, {
          ...where,
          gitHubPullRequests: github.options,
        }),
      );
      // Expects the refusal that case is about.
      expect(String(error)).toContain(diagnostic);
    }
    // Expects no credential to have been read.
    expect(github.credentials).toEqual([]);
    // Expects no request to have been sent.
    expect(github.requests).toEqual([]);
  });

  // Proves both self-closing reads refuse outside a Repository before credentials or requests.
  it("refuses both self-closing reads when no Repository is selected", function* () {
    // Records any accidental credential read or HTTP request.
    const github = provider(() => pageOf(PAYLOAD));
    // Supplies an ordinary working directory and managed root.
    const place = yield* checkoutOf(REPOSITORY);
    // Checks both self-closing reads outside any Repository block.
    for (const [source, element] of [
      // Exercises the listing read without an enclosing or ambient Repository.
      ["<GitHub.Actions.Runs />", "<GitHub.Actions.Runs>"],
      // Exercises the single-run read without an enclosing or ambient Repository.
      ["<GitHub.Actions.Runs.Get id={30433642} />", "<GitHub.Actions.Runs.Get>"],
    ] as const) {
      // Captures the refusal through the ordinary document execution path.
      const error = yield* raised(
        runOrdinaryDocument(source, {
          ...place,
          gitHubPullRequests: github.options,
          // Overrides ambient lookup so the component itself refuses the missing Repository.
          around: () =>
            Repository.around(
              {
                // deno-lint-ignore require-yield
                *ambient() {
                  // Reports no ambient checkout so `selectedRepository()` returns undefined.
                  return undefined;
                },
              },
              { at: "min" },
            ),
        }),
      );
      // Extracts the preserved admission error from the thrown failure.
      const refusal = causedBy(error, isAdmissionFailure);
      // Expects the admission error type to be preserved.
      expect(refusal).toBeInstanceOf(GitOperationAdmissionError);
      // Expects each component to refuse under its own element name.
      expect(refusal?.operation).toBe(element);
      // Expects the complete rendered diagnostic with literal backticks and a single period.
      expect(refusal?.message).toBe(
        `${element} is not admitted against this run's retained state: Place this component inside a \`Repository\` block. The run is left exactly as it was found; no Git ran and no result was recorded for it.`,
      );
    }
    // Expects no credential to have been read.
    expect(github.credentials).toEqual([]);
    // Expects no request to have been sent.
    expect(github.requests).toEqual([]);
  });

  // Proves both reads report the exact no-provider diagnostic when the host installs no Actions provider.
  it("refuses both reads with the approved diagnostic when no Actions provider is installed", function* () {
    // Exercises both operations through the real component registrations without a host provider.
    for (const [source, element] of [
      // Exercises the listing read with no Actions provider installed.
      ["<GitHub.Actions.Runs />", "<GitHub.Actions.Runs>"],
      // Exercises the single-run read with no Actions provider installed.
      ["<GitHub.Actions.Runs.Get id={30433642} />", "<GitHub.Actions.Runs.Get>"],
    ] as const) {
      // Captures the refusal raised by the component's default API handler.
      const error = yield* raised(
        scoped(function* () {
          // Registers the real Git composition vocabulary without installing any provider.
          yield* useCompositionComponents();
          // Supplies a contextual repository selection so execution reaches the Actions API seam.
          yield* RepositoryContext.around({ current: () => CONTEXTUAL_SELECTION }, { at: "min" });
          // Runs the authored document directly against the unprovided default handler.
          return yield* collect(
            yield* execute({
              ...inlineSource(source),
              stream: yield* useJournalStream("<eval>"),
            }),
          );
        }),
      );
      // Expects the default handler's exact Error instance with the approved copy and typographic apostrophe.
      expect(error).toBeInstanceOf(Error);
      // Expects the component prefix, colon, space, typographic apostrophe, and both periods.
      expect(error instanceof Error ? error.message : String(error)).toBe(
        `${element}: This XMD environment can’t read GitHub Actions runs. Install the Git plugin with GitHub Actions support.`,
      );
    }
  });

  // Proves failures are distinct, private and never partial.
  it("fails on a missing credential, a provider error and answers to another question", function* () {
    // Prepares one checkout for every case.
    const place = yield* checkoutOf(REPOSITORY);
    // Names the single read used below.
    const get = "<GitHub.Actions.Runs.Get id={30433642}";
    // Runs one element against one double and keeps its failure as text.
    const failure = function* (element: string, github: ReturnType<typeof provider>) {
      // Captures what the document raised.
      const error = yield* raised(
        runOrdinaryDocument(`${element} as="v" />`, {
          ...place,
          gitHubPullRequests: github.options,
        }),
      );
      // Hands back the rendered error.
      return String(error);
    };

    // Builds a host that is authorized but has no credential.
    const anonymous = provider(
      () => ok(PAYLOAD),
      [REPOSITORY],
      () => undefined,
    );
    // Runs both reads through a document, since each names itself in the message.
    for (const [element, name] of [
      // Exercises the listing read.
      ["<GitHub.Actions.Runs", "<GitHub.Actions.Runs>"],
      // Exercises the single-run read.
      [get, "<GitHub.Actions.Runs.Get>"],
    ] as const) {
      // Expects the exact approved message.
      expect(yield* failure(element, anonymous)).toBe(
        `Error: ${name}: XMD has no GitHub credential. Configure one with read access to Actions runs.`,
      );
    }
    // Expects nothing to have been sent without one.
    expect(anonymous.requests).toEqual([]);

    // Builds a host whose credential lookup fails with private text.
    const locked = provider(
      () => ok(PAYLOAD),
      [REPOSITORY],
      () => {
        // Stands in for a credential source that raises instead of answering.
        throw new Error("private-credential-detail");
      },
    );
    // Expects the exact approved message, which leaves no room for the source's own text.
    expect(yield* failure(get, locked)).toBe(
      "Error: <GitHub.Actions.Runs.Get>: XMD couldn’t load a GitHub credential.",
    );
    // Expects the lookup to have failed before any request was sent.
    expect(locked.requests).toEqual([]);

    // Builds a transport that fails with private text.
    const unreachable = provider(() => {
      // Stands in for a connection failure.
      throw new Error("private-transport-detail");
    });
    // Expects the exact approved message, which leaves no room for the transport's own text.
    expect(yield* failure(get, unreachable)).toBe(
      // Expects the component prefix, colon, space, typographic apostrophe, and both periods.
      "Error: <GitHub.Actions.Runs.Get>: XMD couldn’t complete the request to GitHub. Run the document again to retry.",
    );
    // Expects one attempt, with no automatic retry.
    expect(unreachable.requests).toHaveLength(1);

    // Builds a provider that refuses with private text.
    const missing = yield* failure(
      get,
      provider(() => ({ status: 404, body: "private-provider-detail" })),
    );
    // Expects the status to be reported.
    expect(missing).toContain("HTTP 404");
    // Expects the provider's body to be withheld.
    expect(missing).not.toContain("private-provider-detail");

    // Pairs each element with an answer that must not satisfy it.
    for (const [element, answer] of [
      // Rejects a body that is not a run.
      [get, ok({})],
      // Rejects another run.
      [get, ok({ ...PAYLOAD, id: 1 })],
      // Rejects another repository's run.
      [get, ok({ ...PAYLOAD, repository: { full_name: "octo/other" } })],
      // Rejects an attempt written as text.
      [get, ok({ ...PAYLOAD, run_attempt: "2" })],
      // Rejects an attempt below the first.
      [get, ok({ ...PAYLOAD, run_attempt: 0 })],
      // Rejects a name that is not text.
      [get, ok({ ...PAYLOAD, name: 7 })],
      // Rejects a missing status, which GitHub requires even when it is null.
      [get, ok({ ...PAYLOAD, status: undefined })],
      // Rejects a page without a run list.
      ["<GitHub.Actions.Runs", ok({ total_count: 0 })],
      // Rejects a page larger than was asked for.
      ["<GitHub.Actions.Runs perPage={1}", pageOf(PAYLOAD, PAYLOAD)],
      // Rejects a page with one bad run instead of dropping it.
      ["<GitHub.Actions.Runs", pageOf(PAYLOAD, { ...PAYLOAD, status: 7 })],
      // Rejects a run from another workflow.
      ["<GitHub.Actions.Runs workflow={1}", pageOf(PAYLOAD)],
      // Rejects a run from another branch.
      ['<GitHub.Actions.Runs branch="other"', pageOf(PAYLOAD)],
      // Rejects a run from another event.
      ['<GitHub.Actions.Runs event="schedule"', pageOf(PAYLOAD)],
      // Rejects a run for another commit.
      [`<GitHub.Actions.Runs headSha="${"b".repeat(40)}"`, pageOf(PAYLOAD)],
    ] as const) {
      // Names the component that reports the failure.
      const name = element === get ? "<GitHub.Actions.Runs.Get>" : "<GitHub.Actions.Runs>";
      // Expects the whole read to fail with the exact approved message, which withholds the body.
      expect(
        yield* failure(
          element,
          provider(() => answer),
        ),
      ).toBe(`Error: ${name}: GitHub returned unexpected data for this Actions request.`);
    }
  });

  // Proves live reads stay live, which is what lets a document poll.
  it("reads afresh for each element of an ordinary run", function* () {
    // Counts attempts, so each answer is distinguishable.
    let attempt = 0;
    // Answers each request with a later attempt.
    const github = provider(() => ok({ ...PAYLOAD, run_attempt: ++attempt }));
    // Reads one run twice in one document.
    const output = yield* runOrdinaryDocument(
      [
        '<GitHub.Actions.Runs.Get id={30433642} as="first" />',
        '<GitHub.Actions.Runs.Get id={30433642} as="second" />',
        "<Json value={[first.runAttempt, second.runAttempt]} />",
      ].join("\n"),
      { ...(yield* checkoutOf(REPOSITORY)), gitHubPullRequests: github.options },
    );
    // Expects the second element to observe the later attempt.
    expect(JSON.parse(String(output))).toEqual([1, 2]);
  });

  // Proves a workflow run records both reads and validates what it restores.
  it("retains both reads under a workflow run and validates them on replay", function* () {
    // Creates the repository the run clones.
    const remote = yield* useBareRemote(REMOTE);
    // Creates this run's storage.
    const root = yield* useStorageRoot();
    // Answers the listing and the single read by address.
    const github = provider(({ url }) =>
      new URL(url).pathname.endsWith("/runs") ? pageOf(PAYLOAD) : ok(PAYLOAD),
    );
    // Selects the repository explicitly, as a workflow must.
    const source = [
      `<Repository name="runs" url="${REPOSITORY}">`,
      '<GitHub.Actions.Runs event="push" as="page" />',
      '<GitHub.Actions.Runs.Get id={30433642} as="run" />',
      "",
      "<Json value={{ page, run }} />",
      "</Repository>",
    ].join("\n");
    // Opens the storage for the rest of the case.
    yield* withStorage(root, function* () {
      // Creates the run whose history is examined.
      const database = yield* createRun();
      // Substitutes the local clone and the GitHub double.
      const options = {
        composition: hosted(rewritingHost(REPOSITORY, remote.locator)),
        gitHubPullRequests: github.options,
      };
      // Performs both reads live.
      const first = yield* runWorkflowDocument(database, source, options);
      // Expects the contract's records.
      expect(JSON.parse(String(first))).toEqual({ page: { totalCount: 1, runs: [RUN] }, run: RUN });
      // Selects the retained reads from the run's history.
      const inputs = (yield* database.journal.readAll()).flatMap((event) =>
        event.type === "yield" && event.description.type === "github_actions_runs"
          ? [event.description["input"]]
          : [],
      );
      // Expects one record for each read, naming its question and this run.
      expect(inputs).toEqual(
        [{ event: "push", page: 1, perPage: 20 }, { id: 30433642 }].map((request) => ({
          repository: REPOSITORY,
          request,
          runId: database.record.runId,
          expansionId: expect.any(String),
        })),
      );
      // Expects the credential to be absent from history.
      expect(JSON.stringify(yield* database.journal.readAll())).not.toContain("private-test-token");

      // Locates the run's database.
      const path = runPath(root, "release-1.4");
      // Reopens the completed run.
      dropRootClose(path);
      // Expects replay to restore the same output.
      expect(yield* runWorkflowDocument(database, source, options)).toEqual(first);
      // Expects replay to have sent nothing.
      expect(github.requests).toHaveLength(2);
      // Expects replay to have read no credential.
      expect(github.credentials).toHaveLength(2);

      // Reopens the run again.
      dropRootClose(path);
      // Changes the retained single read to name another run.
      tamper(path, (sqlite) => {
        // Edits only the record that holds one run.
        const updated = sqlite
          .prepare(
            `UPDATE journal_events SET record = json_set(record, '$.result.value.id', 1)
           WHERE json_extract(record, '$.description.type') = 'github_actions_runs'
           AND json_extract(record, '$.result.value.id') = 30433642`,
          )
          .run();
        // Expects exactly that record to have changed.
        expect(Number(updated.changes)).toBe(1);
      });
      // Continues over the altered record.
      const refused = yield* raised(runWorkflowDocument(database, source, options));
      // Expects the altered record to be refused.
      expect(causedBy(refused, isStaleInput)?.message).toBe(
        "<GitHub.Actions.Runs.Get>: XMD couldn’t reuse the saved GitHub Actions result. Run the document again to fetch a fresh result.",
      );
      // Expects no live read to have replaced it.
      expect(github.requests).toHaveLength(2);
      // Expects no credential to have been read for the refusal.
      expect(github.credentials).toHaveLength(2);

      // Starts a new execution of the same document beside the refused run.
      const fresh = yield* createRun({ runId: "release-1.5" });
      // Expects the new execution to succeed without the invalid record.
      expect(yield* runWorkflowDocument(fresh, source, options)).toEqual(first);
      // Expects both reads to have reached GitHub again.
      expect(github.requests).toHaveLength(4);
      // Expects each fresh read to have used its own credential read.
      expect(github.credentials).toHaveLength(4);
    });
  });

  // Proves a walk is retained as one validated result per authored occurrence.
  it("retains the ordered walk and replays it without GitHub", function* () {
    // Creates the repository the run clones.
    const remote = yield* useBareRemote(REMOTE);
    // Creates this run's storage.
    const root = yield* useStorageRoot();
    // Names the second page in the admitted numeric route.
    const next = `${ENDPOINT}/repositories/42/actions/runs?page=2&per_page=1&event=push`;
    // Answers two pages through one authorized session.
    const github = provider(({ url }) =>
      url === next
        ? pageOf({ ...PAYLOAD, id: PAYLOAD.id + 1 })
        : { ...pageOf(PAYLOAD), link: `<${next}>; rel="next"` },
    );
    // Selects the repository and queries all available pages from page one.
    const source = [
      // Selects a managed repository.
      `<Repository name="runs" url="${REPOSITORY}">`,
      // Persists one walk, including its pagination mode.
      '<GitHub.Actions.Runs event="push" perPage={1} paginate as="pages" />',
      // Makes the bound pages visible.
      "<Json value={pages} />",
      // Ends the repository scope.
      "</Repository>",
    ].join("\n");
    // Opens the run storage for the live read and its continuation.
    yield* withStorage(root, function* () {
      // Creates one workflow run.
      const database = yield* createRun();
      // Installs the real composition over the controlled transport.
      const options = {
        composition: hosted(rewritingHost(REPOSITORY, remote.locator)),
        gitHubPullRequests: github.options,
      };
      // Performs the live walk.
      const first = yield* runWorkflowDocument(database, source, options);
      // Verifies that both pages were bound in order.
      expect(JSON.parse(String(first))).toEqual([
        { totalCount: 1, runs: [RUN] },
        { totalCount: 1, runs: [{ ...RUN, id: RUN.id + 1 }] },
      ]);
      // Locates the record for this occurrence in the run's history.
      const inputs = (yield* database.journal.readAll()).flatMap((event) =>
        event.type === "yield" && event.description.type === "github_actions_runs"
          ? [event.description["input"]]
          : [],
      );
      // Expects one durable effect carrying the mode and original request.
      expect(inputs).toEqual([
        {
          repository: REPOSITORY,
          request: { event: "push", page: 1, perPage: 1, paginate: true },
          runId: database.record.runId,
          expansionId: expect.any(String),
        },
      ]);
      // Reopens the completed run for partial replay.
      const path = runPath(root, "release-1.4");
      // Forces the document to restore the captured operation.
      dropRootClose(path);
      // Checks the restored output without opening another GitHub session.
      expect(yield* runWorkflowDocument(database, source, options)).toEqual(first);
      // Expects both requests from the live walk only.
      expect(github.requests).toHaveLength(2);
      // Expects one credential read for those requests.
      expect(github.credentials).toHaveLength(1);
      // Reopens the run and makes its second page disagree with the query.
      dropRootClose(path);
      // Corrupts one later page without changing the first.
      tamper(path, (sqlite) => {
        // Updates only the paginated action record.
        const updated = sqlite
          .prepare(
            `UPDATE journal_events SET record = json_set(record, '$.result.value[1].runs[0].event', 'release')
           WHERE json_extract(record, '$.description.type') = 'github_actions_runs'
           AND json_type(record, '$.result.value') = 'array'`,
          )
          .run();
        // Confirms the stored result was changed.
        expect(Number(updated.changes)).toBe(1);
      });
      // Refuses malformed retained pages instead of starting another walk.
      const refused = yield* raised(runWorkflowDocument(database, source, options));
      // Checks that replay, rather than GitHub, refused the page.
      expect(causedBy(refused, isStaleInput)?.message).toBe(
        "<GitHub.Actions.Runs>: XMD couldn’t reuse the saved GitHub Actions result. Run the document again to fetch a fresh result.",
      );
      // Verifies no live request repaired the record.
      expect(github.requests).toHaveLength(2);
      // Expects no credential to have been read for the refusal.
      expect(github.credentials).toHaveLength(1);
    });
  });

  // Proves unbound JSON-rendered reads are retained as structured records and replay without GitHub.
  it("retains and replays unbound JSON reads for one page, pagination, and Get", function* () {
    // Creates the repository the run clones.
    const remote = yield* useBareRemote(REMOTE);
    // Creates this run's storage.
    const root = yield* useStorageRoot();
    // Names the second page for the paginated walk.
    const next = `${ENDPOINT}/repositories/42/actions/runs?page=2&per_page=1&event=push`;
    // Answers single-page, paginated, and Get reads from one controlled double.
    const github = provider(({ url }) => {
      // Answers the second paginated page.
      if (url === next) {
        // Completes the walk with a distinct run ID.
        return pageOf({ ...PAYLOAD, id: PAYLOAD.id + 1 });
      }
      // Answers the first paginated page with a next link.
      if (url.includes("per_page=1")) {
        // Points to page 2 by numeric repository ID.
        return { ...pageOf(PAYLOAD), link: `<${next}>; rel="next"` };
      }
      // Answers the default listing and the single run lookup.
      return new URL(url).pathname.endsWith("/runs") ? pageOf(PAYLOAD) : ok(PAYLOAD);
    });
    // Runs all three unbound reads in one retained repository scope.
    const source = [
      // Selects the managed repository.
      `<Repository name="runs" url="${REPOSITORY}">`,
      // Renders one page as JSON without `as`.
      '<GitHub.Actions.Runs event="push" />',
      // Separates the three rendered JSON values cleanly.
      "\n---\n",
      // Renders a paginated walk as JSON without `as`.
      '<GitHub.Actions.Runs event="push" perPage={1} paginate />',
      // Separates the paginated walk from the single run.
      "\n---\n",
      // Renders one run as JSON without `as`.
      "<GitHub.Actions.Runs.Get id={30433642} />",
      // Closes the repository scope.
      "</Repository>",
    ].join("\n");
    // Opens storage for the live run and its replay.
    yield* withStorage(root, function* () {
      // Creates the workflow run under test.
      const database = yield* createRun();
      // Wires the real composition against the local bare remote and GitHub double.
      const options = {
        composition: hosted(rewritingHost(REPOSITORY, remote.locator)),
        gitHubPullRequests: github.options,
      };
      // Performs all three unbound reads live.
      const first = String(yield* runWorkflowDocument(database, source, options));
      // Splits the three rendered JSON blocks for exact comparison.
      const blocks = first.split("\n---\n").map((block) => block.trim());
      // Expects one page, an array of two pages, and one run formatted as JSON.
      expect(blocks).toEqual([
        JSON.stringify({ totalCount: 1, runs: [RUN] }, null, 2),
        JSON.stringify(
          [
            { totalCount: 1, runs: [RUN] },
            { totalCount: 1, runs: [{ ...RUN, id: RUN.id + 1 }] },
          ],
          null,
          2,
        ),
        JSON.stringify(RUN, null, 2),
      ]);
      // Expects four total live requests: one page, two walked pages, and Get.
      expect(github.requests).toHaveLength(4);
      // Expects three credential reads: one per component invocation.
      expect(github.credentials).toHaveLength(3);
      // Reopens the completed run for partial replay.
      dropRootClose(runPath(root, "release-1.4"));
      // Expects replay to restore the identical rendered JSON without contacting GitHub.
      expect(String(yield* runWorkflowDocument(database, source, options))).toBe(first);
      // Confirms replay sent no new requests.
      expect(github.requests).toHaveLength(4);
      // Confirms replay read no new credentials.
      expect(github.credentials).toHaveLength(3);
    });
  });

  // Proves a workflow's refused read leaves nothing to replay.
  it("leaves no record when the workflow run does not admit the repository", function* () {
    // Creates the repository the run clones.
    const remote = yield* useBareRemote(REMOTE);
    // Admits only another repository.
    const github = provider(() => pageOf(PAYLOAD), ["https://github.com/octo/other"]);
    // Opens fresh storage for the case.
    yield* withStorage(yield* useStorageRoot(), function* () {
      // Creates the run whose history is examined.
      const database = yield* createRun();
      // Runs a listing the host must refuse.
      const refused = yield* raised(
        runWorkflowDocument(
          database,
          `<Repository name="runs" url="${REPOSITORY}">\n<GitHub.Actions.Runs as="page" />\n</Repository>`,
          {
            composition: hosted(rewritingHost(REPOSITORY, remote.locator)),
            gitHubPullRequests: github.options,
          },
        ),
      );
      // Expects the exact authorization refusal with the component prefix.
      expect(String(refused)).toContain(
        "<GitHub.Actions.Runs>: GitHub Actions reads are blocked for this repository. Allow them in XMD’s repository access settings.",
      );
      // Expects no retained read in the run's history.
      expect(JSON.stringify(yield* database.journal.readAll())).not.toContain(
        "github_actions_runs",
      );
      // Expects no credential to have been read.
      expect(github.credentials).toEqual([]);
    });
  });
});
