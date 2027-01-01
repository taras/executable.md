import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { cliRuntime, runtimeModuleBase, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { exists, ensureDir, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { delimiter, join } from "node:path";
import { env, execPath } from "node:process";
import { pathToFileURL, fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);
const path = (relative: string) => fileURLToPath(new URL(relative, root));
const sha = "a".repeat(40);
const token = "TRIAGE_TOKEN_SENTINEL";
const rawLog = "TRIAGE_RAW_LOG_SENTINEL";
const rawMetadata = "TRIAGE_RAW_METADATA_SENTINEL";
const rawArchive = "TRIAGE_RAW_ARCHIVE_SENTINEL";
const prefix = "repos/owner/project/actions";
const bun = cliRuntime() === "bun";
const cli = path(`packages/cli/src/${bun ? "bun" : "deno"}.ts`);

function triageHost(module: string): string[] {
  return bun
    ? runtimeModuleBase(module)
    : [
        "deno",
        "run",
        "--allow-all",
        "--cached-only",
        "--frozen",
        "--node-modules-dir=none",
        "--config",
        "deno.json",
        module,
      ];
}

function* writeLauncher(fixture: string, name: string, line: string) {
  const program = join(fixture, name);
  yield* writeTextFile(program, `#!/bin/sh\n${line}\n`);
  yield* exec("chmod", { arguments: ["+x", program] }).expect();
}

function* writeProgram(fixture: string, name: string, source: string) {
  const script = join(fixture, `${name}.cjs`);
  yield* writeTextFile(script, source);
  const interpreter = bun ? shellQuote(execPath) : "node";
  yield* writeLauncher(fixture, name, `exec ${interpreter} ${shellQuote(script)} "$@"`);
}

function runTriage(
  fixture: string,
  journal: string,
  fail: boolean,
  control?: { mode: string; credential: boolean; attempt?: number },
  attempt = control?.attempt ?? (control ? 1 : 3),
) {
  const [command, ...launch] = triageHost(control ? join(fixture, "control.ts") : cli);
  return exec(shellQuote(command), {
    cwd: path("."),
    env: {
      PATH: [fixture, env.PATH].join(delimiter),
      GH_TOKEN: token,
      CI_TRIAGE_RECEIPT: join(fixture, journal + ".receipt"),
      TRIAGE_TEST_FIXTURE: fixture,
      TRIAGE_TEST_FAIL: fail ? "yes" : "no",
      TRIAGE_TEST_MODE: control?.mode ?? "",
      OPENAI_API_KEY: control?.credential ? "TRIAGE_CONTROL_CREDENTIAL" : "",
    },
    arguments: [
      ...launch,
      "run",
      "--include",
      "scripts/ci-triage/components",
      "--raw",
      "--journal",
      join(fixture, journal),
      "scripts/ci-triage/Triage.md",
      "--props-repo",
      "owner/project",
      "--props-run",
      "42",
      "--props-attempt",
      String(attempt),
      "--props-sha",
      sha,
      "--props-incident",
      "7",
      "--props-first",
      "1",
    ],
  });
}

function* configureGh(fixture: string) {
  if (bun) {
    // First on PATH, so a Bun run that reaches for either runtime fails.
    for (const runtime of ["deno", "node"]) {
      yield* writeLauncher(fixture, runtime, "exit 97");
    }
  }
  yield* writeProgram(
    fixture,
    "gh",
    `const fs = require("node:fs");
const path = require("node:path");
const args = process.argv.slice(2);
const directory = process.env.TRIAGE_TEST_FIXTURE;
if (process.env.GH_TOKEN !== ${JSON.stringify(token)}) process.exit(3);
if (args.join(" ") === "api --help") {
  process.stdout.write("--allow-escape-sequences");
  if (process.env.TRIAGE_TEST_FAIL === "yes") {
    process.stdout.write(process.env.GH_TOKEN);
    process.stderr.write(${JSON.stringify(rawLog)});
    process.exitCode = 17;
  }
} else if (args.length === 3 && args[0] === "api" && args[1] === "--allow-escape-sequences") {
  const archive = new RegExp("^" + ${JSON.stringify(prefix)} + "/artifacts/([0-9]+)/zip$").exec(args[2]);
  if (archive && fs.existsSync(path.join(directory, "artifact-" + archive[1] + ".zip"))) {
    process.stdout.write(fs.readFileSync(path.join(directory, "artifact-" + archive[1] + ".zip")));
  } else {
    const route = JSON.parse(fs.readFileSync(path.join(directory, "routes.json"), "utf8"))[args[2]];
    if (route === undefined) {
      process.stderr.write(process.env.GH_TOKEN);
      process.exitCode = 1;
    } else {
      process.stdout.write(typeof route === "string" ? route : JSON.stringify(route));
    }
  }
} else process.exitCode = 2;
`,
  );
}

function* configureReviewControl(fixture: string) {
  yield* writeTextFile(
    join(fixture, "control.ts"),
    `import { writeFile } from "node:fs/promises";
import process from "node:process";
globalThis.fetch = async (url, options) => {
  const body = JSON.parse(options.body);
  const evidence = JSON.parse(body.input[1].content[0].text);
  if (String(url) !== "https://api.openai.com/v1/responses" ||
      options.headers.authorization !== "Bearer TRIAGE_CONTROL_CREDENTIAL" ||
      body.model !== "gpt-6-luna" || body.reasoning.effort !== "low" ||
      !body.input[0].content[0].text.startsWith("Judge whether the original diagnostic") ||
      body.tools.length || body.tool_choice !== "none" || body.store) {
    throw new Error("Control did not receive a scoped request.");
  }
  const mode = process.env.TRIAGE_TEST_MODE;
  const receipt = process.env.TRIAGE_TEST_FIXTURE + "/provider-called-" + mode;
  if (evidence.references) {
    if (mode === "historical") {
      const previous = evidence.job === 101 && evidence.attempt === 1 &&
        evidence.references.some(row => row.id === "diagnostic-1984" &&
          row.text.includes("Function component Terminal.WaitForText error"));
      const setup = evidence.job === 102 && evidence.attempt === 2 &&
        evidence.references.some(row => row.id === "diagnostic-1" && row.text.includes("unknown install error"));
      const noStep = evidence.job === 103 && evidence.attempt === 2 &&
        evidence.step === "No failed step recorded" && evidence.references.length === 0;
      if (!previous && !setup && !noStep) throw new Error("Mixing original evidence across jobs or attempts.");
      await writeFile(receipt + "-" + evidence.job, "yes");
      const text = JSON.stringify(previous
        ? {diagnosis:"observed-symptom", reference:"diagnostic-1984", hypothesis:null}
        : {diagnosis:"insufficient-evidence", reference:null, hypothesis:null});
      return Response.json({status:"completed",model:"gpt-6-luna",output:[
        {type:"message",role:"assistant",content:[{type:"output_text",text}]}
      ]});
    }
    if (evidence.assertionLine || !["missing","ambiguous"].includes(evidence.exactAssertion) ||
        !evidence.references.some(row => row.id === "diagnostic-1964")) {
      throw new Error("Fallback did not receive the bounded original evidence.");
    }
    await writeFile(receipt, "yes");
    const text = JSON.stringify({diagnosis:"insufficient-evidence",
      reference:mode === "invalid-fallback" ? "diagnostic-999" : "diagnostic-1964",hypothesis:null});
    return Response.json({status:"completed",model:"gpt-6-luna",output:[
      {type:"message",role:"assistant",content:[{type:"output_text",text}]}
    ]});
  }
  if (evidence.log.length !== 1 || evidence.log[0].line !== 1964 ||
      evidence.log[0].text !== 'control: wait failed: Timed out waiting for "Enter closes" in history' ||
      evidence.assertionLine !== 66 || evidence.source.length > 5 ||
      !evidence.source.some(row => row.line === 66 && row.text.includes('WaitForText text="Enter closes"')) ||
      !evidence.source.some(row => row.line === 65 && row.text.includes('Key key="Tab"')) ||
      evidence.source.some(row => row.line === 54)) {
    throw new Error("Control did not receive the bounded exact assertion.");
  }
  await writeFile(receipt, "yes");
  if (mode === "refusal") return Response.json({status:"completed",model:"gpt-6-luna",output:[
    {type:"message",role:"assistant",content:[{type:"refusal",refusal:"private refusal"}]}
  ]});
  if (mode === "auth") return new Response("", {status:401});
  if (mode === "provider") return new Response("", {status:503});
  if (mode === "transport") throw new Error("private transport failure");
  const source = mode === "invalid" ? 65 : 66;
  const diagnosis = mode === "invented" ? "Press Enter to close history" : mode === "inconclusive" ? "insufficient-evidence" : "text-wait-timeout";
  const answer = JSON.stringify({diagnosis,log:1964,source});
  return Response.json({status:"completed",model:"gpt-6-luna-2026-12-01",output:[
    {type:"message",role:"assistant",content:[{type:"output_text",text:answer}]}
  ]});
};
await import(${JSON.stringify(pathToFileURL(cli).href)});
`,
  );

  yield* writeProgram(
    fixture,
    "codex",
    `const args = process.argv.slice(2);
async function main() {
  if (process.env.OPENAI_API_KEY || process.env.GH_TOKEN || !process.env.CODEX_HOME ||
      !args.includes("--ephemeral") || !args.includes("read-only") ||
      args[args.indexOf("--model") + 1] !== "gpt-6-luna") process.exit(3);
  const setting = args.find(value => value.startsWith("model_providers.triage.base_url="));
  const url = JSON.parse(setting.split("=").slice(1).join("="));
  const fs = require("node:fs");
  const evidence = fs.readFileSync(0, "utf8");
  const instructionFile = JSON.parse(args.find(value => value.startsWith("model_instructions_file=")).split("=").slice(1).join("="));
  const response = await fetch(url + "/responses", {method:"POST",
    headers:{authorization:"Bearer " + process.env.TRIAGE_GATEWAY_TOKEN},
    body:JSON.stringify({
      model:"gpt-6-luna", reasoning:{effort:"low"},
      input:[{type:"message",role:"developer",content:[{type:"input_text",text:fs.readFileSync(instructionFile,"utf8")}]},{type:"message",role:"user",content:[{type:"input_text",text:evidence}]}],
      tools:[{type:"function",name:"must_not_reach_provider"}]
    })});
  if (!response.ok) process.exit(2);
  const events = (await response.text()).split("\\n").filter(line => line.startsWith("data: "))
    .map(line => JSON.parse(line.slice(6)));
  const text = events.find(event => event.type === "response.output_text.delta").delta;
  console.log(JSON.stringify({type:"item.completed",item:{type:"agent_message",text}}));
}
main().catch(() => process.exit(4));
`,
  );
  if (env.CI_TRIAGE_CONTROL_CODEX) {
    yield* writeLauncher(fixture, "codex", `exec "${env.CI_TRIAGE_CONTROL_CODEX}" "$@"`);
  }
}

function assertPrivateJournal(journal: string) {
  for (const sentinel of [token, rawLog, rawMetadata, rawArchive, "Held answer", "Bench only"]) {
    expect(journal).not.toContain(sentinel);
  }
  for (const line of journal.trim().split("\n")) {
    expect(typeof JSON.parse(line)).toBe("object");
  }
}

function job(id: number, attempt: number, step: string, conclusion: string, lines: string[]) {
  return {
    id,
    name: step === "Test" ? "REPL bench (linux)" : step,
    run_attempt: attempt,
    conclusion,
    labels: ["ubuntu-latest"],
    steps: [
      {
        name: step,
        conclusion,
        started_at: "2026-01-01T12:00:00Z",
        completed_at: "2026-01-01T12:00:10Z",
      },
    ],
    log: lines.map((line, index) => `2026-01-01T12:00:0${index}Z ${line}`).join("\n"),
  };
}

describe("production CI triage", () => {
  it("cites individual failures and distinguishes a retry suite total from a scenario outcome", function* () {
    const cwd = yield* useTempDirectory("ci-triage-");
    yield* configureGh(cwd);
    const jobs = [
      job(101, 1, "Test", "failure", [
        "##[group]Run xmd test suite",
        '[xmd test] fail test "Held answer" at bench.test.md:1:1 (error)',
        '[xmd test] fail test "<b>Checkpoint</b>" at bench.test.md:3:1 (error)',
        "Held answer: prompt did not match the active stage",
        "expected template: acknowledgement",
        "actual: ## REPL.Submit",
        '<b>Checkpoint</b>: Timed out waiting for "ready"',
        "[xmd test] 0 passed | 2 failed",
        rawLog,
      ]),
      job(102, 2, "Test", "success", [
        "##[group]Run xmd test suite",
        "[xmd test] 2 passed | 0 failed",
      ]),
      job(103, 3, "Test", "success", [
        "##[group]Run xmd test suite",
        '[xmd test] pass test "<b>Checkpoint</b>" at bench.test.md:3:1',
      ]),
      job(104, 1, "Install dependencies", "failure", [
        "##[group]Run bun install",
        "error: Fail extracting tarball",
        "Failed to install 1 package",
      ]),
      job(105, 1, "green", "failure", []),
      job(106, 1, "Run product acceptance through a host terminal", "failure", []),
      job(107, 1, "Oversized logs", "failure", []),
    ];
    jobs[5].name = "REPL bench (archive)";
    const records = jobs.map(({ log: _log, ...record }) => ({
      ...record,
      run_id: 42,
      head_sha: sha,
      ignored: rawMetadata,
    }));
    const routes = {
      [prefix + "/runs/42"]: { id: 42, head_sha: sha, run_attempt: 3 },
      [prefix + "/runs/42/attempts/1/jobs?per_page=100&page=1"]: {
        jobs: Array.from({ length: 100 }, (_, index) => ({
          ...records[0],
          id: 1_000 + index,
          name: "passing page filler",
          conclusion: "success",
        })),
      },
      [prefix + "/runs/42/attempts/1/jobs?per_page=100&page=2"]: {
        jobs: [
          ...records.filter((job) => job.run_attempt === 1),
          { ...records[0], id: 999, head_sha: "b".repeat(40) },
        ],
      },
      [prefix + "/runs/42/jobs?filter=all&per_page=100&page=1"]: { jobs: records },
      [prefix + "/runs/42/attempts/3/jobs?per_page=100&page=1"]: { jobs: [records[2]] },
      [prefix + "/runs/42/artifacts?per_page=100&page=1"]: {
        artifacts: [{ id: 501, name: "repl-bench-archive-attempt-1", expired: false }],
      },
      ...Object.fromEntries(jobs.map((job) => [`${prefix}/jobs/${job.id}/logs`, job.log])),
      [prefix + "/jobs/107/logs"]: rawLog.repeat(210_000),
    };
    yield* writeTextFile(join(cwd, "routes.json"), JSON.stringify(routes));
    yield* ensureDir(join(cwd, ".bench"));
    yield* writeTextFile(
      join(cwd, ".bench/product-specs.log"),
      `[xmd test] fail test "Bench only" at bench.test.md:8:1 (error)\n${rawArchive}\n`,
    );
    yield* exec("zip", {
      cwd,
      arguments: ["-q", "artifact-501.zip", ".bench/product-specs.log"],
    }).expect();

    const result = yield* runTriage(cwd, "triage.jsonl", false).expect();
    const findings = result.stdout.split("\n");
    expect(
      findings.some(
        (line) =>
          line.includes("Fixture diagnosis") &&
          line.includes("Held answer") &&
          line.includes("job 101"),
      ),
    ).toBe(true);
    expect(
      findings.some(
        (line) =>
          line.includes("Test candidate") &&
          line.includes("&#60;b&#62;Checkpoint") &&
          line.includes("job 101"),
      ),
    ).toBe(true);
    expect(result.stdout).not.toContain("<b>Checkpoint</b>");
    expect(
      findings.some(
        (line) =>
          line.includes("attempt 2, job 102") && line.includes("Scenario pass evidence is missing"),
      ),
    ).toBe(true);
    expect(findings.filter((line) => line.includes("Matching scenario passed"))).toHaveLength(1);
    expect(result.stdout).toContain("attempt 3, job 103");
    expect(result.stdout).toContain("Setup failure (tarball extraction)");
    expect(result.stdout).toContain("Downstream aggregate");
    expect(result.stdout).toContain("Job identity did not match attempt 1.");
    expect(result.stdout).not.toContain("job 999");
    expect(result.stdout).toContain("Log unavailable or over the evidence limit for [job 107]");
    expect(
      findings.some((line) => line.includes("Bench only") && line.includes("/artifacts/501")),
    ).toBe(true);
    const journal = yield* readTextFile(join(cwd, "triage.jsonl"));
    expect(journal).toContain("CI job and artifact listings");
    expect(journal).toContain("Triage report written");
    assertPrivateJournal(journal);
  });

  it("reads a failed lane's own artifact beside another lane's on the same host", function* () {
    const cwd = yield* useTempDirectory("ci-triage-lanes-");
    yield* configureGh(cwd);
    const step = "Run product acceptance through a host terminal";
    const lanes = [
      { id: 201, lane: "sidekick", artifact: 601, scenario: "Sidekick lane only" },
      { id: 202, lane: "product", artifact: 602, scenario: "Product lane only" },
      { id: 203, lane: "journeys-3", artifact: 603, scenario: "Third journeys lane only" },
    ];
    const jobs = lanes.map(({ id, lane }) => ({
      ...job(id, 1, step, "failure", [
        "##[group]Run mkdir -p .bench",
        "[xmd test] 0 passed | 1 failed",
      ]),
      name: `REPL bench (ubuntu-latest, ${lane})`,
    }));
    const records = jobs.map(({ log: _log, ...record }) => ({
      ...record,
      run_id: 42,
      head_sha: sha,
    }));
    yield* writeTextFile(
      join(cwd, "routes.json"),
      JSON.stringify({
        [prefix + "/runs/42"]: { id: 42, head_sha: sha, run_attempt: 1 },
        [prefix + "/runs/42/attempts/1/jobs?per_page=100&page=1"]: { jobs: records },
        [prefix + "/runs/42/artifacts?per_page=100&page=1"]: {
          artifacts: [
            { id: 600, name: "repl-bench-ubuntu-latest-attempt-1", expired: false },
            ...lanes.map(({ lane, artifact }) => ({
              id: artifact,
              name: `repl-bench-ubuntu-latest-${lane}-attempt-1`,
              expired: false,
            })),
          ],
        },
        ...Object.fromEntries(jobs.map((job) => [`${prefix}/jobs/${job.id}/logs`, job.log])),
      }),
    );
    for (const { lane, artifact, scenario } of lanes) {
      const directory = join(cwd, lane);
      yield* ensureDir(join(directory, ".bench"));
      yield* writeTextFile(
        join(directory, ".bench/product-specs.log"),
        `[xmd test] fail test "${scenario}" at lane.test.md:8:1 (error)\n`,
      );
      yield* exec("zip", {
        cwd: directory,
        arguments: ["-q", join(cwd, `artifact-${artifact}.zip`), ".bench/product-specs.log"],
      }).expect();
    }

    const result = yield* runTriage(cwd, "lanes.jsonl", false, undefined, 1).expect();
    const findings = result.stdout.split("\n");

    for (const { id, lane, artifact, scenario } of lanes) {
      const cited = findings.filter((line) => line.includes(scenario));
      expect(cited.length).toBeGreaterThan(0);
      for (const line of cited) {
        expect(line).toContain(
          `REPL bench &#40;ubuntu&#45;latest&#44; ${lane.replaceAll("-", "&#45;")}&#41;`,
        );
        expect(line).toContain(`job ${id}`);
        expect(line).toContain(`/artifacts/${artifact})`);
      }
    }
    expect(result.stdout).not.toContain("/artifacts/600");
    expect(result.stdout).not.toContain("Bench logs and case manifests unavailable");
  });

  it("keeps source attribution and a safe receipt when collection cannot start", function* () {
    const cwd = yield* useTempDirectory("ci-triage-failure-");
    yield* configureGh(cwd);
    const result = yield* runTriage(cwd, "failure.jsonl", true).join();
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("Could not start GitHub CLI for CI evidence.");
    const journal = yield* readTextFile(join(cwd, "failure.jsonl"));
    expect(journal).toContain("owner/project");
    expect(journal).toContain("CI job and artifact listings");
    expect(journal).not.toContain("Triage report written");
    assertPrivateJournal(journal);
  });
  it("requires a real prompt round trip for an unresolved case and skips known signatures", function* () {
    const cwd = yield* useTempDirectory("ci-triage-judgment-");
    yield* configureGh(cwd);
    yield* configureReviewControl(cwd);
    const path = "specs/control.test.md";
    const log = [
      '[xmd test] fail test "control" at specs/control.test.md:27:1 (error)',
      'control: wait failed: Timed out waiting for "Enter closes" in history',
    ];
    function* routes(known: boolean, witness = "present") {
      const rows = Array.from({ length: 71 }, () => "");
      rows[26] = '<Test name="control">';
      rows[53] = '<ReplBench.Key key="Tab" />';
      rows[54] = "<ReplBench.WaitForText text={otherRegionText} />";
      rows[63] = '<ReplBench.Region name="history">';
      rows[64] = '<ReplBench.Key key="Tab" />';
      rows[65] = witness === "missing" ? "" : '<ReplBench.WaitForText text="Enter closes" />';
      rows[66] =
        witness === "ambiguous"
          ? '<ReplBench.WaitForText text="Enter closes" />'
          : witness === "dynamic"
            ? "<ReplBench.WaitForText text={sameRegionText} />"
            : "";
      rows[67] = "</ReplBench.Region>";
      rows[68] = "</Test>";
      rows[69] = '<Test name="neighbor">';
      rows[70] = '<ReplBench.WaitForText text="Enter closes" />';
      rows.push("</Test>");
      const scenario = rows.join("\n");
      const failed = known
        ? job(101, 1, "Install dependencies", "failure", [
            "error: Fail extracting tarball",
            "Failed to install 1 package",
          ])
        : job(101, 1, "Test", "failure", log);
      yield* writeTextFile(
        join(cwd, "routes.json"),
        JSON.stringify({
          [prefix + "/runs/42"]: { id: 42, head_sha: sha, run_attempt: 1 },
          [prefix + "/runs/42/attempts/1/jobs?per_page=100&page=1"]: {
            jobs: [{ ...failed, log: undefined, run_id: 42, head_sha: sha }],
          },
          [prefix + "/runs/42/artifacts?per_page=100&page=1"]: { artifacts: [] },
          [prefix + "/jobs/101/logs"]: known ? failed.log : "\n".repeat(1962) + failed.log,
          [`repos/owner/project/contents/${path}?ref=${sha}`]: {
            path,
            encoding: "base64",
            size: scenario.length,
            content: btoa(scenario),
          },
        }),
      );
    }

    yield* routes(true);
    const known = yield* runTriage(cwd, "known.jsonl", false, {
      mode: "known",
      credential: true,
    }).expect();
    expect(known.stdout).toContain("Setup failure (tarball extraction)");
    expect(yield* exists(join(cwd, "provider-called-known"))).toBe(false);

    for (const witness of ["missing", "ambiguous", "dynamic"]) {
      yield* routes(false, witness);
      const result = yield* runTriage(cwd, witness + "-witness.jsonl", false, {
        mode: witness + "-witness",
        credential: true,
      }).expect();
      expect(result.stdout).toContain("Insufficient evidence to diagnose");
      expect(yield* exists(join(cwd, "provider-called-" + witness + "-witness"))).toBe(true);
    }

    yield* routes(false, "missing");
    const invalidFallback = yield* runTriage(cwd, "invalid-fallback.jsonl", false, {
      mode: "invalid-fallback",
      credential: true,
    }).expect();
    expect(yield* exists(join(cwd, "provider-called-invalid-fallback"))).toBe(true);
    expect(invalidFallback.stdout).toContain("provider returned no validated diagnosis");
    expect(invalidFallback.stdout).not.toContain("diagnostic-999");

    yield* routes(false);
    const missing = yield* runTriage(cwd, "missing.jsonl", false, {
      mode: "missing",
      credential: false,
    }).expect();
    expect(JSON.parse(yield* readTextFile(join(cwd, "missing.jsonl.receipt")))).toMatchObject({
      judgments: [],
      pending: 1,
    });
    expect(missing.stdout).toContain("missing credential (OPENAI_API_KEY)");
    expect(yield* exists(join(cwd, "provider-called-missing"))).toBe(false);

    for (const mode of [
      "refusal",
      "auth",
      "provider",
      "transport",
      "invalid",
      "invented",
      "inconclusive",
      "accepted",
    ]) {
      const result = yield* runTriage(cwd, mode + ".jsonl", false, {
        mode,
        credential: true,
      }).expect();
      expect(result.stdout).toContain("Test candidate");
      expect(yield* exists(join(cwd, "provider-called-" + mode))).toBe(true);
      if (mode === "accepted") {
        expect(JSON.parse(yield* readTextFile(join(cwd, mode + ".jsonl.receipt")))).toMatchObject({
          source: { run: 42, attempt: 1, incident: 7 },
          judgments: [
            { model: "gpt-6-luna-2026-12-01", job: 101, line: 1964, diagnosis: "observed" },
          ],
          pending: 0,
        });
        expect(result.stdout).toContain("Codex judgment (gpt-6-luna-2026-12-01, low)");
        expect(result.stdout).toContain(
          "Timed out waiting for the literal text “Enter closes” in the history region. The cause is undetermined.",
        );
        expect(result.stdout).toContain("[Job 101, log line 1964]");
        expect(result.stdout).toContain("specs/control.test.md#L66");
        expect(result.stdout).not.toContain("to close history");
      } else if (mode === "inconclusive") {
        expect(result.stdout).toContain("The supplied evidence did not support a diagnosis.");
        expect(result.stdout).not.toContain("The cause is undetermined.");
      } else {
        const status = {
          refusal: "provider refusal",
          auth: "provider credential error",
          provider: "provider error",
          transport: "transport error",
        };
        expect(result.stdout).toContain(
          Object.entries(status).find(([name]) => name === mode)?.[1] ??
            "provider returned no validated diagnosis",
        );
        expect(result.stdout).not.toContain("Codex judgment");
      }
      const journal = yield* readTextFile(join(cwd, mode + ".jsonl"));
      for (const privateText of [
        "TRIAGE_CONTROL_CREDENTIAL",
        "Judge whether the original diagnostic",
        "Enter closes",
        "Press Enter to close history",
      ]) {
        expect(journal).not.toContain(privateText);
      }
      assertPrivateJournal(journal);
    }
  });
  it("reviews a formerly skipped production diagnostic and an unknown setup failure on earlier attempts", function* () {
    const cwd = yield* useTempDirectory("ci-triage-prior-attempt-");
    yield* configureGh(cwd);
    yield* configureReviewControl(cwd);
    const scenario = "Detailed activity follows the component that entered";
    const failure = job(101, 1, "Test", "failure", [
      `[xmd test] fail test "${scenario}" at specs/sidekick.test.md:1110:1 (error)`,
      `${scenario}: Function component TempDir error: Function component XMD.Build error: Function component XMD.Repl error: Function component Terminal.WaitForText error: wait failed: Timed out waiting for "Round 1 · ● running" in viewport`,
    ]);
    const setup = job(102, 2, "Install dependencies", "failure", ["Error: unknown install error"]);
    const noStep = job(103, 2, "No steps in listing", "failure", []);
    yield* writeTextFile(
      join(cwd, "routes.json"),
      JSON.stringify({
        [prefix + "/runs/42"]: { id: 42, head_sha: sha, run_attempt: 3 },
        [prefix + "/runs/42/attempts/1/jobs?per_page=100&page=1"]: {
          jobs: [{ ...failure, log: undefined, run_id: 42, head_sha: sha }],
        },
        [prefix + "/runs/42/attempts/2/jobs?per_page=100&page=1"]: {
          jobs: [
            { ...setup, log: undefined, run_id: 42, head_sha: sha },
            { ...noStep, log: undefined, steps: [], run_id: 42, head_sha: sha },
          ],
        },
        [prefix + "/runs/42/artifacts?per_page=100&page=1"]: { artifacts: [] },
        [prefix + "/jobs/101/logs"]: "\n".repeat(1982) + failure.log,
        [prefix + "/jobs/102/logs"]: setup.log,
      }),
    );
    const result = yield* runTriage(cwd, "historical.jsonl", false, {
      mode: "historical",
      credential: true,
      attempt: 3,
    }).expect();
    expect(result.stdout).toContain("Job listing unavailable for attempt 3");
    expect(result.stdout).toContain("for attempt 1: Observed diagnostic");
    expect(result.stdout).toContain("[Job 101, log line 1984]");
    expect(result.stdout).toContain("for attempt 2: Insufficient evidence");
    expect(yield* exists(join(cwd, "provider-called-historical-101"))).toBe(true);
    expect(yield* exists(join(cwd, "provider-called-historical-102"))).toBe(true);
    expect(yield* exists(join(cwd, "provider-called-historical-103"))).toBe(true);
    expect(result.stdout).toContain("for attempt 2: Insufficient evidence to diagnose. [Job 103]");
    const journal = yield* readTextFile(join(cwd, "historical.jsonl"));
    expect(journal).not.toContain("unknown install error");
    expect(journal).not.toContain("Detailed activity follows the component that entered");
    expect(journal).not.toContain("TRIAGE_CONTROL_CREDENTIAL");
  });
});
