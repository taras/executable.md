---
required: [source, repo]
props:
  source: { type: object, description: Validated run and incident identity from Main Health }
  repo: { type: string, description: GitHub repository in owner/name form }
  model: { type: string, default: gpt-6-luna, pattern: "^[a-zA-Z0-9][a-zA-Z0-9.-]{0,79}$" }
  effort: { type: string, enum: [none, low, medium, high, xhigh, max], default: low }
---

# Collect the selected attempt

GitHub's run listing gives the latest attempt number. Read the selected
attempt, the incident's failed attempt, and up to four neighboring attempts
in either direction. Fall back to the paginated all-attempt listing when
GitHub cannot provide an attempt's jobs directly.

```js eval
const reading = "CI job and artifact listings";
```

<TempDir as="archiveDirectory" />

The transport streams each command's bytes into memory up to the requested
limit. It reaps the process when the limit or its 30-second deadline is reached.
GitHub CLI receives the caller's authentication environment. Archive commands
receive only the executable search path and produce no extracted files.

```js ephemeral eval
import { createContext, ensure, until, withResolvers } from "effection";
import { timebox } from "@effectionx/timebox";
import { Buffer } from "node:buffer";
import { spawn as spawnChild } from "node:child_process";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";

const LiveEvidence = createContext("main-health.triage.evidence");
const decode = (data) => new TextDecoder().decode(data);

const searchPath = { PATH: process.env.PATH ?? "/usr/bin:/bin" };

function* capture(program, args, limit, { cwd, env = searchPath, input } = {}) {
  const closed = withResolvers();
  let child;
  const onClose = (code) => closed.resolve(code);
  const onError = () => {
    // A program that never started may not report a close.
    if (child.pid === undefined) {
      closed.resolve(null);
    }
  };
  // A program can exit without reading its input; its status is the verdict.
  const onInputError = () => {};
  yield* ensure(function* () {
    if (!child) {
      return;
    }
    try {
      child.stdout.destroy();
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
      }
      yield* closed.operation;
    } finally {
      child.off("close", onClose);
      child.off("error", onError);
      child.stdin?.off("error", onInputError);
    }
  });
  child = spawnChild(program, args, {
    cwd,
    env,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "ignore"],
  });
  child.on("close", onClose);
  child.on("error", onError);
  child.stdin?.on("error", onInputError);
  child.stdin?.end(input);

  const output = child.stdout[Symbol.asyncIterator]();
  const chunks = [];
  let size = 0;
  while (true) {
    const next = yield* until(output.next());
    if (next.done) {
      break;
    }
    size += next.value.length;
    if (size > limit) {
      return undefined;
    }
    chunks.push(next.value);
  }
  return (yield* closed.operation) === 0 ? Buffer.concat(chunks) : undefined;
}

function* bounded(program, args, limit) {
  if (limit <= 0) {
    return undefined;
  }
  const env = program === "gh" ? { ...process.env, OPENAI_API_KEY: "" } : undefined;
  const result = yield* timebox(30_000, () => capture(program, args, limit, { env }));
  return result.timeout ? undefined : result.value;
}

function* startGitHub() {
  const message = "Could not start GitHub CLI for CI evidence.";
  try {
    const help = yield* bounded("gh", ["api", "--help"], 128 * 1024);
    if (help) {
      const flags = decode(help).includes("--allow-escape-sequences")
        ? ["--allow-escape-sequences"]
        : [];
      return (path, limit) => bounded("gh", ["api", ...flags, path], limit);
    }
  } catch {
    // A missing executable and a failed probe have the same operator action.
  }
  throw new Error(message);
}

function* withZip(bytes, read) {
  const path = join(archiveDirectory, "bench.zip");
  yield* until(writeFile(path, bytes));
  const listing = yield* bounded("unzip", ["-Z1", path], 512 * 1024);
  if (listing) {
    const names = decode(listing).split("\n").filter(Boolean);
    yield* read({
      names,
      member(name, limit) {
        if (!/^[A-Za-z0-9./-]+$/.test(name)) {
          throw new Error("Invalid CI archive member.");
        }
        return bounded("unzip", ["-p", path, name], limit);
      },
    });
  }
}
```

