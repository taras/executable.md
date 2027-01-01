---
required: [source, repo]
props:
  source: { type: object, description: "Selected run, attempt, SHA, incident, and earlier incident attempt when recovering" }
  repo: { type: string, description: GitHub repository in owner/name form }
  model: { type: string, default: gpt-6-luna, pattern: "^[a-zA-Z0-9][a-zA-Z0-9.-]{0,79}$" }
  effort: { type: string, enum: [none, low, medium, high, xhigh, max], default: low }
---

# Classify CI evidence

A job log includes setup, tests and cleanup. Locate evidence inside the named
step using GitHub's timestamps. Keep original line numbers so someone can find
the exact diagnostic in a downloaded job log.

```js eval
const analyzing = "Classify failed jobs and compare retry witnesses";
```

```js ephemeral eval
import { createContext } from "effection";

const LiveEvidence = createContext("main-health.triage.evidence");
const { source, repo } = props;
const { jobs, gaps, scenarioSource, capture } = yield* LiveEvidence.expect();
const runUrl = `https://github.com/${repo}/actions/runs/${source.run}`;
const failed = ["failure", "timed_out", "startup_failure", "action_required"];
const benchSteps = {
  "Run product acceptance through a host terminal": "product-specs.log",
  "Exercise the REPL through a host terminal": "example-journeys.log",
};

