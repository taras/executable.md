import matter from "gray-matter";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import type { Operation } from "effection";
import { readTextFile } from "@effectionx/fs";

import { compileArguments } from "../lib/compile.ts";
import {
  preparationArguments,
  RELEASE_ENTRYPOINT,
  RELEASE_TARGET,
  RELEASE_TARGETS,
} from "../lib/release-targets.ts";
import { RELEASE_TARGETS as PUBLISHED_TARGETS } from "../../packages/cli/src/release-targets.ts";

const RELEASE_WORKFLOW = new URL("../../.github/workflows/release.yml", import.meta.url);
const REHEARSAL_WORKFLOW = new URL(
  "../../.github/workflows/bun-release-rehearsal.yml",
  import.meta.url,
);

/** The reusable pipeline a tag builds its executables through, as a caller spells it. */
const REHEARSAL_CALL = "./.github/workflows/bun-release-rehearsal.yml";

/** The one command every published executable is built by, as a workflow spells it. */
const BUILD_COMMAND = "scripts/build-bun.ts";

/** The Actions artifact the rehearsal assembles and a release promotes unchanged. */
const ASSEMBLED_ARTIFACT = "bun-release-rehearsal";

/** The reviewed immutable commit for `actions/attest` v4.2.2. */
const ATTEST_ACTION = "actions/attest@1e69f48acb82d1966a394da916b4c1698aa569d6";

/**
 * The rehearsal's candidate matrix keeps the list GitHub fans out over; this
 * module keeps the flags each of those targets prepares with. Neither is
 * generated from the other, so the two have to be held equal by test — a target
 * added to one alone is either a job that cannot prepare or a mapping nothing
 * uses.
 */
function* matrixTargets(): Operation<string[]> {
  return (yield* candidateMatrix()).map((row) => row.target);
}

/** Each matrix member's `artifact:`, as the build names the file it uploads. */
function* matrixArtifacts(): Operation<string[]> {
  return (yield* candidateMatrix()).map((row) => row.artifact);
}

/** Executable lines only: a comment naming a command runs nothing. */
function* commands(url: URL): Operation<string[]> {
  return (yield* readTextFile(url))
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"));
}

interface Step {
  continueOnError?: boolean;
  if?: string;
  run?: string;
  uses?: string;
  with?: Record<string, unknown>;
}

interface Job {
  needs?: string;
  permissions?: Record<string, string>;
  matrix: ReleasePair[];
  steps: Step[];
  uses?: string;
  with?: Record<string, string>;
}

interface ReleasePair {
  target: string;
  artifact: string;
}