```js ephemeral eval
const { source, repo } = props;
const prefix = `repos/${repo}/actions`;
const { run, sha, first, attempt: selected } = source;
const runUrl = `https://github.com/${repo}/actions/runs/${run}`;
const gaps = [];
const mib = 1024 * 1024;
const api = yield* startGitHub();

function* json(path) {
  try {
    const bytes = yield* api(path, 3 * mib);
    return bytes && JSON.parse(decode(bytes));
  } catch {
    return undefined;
  }
}

function* listing(path, field) {
  const rows = [];
  const separator = path.includes("?") ? "&" : "?";
  for (let page = 1; page <= 10; page++) {
    const batch = (yield* json(`${path}${separator}per_page=100&page=${page}`))?.[field];
    if (
      !Array.isArray(batch) ||
      batch.some((item) => !item || typeof item !== "object" || Array.isArray(item))
    ) {
      return undefined;
    }
    rows.push(...batch);
    if (batch.length < 100) {
      return rows;
    }
  }
}

const latest = yield* json(`${prefix}/runs/${run}`);
const known = latest?.id === run && latest.head_sha === sha &&
  Number.isSafeInteger(latest.run_attempt);
const last = known ? Math.max(latest.run_attempt, selected) : selected;
if (!known) {
  gaps.push("Could not check for newer attempts of this CI run.");
}

const attempts = new Set([selected, first]);
for (
  let attempt = Math.max(1, selected - 4);
  attempt <= Math.min(last, selected + 4);
  attempt++
) {
  attempts.add(attempt);
}
if (attempts.size < last) {
  gaps.push("Some attempts fall outside the evidence collection window.");
}

let allJobs;
const jobs = [];
for (const attempt of [...attempts].sort((a, b) => a - b)) {
  let batch = yield* listing(`${prefix}/runs/${run}/attempts/${attempt}/jobs`, "jobs");
  if (!batch) {
    allJobs ??= (yield* listing(`${prefix}/runs/${run}/jobs?filter=all`, "jobs")) ?? [];
    batch = allJobs.filter((job) => job.run_attempt === attempt);
    if (!batch.length) {
      gaps.push(`Job listing unavailable for attempt ${attempt}.`);
      continue;
    }
  }
  if (!batch.length) {
    gaps.push(`No jobs returned for attempt ${attempt}.`);
  }
  for (const job of batch) {
    if (job.run_id !== run || job.run_attempt !== attempt || job.head_sha !== sha) {
      gaps.push(`Job identity did not match attempt ${attempt}.`);
      continue;
    }
    if (!Number.isSafeInteger(job.id) || job.id < 1 || typeof job.name !== "string") {
      gaps.push(`Malformed job identity in attempt ${attempt}.`);
      continue;
    }
    jobs.push(job);
  }
}

const artifacts = yield* listing(`${prefix}/runs/${run}/artifacts`, "artifacts");
if (!artifacts) {
  gaps.push("Could not read the complete list of run artifacts.");
}
```

```js eval
const readingPayloads = "CI job logs and attempt-specific bench evidence";
```

Read the failed jobs and the matching jobs on other attempts. The combined
payload budget is 24 MiB. ZIP members are read by name without extracting
files. Keep log text and case metadata in the live evaluation scope.

```js ephemeral eval
const failed = new Set(["failure", "timed_out", "startup_failure", "action_required"]);
const failing = new Set(jobs.filter((job) => failed.has(job.conclusion)).map((job) => job.name));
const relevant = jobs.filter((job) => failing.has(job.name));
const priority = (job) => job.run_attempt === selected ? 0 : job.run_attempt === first ? 1 : 2;
relevant.sort((a, b) => priority(a) - priority(b));
let budget = 24 * mib;

function* readBytes(path, limit) {
  try {
    return yield* api(path, limit);
  } catch {
    return undefined;
  }
}

