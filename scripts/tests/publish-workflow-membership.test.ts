import matter from "gray-matter";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped } from "effection";
import type { Operation } from "effection";
import { readdir, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { join } from "node:path";

import { compileArguments, COMPILE_ENTRYPOINT } from "../lib/compile.ts";
import { publishableMembers } from "../lib/publishable-members.ts";
import { RELEASE_TARGET } from "../lib/release-targets.ts";
import { listWorkspacePaths } from "../lib/workspace.ts";

const RELEASE_WORKFLOW = new URL("../../.github/workflows/release.yml", import.meta.url);
const REHEARSAL_WORKFLOW = new URL(
  "../../.github/workflows/bun-release-rehearsal.yml",
  import.meta.url,
);
const PUBLISH_ONE_WORKFLOW = new URL("../../.github/workflows/publish-one.yml", import.meta.url);

/** The one command every Deno compile site goes through, as a workflow spells it. */
const COMPILE_COMMAND = "scripts/compile.ts";

/** The one command every published executable is built by. */
const BUILD_COMMAND = "scripts/build-bun.ts";

const SCOPE = "@executablemd/";
const repoRoot = new URL("../../", import.meta.url);

interface Member {
  dir: string;
  isPrivate: boolean;
  hasJsrIdentity: boolean;
}

/**
 * Every `@executablemd` workspace member, identified by `package.json` name —
 * the identity both npm and the generator key membership on — together with
 * whether it is private and whether its `deno.json` carries a JSR identity
 * (`name` and `exports`). A private member omits both `deno.json` fields rather
 * than declaring an `exports`-less `name`, so it never warns on `deno install`
 * and `deno publish` finds no entry to publish.
 */
function* members(): Operation<Member[]> {
  const root = JSON.parse(yield* readTextFile(new URL("deno.json", repoRoot)));
  const found: Member[] = [];
  for (const dir of yield* listWorkspacePaths(root.workspace, repoRoot)) {
    let denoJson;
    let pkgJson;
    try {
      denoJson = JSON.parse(yield* readTextFile(new URL(`${dir}/deno.json`, repoRoot)));
      pkgJson = JSON.parse(yield* readTextFile(new URL(`${dir}/package.json`, repoRoot)));
    } catch {
      continue;
    }
    if (typeof pkgJson.name !== "string" || !pkgJson.name.startsWith(SCOPE)) {
      continue;
    }
    found.push({
      dir,
      isPrivate: pkgJson.private === true,
      hasJsrIdentity: typeof denoJson.name === "string" && denoJson.exports !== undefined,
    });
  }
  return found;
}

function* workflow(): Operation<string> {
  return yield* readTextFile(new URL(".github/workflows/publish-packages.yml", repoRoot));
}

describe("published binary compilation", () => {
  /**
   * A compile that produces published binaries is invoked directly rather
   * than through `deno task build`, so it carries its own isolation. Without
   * it, a release could fetch a dependency the lock does not name and rewrite
   * the lock while doing it — at tag time, from a tagged commit.
   *
   * The `xmd` binary reaches those flags through `scripts/lib/compile.ts` now,
   * and the case below holds it there. This one still covers every *other*
   * entrypoint a workflow compiles — `scripts/files-contract-probe.ts` is one —
   * because those carry their flags on the command line and nothing else reads
   * them.
   */
  it("compiles under the isolation flags, wherever a workflow compiles", function* () {
    const workflows = new URL("../../.github/workflows/", import.meta.url);
    const compiles: string[] = [];
    let invocations = 0;

    for (const entry of yield* readdir(workflows)) {
      // Executable lines only: several of these files name `deno compile` in a
      // comment, and a comment compiles nothing.
      const commands = (yield* readTextFile(new URL(entry, workflows)))
        .split("\n")
        .filter((line) => !line.trim().startsWith("#"))
        .join("\n");
      if (!commands.includes("deno compile")) {
        continue;
      }
      // Every compile in the file, not only the first: a workflow may compile
      // more than one entrypoint, and reading to a single named one would let
      // the first invocation's flags answer for all of them.
      //
      // A folded shell command: read from `deno compile` to the entrypoint that
      // ends it — the first `.ts` path after the flags — so line breaks and
      // continuations do not matter.
      for (const invocation of commands.split("deno compile").slice(1)) {
        invocations += 1;
        const entrypoint = invocation.search(/\S+\.ts\b/);
        const flags = entrypoint === -1 ? invocation : invocation.slice(0, entrypoint);
        for (const flag of ["--node-modules-dir=none", "--cached-only", "--frozen"]) {
          if (!flags.includes(flag)) {
            compiles.push(`${entry} compiles without ${flag}`);
          }
        }
      }
    }

    expect(compiles).toEqual([]);
    // Non-vacuous: with no direct invocation left anywhere, the sweep above
    // would pass by reading nothing.
    expect(invocations).toBeGreaterThan(0);
  });

  /**
   * The `xmd` entrypoint is the one a release publishes, and no workflow names
   * it on a `deno compile` line of its own. Doing so would be a second answer to
   * what a binary contains — which is exactly how the release came to ship no
   * packaged component documentation while `deno task build` embedded all of
   * it. The published executable is now built by `scripts/build-bun.ts`, and
   * the same rule holds there: one command, in one workflow.
   */
  it("builds the published binary only through the shared command", function* () {
    const workflows = new URL("../../.github/workflows/", import.meta.url);
    const direct: string[] = [];
    const shared: string[] = [];

    for (const entry of yield* readdir(workflows)) {
      const commands = (yield* readTextFile(new URL(entry, workflows)))
        .split("\n")
        .filter((line) => !line.trim().startsWith("#"))
        .join("\n");
      if (commands.includes(COMPILE_ENTRYPOINT)) {
        direct.push(`${entry} names ${COMPILE_ENTRYPOINT} instead of ${BUILD_COMMAND}`);
      }
      if (commands.includes(BUILD_COMMAND)) {
        shared.push(entry);
      }
    }

    expect(direct).toEqual([]);
    // Non-vacuous: a rename that took the command out of every workflow would
    // otherwise satisfy the check above by building the binary nowhere.
    expect(shared).toEqual(["bun-release-rehearsal.yml"]);
  });

  /**
   * And the flags themselves, at the one place the canonical Deno compile's are
   * written. `deno task build` and `verify:clean` still reach it; a release no
   * longer does.
   */
  it("keeps the isolation on the canonical compile command", function* () {
    const argv = compileArguments({ target: RELEASE_TARGET, output: "dist/xmd-release" });

    for (const flag of ["--node-modules-dir=none", "--cached-only", "--frozen"]) {
      expect({ flag, present: argv.includes(flag) }).toEqual({ flag, present: true });
    }
  });

  /**
   * A build installs nothing (AGENTS.md), so every workflow that builds on a
   * fresh checkout prepares first. Left out, the release fails at tag time,
   * which is the wrong moment to find out.
   *
   * The rehearsal is the only workflow left that builds anything — it builds
   * both halves of a release, the executables and the npm tarballs — so it is
   * the only row here. `publish-one.yml` used to be the second: it prepared
   * dependencies and ran a dnt build of its own. It now publishes a tarball the
   * rehearsal already built, which is why "builds nothing" is the assertion it
   * carries instead.
   */
  it("prepares dependencies before building, in every workflow that builds", function* () {
    for (const [workflow, prepareCommand, buildCommand] of [
      [REHEARSAL_WORKFLOW, "scripts/setup-bun.ts", BUILD_COMMAND],
    ] as const) {
      const steps = (yield* readTextFile(workflow))
        .split("\n")
        .filter((line) => !line.trim().startsWith("#"));
      const deps = steps.findIndex((line) => line.includes(prepareCommand));
      const build = steps.findIndex((line) => line.includes(buildCommand));

      expect({ workflow: workflow.pathname, prepared: deps > -1 && deps < build }).toEqual({
        workflow: workflow.pathname,
        prepared: true,
      });
    }
  });

  /**
   * The release compiles nothing: a tag promotes the executables the rehearsal
   * built on that same revision, so a compile here would publish bytes none of
   * that pipeline's smokes, upgrade proofs or membership checks ever saw.
   */
  it("compiles nothing in the workflow that publishes", function* () {
    const commands = (yield* readTextFile(RELEASE_WORKFLOW))
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");

    for (const command of [COMPILE_COMMAND, BUILD_COMMAND, "deno compile"]) {
      expect({ command, present: commands.includes(command) }).toEqual({
        command,
        present: false,
      });
    }
  });
});

describe("publish-packages.yml membership", () => {
  it("publishes every non-private member to npm", function* () {
    const publishable = yield* publishableMembers(repoRoot);
    const generated = yield* workflow();

    // Non-vacuous: the workspace always has publishable members.
    expect(publishable.length).toBeGreaterThan(0);

    for (const member of publishable) {
      expect(generated).toContain(`package: ${member.dir}`);
    }
  });

  /**
   * Every one of those calls carries the release run the gate named, because a
   * call that did not would have no tarballs to publish — and an input the
   * reusable workflow requires is a syntax error at tag time, not a fallback.
   * Counted against the calls rather than checked once: one job left without it
   * is one package that cannot publish.
   */
  it("hands every call the release run the gate named", function* () {
    const generated = yield* workflow();
    const occurrences = (needle: string) => generated.split(needle).length - 1;

    const calls = occurrences("uses: ./.github/workflows/publish-one.yml");
    expect(calls).toBe((yield* publishableMembers(repoRoot)).length);
    expect(occurrences("release-run-id: ${{ needs.version.outputs.release-run-id }}")).toBe(calls);

    // And the output those expressions read, on the job that observes the run.
    const document = object(matter(`---\n${generated}\n---`).data, "publish-packages.yml");
    const outputs = object(object(document.jobs, "jobs").version, "jobs.version").outputs;
    expect(object(outputs, "jobs.version.outputs")["release-run-id"]).toBe(
      "${{ steps.release.outputs.run-id }}",
    );
  });

  it("gives every non-private member a JSR identity and no private member one", function* () {
    for (const member of yield* members()) {
      expect({ dir: member.dir, jsr: member.hasJsrIdentity }).toEqual({
        dir: member.dir,
        jsr: !member.isPrivate,
      });
    }
  });

  /**
   * The exclusion itself is currently unexercised: `packages/web` was the one
   * private member, and it is published as of #195. The assertion is kept rather
   * than deleted because it costs nothing and starts working the moment a private
   * member exists again — but until one does, nothing here proves the generator
   * skips it, and the guarantee rests on §3 of the release spec alone.
   */
  it("withholds any private member from npm", function* () {
    const withheld = (yield* members()).filter((member) => member.isPrivate);
    const generated = yield* workflow();

    for (const member of withheld) {
      expect(generated).not.toContain(`package: ${member.dir}`);
    }
  });
});

/**
 * The reusable publish job builds nothing at all.
 *
 * It used to build the package with dnt, once. Four attempts with sleeps
 * between them were how this repository tolerated npm indexing a sibling the
 * previous job had just published; they bounded the race rather than removing
 * it, and three consecutive releases lost to it anyway (#843). Building the
 * closure from the checkout removed the wait, and publishing the rehearsal's
 * verified tarball removes the build: the bytes are already made, already
 * installed into a consumer, and already proven to run.
 *
 * So what this guards is that nothing grew back — no builder, no Deno, no
 * retry — while the one guard a tag rerun depends on stayed.
 */
describe("publish-one.yml publication path", () => {
  function* commands(): Operation<string> {
    return (yield* readTextFile(PUBLISH_ONE_WORKFLOW))
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
  }

  it("builds nothing and runs no Deno", function* () {
    const executable = yield* commands();

    for (const absent of ["scripts/build-npm.ts", "deno task deps", "deno run", "setup-deno"]) {
      expect({ absent, present: executable.includes(absent) }).toEqual({ absent, present: false });
    }
  });

  it("carries no propagation retry, and keeps the idempotency guard", function* () {
    const executable = yield* commands();

    for (const timing of ["sleep", "for attempt", "attempts"]) {
      expect({ timing, present: executable.includes(timing) }).toEqual({ timing, present: false });
    }

    // The guard that makes a tag rerun idempotent is a different mechanism and
    // stays: removing the build must not remove it.
    expect(executable).toContain("is already on npm — skipping");
  });

  /**
   * The tarballs come from the release run the gate named, which is a read of
   * another run's artifact: by name so the set is the npm one, by `run-id` so
   * it is that run's, and with the token passed explicitly because a cross-run
   * read is not covered by the download action's default. Lose any one of the
   * three and the job either reads the wrong bytes or cannot read at all.
   */
  it("reads the named artifact from the release run it was called with", function* () {
    const executable = yield* commands();

    for (const required of [
      "name: bun-npm-rehearsal",
      "run-id: ${{ inputs.release-run-id }}",
      "github-token: ${{ github.token }}",
    ]) {
      expect({ required, present: executable.includes(required) }).toEqual({
        required,
        present: true,
      });
    }

    // The scope that read pays for, on the reusable workflow itself: the
    // calling workflow grants it, and a called workflow cannot exceed its
    // caller, but it can ask for less than it needs.
    const document = object(matter(`---\n${executable}\n---`).data, "publish-one.yml");
    expect(object(document.permissions, "permissions").actions).toBe("read");
  });

  /**
   * npm is handed the tarball, not a directory it would pack itself. That is
   * the whole cutover in one line: pack the directory here and the bytes on npm
   * are a second build of the tagged source that nothing in the rehearsal ever
   * installed or ran.
   */
  it("publishes the selected tarball itself", function* () {
    const executable = yield* commands();

    expect(executable).toContain('npm publish "$TARBALL" --access public');
  });
});

/**
 * The one artifact two workflows have to agree about: the rehearsal uploads it
 * and a tag publishes out of it.
 *
 * How long it is kept is a recovery guarantee, not housekeeping. GitHub lets a
 * run be re-run for 30 days, so a tag build keeps these bytes for 30 days and a
 * failed npm job finds them for as long as it can be retried at all (spec §7).
 * Keeping them seven days instead leaves a window where a rerun is offered and
 * the bytes are gone — and the only way back from that is a new version, since
 * rerunning a published tag's release would overwrite binaries that are already
 * attested and attached.
 */
describe("the npm tarball artifact", () => {
  /** Every `upload-artifact` step in a workflow file, by the artifact's name. */
  function* uploads(file: URL): Operation<Map<string, Record<string, unknown>>> {
    const document = object(matter(`---\n${yield* readTextFile(file)}\n---`).data, "workflow");
    const found = new Map<string, Record<string, unknown>>();
    for (const [name, value] of Object.entries(object(document.jobs, "jobs"))) {
      const steps = object(value, `jobs.${name}`).steps;
      for (const step of Array.isArray(steps) ? steps : []) {
        const entry = object(step, `jobs.${name} step`);
        if (typeof entry.uses === "string" && entry.uses.startsWith("actions/upload-artifact")) {
          const inputs = object(entry.with, `jobs.${name} upload`);
          found.set(String(inputs.name), inputs);
        }
      }
    }
    return found;
  }

  it("is kept for the whole rerun window on a tag build, and stays scratch otherwise", function* () {
    const uploaded = yield* uploads(REHEARSAL_WORKFLOW);
    const npm = uploaded.get("bun-npm-rehearsal");

    // Under `workflow_call` these two describe the caller's run, which is the
    // only thing that distinguishes a tag build from a dispatched rehearsal.
    expect(npm?.["retention-days"]).toBe(
      "${{ (github.event_name == 'push' && github.ref_type == 'tag') && 30 || 7 }}",
    );

    // And it is the only upload that makes the distinction: the rest are
    // scratch under either trigger, because nothing publishes out of them.
    const others = [...uploaded]
      .filter(([name]) => name !== "bun-npm-rehearsal")
      .map(([name, inputs]) => [name, inputs["retention-days"]]);
    expect(others.length).toBeGreaterThan(0);
    expect(others.filter(([, retention]) => retention !== 7)).toEqual([]);
  });

  /**
   * Producer and consumer naming the same artifact. They are in different
   * files, and a rename on one side is a tag-time failure on the other.
   */
  it("is downloaded by the publisher under the name the rehearsal uploads", function* () {
    expect([...(yield* uploads(REHEARSAL_WORKFLOW)).keys()]).toContain("bun-npm-rehearsal");
    expect(yield* readTextFile(PUBLISH_ONE_WORKFLOW)).toContain("name: bun-npm-rehearsal");
  });
});

/**
 * Both workflows refuse a tag the manifests do not declare, and they have to
 * refuse it for the same set of manifests. v0.13.0 is what it costs when they
 * disagree: `release.yml` read `packages/cli/deno.json` alone, passed, and
 * published binaries that no package release would ever join, while
 * `publish-packages.yml` read all eleven and refused on `packages/git`.
 */
describe("tag-time version gates", () => {
  it("reads every publishable manifest before publishing packages", function* () {
    const generated = yield* workflow();
    const publishable = yield* publishableMembers(repoRoot);

    // Non-vacuous: a sweep over no members would find nothing missing.
    expect(publishable.length).toBeGreaterThan(0);

    for (const member of publishable) {
      expect(generated).toContain(`${member.dir}/deno.json`);
    }
  });

  /**
   * The binary gate reaches the same set by walking the workspace, so a package
   * added after it was written joins it by existing. Naming one member is the
   * shape that failed, and it is what this refuses.
   */
  it("reaches the same set by walking the workspace before publishing binaries", function* () {
    const commands = (yield* readTextFile(RELEASE_WORKFLOW))
      .split("\n")
      .filter((line) => !line.trim().startsWith("#"))
      .join("\n");
    const named = (yield* publishableMembers(repoRoot))
      .filter((member) => commands.includes(`${member.dir}/deno.json`))
      .map((member) => member.dir);

    expect(commands).toContain("for manifest in packages/*/deno.json");
    expect(named).toEqual([]);
  });
});

/** One `release.yml` run, as the workflow-runs API reports it. */
interface ReleaseRun {
  id: number;
  event: string;
  head_branch: string;
  head_sha: string;
  status: string;
  conclusion: string | null;
}

interface WaitOutcome {
  code: number | undefined;
  /** Everything the step printed, on either stream. */
  output: string;
  /** How many requests it made to GitHub. */
  requests: number;
  /** How many 30-second sleeps it waited through. */
  sleeps: number;
  /** The run id it reported, or `undefined` when it reported none. */
  runId: string | undefined;
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} is not an object`);
  }
  return Object.fromEntries(Object.entries(value));
}

/** The tag and commit every case here asks about. */
const TAG = "v0.16.0";
const SHA = "1f0c6cd8f6f3d4e2b1a09c7e5d4c3b2a19081726";

/**
 * Run the wait step over a fixture workflow-runs response, with `sleep`
 * returning at once.
 *
 * `gh` is doubled, but its `--jq` is not: the double pulls the filter out of the
 * argument vector the step wrote and applies the real `jq` to the fixture, which
 * is how `gh api --jq` answers for real — gojq reads `env` the same way. So what
 * runs here is the step's own selection over runs GitHub could actually report,
 * rather than a double's opinion about which run matches. Both doubles are shell
 * functions prepended to the step's own script, so the step runs unaltered,
 * nothing reaches GitHub, and the whole budget costs milliseconds.
 *
 * The `${{ }}` expressions a runner fills in live in the step's `env:` block,
 * so the caller supplies them here: the tag, the commit and the API path.
 */
function runWait(runs: ReleaseRun[]): Operation<WaitOutcome> {
  return scoped(function* () {
    const source = yield* workflow();
    const document = object(matter(`---\n${source}\n---`).data, "publish-packages.yml");
    const steps = object(object(document.jobs, "jobs").version, "jobs.version").steps;
    const step = (Array.isArray(steps) ? steps : [])
      .map((entry, index) => object(entry, `jobs.version.steps[${index}]`))
      .find((entry) => entry.name === "Wait for the binary release to succeed");
    if (typeof step?.run !== "string") {
      throw new Error("the version job has no wait step carrying a run script");
    }

    const scratch = yield* useTempDirectory("release-run-gate-");
    const response = join(scratch, "runs.json");
    const stepOutput = join(scratch, "github-output");
    yield* writeTextFile(response, JSON.stringify({ workflow_runs: runs }));
    yield* writeTextFile(stepOutput, "");

    const doubles = [
      `gh() {`,
      `  echo request >&2`,
      // The filter is whatever follows `--jq`, wherever the step put it.
      `  filter=""`,
      `  while [ $# -gt 0 ]; do`,
      `    if [ "$1" = "--jq" ]; then filter="$2"; shift; fi`,
      `    shift`,
      `  done`,
      `  jq -r "$filter" "$RESPONSE"`,
      `}`,
      `sleep() { echo "slept $1" >&2; }`,
    ].join("\n");

    // A refused release prints `::error::`, which a CI runner reading this
    // test's own output would raise as an annotation of its own.
    yield* Stdio.around({ *stdout() {}, *stderr() {} });
    const result = yield* exec("/bin/bash", {
      // `-e` is the shell a runner gives a `run:` step.
      arguments: ["-e", "-c", `${doubles}\n${step.run.replaceAll(/\$\{\{[^}]*\}\}/g, "filled")}`],
      env: {
        PATH: "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin",
        RESPONSE: response,
        GITHUB_OUTPUT: stepOutput,
        GH_TOKEN: "doubled",
        RUNS: "repos/taras/executable.md/actions/workflows/release.yml/runs",
        TAG,
        SHA,
      },
    }).join();

    const marked = (marker: string) =>
      result.stderr.split("\n").filter((line) => line === marker).length;
    const reported = (yield* readTextFile(stepOutput))
      .split("\n")
      .find((line) => line.startsWith("run-id="));
    return {
      code: result.code,
      output: `${result.stdout}${result.stderr}`,
      requests: marked("request"),
      sleeps: marked("slept 30"),
      runId: reported?.slice("run-id=".length),
    };
  });
}

