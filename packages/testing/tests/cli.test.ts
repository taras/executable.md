/**
 * CLI integration tests for `xmd test` and `xmd run` (specs/testing-spec.md).
 *
 * Shells out to the CLI under the host runtime with piped stdio, so
 * exit codes and report output are asserted TTY-independently.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { readTextFile, writeTextFile } from "@effectionx/fs";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { join } from "node:path";
import { runCli } from "@executablemd/test-support/launch";

// These runs read fixtures from the repository, so they keep this process's
// working directory and its whole environment.
const RUN = { inheritEnv: true, timeout: 30_000 };

describe("xmd CLI", () => {
  it("test exits 0 and prints the report when every test passes", function* () {
    const result = yield* runCli(
      ["test", "packages/testing/tests/fixtures/passing.md"],
      RUN,
    ).join();
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("**AssertEquals** passed");
    expect(result.stdout).toContain("Regular content stays.");
  });

  it("discovers one Scenario by title and shares bindings across both Then checks", function* () {
    const path = "packages/testing/tests/fixtures/scenario.md";
    const test = yield* runCli(["test", path], RUN).expect();
    expect(test.stderr.match(/pass test "Adding one increases the count"/g)).toHaveLength(1);
    expect(test.stdout.match(/AssertEquals\*\* passed/g)).toHaveLength(2);

    const rendered = yield* runCli(["run", path], RUN).expect();
    expect(rendered.stdout.trim()).toBe(
      [
        "Scenario: Adding one increases the count",
        "  Given: The count starts at two.",
        "  When: Add one.",
        "  Then: The total is three.",
        "  Then: The starting count remains two.",
      ].join("\n"),
    );
  });

  it("reports every missing implementation before effects and contains a real second Then failure", function* () {
    const run = yield* runCli(
      ["test", "packages/testing/tests/fixtures/scenario-failures.md"],
      RUN,
    ).join();
    expect(run.code).toBe(1);
    expect(run.stdout).toContain("Test **Partial implementation** failed");
    expect(run.stdout).toContain("When: Act.; Then 1: First outcome.; Then 2: Second outcome.");
    expect(run.stdout + run.stderr).not.toContain("PARTIAL BODY RAN");
    expect(run.stdout).toContain("Test **Real assertion failure** failed");
    expect(run.stdout).toContain("**AssertEquals** failed");
    expect(run.stdout).toContain(
      "Test **Only the second outcome is missing** failed (error): Missing step implementation: Then 2: The second outcome.",
    );
    expect(run.stdout + run.stderr).not.toContain("FIRST THEN RAN");
    expect(run.stderr).toContain("3 of 4 tests failed");
    expect(run.stderr).toContain('pass test "ordinary sibling"');
  });

  it("rejects steps outside a Scenario and steps in the wrong order", function* () {
    for (const [source, reason] of [
      ['<Then description="An outcome." />', "belongs directly inside <Scenario>"],
      [
        '<Scenario title="Misplaced assertion"><Given description="Start."/><When description="Act."/><Then description="Observe."><Assert slot="unused" expr={false}/></Then></Scenario>',
        "<Then> has no named slots",
      ],
      [
        '<Scenario title="Wrong order"><When description="Act." /></Scenario>',
        "expects a direct <Given>",
      ],
    ]) {
      const run = yield* runCli(["run", "--eval", source], RUN).join();
      expect(run.code).toBe(1);
      expect(run.stderr + run.stdout).toContain(reason);
    }
  });

  it("a formatted Markdown test produces the same report", function* () {
    const source = yield* readTextFile("packages/testing/tests/fixtures/passing.md");
    const cwd = yield* useTempDirectory("xmd-fmt-test-");
    const file = join(cwd, "suite.md");
    yield* writeTextFile(file, source);
    const before = yield* runCli(["test", "suite.md"], { cwd }).expect();
    yield* runCli(["fmt", "suite.md"], { cwd }).expect();
    expect(yield* readTextFile(file)).toBe(
      source.replace("\n<Let ", "\n  <Let ").replace("\n<AssertEquals ", "\n  <AssertEquals "),
    );
    const after = yield* runCli(["test", "suite.md"], { cwd }).expect();
    expect(after.stdout).toBe(before.stdout);
    expect(after.stderr).toBe(before.stderr);
  });

  // The colocated story for a core-owned component. No --include: a
  // built-in resolves from the module graph, not from a search path.
  it("test runs a core component's colocated document with no search path", function* () {
    const result = yield* runCli(
      ["test", "packages/core/src/components/TempDir.test.md"],
      RUN,
    ).join();
    expect(result.code).toBe(0);
    expect(result.stdout).toContain("**AssertStringIncludes** passed");
    expect(result.stdout).toContain("xmd-tempdir-");
  });

  it("test exits 1 and prints the failure diagnostic when a test fails", function* () {
    const result = yield* runCli(
      ["test", "packages/testing/tests/fixtures/failing.md"],
      RUN,
    ).join();
    expect(result.code).toBe(1);
    expect(result.stdout).toContain("**Assert** failed");
    expect(result.stdout).toContain("Test **bad** failed");
    expect(result.stderr).toContain("tests failed");
  });

  // A fixture that owns its inertness. The repository README used to stand in
  // here, and it is executable now (#414): `xmd test` runs a document while it
  // looks for `<Test>` regions, so pointing this case at production
  // documentation made it run whatever that documentation does.
  it("test exits 1 when no tests are discovered", function* () {
    const result = yield* runCli(
      ["test", "packages/testing/tests/fixtures/no-tests.md"],
      RUN,
    ).join();
    expect(result.code).toBe(1);
    expect(result.stderr).toContain("no tests were discovered");
  });

  it("run continues after the advertised ordinary assertion", function* () {
    const result = yield* runCli(
      [
        "run",
        "--eval",
        `<Let as="actual" value={2 + 2} />
<AssertEquals actual={actual} expected={4} />
<Output>Check passed.</Output>`,
      ],
      RUN,
    ).join();
    expect(result.code).toBe(0);
    expect(result.stdout.trim()).toBe("Check passed.");
  });

  it("run fails an assertion with operand diagnostics before later output", function* () {
    const result = yield* runCli(
      [
        "run",
        "--eval",
        '<AssertEquals actual="actual-1066" expected="expected-1066" /><Output>LATER-EFFECT-1066</Output>',
      ],
      RUN,
    ).join();
    expect(result.code).toBe(1);
    expect(result.stdout + result.stderr).toContain("actual-1066");
    expect(result.stdout + result.stderr).toContain("expected-1066");
    expect(result.stdout).not.toContain("LATER-EFFECT-1066");
  });

  it("run skips tests entirely and exits 0", function* () {
    const result = yield* runCli(["run", "packages/testing/tests/fixtures/failing.md"], RUN).join();
    expect(result.code).toBe(0);
    expect(result.stdout).not.toContain("Assert");
    expect(result.stdout).toContain("# Fixture");
  });
});
