/**
 * The two workflow-run reads, driven through ordinary and retained documents.
 *
 * GitHub is a controlled double at the adapter's own `GitHubAccess` boundary.
 * Everything above it is what a command installs.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { collect, execute, inlineSource } from "@executablemd/core";
import { StaleInputError } from "@executablemd/durable-streams";
import { journalBeforeEach, useJournalStream } from "@executablemd/test-support/failure-journal";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { GitOperationAdmissionError, useCompositionComponents } from "@executablemd/git";
import { Repository, RepositoryContext, type RepositorySelection } from "@executablemd/git/api";
import { scoped, type Operation } from "effection";
import {
  gitHubSource,
  type GitHubHttpRequest,
  type GitHubHttpResponse,
} from "../../../git/src/deno/composition/github.ts";
import {
  causedBy,
  raised,
  rewritingHost,
  runOrdinaryDocument,
  useNamedOriginCheckout,
} from "../../../git/tests/support/run-composition.ts";
import { useBareRemote } from "../../../git/tests/support/git-remotes.ts";
import { hosted, runWorkflowDocument } from "./support/composition.ts";
import { dropRootClose, REMOTE } from "./support/replay.ts";
import { createRun, runPath, tamper, useStorageRoot, withStorage } from "../support/storage.ts";

const REPOSITORY = "https://github.com/octo/project";
const ENDPOINT = "https://api.github.com";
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

function ok(body: unknown): GitHubHttpResponse {
  return { status: 200, body: JSON.stringify(body) };
}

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

function isAdmissionFailure(value: unknown): value is GitOperationAdmissionError {
  return value instanceof GitOperationAdmissionError;
}

function isStaleInput(value: unknown): value is StaleInputError {
  return value instanceof StaleInputError;
}

function pageOf(...runs: unknown[]): GitHubHttpResponse {
  return ok({ total_count: runs.length, workflow_runs: runs });
}

function provider(
  answer: (request: GitHubHttpRequest) => GitHubHttpResponse,
  allowed = [REPOSITORY],
  token: () => string | undefined = () => "private-test-token",
) {
  const requests: GitHubHttpRequest[] = [];
  const credentials: string[] = [];
  const access = gitHubSource({
    endpoint: ENDPOINT,
    // deno-lint-ignore require-yield
    *token() {
      credentials.push("token");
      return token();
    },
    // deno-lint-ignore require-yield
    *send(request) {
      requests.push(request);
      return answer(request);
    },
  });
  return { requests, credentials, options: { access, configuration: { allowed } } };
}

function* checkoutOf(origin: string): Operation<{ cwd: string; root: string }> {
  const remote = yield* useBareRemote(REMOTE);
  const checkout = yield* useNamedOriginCheckout(remote, origin);
  return { cwd: checkout.root, root: yield* useTempDirectory("github-actions-runs") };
}

describe("GitHub Actions workflow runs", () => {
  beforeEach(journalBeforeEach("packages/workflow/tests/git/github-actions-runs.test.ts"));

  it("lists the repository's runs and reads one by the listed ID", function* () {
    const github = provider(({ url }) =>
      new URL(url).pathname.endsWith("/runs") ? pageOf(PAYLOAD) : ok(PAYLOAD),
    );
    const output = yield* runOrdinaryDocument(
      [
        '<GitHub.Actions.Runs as="page" />',
        '<GitHub.Actions.Runs.Get id={page.runs[0].id} as="run" />',
        "<Json value={{ page, run }} />",
      ].join("\n"),
      { ...(yield* checkoutOf(REPOSITORY)), gitHubPullRequests: github.options },
    );
    expect(JSON.parse(String(output))).toEqual({ page: { totalCount: 1, runs: [RUN] }, run: RUN });
    expect(github.requests.map(({ url }) => url)).toEqual([
      `${ENDPOINT}/repos/octo/project/actions/runs?page=1&per_page=20`,
      `${ENDPOINT}/repos/octo/project/actions/runs/30433642`,
    ]);
    for (const request of github.requests) {
      expect(request.redirect).toBe("error");
      expect(request.headers.Authorization).toBe("Bearer private-test-token");
    }
  });

  it("binds null for an absent name or attempt and a null status", function* () {
    // Omits both optional members and reports no status, as GitHub's schema permits.
    const sparse = { ...PAYLOAD, name: undefined, run_attempt: undefined, status: null };
    const github = provider(({ url }) =>
      new URL(url).pathname.endsWith("/runs") ? pageOf(sparse) : ok(sparse),
    );
    const output = yield* runOrdinaryDocument(
      [
        '<GitHub.Actions.Runs as="page" />',
        '<GitHub.Actions.Runs.Get id={30433642} as="run" />',
        "<Json value={{ page, run }} />",
      ].join("\n"),
      { ...(yield* checkoutOf(REPOSITORY)), gitHubPullRequests: github.options },
    );
    const run = { ...RUN, name: null, runAttempt: null, status: null };
    expect(JSON.parse(String(output))).toEqual({ page: { totalCount: 1, runs: [run] }, run });
  });

  it("sends workflow, branch, event, head and page filters", function* () {
    // Uses a branch whose slash and ampersand need encoding.
    const branch = "feature/a&b";
    const github = provider(() => pageOf({ ...PAYLOAD, head_branch: branch }));
    yield* runOrdinaryDocument(
      [
        `<GitHub.Actions.Runs workflow="ci file.yml" branch={${JSON.stringify(branch)}} event="push" headSha="${HEAD}" page={2} perPage={5} as="named" />`,
        '<GitHub.Actions.Runs workflow={159038} as="numbered" />',
      ].join("\n"),
      { ...(yield* checkoutOf(REPOSITORY)), gitHubPullRequests: github.options },
    );
    const urls = github.requests.map(({ url }) => new URL(url));
    expect(urls.map(({ pathname }) => pathname)).toEqual([
      "/repos/octo/project/actions/workflows/ci%20file.yml/runs",
      "/repos/octo/project/actions/workflows/159038/runs",
    ]);
    expect(Object.fromEntries(urls[0]?.searchParams ?? [])).toEqual({
      page: "2",
      per_page: "5",
      branch,
      event: "push",
      head_sha: HEAD,
    });
  });

  it("walks workflow pages under the authorized repository", function* () {
    // Uses the name-based route for the first request and the numeric route for the next.
    const first = `${ENDPOINT}/repos/octo/project/actions/workflows/ci.yml/runs?page=2&per_page=1&branch=main`;
    // Preserves the filters in GitHub's alternate query order.
    const second = `${ENDPOINT}/repositories/42/actions/workflows/ci.yml/runs?branch=main&per_page=1&page=3`;
    const github = provider(({ url }) =>
      url === first
        ? {
            ...ok({ total_count: 3, workflow_runs: [PAYLOAD] }),
            link: `<${second}>; rel="next", <${first}>; rel="prev"`,
          }
        : ok({ total_count: 3, workflow_runs: [{ ...PAYLOAD, id: PAYLOAD.id + 1 }] }),
    );
    const output = yield* runOrdinaryDocument(
      [
        '<GitHub.Actions.Runs workflow="ci.yml" branch="main" page={2} perPage={1} as="manual" />',
        '<GitHub.Actions.Runs workflow="ci.yml" branch="main" page={2} perPage={1} paginate={false} as="off" />',
        '<GitHub.Actions.Runs workflow="ci.yml" branch="main" page={2} perPage={1} paginate as="pages" />',
        "<Json value={{ manual, off, pages }} />",
      ].join("\n"),
      { ...(yield* checkoutOf(REPOSITORY)), gitHubPullRequests: github.options },
    );
    const page = { totalCount: 3, runs: [RUN] };
    expect(JSON.parse(String(output))).toEqual({
      manual: page,
      off: page,
      pages: [page, { totalCount: 3, runs: [{ ...RUN, id: RUN.id + 1 }] }],
    });
    expect(github.requests.map(({ url }) => url)).toEqual([first, first, first, second]);
    expect(github.credentials).toHaveLength(3);
    expect(github.requests.at(-1)).toMatchObject({
      redirect: "error",
      headers: { Authorization: "Bearer private-test-token" },
    });
  });

  it("renders JSON without as for Get, one page, and paginated walks", function* () {
    const place = yield* checkoutOf(REPOSITORY);
    const first = `${ENDPOINT}/repos/octo/project/actions/workflows/ci.yml/runs?page=2&per_page=1&branch=main`;
    const second = `${ENDPOINT}/repositories/42/actions/workflows/ci.yml/runs?page=3&per_page=1&branch=main`;
    const nextRun = { ...RUN, id: RUN.id + 1 };
    const github = provider(({ url }) => {
      if (url === first) {
        return {
          ...ok({ total_count: 3, workflow_runs: [PAYLOAD] }),
          link: `<${second}>; rel="next"`,
        };
      }
      if (url === second) {
        return ok({ total_count: 3, workflow_runs: [{ ...PAYLOAD, id: PAYLOAD.id + 1 }] });
      }
      return new URL(url).pathname.endsWith("/runs") ? pageOf(PAYLOAD) : ok(PAYLOAD);
    });
    const renderedRun = String(
      yield* runOrdinaryDocument("<GitHub.Actions.Runs.Get id={30433642} />", {
        ...place,
        gitHubPullRequests: github.options,
      }),
    );
    expect(renderedRun.trim()).toBe(JSON.stringify(RUN, null, 2));
    const renderedPage = String(
      yield* runOrdinaryDocument("<GitHub.Actions.Runs />", {
        ...place,
        gitHubPullRequests: github.options,
      }),
    );
    expect(renderedPage.trim()).toBe(JSON.stringify({ totalCount: 1, runs: [RUN] }, null, 2));
    const renderedPages = String(
      yield* runOrdinaryDocument(
        '<GitHub.Actions.Runs workflow="ci.yml" branch="main" page={2} perPage={1} paginate />',
        { ...place, gitHubPullRequests: github.options },
      ),
    );
    const expectedPages = [
      { totalCount: 3, runs: [RUN] },
      { totalCount: 3, runs: [nextRun] },
    ];
    expect(renderedPages.trim()).toBe(JSON.stringify(expectedPages, null, 2));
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
    expect(JSON.parse(boundOutput)).toEqual({
      page: JSON.parse(renderedPage),
      pages: JSON.parse(renderedPages),
      run: JSON.parse(renderedRun),
    });
    const requestCount = github.requests.length;
    for (const paired of [
      "<GitHub.Actions.Runs>body</GitHub.Actions.Runs>",
      "<GitHub.Actions.Runs.Get id={30433642}>body</GitHub.Actions.Runs.Get>",
    ]) {
      const error = yield* raised(
        runOrdinaryDocument(paired, { ...place, gitHubPullRequests: github.options }),
      );
      const message = String(error);
      expect(message).toContain("Use a single tag ending in `/>`.");
      expect(message).not.toContain("Use a single tag ending in `/>`..");
    }
    expect(github.requests).toHaveLength(requestCount);
  });

  it("stops a filtered walk before the first inaccessible page", function* () {
    // Offers page 11 even though its first result would be beyond the filtered limit.
    const link = `<${ENDPOINT}/repositories/42/actions/runs?page=11&per_page=100&event=push>; rel="next"`;
    const github = provider(() => ({
      ...ok({ total_count: 1500, workflow_runs: [PAYLOAD] }),
      link,
    }));
    const output = yield* runOrdinaryDocument(
      '<GitHub.Actions.Runs event="push" page={10} perPage={100} paginate as="pages" />\n<Json value={pages} />',
      { ...(yield* checkoutOf(REPOSITORY)), gitHubPullRequests: github.options },
    );
    expect(JSON.parse(String(output))).toEqual([{ totalCount: 1500, runs: [RUN] }]);
    expect(github.requests.map(({ url }) => url)).toEqual([
      `${ENDPOINT}/repos/octo/project/actions/runs?page=10&per_page=100&event=push`,
    ]);
  });

  it("rejects next links that change the endpoint, repository, workflow, filters or page", function* () {
    const place = yield* checkoutOf(REPOSITORY);
    const source = '<GitHub.Actions.Runs workflow="ci.yml" branch="main" paginate as="pages" />';
    const route = "/repositories/42/actions/workflows/ci.yml/runs";
    const query = "?page=2&per_page=20&branch=main";
    for (const url of [
      `https://elsewhere.example${route}${query}`,
      `${ENDPOINT}${route.replace("/42/", "/43/")}${query}`,
      `${ENDPOINT}/repos/octo/other/actions/workflows/ci.yml/runs${query}`,
      `${ENDPOINT}${route.replace("ci.yml", "deploy.yml")}${query}`,
      `${ENDPOINT}${route}${query.replace("&branch=main", "")}`,
      `${ENDPOINT}${route}${query.replace("per_page=20", "per_page=1")}`,
      `${ENDPOINT}${route}${query.replace("page=2", "page=1")}`,
      `${ENDPOINT}${route}${query.replace("page=2", "page=3")}`,
    ]) {
      const github = provider(() => ({ ...pageOf(PAYLOAD), link: `<${url}>; rel="next"` }));
      const error = yield* raised(
        runOrdinaryDocument(source, {
          ...place,
          gitHubPullRequests: github.options,
        }),
      );
      // Distinguishes link validation from a provider failure on an attempted second page.
      expect(String(error)).toContain(
        "<GitHub.Actions.Runs>: XMD couldn’t follow GitHub’s next-page link. Remove `paginate` and use `page` to read one page at a time.",
      );
      expect(github.requests).toHaveLength(1);
      // Follows the refusal's advice against the same response and unusable link.
      const output = yield* runOrdinaryDocument(
        `${source.replace("paginate", "page={1}")}\n<Json value={pages} />`,
        { ...place, gitHubPullRequests: github.options },
      );
      expect(JSON.parse(String(output))).toEqual({ totalCount: 1, runs: [RUN] });
      expect(github.requests.map((request) => request.url)).toEqual([
        `${ENDPOINT}/repos/octo/project/actions/workflows/ci.yml/runs${query.replace("page=2", "page=1")}`,
        `${ENDPOINT}/repos/octo/project/actions/workflows/ci.yml/runs${query.replace("page=2", "page=1")}`,
      ]);
    }
  });

  it("fails the unfiltered walk when a later page fails", function* () {
    // Offers the next page after result 1,000 on a repository-wide listing.
    const next = `${ENDPOINT}/repositories/42/actions/runs?page=1001&per_page=1`;
    const github = provider(({ url }) =>
      url === next
        ? { status: 503, body: "private provider text" }
        : {
            ...ok({ total_count: 1100, workflow_runs: [PAYLOAD] }),
            link: `<${next}>; rel="next"`,
          },
    );
    const error = yield* raised(
      runOrdinaryDocument('<GitHub.Actions.Runs page={1000} perPage={1} paginate as="pages" />', {
        ...(yield* checkoutOf(REPOSITORY)),
        gitHubPullRequests: github.options,
      }),
    );
    expect(String(error)).toContain("GitHub returned HTTP 503");
    expect(String(error)).not.toContain("private provider text");
    expect(github.requests.map(({ url }) => url)).toEqual([
      `${ENDPOINT}/repos/octo/project/actions/runs?page=1000&per_page=1`,
      next,
    ]);
  });

  it("refuses invalid props and unadmitted repositories before credentials", function* () {
    // Admits only another repository, so valid props reach the authorization check.
    const github = provider(() => pageOf(PAYLOAD), ["https://github.com/octo/other"]);
    const place = yield* checkoutOf(REPOSITORY);
    const elsewhere = yield* checkoutOf("https://example.com/octo/project");
    for (const [where, element, diagnostic] of [
      [place, "<GitHub.Actions.Runs id={1}", "additional properties"],
      [place, '<GitHub.Actions.Runs.Get id={1} branch="main"', "additional properties"],
      [place, "<GitHub.Actions.Runs.Get id={1} paginate", "additional properties"],
      [place, "<GitHub.Actions.Runs.Get", "required property"],
      [place, '<GitHub.Actions.Runs.Get id="1"', "must be integer"],
      [place, '<GitHub.Actions.Runs workflow="../ci.yml"', "/workflow"],
      [place, '<GitHub.Actions.Runs headSha="abc1234"', "/headSha"],
      [place, "<GitHub.Actions.Runs perPage={101}", "/perPage"],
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
      [
        place,
        "<GitHub.Actions.Runs.Get id={1}",
        "<GitHub.Actions.Runs.Get>: GitHub Actions reads are blocked for this repository. Allow them in XMD’s repository access settings.",
      ],
      [
        elsewhere,
        "<GitHub.Actions.Runs",
        "<GitHub.Actions.Runs>: GitHub Actions runs require a GitHub repository. Use a GitHub URL in `Repository`.",
      ],
      [
        elsewhere,
        "<GitHub.Actions.Runs.Get id={1}",
        "<GitHub.Actions.Runs.Get>: GitHub Actions runs require a GitHub repository. Use a GitHub URL in `Repository`.",
      ],
    ] as const) {
      const error = yield* raised(
        runOrdinaryDocument(`${element} as="v" />`, {
          ...where,
          gitHubPullRequests: github.options,
        }),
      );
      expect(String(error)).toContain(diagnostic);
    }
    expect(github.credentials).toEqual([]);
    expect(github.requests).toEqual([]);
  });

  it("refuses both self-closing reads when no Repository is selected", function* () {
    const github = provider(() => pageOf(PAYLOAD));
    const place = yield* checkoutOf(REPOSITORY);
    for (const [source, element] of [
      ["<GitHub.Actions.Runs />", "<GitHub.Actions.Runs>"],
      ["<GitHub.Actions.Runs.Get id={30433642} />", "<GitHub.Actions.Runs.Get>"],
    ] as const) {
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
                  return undefined;
                },
              },
              { at: "min" },
            ),
        }),
      );
      const refusal = causedBy(error, isAdmissionFailure);
      expect(refusal).toBeInstanceOf(GitOperationAdmissionError);
      expect(refusal?.operation).toBe(element);
      expect(refusal?.message).toBe(
        `${element} is not admitted against this run's retained state: Place this component inside a \`Repository\` block. The run is left exactly as it was found; no Git ran and no result was recorded for it.`,
      );
    }
    expect(github.credentials).toEqual([]);
    expect(github.requests).toEqual([]);
  });

  it("refuses both reads with the approved diagnostic when no Actions provider is installed", function* () {
    for (const [source, element] of [
      ["<GitHub.Actions.Runs />", "<GitHub.Actions.Runs>"],
      ["<GitHub.Actions.Runs.Get id={30433642} />", "<GitHub.Actions.Runs.Get>"],
    ] as const) {
      const error = yield* raised(
        scoped(function* () {
          yield* useCompositionComponents();
          // Supplies a contextual repository selection so execution reaches the Actions API seam.
          yield* RepositoryContext.around({ current: () => CONTEXTUAL_SELECTION }, { at: "min" });
          return yield* collect(
            yield* execute({
              ...inlineSource(source),
              stream: yield* useJournalStream("<eval>"),
            }),
          );
        }),
      );
      expect(error).toBeInstanceOf(Error);
      expect(error instanceof Error ? error.message : String(error)).toBe(
        `${element}: This XMD environment can’t read GitHub Actions runs. Install the Git plugin with GitHub Actions support.`,
      );
    }
  });

  it("fails on a missing credential, a provider error and answers to another question", function* () {
    const place = yield* checkoutOf(REPOSITORY);
    const get = "<GitHub.Actions.Runs.Get id={30433642}";
    const failure = function* (element: string, github: ReturnType<typeof provider>) {
      const error = yield* raised(
        runOrdinaryDocument(`${element} as="v" />`, {
          ...place,
          gitHubPullRequests: github.options,
        }),
      );
      return String(error);
    };

    const anonymous = provider(
      () => ok(PAYLOAD),
      [REPOSITORY],
      () => undefined,
    );
    for (const [element, name] of [
      ["<GitHub.Actions.Runs", "<GitHub.Actions.Runs>"],
      [get, "<GitHub.Actions.Runs.Get>"],
    ] as const) {
      expect(yield* failure(element, anonymous)).toBe(
        `Error: ${name}: XMD has no GitHub credential. Configure one with read access to Actions runs.`,
      );
    }
    expect(anonymous.requests).toEqual([]);

    const locked = provider(
      () => ok(PAYLOAD),
      [REPOSITORY],
      () => {
        throw new Error("private-credential-detail");
      },
    );
    expect(yield* failure(get, locked)).toBe(
      "Error: <GitHub.Actions.Runs.Get>: XMD couldn’t load a GitHub credential.",
    );
    expect(locked.requests).toEqual([]);

    const unreachable = provider(() => {
      throw new Error("private-transport-detail");
    });
    expect(yield* failure(get, unreachable)).toBe(
      "Error: <GitHub.Actions.Runs.Get>: XMD couldn’t complete the request to GitHub. Run the document again to retry.",
    );
    // Expects one attempt, with no automatic retry.
    expect(unreachable.requests).toHaveLength(1);

    const missing = yield* failure(
      get,
      provider(() => ({ status: 404, body: "private-provider-detail" })),
    );
    expect(missing).toContain("HTTP 404");
    expect(missing).not.toContain("private-provider-detail");

    for (const [element, answer] of [
      [get, ok({})],
      [get, ok({ ...PAYLOAD, id: 1 })],
      [get, ok({ ...PAYLOAD, repository: { full_name: "octo/other" } })],
      [get, ok({ ...PAYLOAD, run_attempt: "2" })],
      [get, ok({ ...PAYLOAD, run_attempt: 0 })],
      [get, ok({ ...PAYLOAD, name: 7 })],
      // Rejects a missing status, which GitHub requires even when it is null.
      [get, ok({ ...PAYLOAD, status: undefined })],
      ["<GitHub.Actions.Runs", ok({ total_count: 0 })],
      ["<GitHub.Actions.Runs perPage={1}", pageOf(PAYLOAD, PAYLOAD)],
      ["<GitHub.Actions.Runs", pageOf(PAYLOAD, { ...PAYLOAD, status: 7 })],
      ["<GitHub.Actions.Runs workflow={1}", pageOf(PAYLOAD)],
      ['<GitHub.Actions.Runs branch="other"', pageOf(PAYLOAD)],
      ['<GitHub.Actions.Runs event="schedule"', pageOf(PAYLOAD)],
      [`<GitHub.Actions.Runs headSha="${"b".repeat(40)}"`, pageOf(PAYLOAD)],
    ] as const) {
      const name = element === get ? "<GitHub.Actions.Runs.Get>" : "<GitHub.Actions.Runs>";
      expect(
        yield* failure(
          element,
          provider(() => answer),
        ),
      ).toBe(`Error: ${name}: GitHub returned unexpected data for this Actions request.`);
    }
  });

  it("reads afresh for each element of an ordinary run", function* () {
    let attempt = 0;
    const github = provider(() => ok({ ...PAYLOAD, run_attempt: ++attempt }));
    const output = yield* runOrdinaryDocument(
      [
        '<GitHub.Actions.Runs.Get id={30433642} as="first" />',
        '<GitHub.Actions.Runs.Get id={30433642} as="second" />',
        "<Json value={[first.runAttempt, second.runAttempt]} />",
      ].join("\n"),
      { ...(yield* checkoutOf(REPOSITORY)), gitHubPullRequests: github.options },
    );
    expect(JSON.parse(String(output))).toEqual([1, 2]);
  });

  it("retains both reads under a workflow run and validates them on replay", function* () {
    const remote = yield* useBareRemote(REMOTE);
    const root = yield* useStorageRoot();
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
    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const options = {
        composition: hosted(rewritingHost(REPOSITORY, remote.locator)),
        gitHubPullRequests: github.options,
      };
      const first = yield* runWorkflowDocument(database, source, options);
      expect(JSON.parse(String(first))).toEqual({ page: { totalCount: 1, runs: [RUN] }, run: RUN });
      const inputs = (yield* database.journal.readAll()).flatMap((event) =>
        event.type === "yield" && event.description.type === "github_actions_runs"
          ? [event.description["input"]]
          : [],
      );
      expect(inputs).toEqual(
        [{ event: "push", page: 1, perPage: 20 }, { id: 30433642 }].map((request) => ({
          repository: REPOSITORY,
          request,
          runId: database.record.runId,
          expansionId: expect.any(String),
        })),
      );
      expect(JSON.stringify(yield* database.journal.readAll())).not.toContain("private-test-token");

      const path = runPath(root, "release-1.4");
      // Reopens the completed run.
      dropRootClose(path);
      expect(yield* runWorkflowDocument(database, source, options)).toEqual(first);
      expect(github.requests).toHaveLength(2);
      expect(github.credentials).toHaveLength(2);

      dropRootClose(path);
      tamper(path, (sqlite) => {
        const updated = sqlite
          .prepare(
            `UPDATE journal_events SET record = json_set(record, '$.result.value.id', 1)
           WHERE json_extract(record, '$.description.type') = 'github_actions_runs'
           AND json_extract(record, '$.result.value.id') = 30433642`,
          )
          .run();
        expect(Number(updated.changes)).toBe(1);
      });
      const refused = yield* raised(runWorkflowDocument(database, source, options));
      expect(causedBy(refused, isStaleInput)?.message).toBe(
        "<GitHub.Actions.Runs.Get>: XMD couldn’t reuse the saved GitHub Actions result. Run the document again to fetch a fresh result.",
      );
      expect(github.requests).toHaveLength(2);
      expect(github.credentials).toHaveLength(2);

      const fresh = yield* createRun({ runId: "release-1.5" });
      expect(yield* runWorkflowDocument(fresh, source, options)).toEqual(first);
      expect(github.requests).toHaveLength(4);
      expect(github.credentials).toHaveLength(4);
    });
  });

  it("retains the ordered walk and replays it without GitHub", function* () {
    const remote = yield* useBareRemote(REMOTE);
    const root = yield* useStorageRoot();
    const next = `${ENDPOINT}/repositories/42/actions/runs?page=2&per_page=1&event=push`;
    const github = provider(({ url }) =>
      url === next
        ? pageOf({ ...PAYLOAD, id: PAYLOAD.id + 1 })
        : { ...pageOf(PAYLOAD), link: `<${next}>; rel="next"` },
    );
    const source = [
      `<Repository name="runs" url="${REPOSITORY}">`,
      '<GitHub.Actions.Runs event="push" perPage={1} paginate as="pages" />',
      "<Json value={pages} />",
      "</Repository>",
    ].join("\n");
    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const options = {
        composition: hosted(rewritingHost(REPOSITORY, remote.locator)),
        gitHubPullRequests: github.options,
      };
      const first = yield* runWorkflowDocument(database, source, options);
      expect(JSON.parse(String(first))).toEqual([
        { totalCount: 1, runs: [RUN] },
        { totalCount: 1, runs: [{ ...RUN, id: RUN.id + 1 }] },
      ]);
      const inputs = (yield* database.journal.readAll()).flatMap((event) =>
        event.type === "yield" && event.description.type === "github_actions_runs"
          ? [event.description["input"]]
          : [],
      );
      expect(inputs).toEqual([
        {
          repository: REPOSITORY,
          request: { event: "push", page: 1, perPage: 1, paginate: true },
          runId: database.record.runId,
          expansionId: expect.any(String),
        },
      ]);
      const path = runPath(root, "release-1.4");
      dropRootClose(path);
      expect(yield* runWorkflowDocument(database, source, options)).toEqual(first);
      expect(github.requests).toHaveLength(2);
      expect(github.credentials).toHaveLength(1);
      dropRootClose(path);
      tamper(path, (sqlite) => {
        const updated = sqlite
          .prepare(
            `UPDATE journal_events SET record = json_set(record, '$.result.value[1].runs[0].event', 'release')
           WHERE json_extract(record, '$.description.type') = 'github_actions_runs'
           AND json_type(record, '$.result.value') = 'array'`,
          )
          .run();
        expect(Number(updated.changes)).toBe(1);
      });
      const refused = yield* raised(runWorkflowDocument(database, source, options));
      expect(causedBy(refused, isStaleInput)?.message).toBe(
        "<GitHub.Actions.Runs>: XMD couldn’t reuse the saved GitHub Actions result. Run the document again to fetch a fresh result.",
      );
      expect(github.requests).toHaveLength(2);
      expect(github.credentials).toHaveLength(1);
    });
  });

  it("retains and replays unbound JSON reads for one page, pagination, and Get", function* () {
    const remote = yield* useBareRemote(REMOTE);
    const root = yield* useStorageRoot();
    const next = `${ENDPOINT}/repositories/42/actions/runs?page=2&per_page=1&event=push`;
    const github = provider(({ url }) => {
      if (url === next) {
        return pageOf({ ...PAYLOAD, id: PAYLOAD.id + 1 });
      }
      if (url.includes("per_page=1")) {
        return { ...pageOf(PAYLOAD), link: `<${next}>; rel="next"` };
      }
      return new URL(url).pathname.endsWith("/runs") ? pageOf(PAYLOAD) : ok(PAYLOAD);
    });
    const source = [
      `<Repository name="runs" url="${REPOSITORY}">`,
      '<GitHub.Actions.Runs event="push" />',
      "\n---\n",
      '<GitHub.Actions.Runs event="push" perPage={1} paginate />',
      "\n---\n",
      "<GitHub.Actions.Runs.Get id={30433642} />",
      "</Repository>",
    ].join("\n");
    yield* withStorage(root, function* () {
      const database = yield* createRun();
      const options = {
        composition: hosted(rewritingHost(REPOSITORY, remote.locator)),
        gitHubPullRequests: github.options,
      };
      const first = String(yield* runWorkflowDocument(database, source, options));
      const blocks = first.split("\n---\n").map((block) => block.trim());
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
      dropRootClose(runPath(root, "release-1.4"));
      expect(String(yield* runWorkflowDocument(database, source, options))).toBe(first);
      expect(github.requests).toHaveLength(4);
      expect(github.credentials).toHaveLength(3);
    });
  });

  it("leaves no record when the workflow run does not admit the repository", function* () {
    const remote = yield* useBareRemote(REMOTE);
    const github = provider(() => pageOf(PAYLOAD), ["https://github.com/octo/other"]);
    yield* withStorage(yield* useStorageRoot(), function* () {
      const database = yield* createRun();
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
      expect(String(refused)).toContain(
        "<GitHub.Actions.Runs>: GitHub Actions reads are blocked for this repository. Allow them in XMD’s repository access settings.",
      );
      expect(JSON.stringify(yield* database.journal.readAll())).not.toContain(
        "github_actions_runs",
      );
      expect(github.credentials).toEqual([]);
    });
  });
});
