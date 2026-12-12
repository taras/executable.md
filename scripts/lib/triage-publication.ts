// The publication payload is data from a separate read-only job, never Markdown.
import { z } from "zod";
import { parseMarker, REPORT_LABEL, TRUSTED_AUTHOR } from "./main-health.ts";
import { Gh } from "./github.ts";

const id = z.number().int().positive();
const sourceSchema = z
  .strictObject({
    run: id,
    attempt: id,
    incident: id,
    first: id,
    sha: z.string().regex(/^[0-9a-f]{40}$/),
  })
  .refine((source) => source.first <= source.attempt);
const judgment = z
  .strictObject({
    job: id,
    attempt: id,
    model: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9.-]{0,91}$/),
    effort: z.enum(["none", "low", "medium", "high", "xhigh", "max"]),
    diagnosis: z.enum(["observed", "insufficient"]),
    symptom: z.string().max(240).nullable(),
    line: id.nullable(),
    hypothesis: z.enum(["test behavior", "test harness", "runner or infrastructure"]).nullable(),
  })
  .refine((row) =>
    row.diagnosis === "observed"
      ? Boolean(row.symptom?.trim())
      : row.symptom === null && row.hypothesis === null,
  );
const receiptSchema = z.strictObject({
  source: sourceSchema,
  judgments: z.array(judgment).max(4),
  omitted: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
});
const author = z.object({ login: z.string() });
const issueSchema = z.object({
  number: id,
  user: author,
  body: z.string().nullable(),
  labels: z.array(z.object({ name: z.string() })),
  pull_request: z.unknown().optional(),
});
const commentsSchema = z.array(z.object({ id, user: author, body: z.string() })).max(100);

function literal(input: string): string {
  // Reconciliation reads raw bot comments, including text inside code spans.
  return input
    .replace(/[\p{Cc}\p{Cf}`]/gu, " ")
    .replaceAll("<", "‹")
    .replaceAll(">", "›")
    .replaceAll("@", "＠")
    .trim();
}

export function* publishTriage(input: {
  repo: string;
  source: string;
  receipt: string;
  healthRun: string;
  artifact: string;
}) {
  const { repo } = input;
  if (
    !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
    input.source.length > 512 ||
    input.receipt.length > 12_000 ||
    !/^\d{1,16}$/.test(input.healthRun) ||
    !/^\d{1,16}$/.test(input.artifact)
  ) {
    return "invalid identity or receipt";
  }
  const source = sourceSchema.parse(JSON.parse(input.source));
  const {
    judgments,
    pending,
    omitted,
    source: receipt,
  } = receiptSchema.parse(JSON.parse(input.receipt));
  if (
    source.run !== receipt.run ||
    source.attempt !== receipt.attempt ||
    source.first !== receipt.first ||
    source.sha !== receipt.sha ||
    source.incident !== receipt.incident ||
    judgments.some((row) => row.attempt !== source.first)
  ) {
    return "receipt does not match reconciliation";
  }
  if (!judgments.length && (!pending || source.first !== source.attempt)) {
    return "nothing to publish";
  }

  const gh = yield* Gh.expect();
  const path = `repos/${repo}/issues/${source.incident}`;
  const issue = issueSchema.parse(JSON.parse(yield* gh.run(["api", path])));
  if (
    issue.number !== source.incident ||
    issue.user.login !== TRUSTED_AUTHOR ||
    issue.pull_request !== undefined ||
    !issue.labels.some((label) => label.name === REPORT_LABEL)
  ) {
    return "not the reconciled incident";
  }

  const marker = `<!-- main-health-triage run=${source.run} attempt=${source.first} -->`;
  function matches(text: string | null) {
    const report = parseMarker(text ?? "");
    return report?.runId === source.run && report.attempt === source.first;
  }
  let matchingReport = matches(issue.body);
  let existing: { id: number; body: string } | undefined;
  for (let page = 1; ; page++) {
    if (page > 50) {
      return "comment listing incomplete";
    }
    const comments = commentsSchema.parse(
      JSON.parse(yield* gh.run(["api", `${path}/comments?per_page=100&page=${page}`])),
    );
    for (const comment of comments) {
      if (comment.user.login === TRUSTED_AUTHOR) {
        matchingReport ||= matches(comment.body);
        if (comment.body.endsWith(`\n${marker}`)) {
          existing ??= comment;
        }
      }
    }
    if (comments.length < 100) {
      break;
    }
  }
  if (!matchingReport) {
    return "no matching incident report";
  }
  const pendingHeading = "**CI triage — no validated Codex judgment**";
  if (existing && (!judgments.length || !existing.body.startsWith(pendingHeading + "\n"))) {
    return "already published";
  }

  const base = `https://github.com/${repo}/actions/runs`;
  const run = `${base}/${source.run}`;
  const entries = judgments.map((row) => {
    const diagnosis =
      row.diagnosis === "insufficient"
        ? "Insufficient evidence to diagnose."
        : `Observed: \`${literal(row.symptom ?? "")}\`. ${
            row.hypothesis ? `Unconfirmed hypothesis: ${row.hypothesis}.` : "Cause undetermined."
          }`;
    return `- Codex (${row.model}, ${row.effort}): ${diagnosis} [Job ${row.job}${
      row.line ? `, log line ${row.line}` : ""
    }](${run}/job/${row.job})`;
  });
  const body = [
    judgments.length ? "**CI triage — Codex judgment**" : pendingHeading,
    "",
    `[Original failing CI attempt ${source.first}](${run}/attempts/${source.first}) · [Main Health diagnostics](${base}/${input.healthRun}/artifacts/${input.artifact})`,
    "",
    ...entries,
    ...(pending
      ? [
          `- Review unavailable or skipped for ${pending} case(s). No model opinion for those cases.`,
        ]
      : []),
    ...(omitted ? [`- ${omitted} additional judgment(s) in the diagnostics.`] : []),
    "",
    marker,
  ].join("\n");
  if (existing) {
    yield* gh.run([
      "api",
      "--method",
      "PATCH",
      `repos/${repo}/issues/comments/${existing.id}`,
      "-f",
      `body=${body}`,
    ]);
    return "updated";
  }
  yield* gh.run(["api", "--method", "POST", `${path}/comments`, "-f", `body=${body}`]);
  return "published";
}
