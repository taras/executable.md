/**
 * Reconcile the `ci-main-red` report against the authoritative CI state for
 * `main`.
 *
 * The delivery that wakes a reconciliation carries a verdict and none of it is
 * read: `workflow_run` delivery is unordered, a re-run delivers an old
 * conclusion, and a delivery filtered on its own conclusion would still consume
 * the concurrency group's one pending slot and then reconcile nothing. Every
 * answer comes from the run this module selects, so a stale delivery reaches
 * the same one as a timely delivery.
 */
import { createContext } from "effection";
import type { Context, Operation } from "effection";

export const REPORT_LABEL = "ci-main-red";
export const CI_WORKFLOW = "CI";

/**
 * The identity `GITHUB_TOKEN` writes as, and the only author whose markers
 * count. Issue comments are public, so trusting a marker by its content would
 * let any commenter name the current run and suppress a real report.
 *
 * A wrong constant here trusts nothing and comments on every red wake-up. That
 * direction is deliberate: noisy, never silent.
 */
export const TRUSTED_AUTHOR = "github-actions[bot]";

/** Assigned when the pusher cannot be, so the report always reaches a person. */
export const HUMAN_FALLBACK = "taras";

const RED = ["failure", "timed_out", "startup_failure"];

/** The CI step whose lost npm download is retried instead of reported. */
export const INSTALL_STEP = "Install dependencies";

/** CI's aggregate check, which fails whenever any job it needs failed. */
export const AGGREGATE_JOB = "green";

export interface Run {
  id: number;
  runNumber: number;
  attempt: number;
  status: string;
  conclusion: string | undefined;
  headSha: string;
  headBranch: string;
  event: string;
  workflow: string;
  url: string;
  actor: string;
}

/** One job of one CI attempt, as the attempt's job listing records it. */
export interface Job {
  id: number;
  name: string;
  runId: number;
  attempt: number;
  headSha: string;
  conclusion: string | undefined;
  failedSteps: string[];
}

/** The CI attempt whose failed jobs the retry job reruns. */
export interface Retry {
  run: number;
  attempt: number;
  sha: string;
}

/** Text with the login that wrote it, which is what makes a marker trustworthy. */
export interface Authored {
  author: string;
  text: string;
}

export interface Marker {
  runId: number;
  runNumber: number;
  attempt: number;
}

/** The open report as the reads found it, before its comments are loaded. */
export interface ReportHandle {
  number: number;
  assignees: string[];
  body: Authored;
}

export interface OpenReport {
  number: number;
  assignees: string[];
  candidates: Authored[];
}

export type ReportAction = "none" | "open" | "comment" | "comment-then-close";

export interface Decision {
  report: ReportAction;
  /** The login to ensure is assigned, or undefined when there is nothing to do. */
  assignment: string | undefined;
}

export interface GitHubReads {
  head(): Operation<string>;
  runs(head: string): Operation<Run[]>;
  findReport(): Operation<ReportHandle | undefined>;
  comments(issue: number): Operation<Authored[]>;
  jobs(run: Run): Operation<Job[]>;
  log(job: number): Operation<string>;
}

export interface IssueOperations {
  ensureLabel(label: string): Operation<void>;
  open(input: { title: string; body: string; label: string }): Operation<number>;
  comment(issue: number, body: string): Operation<void>;
  close(issue: number): Operation<void>;
  assign(issue: number, login: string): Operation<void>;
  warn(message: string): void;
}

export const Reads: Context<GitHubReads> = createContext<GitHubReads>("main-health.reads");

export const Issues: Context<IssueOperations> =
  createContext<IssueOperations>("main-health.issues");

/**
 * The CI run that decides whether `main` is red: current head, pushed to
 * `main`, highest run number, then highest attempt — so a re-run supersedes
 * its original by construction.
 */
export function selectAuthoritative(head: string, runs: Run[]): Run | undefined {
  let best: Run | undefined;
  for (const run of runs) {
    const eligible =
      run.headSha === head &&
      run.workflow === CI_WORKFLOW &&
      run.event === "push" &&
      run.headBranch === "main";
    if (!eligible) {
      continue;
    }
    if (best === undefined || newer(run.runNumber, run.attempt, best.runNumber, best.attempt)) {
      best = run;
    }
  }
  return best;
}

