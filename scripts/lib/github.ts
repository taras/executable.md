/**
 * The GitHub half of Main Health, behind one seam.
 *
 * Every field is parsed rather than coerced. A successful response missing a
 * field this depends on is a malformed response, and reading `""` or `0` out of
 * it would put a wrong report on a real issue — so it raises, during the read
 * phase, before any mutation.
 */
import { createContext, Err, Ok } from "effection";
import type { Context, Operation, Result } from "effection";
import { when } from "@effectionx/converge";
import type { ConvergeOptions } from "@effectionx/converge";
import { Stdio } from "@effectionx/process";

import { CI_WORKFLOW, REPORT_LABEL } from "./main-health.ts";
import type {
  Authored,
  GitHubReads,
  IssueOperations,
  Job,
  ReportHandle,
  Retry,
  Run,
} from "./main-health.ts";

export interface GhCommand {
  run(args: string[]): Operation<string>;
}

export const Gh: Context<GhCommand> = createContext<GhCommand>("main-health.gh");

/**
 * Keep successful payloads out of the Actions log while still capturing them.
 *
 * One reconciliation reads a commit, a run listing, an issue and every page of
 * its comments — hundreds of kilobytes of JSON, which buries the summary and
 * the warnings that the log exists to show. `expect()` collects a child's
 * stdout through its own subscription rather than through this Api, so
 * dropping the forward keeps the text available to parse.
 *
 * `stderr` is deliberately not overridden: it is where a failing `gh` explains
 * itself, and that is a diagnostic rather than a payload.
 */
export function quietPayloads(): Operation<void> {
  return Stdio.around({
    *stdout() {},
  });
}

const PER_PAGE = 100;

/**
 * A ceiling on pagination, so a runaway loop stops. It raises rather than
 * returning what it has: a truncated comment list drops the newest marker and
 * silently reports a run that was already reported.
 */
const PAGE_LIMIT = 50;

function fields(value: unknown, what: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return raise(what, "an object", value);
  }
  return Object.fromEntries(Object.entries(value));
}

function items(value: unknown, what: string): unknown[] {
  if (!Array.isArray(value)) {
    return raise(what, "an array", value);
  }
  return value;
}

function raise(what: string, expected: string, saw: unknown): never {
  throw new Error(`GitHub answered ${what} with ${JSON.stringify(saw)}, expected ${expected}`);
}

function text(source: Record<string, unknown>, key: string, what: string): string {
  const value = source[key];
  // A body GitHub never filled is `null`, which is an empty body rather than a
  // malformed one. A missing key is malformed.
  if (value === null && key in source) {
    return "";
  }
  if (typeof value !== "string") {
    return raise(`${what}.${key}`, "a string", value);
  }
  return value;
}

function count(source: Record<string, unknown>, key: string, what: string): number {
  const value = source[key];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return raise(`${what}.${key}`, "a number", value);
  }
  return value;
}

function login(source: Record<string, unknown>, key: string, what: string): string {
  return text(fields(source[key], `${what}.${key}`), "login", `${what}.${key}`);
}

function toRun(record: unknown): Run {
  const run = fields(record, "a workflow run");
  const conclusion = run.conclusion;
  if (conclusion !== null && typeof conclusion !== "string") {
    return raise("a workflow run.conclusion", "a string or null", conclusion);
  }
  return {
    id: count(run, "id", "a workflow run"),
    runNumber: count(run, "run_number", "a workflow run"),
    attempt: count(run, "run_attempt", "a workflow run"),
    status: text(run, "status", "a workflow run"),
    conclusion: conclusion === null ? undefined : conclusion,
    headSha: text(run, "head_sha", "a workflow run"),
    headBranch: text(run, "head_branch", "a workflow run"),
    event: text(run, "event", "a workflow run"),
    workflow: text(run, "name", "a workflow run"),
    url: text(run, "html_url", "a workflow run"),
    actor: login(run, "actor", "a workflow run"),
  };
}