function* bench(job) {
  // A lane job uploads under its host and lane; a run from before lanes
  // existed names its one job, and its artifact, by host alone.
  const [, host, lane] = /^REPL bench \(([a-z0-9-]+)(?:, ([a-z0-9-]+))?\)$/.exec(job.name) ?? [];
  if (!host) {
    return;
  }
  const name = `repl-bench-${lane ? `${host}-${lane}` : host}-attempt-${job.run_attempt}`;
  const ids = (artifacts ?? []).filter((item) =>
    item.name === name && item.expired === false && Number.isSafeInteger(item.id) && item.id > 0
  ).map((item) => item.id);
  const records = [];
  if (ids.length === 1 && budget > 0) {
    const [id] = ids;
    const archive = yield* readBytes(`${prefix}/artifacts/${id}/zip`, 48 * mib);
    if (archive) {
      try {
        yield* withZip(archive, function* ({ names, member }) {
          const counts = new Map();
          for (const path of names) {
            counts.set(path, (counts.get(path) ?? 0) + 1);
          }
          for (const log of ["product-specs.log", "example-journeys.log"]) {
            const paths = [log, `.bench/${log}`].filter((path) => counts.has(path));
            if (paths.length === 1 && counts.get(paths[0]) === 1 && budget > 0) {
              const bytes = yield* member(paths[0], Math.min(budget, 3 * mib));
              if (bytes) {
                budget -= bytes.length;
                records.push({ id, member: log, log: decode(bytes) });
              }
            }
          }
          const manifests = [...counts].filter(([path, count]) =>
            count === 1 &&
            /^\.xmd\/test-artifacts\/[A-Za-z0-9.-]+\/(?:child|root)-[0-9]+\.case\.json$/.test(
              path,
            )
          );
          if (manifests.length > 200) {
            gaps.push(
              `Bench case manifest limit reached for [job ${job.id}](${runUrl}/job/${job.id}).`,
            );
          }
          for (const [path] of manifests.slice(0, 200)) {
            if (budget <= 0) {
              break;
            }
            const bytes = yield* member(path, Math.min(budget, 16 * 1024));
            if (bytes) {
              budget -= bytes.length;
              try {
                const { name, location, outcome } = JSON.parse(decode(bytes));
                if (
                  typeof name === "string" && typeof location === "string" && outcome === "failed"
                ) {
                  records.push({ id, member: path, name, location, outcome });
                }
              } catch {
                // A malformed member supplies no evidence.
              }
            }
          }
        });
      } catch {
        // An unreadable archive supplies only the records already read.
      }
    }
  }
  job.bench = records;
  if (!records.length) {
    gaps.push(
      `Bench logs and case manifests unavailable for [job ${job.id}](${runUrl}/job/${job.id}).`,
    );
  }
}

for (const job of relevant) {
  if (job.name === "green") {
    continue;
  }
  const data = yield* readBytes(`${prefix}/jobs/${job.id}/logs`, Math.min(budget, 3 * mib));
  if (data) {
    budget -= data.length;
    job.log = decode(data);
  } else {
    gaps.push(
      `Log unavailable or over the evidence limit for [job ${job.id}](${runUrl}/job/${job.id}).`,
    );
  }
  yield* bench(job);
}
```

```js persist ephemeral eval
function* scenarioSource(path) {
  const record = yield* json(`repos/${repo}/contents/${path}?ref=${sha}`);
  if (
    record?.path !== path || record.encoding !== "base64" || typeof record.content !== "string" ||
    !Number.isSafeInteger(record.size) || record.size < 1 || record.size > 128 * 1024 ||
    record.content.length > 180_000
  ) {
    return undefined;
  }
  try {
    return decode(Uint8Array.from(atob(record.content), (char) => char.charCodeAt(0)));
  } catch {
    return undefined;
  }
}

yield* LiveEvidence.set({ jobs: relevant, gaps, scenarioSource, capture });
```

<Analyze source={props.source} repo={props.repo} model={props.model} effort={props.effort} />

<Output />