function newer(number: number, attempt: number, thanNumber: number, thanAttempt: number): boolean {
  if (number !== thanNumber) {
    return number > thanNumber;
  }
  return attempt > thanAttempt;
}

const MARKER = /<!--\s*main-health run=(\d+) number=(\d+) attempt=(\d+)\s*-->/;

export function renderMarker(run: Run): string {
  return `<!-- main-health run=${run.id} number=${run.runNumber} attempt=${run.attempt} -->`;
}

export function parseMarker(text: string): Marker | undefined {
  const found = MARKER.exec(text);
  if (found === null) {
    return undefined;
  }
  return {
    runId: Number(found[1]),
    runNumber: Number(found[2]),
    attempt: Number(found[3]),
  };
}

/**
 * The newest marker written by the workflow itself, by value rather than by
 * position. Anything authored by anyone else is not a marker.
 */
export function selectMarker(candidates: Authored[]): Marker | undefined {
  let newest: Marker | undefined;
  for (const candidate of candidates) {
    if (candidate.author !== TRUSTED_AUTHOR) {
      continue;
    }
    const marker = parseMarker(candidate.text);
    if (marker === undefined) {
      continue;
    }
    if (
      newest === undefined ||
      newer(marker.runNumber, marker.attempt, newest.runNumber, newest.attempt)
    ) {
      newest = marker;
    }
  }
  return newest;
}

/**
 * Report content and assignment are decided independently. An assignment that
 * fails leaves the report open and marked, so tying the two together would
 * make the next reconciliation see a matching marker, write nothing, and never
 * retry the assignment — leaving a report nobody owns.
 */
export function decide(input: {
  authoritative: Run | undefined;
  report: OpenReport | undefined;
  recoverable?: boolean;
}): Decision {
  const { authoritative, report } = input;

  if (authoritative === undefined || authoritative.status !== "completed") {
    return { report: "none", assignment: undefined };
  }

  if (authoritative.conclusion === "success") {
    return {
      report: report === undefined ? "none" : "comment-then-close",
      assignment: undefined,
    };
  }

  // `cancelled` says someone stopped the run or a newer push superseded it,
  // which is not a statement that `main` is broken.
  if (authoritative.conclusion === undefined || !RED.includes(authoritative.conclusion)) {
    return { report: "none", assignment: undefined };
  }

  // The retry job reruns this attempt; its next attempt is what gets reported.
  if (input.recoverable === true) {
    return { report: "none", assignment: undefined };
  }

  if (report === undefined) {
    return { report: "open", assignment: authoritative.actor };
  }

  const marker = selectMarker(report.candidates);
  const reported =
    marker !== undefined &&
    marker.runId === authoritative.id &&
    marker.attempt === authoritative.attempt;

  return {
    report: reported ? "none" : "comment",
    assignment: report.assignees.includes(authoritative.actor) ? undefined : authoritative.actor,
  };
}

export function renderTitle(run: Run): string {
  return `\`main\` is red: CI ${run.conclusion} at ${run.headSha.slice(0, 7)}`;
}

/**
 * Said of a first attempt whose rerun Main Health requested and stopped
 * watching before it completed. The failure is known; the rerun's is not.
 */
export function renderUnknownRetry(run: Run): string {
  return [
    `Attempt ${run.attempt} lost an npm download, and Main Health reran its failed`,
    `jobs as attempt ${run.attempt + 1}. That rerun had not completed when Main Health`,
    "stopped waiting for it, so **the retry's outcome is unknown**. Check the run:",
    "a rerun that succeeded leaves `main` green, and this issue then closes on",
    "the next reconciliation that sees it.",
  ].join("\n");
}

/**
 * The notice leads, because the reader of this issue is the one person who can
 * break the mechanism: closing it by hand while `main` is still red means the
 * next failure opens a second issue instead of commenting on this one.
 */
export function renderBody(run: Run, note?: string): string {
  return [
    "> **Do not close this issue by hand.** It closes itself when CI next",
    "> succeeds on `main`. Closing it early only means the next failure opens",
    "> a second one.",
    "",
    `CI concluded \`${run.conclusion}\` on \`main\`.`,
    ...(note === undefined ? [] : ["", note]),
    "",
    `- Commit: \`${run.headSha.slice(0, 7)}\` (pushed by @${run.actor})`,
    `- Run: ${run.url}`,
    "",
    renderMarker(run),
  ].join("\n");
}

