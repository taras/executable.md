import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = new URL("../../", import.meta.url);
const path = (relative: string) => fileURLToPath(new URL(relative, root));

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
    yield* writeTextFile(
      join(cwd, "evidence.json"),
      JSON.stringify({
        repo: "owner/project",
        source: { run: 42, attempt: 3, first: 1, sha: "a".repeat(40), incident: 7 },
        gaps: ["Bench manifest unavailable for attempt 2."],
        jobs: [
          job(101, 1, "Test", "failure", [
            "##[group]Run xmd test suite",
            '[xmd test] fail test "Held answer" at bench.test.md:1:1 (error)',
            '[xmd test] fail test "<b>Checkpoint</b>" at bench.test.md:3:1 (error)',
            "Held answer: prompt did not match the active stage",
            "expected template: acknowledgement",
            "actual: ## REPL.Submit",
            '<b>Checkpoint</b>: Timed out waiting for "ready"',
            "[xmd test] 0 passed | 2 failed",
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
        ],
      }),
    );

    const result = yield* exec("deno", {
      cwd,
      arguments: [
        "run",
        "--allow-all",
        "--cached-only",
        "--frozen",
        "--node-modules-dir=none",
        "--config",
        path("deno.json"),
        path("packages/cli/src/deno.ts"),
        "run",
        "--include",
        path("scripts/ci-triage/components"),
        "--raw",
        "--journal",
        "triage.jsonl",
        path("scripts/ci-triage/Triage.md"),
        "--props-evidence",
        "evidence.json",
      ],
    }).expect();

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
    expect(result.stdout).toContain("Bench manifest unavailable for attempt 2.");
    expect(yield* readTextFile(join(cwd, "triage.jsonl"))).toContain("Test candidate");
  });
});
