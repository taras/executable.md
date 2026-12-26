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
// Saves a failing test's journal for diagnosis.
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
// Supplies directories that are removed with the test.
import { useTempDirectory } from "@executablemd/test-support/temp";
// Types the fixture as an Effection operation.
import type { Operation } from "effection";
// Builds the GitHub double at the existing transport boundary.
import {
  gitHubSource,
  type GitHubHttpRequest,
  type GitHubHttpResponse,
} from "../../../git/src/deno/composition/github.ts";
// Runs ordinary documents over real checkouts.
import {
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
  repository: { full_name: "Octo/Project" },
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
      // Refuses a filtered page beyond the accessible results.
      [place, '<GitHub.Actions.Runs branch="main" page={51}', "first 1,000"],
      // Admits the same page unfiltered, so only authorization refuses it.
      [place, "<GitHub.Actions.Runs page={51}", "has not authorized"],
      // Refuses the single read by the same authorization.
      [place, "<GitHub.Actions.Runs.Get id={1}", "has not authorized"],
      // Refuses an origin outside GitHub.
      [elsewhere, "<GitHub.Actions.Runs", "does not name a GitHub repository"],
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
    // Expects the credential to be named as the problem.
    expect(yield* failure(get, anonymous)).toContain("requires a GitHub credential");
    // Expects nothing to have been sent without one.
    expect(anonymous.requests).toEqual([]);

    // Builds a transport that fails with private text.
    const unreachable = provider(() => {
      // Stands in for a connection failure.
      throw new Error("private-transport-detail");
    });
    // Keeps the failure for two assertions.
    const failed = yield* failure(get, unreachable);
    // Expects the transport to be named as the problem.
    expect(failed).toContain("could not complete the GitHub request");
    // Expects its text to be withheld.
    expect(failed).not.toContain("private-transport-detail");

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
      // Expects the whole read to fail.
      expect(
        yield* failure(
          element,
          provider(() => answer),
        ),
      ).toContain("invalid workflow run response");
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
      expect(String(refused)).toContain("retained workflow run result is invalid");
      // Expects no live read to have replaced it.
      expect(github.requests).toHaveLength(2);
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
      // Expects the authorization refusal.
      expect(String(refused)).toContain("has not authorized");
      // Expects no retained read in the run's history.
      expect(JSON.stringify(yield* database.journal.readAll())).not.toContain(
        "github_actions_runs",
      );
      // Expects no credential to have been read.
      expect(github.credentials).toEqual([]);
    });
  });
});