export function renderComment(run: Run, note?: string): string {
  return [
    `CI concluded \`${run.conclusion}\` on \`main\` again.`,
    ...(note === undefined ? [] : ["", note]),
    "",
    `- Commit: \`${run.headSha.slice(0, 7)}\` (pushed by @${run.actor})`,
    `- Run: ${run.url}`,
    "",
    renderMarker(run),
  ].join("\n");
}

export function renderRecovery(run: Run): string {
  return `✅ \`main\` is green again at \`${run.headSha.slice(0, 7)}\` — [run](${run.url}).`;
}

function* ensureAssignee(issues: IssueOperations, issue: number, login: string): Operation<void> {
  try {
    yield* issues.assign(issue, login);
    return;
  } catch (error) {
    issues.warn(`could not assign @${login} to #${issue}: ${describe(error)}`);
  }
  try {
    yield* issues.assign(issue, HUMAN_FALLBACK);
  } catch (error) {
    issues.warn(
      `could not assign the fallback @${HUMAN_FALLBACK} to #${issue}: ${describe(error)}`,
    );
  }
}

function describe(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function* reconcile(
  decision: Decision,
  authoritative: Run,
  report: OpenReport | undefined,
  note?: string,
): Operation<number | undefined> {
  const issues = yield* Issues.expect();
  let issue = report?.number;

  if (decision.report === "open") {
    // Before the first report on a repository that has never had one: `open`
    // fails at `--label` if it does not exist, and reports nothing.
    yield* issues.ensureLabel(REPORT_LABEL);
    issue = yield* issues.open({
      title: renderTitle(authoritative),
      body: renderBody(authoritative, note),
      label: REPORT_LABEL,
    });
  } else if (issue !== undefined && decision.report === "comment") {
    yield* issues.comment(issue, renderComment(authoritative, note));
  } else if (issue !== undefined && decision.report === "comment-then-close") {
    yield* issues.comment(issue, renderRecovery(authoritative));
    yield* issues.close(issue);
  }

  if (decision.assignment !== undefined && issue !== undefined) {
    yield* ensureAssignee(issues, issue, decision.assignment);
  }
  return issue;
}

const ANSI = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
const TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z ?/;
const NPM_CACHE_ERROR = /^error: Failed caching npm package '[^']+'$/;
const BODY_READ_CAUSE = /^(?:\d+: )?error reading a body from connection$/;

/**
 * Whether a job log holds Deno's npm cache failure whose own cause chain is a
 * connection that dropped mid-body. The cause has to belong to that error: the
 * same text elsewhere in the log says nothing about why the install failed.
 */