function toJob(record: unknown): Job {
  const job = fields(record, "a job");
  const conclusion = job.conclusion;
  if (conclusion !== null && typeof conclusion !== "string") {
    return raise("a job.conclusion", "a string or null", conclusion);
  }
  const failedSteps: string[] = [];
  for (const entry of items(job.steps, "a job.steps")) {
    const step = fields(entry, "a job step");
    if (step.conclusion === "failure") {
      failedSteps.push(text(step, "name", "a job step"));
    }
  }
  return {
    id: count(job, "id", "a job"),
    name: text(job, "name", "a job"),
    runId: count(job, "run_id", "a job"),
    attempt: count(job, "run_attempt", "a job"),
    headSha: text(job, "head_sha", "a job"),
    conclusion: conclusion === null ? undefined : conclusion,
    failedSteps,
  };
}

export function githubReads(repo: string): GitHubReads {
  function* one(path: string): Operation<unknown> {
    const gh = yield* Gh.expect();
    return JSON.parse(yield* gh.run(["api", `repos/${repo}/${path}`]));
  }

  /** Every page, because the newest marker is on the last one. */
  function* every(
    path: string,
    what: string,
    page: (payload: unknown) => unknown = (payload) => payload,
  ): Operation<unknown[]> {
    const gh = yield* Gh.expect();
    const separator = path.includes("?") ? "&" : "?";
    const collected: unknown[] = [];

    for (let number = 1; number <= PAGE_LIMIT; number += 1) {
      const query = `${separator}per_page=${PER_PAGE}&page=${number}`;
      const batch = items(
        page(JSON.parse(yield* gh.run(["api", `repos/${repo}/${path}${query}`]))),
        what,
      );
      collected.push(...batch);
      if (batch.length < PER_PAGE) {
        return collected;
      }
    }

    throw new Error(`${what} did not end within ${PAGE_LIMIT} pages`);
  }

  return {
    *head(): Operation<string> {
      return text(fields(yield* one("commits/main"), "the head commit"), "sha", "the head commit");
    },

    // The listing reports each run's latest attempt, which is the attempt the
    // selector wants; the comparison stays anyway, so a listing that ever
    // reported otherwise would still resolve correctly.
    *runs(): Operation<Run[]> {
      const payload = fields(yield* one("actions/runs?branch=main&event=push"), "the run listing");
      return items(payload.workflow_runs, "the run listing").map(toRun);
    },

    *findReport(): Operation<ReportHandle | undefined> {
      const open = (yield* every(`issues?labels=${REPORT_LABEL}&state=open`, "the report listing"))
        .map((record) => fields(record, "an issue"))
        // The issues endpoint answers with pull requests too, and a pull request
        // is never this report.
        .filter((record) => record.pull_request === undefined);

      const report = open[0];
      if (report === undefined) {
        return undefined;
      }

      return {
        number: count(report, "number", "an issue"),
        assignees: items(report.assignees, "an issue.assignees").map((assignee) =>
          text(fields(assignee, "an assignee"), "login", "an assignee"),
        ),
        body: {
          author: login(report, "user", "an issue"),
          text: text(report, "body", "an issue"),
        },
      };
    },

    *comments(issue: number): Operation<Authored[]> {
      const all = yield* every(`issues/${issue}/comments`, "the comment listing");
      return all.map((record) => {
        const comment = fields(record, "a comment");
        return {
          author: login(comment, "user", "a comment"),
          text: text(comment, "body", "a comment"),
        };
      });
    },

    *jobs(run: Run): Operation<Job[]> {
      const all = yield* every(
        `actions/runs/${run.id}/attempts/${run.attempt}/jobs`,
        "the job listing",
        (payload) => fields(payload, "the job listing").jobs,
      );
      return all.map(toJob);
    },

    // A job log is plain text that keeps the colors Deno printed, and `gh api`
    // refuses to write terminal escapes unless asked to.
    *log(job: number): Operation<string> {
      const gh = yield* Gh.expect();
      return yield* gh.run([
        "api",
        `repos/${repo}/actions/jobs/${job}/logs`,
        "--allow-escape-sequences",
      ]);
    },
  };
}