interface Workflow {
  label: string;
  on: Record<string, unknown>;
  permissions: Record<string, string>;
  jobs: Record<string, Job>;
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} is not an object`);
  }
  return Object.fromEntries(Object.entries(value));
}

function string(value: unknown, label: string): string {
  if (typeof value !== "string") {
    throw new Error(`${label} is not a string`);
  }
  return value;
}

function boolean(value: unknown, label: string): boolean {
  if (typeof value !== "boolean") {
    throw new Error(`${label} is not a boolean`);
  }
  return value;
}

function stringRecord(value: unknown, label: string): Record<string, string> {
  return Object.fromEntries(
    Object.entries(object(value, label)).map(([key, entry]) => [
      key,
      string(entry, `${label}.${key}`),
    ]),
  );
}

function steps(value: unknown, label: string): Step[] {
  if (!Array.isArray(value)) {
    throw new Error(`${label} is not an array`);
  }
  return value.map((entry, index) => {
    const step = object(entry, `${label}[${index}]`);
    return {
      continueOnError:
        "continue-on-error" in step
          ? boolean(step["continue-on-error"], `${label}[${index}].continue-on-error`)
          : undefined,
      if: "if" in step ? string(step.if, `${label}[${index}].if`) : undefined,
      run: "run" in step ? string(step.run, `${label}[${index}].run`) : undefined,
      uses: "uses" in step ? string(step.uses, `${label}[${index}].uses`) : undefined,
      with: "with" in step ? object(step.with, `${label}[${index}].with`) : undefined,
    };
  });
}

/**
 * A matrix job's target/artifact pairs, and an empty list for a job without a
 * matrix — a reusable-workflow call carries neither a matrix nor steps.
 */
function matrix(value: unknown, label: string): ReleasePair[] {
  if (!("strategy" in object(value, label))) {
    return [];
  }
  const strategy = object(object(value, label).strategy, `${label}.strategy`);
  const include = object(strategy.matrix, `${label}.strategy.matrix`).include;
  const rows = `${label}.strategy.matrix.include`;
  if (!Array.isArray(include)) {
    throw new Error(`${rows} is not an array`);
  }
  return include.map((entry, index) => {
    const row = object(entry, `${rows}[${index}]`);
    return {
      target: string(row.target, `${rows}[${index}].target`),
      artifact: string(row.artifact, `${rows}[${index}].artifact`),
    };
  });
}

function job(value: unknown, label: string): Job {
  const record = object(value, label);
  return {
    needs: "needs" in record ? string(record.needs, `${label}.needs`) : undefined,
    permissions:
      "permissions" in record
        ? stringRecord(record.permissions, `${label}.permissions`)
        : undefined,
    matrix: matrix(record, label),
    steps: "steps" in record ? steps(record.steps, `${label}.steps`) : [],
    uses: "uses" in record ? string(record.uses, `${label}.uses`) : undefined,
    with: "with" in record ? stringRecord(record.with, `${label}.with`) : undefined,
  };
}

/**
 * The workflow read as YAML rather than as text: an assertion over the parsed
 * steps cannot be satisfied by a comment or by prose that happens to name the
 * action.
 */
function* workflowAt(url: URL, label: string): Operation<Workflow> {
  const source = yield* readTextFile(url);
  const document = object(matter(`---\n${source}\n---`).data, label);
  const jobs = object(document.jobs, `${label}.jobs`);
  return {
    label,
    on: object(document.on, `${label}.on`),
    permissions: stringRecord(document.permissions, `${label}.permissions`),
    jobs: Object.fromEntries(
      Object.entries(jobs).map(([id, value]) => [id, job(value, `${label}.jobs.${id}`)]),
    ),
  };
}

function* releaseWorkflow(): Operation<Workflow> {
  return yield* workflowAt(RELEASE_WORKFLOW, "release.yml");
}

function* rehearsalWorkflow(): Operation<Workflow> {
  return yield* workflowAt(REHEARSAL_WORKFLOW, "bun-release-rehearsal.yml");
}

/** The matrix that builds the five executables, wherever a release reaches it. */
function* candidateMatrix(): Operation<ReleasePair[]> {
  return jobOf(yield* rehearsalWorkflow(), "candidate").matrix;
}

function jobOf(workflow: Workflow, id: string): Job {
  const found = workflow.jobs[id];
  if (found === undefined) {
    throw new Error(`${workflow.label}.jobs.${id} is missing`);
  }
  return found;
}

function attestations(job: Job): Step[] {
  return job.steps.filter((step) => step.uses?.startsWith("actions/attest@") === true);
}

function stepIndex(job: Job, match: (step: Step) => boolean): number {
  return job.steps.findIndex(match);
}

describe("the release matrix and its mapping", () => {
  it("map exactly onto each other", function* () {
    expect([...(yield* matrixTargets())].sort()).toEqual(Object.keys(RELEASE_TARGETS).sort());
  });

  it("is not vacuous", function* () {
    expect((yield* matrixTargets()).length).toBe(5);
  });

  it("compiles its representative target as one of the matrix members", function* () {
    expect(yield* matrixTargets()).toContain(RELEASE_TARGET);
  });
});

/**
 * The shipped table is the one map, and the build matrix is held to it.
 *
 * `xmd upgrade` asks that table which artifact this machine's binary is called;
 * the matrix names the file each job uploads. Two maps would let a release
 * publish `xmd-aarch64-apple-darwin` while a self-upgrade asked for something
 * else, and the failure would appear only on the platform nobody tested on.
 */
describe("the shipped release-target table", () => {
  it("carries every matrix target with the platform it runs on", function* () {
    expect(
      PUBLISHED_TARGETS.map((row) => `${row.target} ${row.platform}/${row.architecture}`),
    ).toEqual([
      "aarch64-apple-darwin darwin/arm64",
      "x86_64-apple-darwin darwin/x64",
      "x86_64-unknown-linux-gnu linux/x64",
      "aarch64-unknown-linux-gnu linux/arm64",
      "x86_64-pc-windows-msvc win32/x64",
    ]);
  });

  it("pairs every target with its own uploaded artifact", function* () {
    const byTarget = (left: ReleasePair, right: ReleasePair) =>
      left.target.localeCompare(right.target);
    const published = PUBLISHED_TARGETS.map(({ target, artifact }) => ({ target, artifact }));
    expect((yield* candidateMatrix()).sort(byTarget)).toEqual(published.sort(byTarget));
  });

  it("names exactly the artifacts the build uploads, Windows suffix included", function* () {
    const published = PUBLISHED_TARGETS.map((row) => row.artifact).sort();
    expect(published).toEqual([...(yield* matrixArtifacts())].sort());
    expect(published).toContain("xmd-x86_64-pc-windows-msvc.exe");
    // One `.exe`, and it is the Windows one: a suffix on any other row would
    // make a macOS or Linux upgrade ask for a file no job ever produced.
    expect(published.filter((artifact) => artifact.endsWith(".exe"))).toEqual([
      "xmd-x86_64-pc-windows-msvc.exe",
    ]);
  });

  it("is the table the preparation flags are derived from", function* () {
    // Not a second copy held equal by test: `scripts/lib/release-targets.ts`
    // builds its record from this one, and this asserts what that derivation
    // produces rather than a list somebody typed twice.
    expect(Object.keys(RELEASE_TARGETS)).toEqual(PUBLISHED_TARGETS.map((row) => row.target));
    for (const row of PUBLISHED_TARGETS) {
      expect({ target: row.target, platform: RELEASE_TARGETS[row.target] }).toEqual({
        target: row.target,
        platform: { os: row.platform, arch: row.architecture },
      });
    }
  });
});

describe("preparationArguments", () => {
  /** The mapping the ruling fixed, read back through the argv it produces. */
  it("carries each target's os and arch", function* () {
    const mapped = Object.keys(RELEASE_TARGETS).map((target) => {
      const argv = preparationArguments(target);
      return `${target} ${argv[argv.indexOf("--os") + 1]}/${argv[argv.indexOf("--arch") + 1]}`;
    });

    expect(mapped).toEqual([
      "aarch64-apple-darwin darwin/arm64",
      "x86_64-apple-darwin darwin/x64",
      "x86_64-unknown-linux-gnu linux/x64",
      "aarch64-unknown-linux-gnu linux/arm64",
      "x86_64-pc-windows-msvc win32/x64",
    ]);
  });

  it("prepares exactly, and in full", function* () {
    expect(preparationArguments("x86_64-pc-windows-msvc")).toEqual([
      "install",
      "--entrypoint",
      "--node-modules-dir=none",
      "--frozen",
      "--os",
      "win32",
      "--arch",
      "x64",
      RELEASE_ENTRYPOINT,
    ]);
  });

  /**
   * The isolation, per target: preparation adds to the Deno cache and leaves the
   * host `node_modules` alone. `verify:clean` proves it empirically; this fails
   * the moment the flag is dropped.
   */
  it("never manages node_modules, for any target", function* () {
    for (const target of Object.keys(RELEASE_TARGETS)) {
      expect(preparationArguments(target)).toContain("--node-modules-dir=none");
      expect(preparationArguments(target)).toContain("--frozen");
    }
  });

  it("refuses an unknown target by naming the ones it knows", function* () {
    let failure: unknown;
    try {
      preparationArguments("sparc-sun-solaris");
    } catch (error) {
      failure = error;
    }

    expect(String(failure)).toContain("unknown release target");
    for (const target of Object.keys(RELEASE_TARGETS)) {
      expect(String(failure)).toContain(target);
    }
  });
});

/**
 * The canonical Deno compile is still the one `deno task build` and
 * `verify:clean` go through, and its isolation is read from the arguments
 * rather than from a workflow command line.
 */
describe("the canonical compile command", () => {
  it("compiles its target under the isolation flags", function* () {
    const argv = compileArguments({ target: RELEASE_TARGET, output: "dist/xmd-release" });

    for (const flag of ["--node-modules-dir=none", "--cached-only", "--frozen"]) {
      expect({ flag, present: argv.includes(flag) }).toEqual({ flag, present: true });
    }
    expect(argv[argv.indexOf("--target") + 1]).toBe(RELEASE_TARGET);
    expect(argv[argv.length - 1]).toBe(RELEASE_ENTRYPOINT);
  });
});

/**
 * A release builds nothing of its own. The executables it publishes are the ones
 * the rehearsal pipeline built natively per target, smoked, ran without a
 * JavaScript runtime on PATH, and checked against the shipped table — on this
 * tag's revision, in this run. A compile of its own would publish bytes none of
 * that examined.
 */
describe("release.yml builds through the rehearsal pipeline", () => {
  it("calls the rehearsal workflow from the tagged revision", function* () {
    const build = jobOf(yield* releaseWorkflow(), "build");

    expect(build.uses).toBe(REHEARSAL_CALL);
    expect(build.needs).toBe("preflight");
  });

  /**
   * The version the manifests were just checked against, not a second strip of
   * the ref: the rehearsal asserts every executable reports it, so a release
   * that passed its own gate on one number and rehearsed another would publish
   * binaries that disagree with the tag.
   */
  it("rehearses the version its own gate validated", function* () {
    const workflow = yield* releaseWorkflow();
    const preflight = jobOf(workflow, "preflight");
    const gate = stepIndex(
      preflight,
      (step) => step.run?.includes("for manifest in packages/*/deno.json") === true,
    );
    const emit = stepIndex(preflight, (step) => step.run?.includes("GITHUB_OUTPUT") === true);

    expect(jobOf(workflow, "build").with).toEqual({
      version: "${{ needs.preflight.outputs.version }}",
    });
    // After the refusal, so a tag the manifests do not declare emits no version
    // for anything downstream to build.
    expect(gate).toBeGreaterThan(-1);
    expect(emit).toBeGreaterThan(gate);
    expect(preflight.steps[emit]?.run).toContain("version=${TAG#v}");
  });

  /**
   * Least privilege across the call: the rehearsal is read-only in its own file
   * and the calling job caps it there as well, so no job that builds an
   * executable can attest one or touch a release.
   */
  it("keeps every write scope out of the pipeline it calls", function* () {
    expect(jobOf(yield* releaseWorkflow(), "build").permissions).toEqual({ contents: "read" });
    expect((yield* rehearsalWorkflow()).permissions).toEqual({ contents: "read" });
  });

  it("leaves the rehearsal runnable on its own as well", function* () {
    const triggers = (yield* rehearsalWorkflow()).on;

    expect(Object.keys(triggers).sort()).toEqual(["workflow_call", "workflow_dispatch"]);
    for (const trigger of ["workflow_call", "workflow_dispatch"]) {
      const inputs = object(object(triggers[trigger], trigger).inputs, `${trigger}.inputs`);
      const version = object(inputs.version, `${trigger}.inputs.version`);

      expect(Object.keys(inputs)).toEqual(["version"]);
      expect({ trigger, required: version.required, type: version.type }).toEqual({
        trigger,
        required: true,
        type: "string",
      });
    }
  });

  /**
   * The documentation smoke used to reach one matrix member, because a
   * cross-compiled binary cannot be run by the job that produced it. Every
   * candidate is now built on its own native runner, so each one is asked
   * whether its packaged assets are there — and none of them reaches the
   * assembled artifact without answering.
   */
  it("smokes every candidate's packaged documentation before it is kept", function* () {
    const candidate = jobOf(yield* rehearsalWorkflow(), "candidate");
    const smoke = stepIndex(
      candidate,
      (step) => step.run?.includes("scripts/smoke-documentation.ts") === true,
    );
    const upload = stepIndex(
      candidate,
      (step) => step.uses?.startsWith("actions/upload-artifact@") === true,
    );

    expect(smoke).toBeGreaterThan(-1);
    expect(candidate.steps[smoke]?.if).toBeUndefined();
    expect(upload).toBeGreaterThan(smoke);
    // The binary this job just built, not whatever `dist/xmd` a task left.
    expect(candidate.steps[smoke]?.run).toContain('scripts/smoke-documentation.ts "$artifact"');
  });

  it("builds the published executables nowhere else", function* () {
    const release = (yield* commands(RELEASE_WORKFLOW)).join("\n");
    const rehearsal = (yield* commands(REHEARSAL_WORKFLOW)).join("\n");

    expect(rehearsal).toContain(BUILD_COMMAND);
    expect(release).not.toContain(BUILD_COMMAND);
    expect(release).not.toContain("scripts/compile.ts");
    expect(release).not.toContain("deno compile");
  });
});

/**
 * Promotion, not reproduction: the release job takes the one assembled artifact
 * by name and publishes those exact bytes.
 */
describe("release.yml release promotion", () => {
  it("promotes only the artifact the rehearsal assembled", function* () {
    const assemble = jobOf(yield* rehearsalWorkflow(), "assemble");
    const uploads = assemble.steps.filter(
      (step) => step.uses?.startsWith("actions/upload-artifact@") === true,
    );
    const download = jobOf(yield* releaseWorkflow(), "release").steps.filter(
      (step) => step.uses?.startsWith("actions/download-artifact@") === true,
    );

    expect(uploads.map((step) => step.with?.name)).toEqual([ASSEMBLED_ARTIFACT]);
    // By name, and exactly once: the same run also holds the per-target
    // candidates and the transfer packets, and a nameless download would merge
    // every one of them into the published files.
    expect(download.length).toBe(1);
    expect(download[0]?.with?.name).toBe(ASSEMBLED_ARTIFACT);
  });

  /**
   * The received set is checked against the shipped table rather than trusted:
   * the artifact's own membership check ran under a read-only job, and this is
   * the gate standing in front of publication.
   */
  it("admits exactly the asset set the shipped table names", function* () {
    const release = jobOf(yield* releaseWorkflow(), "release");
    const verify = release.steps[
      stepIndex(release, (step) => step.run?.includes("sha256sum --check --strict") === true)
    ];

    expect(verify?.run).toContain("packages/cli/src/release-targets.ts");
    expect(verify?.run).toContain("diff -u");
  });

  it("publishes the binaries and the checksums under their existing names", function* () {
    const release = jobOf(yield* releaseWorkflow(), "release");
    const publish = release.steps.find(
      (step) => step.uses?.startsWith("softprops/action-gh-release@") === true,
    );

    expect(string(publish?.with?.files, "publish.with.files").split("\n").filter(Boolean)).toEqual([
      "dist/xmd-*",
      "dist/checksums.txt",
    ]);
    expect(publish?.with?.fail_on_unmatched_files).toBe(true);
    expect(publish?.with?.tag_name).toBe("${{ github.ref_name }}");
  });
});

/**
 * GitHub holds build provenance for each released binary, and the workflow is
 * the only place that says so. One step covers all five, because the subjects
 * come from the checksum set the same job proved byte-exact.
 */
describe("release.yml binary attestation", () => {
  it("grants the scopes an attestation is minted and published with", function* () {
    const { permissions } = yield* releaseWorkflow();

    for (const scope of ["contents", "id-token", "attestations"]) {
      expect({ scope, granted: permissions[scope] }).toEqual({ scope, granted: "write" });
    }
  });

  it("attests once for the whole release, at the reviewed pin", function* () {
    const attested = attestations(jobOf(yield* releaseWorkflow(), "release"));

    expect(attested.length).toBe(1);
    expect(attested[0]?.uses).toEqual(ATTEST_ACTION);
  });

  /**
   * Exact inputs, not merely the presence of a subject: the default mode signs
   * SLSA build provenance and publishes it to GitHub's attestation API, which a
   * registry push, a renamed subject, or a custom predicate would silently
   * replace. The subject list is the verified checksum file, so every published
   * executable is a subject and `checksums.txt` — the list itself, not a
   * released artifact anybody verifies provenance for — is not.
   */
  it("attests every executable the verified checksum set names, and nothing else", function* () {
    const [attest] = attestations(jobOf(yield* releaseWorkflow(), "release"));

    expect(stringRecord(attest?.with, "attestation.with")).toEqual({
      "subject-checksums": "dist/checksums.txt",
    });
  });

  it("cannot be softened into a warning", function* () {
    const [attest] = attestations(jobOf(yield* releaseWorkflow(), "release"));

    expect(attest?.if).toBeUndefined();
    expect(attest?.continueOnError).not.toBe(true);
  });

  /**
   * Position is the whole guarantee. `subject-checksums` reads its digests from
   * the file rather than re-hashing the executables, so attesting before the
   * verification would sign a subject list nothing had checked against the
   * bytes; attesting after the publish leaves an unattested binary already a
   * release asset.
   */
  it("attests after the checksums are verified and before the publish", function* () {
    const release = jobOf(yield* releaseWorkflow(), "release");
    const verify = stepIndex(
      release,
      (step) => step.run?.includes("sha256sum --check --strict") === true,
    );
    const attest = stepIndex(release, (step) => step.uses?.startsWith("actions/attest@") === true);
    const publish = stepIndex(
      release,
      (step) => step.uses?.startsWith("softprops/action-gh-release@") === true,
    );

    expect(verify).toBeGreaterThan(-1);
    expect(attest).toBeGreaterThan(verify);
    expect(publish).toBeGreaterThan(attest);
  });

  it("publishes no binary once the build has failed", function* () {
    // And a failed attestation withholds it too, because the attestation and
    // the publish share one job: the step after a failed one never runs.
    expect(jobOf(yield* releaseWorkflow(), "release").needs).toEqual("build");
  });
});