export function lostNpmDownload(log: string): boolean {
  const lines = log.split(/\r?\n/).map((line) => line.replace(TIMESTAMP, "").replace(ANSI, ""));
  const boundary = lines.findLastIndex(
    (line) => line === "Deno npm prefetch retry" || line === "Deno npm prefetch complete",
  );
  for (const [index, line] of lines.slice(boundary + 1).entries()) {
    if (!NPM_CACHE_ERROR.test(line)) {
      continue;
    }
    let caused = false;
    for (const next of lines.slice(boundary + index + 2)) {
      if (next === "Caused by:") {
        caused = true;
      } else if (next.trim() === "") {
        continue;
      } else if (!/^\s/.test(next)) {
        break;
      } else if (caused && BODY_READ_CAUSE.test(next.trim())) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Whether the authoritative attempt is a first attempt that failed only
 * because Deno lost an npm download while installing dependencies — the one
 * failure a rerun of the same run is trusted to settle without a person.
 *
 * Anything this cannot prove is reported as usual: another failed step, a
 * cancelled job, a job from another attempt, a log without the cause, and a
 * read that fails. That direction is noisy rather than silent.
 */
function* lostDownloadOnly(run: Run): Operation<boolean> {
  if (run.status !== "completed" || run.conclusion !== "failure" || run.attempt !== 1) {
    return false;
  }
  const reads = yield* Reads.expect();
  try {
    const jobs = yield* reads.jobs(run);
    let installs = 0;
    for (const job of jobs) {
      if (job.runId !== run.id || job.attempt !== run.attempt || job.headSha !== run.headSha) {
        return false;
      }
      if (job.conclusion === "success" || job.conclusion === "skipped") {
        continue;
      }
      if (job.conclusion === "failure" && job.name === AGGREGATE_JOB) {
        continue;
      }
      const install =
        job.conclusion === "failure" &&
        job.failedSteps.length === 1 &&
        job.failedSteps[0] === INSTALL_STEP;
      if (!install || !lostNpmDownload(yield* reads.log(job.id))) {
        return false;
      }
      installs += 1;
    }
    return installs > 0;
  } catch (error) {
    const issues = yield* Issues.expect();
    issues.warn(`could not classify CI run ${run.id} attempt ${run.attempt}: ${describe(error)}`);
    return false;
  }
}

/**
 * Every read completes before any mutation. A failed query is never read as an
 * absence: an outage that resolved to "no authoritative run" would be
 * indistinguishable from a green `main`, and that error's direction is silence.
 *
 * With `recovery: "disabled"`, the retry job has ended — its rerun completed,
 * or it could not request or wait for one — and whatever is authoritative now
 * is reconciled without being classified. That reconciliation shares the
 * report job's lane, so it may have displaced a newer report job; skipping a
 * newer attempt here could lose that attempt's red, and a newer lost download
 * is reported rather than retried for the same reason.
 *
 * `unobserved` is the retried attempt when the retry job did not see its rerun
 * complete — the wait expired, a read went wrong, or the job never finished.
 * If that rerun is still what is authoritative and still pending, no later
 * event is promised to report it, so the first attempt's known failure is
 * reported now, said to have a retry whose outcome is unknown. Its marker
 * names the first attempt, so a second reconciliation of it writes nothing,
 * and the rerun's own completion, if a reconciliation sees it, comments or
 * closes as for any newer attempt. Anything else authoritative — a completed
 * rerun, another run, a newer head — is reconciled as usual.
 */
export function* mainHealth(
  recovery: "enabled" | "disabled" = "enabled",
  unobserved?: Retry,
): Operation<{
  decision: Decision;
  retry?: Retry;
  triage?: { run: number; attempt: number; sha: string; incident: number; first: number };
}> {
  const reads = yield* Reads.expect();

  const head = yield* reads.head();
  const runs = yield* reads.runs(head);
  const handle = yield* reads.findReport();

  let report: OpenReport | undefined;
  if (handle !== undefined) {
    report = {
      number: handle.number,
      assignees: handle.assignees,
      candidates: [handle.body, ...(yield* reads.comments(handle.number))],
    };
  }

  let authoritative = selectAuthoritative(head, runs);
  let note: string | undefined;
  if (
    unobserved !== undefined &&
    authoritative !== undefined &&
    authoritative.id === unobserved.run &&
    authoritative.headSha === unobserved.sha &&
    authoritative.attempt === unobserved.attempt + 1 &&
    authoritative.status !== "completed"
  ) {
    // The retry job reruns only a completed first attempt that failed, and the
    // rest of a run's identity is the same in every attempt.
    authoritative = {
      ...authoritative,
      attempt: unobserved.attempt,
      status: "completed",
      conclusion: "failure",
    };
    note = renderUnknownRetry(authoritative);
  }

  const recoverable =
    recovery === "enabled" &&
    authoritative !== undefined &&
    (yield* lostDownloadOnly(authoritative));
  const decision = decide({ authoritative, report, recoverable });

  if (authoritative === undefined) {
    return { decision };
  }

  if (recoverable) {
    return {
      decision,
      retry: {
        run: authoritative.id,
        attempt: authoritative.attempt,
        sha: authoritative.headSha,
      },
    };
  }

  const incident = yield* reconcile(decision, authoritative, report, note);
  if (incident === undefined || authoritative.status !== "completed") {
    return { decision };
  }

  const marker = report === undefined ? undefined : selectMarker(report.candidates);
  const sameRun = marker?.runId === authoritative.id && marker.attempt < authoritative.attempt;
  const recovered = decision.report === "comment-then-close" && sameRun;
  if (!recovered && !RED.includes(authoritative.conclusion ?? "")) {
    return { decision };
  }

  return {
    decision,
    triage: {
      run: authoritative.id,
      attempt: authoritative.attempt,
      sha: authoritative.headSha,
      incident,
      first: recovered ? marker.attempt : authoritative.attempt,
    },
  };
}