const CI_PATH = ".github/workflows/ci.yml";

/** Parse the `retry` output the report job hands to the retry job. */
export function toRetry(source: string): Retry {
  const retry = fields(JSON.parse(source), "the retry source");
  return {
    run: count(retry, "run", "the retry source"),
    attempt: count(retry, "attempt", "the retry source"),
    sha: text(retry, "sha", "the retry source"),
  };
}

/**
 * Rerun the failed jobs of the attempt the reconciliation classified, once.
 *
 * This job holds `actions: write` and acts on a run id it was handed, so it
 * re-reads that run and acts only on this repository's own CI workflow, pushed
 * to `main` at the classified commit and still at the classified first
 * attempt. A later attempt means the run was already rerun, which is the
 * outcome this exists for. `main`'s head is deliberately not re-read: a rerun
 * of a superseded head proves that commit and changes nothing else.
 */
export function* retryFailedJobs(
  repo: string,
  source: string,
): Operation<"rerun" | "already-rerun"> {
  const gh = yield* Gh.expect();
  const retry = toRetry(source);
  if (retry.attempt !== 1) {
    throw new Error(`Main Health retries only a first attempt, not attempt ${retry.attempt}`);
  }

  const record = fields(
    JSON.parse(yield* gh.run(["api", `repos/${repo}/actions/runs/${retry.run}`])),
    "the retried run",
  );
  const run = toRun(record);
  const identity = {
    id: run.id === retry.run,
    workflow: run.workflow === CI_WORKFLOW && text(record, "path", "the retried run") === CI_PATH,
    repository:
      text(fields(record.repository, "the retried run.repository"), "full_name", "a repository") ===
        repo &&
      text(
        fields(record.head_repository, "the retried run.head_repository"),
        "full_name",
        "a repository",
      ) === repo,
    push: run.event === "push" && run.headBranch === "main",
    commit: run.headSha === retry.sha,
  };
  const mismatched = Object.entries(identity)
    .filter(([, matches]) => !matches)
    .map(([name]) => name);
  if (mismatched.length > 0) {
    throw new Error(`run ${retry.run} is not the classified CI push: ${mismatched.join(", ")}`);
  }

  if (run.attempt > retry.attempt) {
    return "already-rerun";
  }
  if (run.attempt !== retry.attempt || run.status !== "completed" || run.conclusion !== "failure") {
    throw new Error(
      `run ${retry.run} is attempt ${run.attempt} ${run.status} ${run.conclusion ?? ""}, ` +
        `not the failed attempt ${retry.attempt}`,
    );
  }

  yield* gh.run(["run", "rerun", String(retry.run), "--failed", "--repo", repo]);
  return "rerun";
}

/** The `timeout-minutes` on the retry job, held here so the two cannot drift. */
export const RETRY_JOB_TIMEOUT_MINUTES = 60;

/**
 * A failed-jobs rerun repeats the failed shards and `green`, which takes less
 * than a whole CI run. The wait expires before the job does, so the job says
 * what it last saw, and the reconciliation after it still runs.
 */
export const RERUN_WAIT_MILLISECONDS = 50 * 60 * 1000;

export const RERUN_POLL_MILLISECONDS = 30 * 1000;

/** Thrown to keep `when()` converging; never escapes this module. */
class RerunPending extends Error {}

