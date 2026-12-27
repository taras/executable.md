/**
 * The two workflow-run reads under a workflow run: what each retains, and what
 * a replay accepts from it without asking GitHub again.
 */

import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { StaleInputError } from "@executablemd/durable-streams";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { causedBy, raised, rewritingHost } from "../../../git/tests/support/run-composition.ts";
import { useBareRemote } from "../../../git/tests/support/git-remotes.ts";
import { hosted, runWorkflowDocument } from "./support/composition.ts";
import {
  ENDPOINT,
  ok,
  pageOf,
  PAYLOAD,
  provider,
  REPOSITORY,
  RUN,
} from "./support/github-actions.ts";
import { dropRootClose, REMOTE } from "./support/replay.ts";
import { createRun, runPath, tamper, useStorageRoot, withStorage } from "../support/storage.ts";

function isStaleInput(value: unknown): value is StaleInputError {
  return value instanceof StaleInputError;
}

describe("retained GitHub Actions workflow runs", () => {
  beforeEach(
    journalBeforeEach("packages/workflow/tests/git/github-actions-runs-durability.test.ts"),
  );

  it("retains both reads under a workflow run and validates them on replay", function* () {
    const remote = yield* useBareRemote(REMOTE);
    const root = yield* useStorageRoot();
    const github = provider(({ url }) =>
      new URL(url).pathname.endsWith("/runs") ? pageOf(PAYLOAD) : ok(PAYLOAD),
    );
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
      expect(github.requests).toHaveLength(4);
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