function clean(text) {
  return text.replace(/(?:\x1b|\^\[)\[[0-9;]*m/g, "");
}

function stepLines(job, step) {
  const start = step.started_at?.slice(0, 19);
  const end = step.completed_at?.slice(0, 19);
  if (!start || !end) {
    return [];
  }
  return (job.log ?? "").split("\n").flatMap((line, index) => {
    const match = clean(line).match(/^(\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d)(?:\.\d+)?Z (.*)$/);
    return match && start <= match[1] && match[1] <= end
      ? [{ number: index + 1, text: match[2] }]
      : [];
  });
}

function command(lines) {
  return lines.find((line) => line.text.startsWith("##[group]Run "))?.text.slice(
    "##[group]Run ".length,
  ).trim();
}

function scenarios(lines) {
  return lines.flatMap((line, index) => {
    const match = line.text.match(
      /\[xmd test\] (fail|pass) test "(.*)" at (.+:\d+:\d+)(?: \(.*\))?$/,
    );
    return match
      ? [{ status: match[1], name: match[2], location: match[3], line: line.number, index }]
      : [];
  });
}
```

A setup signature belongs to the failed install step. A fixture diagnosis needs
the scripted stage error and its submit feedback in the same scenario
diagnostic. A named test failure is a candidate for investigation even when its
cause is unknown.

```js ephemeral eval
function setupSignature(step, text) {
  if (!/\b(install|prepare|setup|set up|layout)\b/i.test(step.name)) {
    return null;
  }
  if (
    /^error: Fail extracting tarball/m.test(text) &&
    /^Failed to install \d+ packages?/m.test(text)
  ) {
    return "tarball extraction";
  }
  if (
    /^TypeError: fetch failed/m.test(text) &&
    /^\s*\[cause\]: Error: .*refused stream before processing/m.test(text)
  ) {
    return "refused download stream";
  }
  if (/^Error: https?:\/\/\S+: HTTP [45]\d\d\b/m.test(text)) {
    return "HTTP download failure";
  }
  return null;
}

function findings(step, lines, bench) {
  const records = scenarios(lines).filter((item) => item.status === "fail");
  if (!records.length) {
    const signature = setupSignature(step, lines.map((line) => line.text).join("\n"));
    const witness = lines.find((line) => /^(?:typeerror|error):/i.test(line.text));
    if (signature) {
      return [{ label: `Setup failure (${signature})`, line: witness?.number }];
    }
    return [{
      label: lines.length ? "Review required" : "Evidence gap (no step log)",
      line: witness?.number,
      excerpt: witness
        ? lines.slice(lines.indexOf(witness), lines.indexOf(witness) + 5)
        : lines.slice(-5),
      unresolved: true,
    }];
  }
  const diagnosticStarts = records.map((record) =>
    records.filter((item) => item.name === record.name).length === 1
      ? lines.findIndex((line) => line.text.trimStart().startsWith(record.name + ":"))
      : -1
  );
  return records.map((record, index) => {
    const start = diagnosticStarts[index];
    let diagnostic = "";
    let excerpt = [];
    if (start >= 0) {
      const end = lines.findIndex((line, i) =>
        i > start &&
        (diagnosticStarts.includes(i) || /\[xmd test\]/.test(line.text))
      );
      excerpt = lines.slice(start, end === -1 ? lines.length : end);
      diagnostic = excerpt.map((line) => line.text).join("\n");
    }
    const fixture = [
      "prompt did not match the active stage",
      "expected",
      "template:",
      "## REPL.Submit",
    ]
      .every((marker) => diagnostic.includes(marker));
    const corroborated = bench &&
      bench.log.includes(`fail test "${record.name}" at ${record.location}`);
    return {
      label: fixture
        ? "Fixture diagnosis (scripted stage prompt mismatch)"
        : "Test candidate (cause needs review)",
      record,
      unresolved: !fixture,
      excerpt: excerpt.length ? excerpt : [lines[record.index]],
      line: start >= 0 ? lines[start].number : record.line,
      bench: corroborated ? bench : undefined,
      checkpoint: diagnostic.match(/Timed out waiting for (?:\d+ matches for )?"([^"]+)"/)?.[1],
    };
  });
}
```

Compare later executions by job name, runner labels and step command.
For a scenario, require the same title and location in the reporter record. When the
retry only prints a passing suite total, report that separately so it cannot
turn into a claimed scenario pass.

```js ephemeral eval
function sameRunner(a, b) {
  return Array.isArray(a.labels) && a.labels.length > 0 &&
    Array.isArray(b.labels) &&
    JSON.stringify([...a.labels].sort()) === JSON.stringify([...b.labels].sort());
}

function comparison(job, step, lines, record) {
  const original = command(lines);
  if (!original) {
    return [];
  }
  return jobs.flatMap((retry) => {
    if (
      retry.run_attempt <= job.run_attempt || retry.name !== job.name ||
      retry.id === job.id || !sameRunner(job, retry)
    ) {
      return [];
    }
    const matches = retry.steps?.filter((candidate) => candidate.name === step.name) ?? [];
    if (
      matches.length !== 1 ||
      !["success", ...failed].includes(matches[0].conclusion)
    ) {
      return [];
    }
    const retryStep = matches[0];
    const passed = retryStep.conclusion === "success";
    const other = stepLines(retry, retryStep);
    if (command(other) !== original) {
      return [];
    }
    const link = `[attempt ${retry.run_attempt}, job ${retry.id}](${runUrl}/job/${retry.id})`;
    const stepOutcome = passed ? "passed" : `concluded ${retryStep.conclusion}`;
    if (!record) {
      return [`Matching step ${stepOutcome} in ${link}.`];
    }
    const witnesses = scenarios(other).filter((item) =>
      item.name === record.name && item.location === record.location
    );
    if (witnesses.length === 1) {
      const [witness] = witnesses;
      const outcome = witness.status === "pass" ? "passed" : "failed";
      return [`Matching scenario ${outcome} in ${link}, log line ${witness.line}.`];
    }
    const before = lines.map((line) => line.text).join("\n").match(
      /\[xmd test\] (\d+) passed \| (\d+) failed/,
    );
    const after = other.find((line) => /\[xmd test\] \d+ passed \| 0 failed/.test(line.text));
    if (
      passed && before && after &&
      Number(after.text.match(/(\d+) passed/)[1]) === Number(before[1]) + Number(before[2])
    ) {
      return [
        `Matching step reported a passing suite in ${link}, log line ${after.number}. Scenario pass evidence is missing.`,
      ];
    }
    return [
      `Matching step ${stepOutcome} in ${link}. Named scenario outcome evidence is missing.`,
    ];
  });
}
```

Render CI-controlled names as plain text. Links are built from the configured
repository and numeric identifiers supplied by GitHub.

```js ephemeral eval
function literal(value) {
  return value.slice(0, 280).replace(/[^\p{L}\p{N} ]/gu, (character) => {
    if (/\s/.test(character) || /[\p{Cc}\p{Cf}]/u.test(character)) {
      return " ";
    }
    return `&#${character.codePointAt(0)};`;
  });
}

const report = [
  `[Selected run ${source.run}, attempt ${source.attempt}](${runUrl}/attempts/${source.attempt}) at \`${source.sha}\``,
  `[Main Health incident #${source.incident}](https://github.com/${repo}/issues/${source.incident})`,
  "",
];
const latestAttempt = Math.max(source.attempt, ...jobs.map((job) => job.run_attempt));
const originals = jobs.filter((job) =>
  failed.includes(job.conclusion) &&
  job.run_attempt <= source.attempt
);
if (!originals.length) {
  report.push("Evidence gap. No failed jobs were available for the incident attempts.");
}

const candidates = [];
for (const job of originals) {
  const citation = `[job ${job.id}](${runUrl}/job/${job.id}), attempt ${job.run_attempt}`;
  const name = literal(job.name);
  if (job.name === "green") {
    report.push(`- **Downstream aggregate** · ${name} · ${citation}`);
    continue;
  }
  const steps = job.steps?.filter((step) => failed.includes(step.conclusion)) ?? [];
  if (!steps.length) {
    report.push(`- **Evidence gap (no failed step recorded)** · ${name} · ${citation}`);
    candidates.push({
      job: job.id,
      attempt: job.run_attempt,
      step: "No failed step recorded",
      scenario: "",
      outcome: job.conclusion,
      lines: [],
      reportIndex: report.length - 1,
    });
  }
  for (const step of steps) {
    const log = stepLines(job, step);
    const bench = job.bench?.find((item) => item.member === benchSteps[step.name]);
    const benchLines = bench
      ? clean(bench.log).split("\n")
        .map((text, index) => ({ number: index + 1, text }))
      : [];
    const fromBench = !scenarios(log).some((item) => item.status === "fail") &&
      scenarios(benchLines).some((item) => item.status === "fail");
    const lines = fromBench ? benchLines : log;
    for (const row of findings(step, lines, bench)) {
      const occurrence = row.record
        ? ` · ${literal(row.record.name)} (${literal(row.record.location)})`
        : "";
      const manifest = row.record &&
        job.bench?.find((item) =>
          item.outcome === "failed" && item.name === row.record.name &&
          item.location === row.record.location
        );
      const benchCitation = row.bench || (fromBench ? bench : manifest);
      const artifact = benchCitation
        ? ` · [bench artifact](${runUrl}/artifacts/${benchCitation.id}) (${
          literal(benchCitation.member)
        })`
        : "";
      const line = row.line ? ` · ${fromBench ? "artifact" : "job log"} line ${row.line}` : "";
      const reportIndex = report.length;
      report.push(
        `- **${row.label}** · ${name} · ${
          literal(step.name)
        }${occurrence} · ${citation}${artifact}${line}`,
      );
      if (row.checkpoint) {
        report.push(`  - Expected checkpoint: ${literal(row.checkpoint)}`);
      }
      if (row.unresolved) {
        const location = /^((?:specs|examples|packages|scripts)\/[\w./-]+\.md):(\d+):\d+$/.exec(
          row.record?.location ?? "",
        );
        const safePath = location && !location[1].split("/").some(
          (part) => part === "." || part === ".." || !part,
        );
        candidates.push({
          job: job.id,
          attempt: job.run_attempt,
          step: step.name,
          outcome: step.conclusion,
          scenario: row.record?.name ?? "",
          path: safePath ? location[1] : undefined,
          anchor: safePath ? Number(location[2]) : undefined,
          lines: row.excerpt ?? [],
          benchLog: fromBench ? bench : undefined,
          manifest,
          reportIndex,
        });
      }
      const comparisons = comparison(job, step, log, row.record);
      report.push(...comparisons.map((item) => "  - " + item));
      if (job.run_attempt < latestAttempt && !comparisons.length) {
        report.push("  - Later attempt present. Matching executed step evidence unavailable.");
      }
    }
  }
}

if (gaps.length) {
  report.push("", "### Evidence gaps", ...[...new Set(gaps)].map((gap) => "- " + gap));
}
report.push(
  "",
  "Review unresolved cases using the cited evidence. Main Health reruns only a first attempt that lost an npm download; other retries and flake-ticket decisions are manual.",
);
```

Each unresolved observation keeps its own attempt, job and evidence. A missing
current listing does not hide the earlier failures already in the report.

```js persist ephemeral eval
const judgments = [];
yield* LiveEvidence.set({ candidates, scenarioSource, capture, report, judgments });
```

<ReviewPrompt source={props.source} repo={props.repo} model={props.model} effort={props.effort} />

```js ephemeral eval
import { withResolvers } from "effection";
import { writeTextFile } from "@effectionx/fs";
import process from "node:process";

try {
  const receipt = process.env.CI_TRIAGE_RECEIPT;
  if (receipt) {
    const attempt = props.source.first;
    const reviewed = judgments.filter((row) => row.attempt === attempt);
    const pending = candidates.filter((row) => row.attempt === attempt).length - reviewed.length;
    if (reviewed.length || (pending && attempt === props.source.attempt)) {
      yield* writeTextFile(receipt, JSON.stringify({
        source: props.source,
        judgments: reviewed.slice(0, 4),
        omitted: Math.max(0, reviewed.length - 4),
        pending,
      }));
    }
  }
  const written = withResolvers();
  const onError = (error) => written.reject(error);
  process.stdout.on("error", onError);
  try {
    process.stdout.write(report.join("\n") + "\n", (error) => {
      if (error) {
        written.reject(error);
      } else {
        written.resolve();
      }
    });
    yield* written.operation;
  } finally {
    process.stdout.off("error", onError);
  }
} catch {
  throw new Error("Could not write the CI triage report.");
}
```

```js eval
const completed = "Triage report written";
```

<Output />