/** A `release.yml` run for this tag and commit, in the state given. */
function releaseRun(id: number, status: string, conclusion: string | null): ReleaseRun {
  return { id, event: "push", head_branch: TAG, head_sha: SHA, status, conclusion };
}

/**
 * Runs that must never answer for this tag's commit, newest first — so a gate
 * that reads `.workflow_runs[0]` without selecting reads one of these instead.
 * A tag push records the tag in `head_branch`, which is what makes the first of
 * these distinguishable at all: both ran on this very commit.
 */
const DECOYS: ReleaseRun[] = [
  { ...releaseRun(1001, "completed", "success"), head_branch: "v9.9.9" },
  { ...releaseRun(1002, "completed", "success"), head_sha: "0".repeat(40) },
  { ...releaseRun(1003, "completed", "success"), event: "workflow_dispatch" },
];

/**
 * The gate that holds packages until the binaries exist and then names the run
 * that built them, run as a runner runs it. Membership above reads the
 * generated workflow as text; the wait is read out of it and executed, because
 * what matters is not the numbers it spells but what it does with each answer
 * `release.yml` can give — and which run it reports back, since that id selects
 * the bytes that reach npm.
 */
describe("the binary-release gate", () => {
  it("publishes on the poll that sees the release run succeed, and names it", function* () {
    const outcome = yield* runWait([...DECOYS, releaseRun(4242, "completed", "success")]);

    expect({
      code: outcome.code,
      requests: outcome.requests,
      sleeps: outcome.sleeps,
      runId: outcome.runId,
    }).toEqual({ code: 0, requests: 1, sleeps: 0, runId: "4242" });
    expect(outcome.output).toContain("release.yml run 4242 succeeded");
  });

  /**
   * Waiting out the budget on a run that has already lost would delay the
   * refusal by an hour and a half and publish nothing either way.
   */
  it("refuses a completed run that did not succeed, without sleeping once", function* () {
    const outcome = yield* runWait([...DECOYS, releaseRun(4242, "completed", "failure")]);

    expect({
      code: outcome.code,
      requests: outcome.requests,
      sleeps: outcome.sleeps,
      runId: outcome.runId,
    }).toEqual({ code: 1, requests: 1, sleeps: 0, runId: undefined });
    expect(outcome.output).toContain("refusing to publish packages without binaries");
  });

  /**
   * 180 polls of a run still in progress, each followed by a 30-second sleep:
   * a 90-minute sleep budget, where 60 polls bounded the wait at 30 minutes and
   * refused releases that were still building correctly (#1835).
   *
   * One request per poll, and the id, status and conclusion all come out of it.
   * Two requests could answer about two different runs, and the id handed to the
   * publish jobs would then name a run nothing had seen succeed. The request
   * count against the sleep count is what holds that: a second query per poll
   * doubles the first without moving the second.
   */
  it("sleeps 90 minutes away before failing closed, one request per poll", function* () {
    const outcome = yield* runWait([releaseRun(4242, "in_progress", null)]);

    expect({
      code: outcome.code,
      requests: outcome.requests,
      sleeps: outcome.sleeps,
      minutes: (outcome.sleeps * 30) / 60,
      runId: outcome.runId,
    }).toEqual({ code: 1, requests: 180, sleeps: 180, minutes: 90, runId: undefined });
    expect(outcome.output).toContain("timed out waiting for release.yml");
  });

  /**
   * The decoys on their own. A successful release run at this very commit under
   * another tag built another version's tarballs; adopting its id would publish
   * those. There is nothing to wait for here and nothing to publish, so the
   * gate waits out its budget and refuses — the same closed refusal an absent
   * run gets, because to this gate they are the same answer.
   */
  it("never adopts a run whose tag, commit or trigger is not this release's", function* () {
    const outcome = yield* runWait(DECOYS);

    expect({ code: outcome.code, runId: outcome.runId }).toEqual({
      code: 1,
      runId: undefined,
    });
    expect(outcome.output).toContain("timed out waiting for release.yml");
  });

  /** No run at all, which is what the first polls of a real release see. */
  it("keeps waiting when no run has appeared yet", function* () {
    const outcome = yield* runWait([]);

    expect({ code: outcome.code, requests: outcome.requests, runId: outcome.runId }).toEqual({
      code: 1,
      requests: 180,
      runId: undefined,
    });
  });
});