/**
 * Wait for the rerun of the classified attempt to complete, and return it.
 *
 * A rerun started with `GITHUB_TOKEN` need not deliver its own `workflow_run`
 * event, so the job that asked for it waits instead. It reads the next
 * attempt by number rather than the run's latest attempt: right after the
 * request, the run can still describe the completed first attempt, and that
 * conclusion is not the rerun's. A read that fails — including the attempt
 * not existing yet — is waited through, and the last one is what a timeout
 * reports. An attempt that belongs to another run or commit ends the wait.
 */
export function* awaitRerun(
  repo: string,
  source: string,
  options: ConvergeOptions & { note?: (message: string) => void } = {},
): Operation<Run> {
  const { note = console.log, ...converging } = options;
  const gh = yield* Gh.expect();
  const retry = toRetry(source);
  const attempt = retry.attempt + 1;
  let said: string | undefined;

  function* poll(): Operation<Result<Run>> {
    let run: Run;
    let line: string;
    try {
      run = toRun(
        JSON.parse(
          yield* gh.run(["api", `repos/${repo}/actions/runs/${retry.run}/attempts/${attempt}`]),
        ),
      );
      line = `waiting for run ${retry.run} attempt ${attempt}: ${run.status} (${run.url})`;
    } catch (error) {
      line = `waiting for run ${retry.run} attempt ${attempt}: ${describe(error)}`;
      if (line !== said) {
        note(line);
        said = line;
      }
      throw new RerunPending(line);
    }

    if (run.id !== retry.run || run.attempt !== attempt || run.headSha !== retry.sha) {
      return Err(
        new Error(
          `run ${retry.run} attempt ${attempt} answered as run ${run.id} attempt ` +
            `${run.attempt} at ${run.headSha}, not the rerun of ${retry.sha}`,
        ),
      );
    }
    if (run.status === "completed") {
      return Ok(run);
    }
    if (line !== said) {
      note(line);
      said = line;
    }
    throw new RerunPending(line);
  }

  const timeout = converging.timeout ?? RERUN_WAIT_MILLISECONDS;
  let converged: Result<Run>;
  try {
    converged = (yield* when(poll, {
      interval: RERUN_POLL_MILLISECONDS,
      ...converging,
      timeout,
    })).value;
  } catch (error) {
    if (error instanceof RerunPending) {
      throw new Error(`no completed rerun within ${timeout}ms — still ${error.message}`);
    }
    throw error;
  }
  if (!converged.ok) {
    throw converged.error;
  }
  return converged.value;
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function githubIssues(repo: string): IssueOperations {
  function* run(args: string[]): Operation<string> {
    const gh = yield* Gh.expect();
    return yield* gh.run(args);
  }

  return {
    // `--force` updates an existing label instead of failing on it, so this is
    // safe to run before every report. Without it the first red run on a
    // repository that has never had one fails at `--label`, and reports nothing.
    *ensureLabel(label: string): Operation<void> {
      yield* run([
        "label",
        "create",
        label,
        "--repo",
        repo,
        "--description",
        "CI concluded red on main; closes itself when main recovers",
        "--color",
        "B60205",
        "--force",
      ]);
    },

    *open(input): Operation<number> {
      const url = yield* run([
        "issue",
        "create",
        "--repo",
        repo,
        "--label",
        input.label,
        "--title",
        input.title,
        "--body",
        input.body,
      ]);
      const number = Number(url.trim().split("/").pop());
      if (!Number.isInteger(number)) {
        throw new Error(`gh issue create answered ${JSON.stringify(url)}, expected an issue URL`);
      }
      return number;
    },

    *comment(issue, body): Operation<void> {
      yield* run(["issue", "comment", String(issue), "--repo", repo, "--body", body]);
    },

    *close(issue): Operation<void> {
      yield* run(["issue", "close", String(issue), "--repo", repo, "--reason", "completed"]);
    },

    *assign(issue, assignee): Operation<void> {
      yield* run(["issue", "edit", String(issue), "--repo", repo, "--add-assignee", assignee]);
    },

    warn(message: string): void {
      console.log(`::warning::${message}`);
    },
  };
}
