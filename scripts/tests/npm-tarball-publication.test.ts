/**
 * The npm publication path in `publish-one.yml`, run as a runner runs it.
 *
 * A tagged release no longer builds the package it publishes: it downloads the
 * tarballs the release run already built and verified with Bun, picks its own
 * out of them, and hands that file to npm. Nothing about that is checkable by
 * reading the workflow, because every refusal it owes — a wrong run, a wrong
 * package, a wrong version, a missing artifact — is a few lines of shell over
 * bytes. So the steps are read out of the committed workflow and executed here,
 * against fixture artifacts, with `npm` the only thing doubled.
 *
 * What the cases are really asking is whether each mistake fails *closed*. A
 * publish cannot be taken back, and the one at the end of this path carries the
 * trusted publisher's identity: whatever reaches it is what `@executablemd`
 * means on npm from then on.
 */
import matter from "gray-matter";
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped, until } from "effection";
import type { Operation } from "effection";
import { ensureDir, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

const PUBLISH_ONE = new URL("../../.github/workflows/publish-one.yml", import.meta.url);

/** The search path the workflow's own steps get: `jq` and `tar` come from it. */
const SEARCH_PATH = "/usr/local/bin:/opt/homebrew/bin:/usr/bin:/bin";

const VERSION = "0.16.0";
const SELECT_STEP = "Select and check this package's tarball";
const PUBLISH_STEP = "Publish to npm";

function record(value: unknown, label: string): Record<string, unknown> {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} is not an object`);
  }
  return Object.fromEntries(Object.entries(value));
}

/** One step's `run:` script, straight out of the committed workflow. */
function* stepScript(name: string): Operation<string> {
  const document = record(matter(`---\n${yield* readTextFile(PUBLISH_ONE)}\n---`).data, "workflow");
  const steps = record(record(document.jobs, "jobs").publish, "jobs.publish").steps;
  const step = (Array.isArray(steps) ? steps : [])
    .map((entry, index) => record(entry, `jobs.publish.steps[${index}]`))
    .find((entry) => entry.name === name);
  if (typeof step?.run !== "string") {
    throw new Error(`publish-one.yml has no step named ${name} carrying a run script`);
  }
  // The `${{ }}` expressions a runner fills in all land in `env:`, which each
  // case supplies; none of them appear in a script body.
  return step.run;
}

interface StepOutcome {
  code: number | undefined;
  /** Everything the step printed, on either stream. */
  output: string;
  /** The `name=value` pairs it wrote to `$GITHUB_OUTPUT`. */
  outputs: Record<string, string>;
}

function runStep(
  script: string,
  options: { cwd: string; env: Record<string, string> },
): Operation<StepOutcome> {
  return scoped(function* () {
    const scratch = yield* useTempDirectory("publish-step-");
    const stepOutput = join(scratch, "github-output");
    yield* writeTextFile(stepOutput, "");

    // A refusal prints `::error::`, which a CI runner reading this test's own
    // output would raise as an annotation of its own.
    yield* Stdio.around({ *stdout() {}, *stderr() {} });
    const result = yield* exec("/bin/bash", {
      // `-e` is the shell a runner gives a `run:` step.
      arguments: ["-e", "-c", script],
      cwd: options.cwd,
      env: { PATH: SEARCH_PATH, GITHUB_OUTPUT: stepOutput, ...options.env },
    }).join();

    const outputs: Record<string, string> = {};
    for (const line of (yield* readTextFile(stepOutput)).split("\n")) {
      const split = line.indexOf("=");
      if (split > 0) {
        outputs[line.slice(0, split)] = line.slice(split + 1);
      }
    }
    return { code: result.code, output: `${result.stdout}${result.stderr}`, outputs };
  });
}

/** A workspace member as the tag's checkout carries it. */
function* member(
  checkout: string,
  dir: string,
  manifests: { name: string; version?: string; private?: true },
): Operation<void> {
  const version = manifests.version ?? VERSION;
  yield* ensureDir(join(checkout, dir));
  yield* writeTextFile(
    join(checkout, dir, "deno.json"),
    JSON.stringify({ name: manifests.name, version, exports: { ".": "./mod.ts" } }),
  );
  yield* writeTextFile(
    join(checkout, dir, "package.json"),
    JSON.stringify({
      name: manifests.name,
      version,
      ...(manifests.private === undefined ? {} : { private: manifests.private }),
    }),
  );
}

/**
 * One tarball in the downloaded artifact, packed the way `bun pm pack` packs
 * one: the manifest at `package/package.json` inside a gzipped tar.
 *
 * `file` and the manifest inside it are supplied separately on purpose — a file
 * name says nothing binding about its contents, and half these cases are about
 * what happens when it misstates them.
 */
function* packed(
  tarballs: string,
  file: string,
  manifest: { name: string; version: string },
): Operation<string> {
  const staging = yield* useTempDirectory("packed-");
  yield* ensureDir(join(staging, "package"));
  yield* writeTextFile(
    join(staging, "package", "package.json"),
    `${JSON.stringify(manifest, null, 2)}\n`,
  );
  yield* ensureDir(tarballs);
  const archive = join(tarballs, file);
  yield* exec("tar", {
    arguments: ["-czf", archive, "-C", staging, "package"],
    // bsdtar writes AppleDouble members beside every entry without this.
    env: { PATH: SEARCH_PATH, COPYFILE_DISABLE: "1" },
  }).expect();
  return archive;
}

function* digest(path: string): Operation<string> {
  return createHash("sha256")
    .update(yield* until(readFile(path)))
    .digest("hex");
}

/** A checkout holding `packages/core`, and an artifact holding its tarball. */
function* release(): Operation<{ checkout: string; tarballs: string; archive: string }> {
  const base = yield* useTempDirectory("release-run-");
  const checkout = join(base, "checkout");
  const tarballs = join(base, "npm-tarballs");
  yield* member(checkout, "packages/core", { name: "@executablemd/core" });
  const archive = yield* packed(tarballs, `executablemd-core-${VERSION}.tgz`, {
    name: "@executablemd/core",
    version: VERSION,
  });
  return { checkout, tarballs, archive };
}

describe("selecting a package's tarball out of the release run's artifact", () => {
  /**
   * The name the packer writes is the published name with its `@` dropped and
   * its `/` flattened, then the version (spec §10). Deriving it is how one job
   * takes one tarball out of a set that holds every member's.
   */
  it("selects the requested package and version, and reports what it found", function* () {
    const { checkout, tarballs, archive } = yield* release();

    const outcome = yield* runStep(yield* stepScript(SELECT_STEP), {
      cwd: checkout,
      env: { PACKAGE: "packages/core", VERSION, TARBALLS: tarballs },
    });

    expect({ code: outcome.code, outputs: outcome.outputs }).toEqual({
      code: 0,
      outputs: { name: "@executablemd/core", path: archive },
    });
    expect(outcome.output).toContain(`Publishing @executablemd/core@${VERSION}`);
  });

  /**
   * The version the job was called with is the version it looks for, so a
   * version the artifact does not carry finds no file. The manifests are
   * checked first and refuse before that, which is the earlier of the two
   * refusals a mismatched version earns.
   */
  it("refuses a version this member's manifests do not declare", function* () {
    const { checkout, tarballs } = yield* release();

    const outcome = yield* runStep(yield* stepScript(SELECT_STEP), {
      cwd: checkout,
      env: { PACKAGE: "packages/core", VERSION: "0.17.0", TARBALLS: tarballs },
    });

    expect({ code: outcome.code, outputs: outcome.outputs }).toEqual({ code: 1, outputs: {} });
    expect(outcome.output).toContain(`declares ${VERSION}, not 0.17.0`);
  });

  /**
   * And when the manifests do agree on a version the artifact has no tarball
   * for — a release run that predates this member, say — the selection itself
   * refuses. This is also the shape a wrong run id takes: the artifact
   * downloads, and nothing in it is the package that was asked for.
   */
  it("refuses when the artifact carries no tarball for this package", function* () {
    const base = yield* useTempDirectory("release-run-");
    const checkout = join(base, "checkout");
    const tarballs = join(base, "npm-tarballs");
    yield* member(checkout, "packages/core", { name: "@executablemd/core" });
    yield* packed(tarballs, `executablemd-cli-${VERSION}.tgz`, {
      name: "@executablemd/cli",
      version: VERSION,
    });

    const outcome = yield* runStep(yield* stepScript(SELECT_STEP), {
      cwd: checkout,
      env: { PACKAGE: "packages/core", VERSION, TARBALLS: tarballs },
    });

    expect({ code: outcome.code, outputs: outcome.outputs }).toEqual({ code: 1, outputs: {} });
    expect(outcome.output).toContain(`executablemd-core-${VERSION}.tgz`);
  });

  /** An artifact that downloaded but holds nothing. */
  it("refuses an empty artifact", function* () {
    const base = yield* useTempDirectory("release-run-");
    const checkout = join(base, "checkout");
    const tarballs = join(base, "npm-tarballs");
    yield* member(checkout, "packages/core", { name: "@executablemd/core" });
    yield* ensureDir(tarballs);

    const outcome = yield* runStep(yield* stepScript(SELECT_STEP), {
      cwd: checkout,
      env: { PACKAGE: "packages/core", VERSION, TARBALLS: tarballs },
    });

    expect({ code: outcome.code, outputs: outcome.outputs }).toEqual({ code: 1, outputs: {} });
  });

  /**
   * The file name is only a name; `package/package.json` is the identity npm
   * will register. A tarball sitting under one package's name carrying another's
   * manifest publishes the second package — under a version the first one's
   * gates approved — and no later check exists to catch it.
   */
  it("refuses a tarball whose manifest names a different package", function* () {
    const base = yield* useTempDirectory("release-run-");
    const checkout = join(base, "checkout");
    const tarballs = join(base, "npm-tarballs");
    yield* member(checkout, "packages/core", { name: "@executablemd/core" });
    yield* packed(tarballs, `executablemd-core-${VERSION}.tgz`, {
      name: "@executablemd/cli",
      version: VERSION,
    });

    const outcome = yield* runStep(yield* stepScript(SELECT_STEP), {
      cwd: checkout,
      env: { PACKAGE: "packages/core", VERSION, TARBALLS: tarballs },
    });

    expect({ code: outcome.code, outputs: outcome.outputs }).toEqual({ code: 1, outputs: {} });
    expect(outcome.output).toContain(`packages @executablemd/cli@${VERSION}`);
  });

  it("refuses a tarball whose manifest declares a different version", function* () {
    const base = yield* useTempDirectory("release-run-");
    const checkout = join(base, "checkout");
    const tarballs = join(base, "npm-tarballs");
    yield* member(checkout, "packages/core", { name: "@executablemd/core" });
    yield* packed(tarballs, `executablemd-core-${VERSION}.tgz`, {
      name: "@executablemd/core",
      version: "0.15.0",
    });

    const outcome = yield* runStep(yield* stepScript(SELECT_STEP), {
      cwd: checkout,
      env: { PACKAGE: "packages/core", VERSION, TARBALLS: tarballs },
    });

    expect({ code: outcome.code, outputs: outcome.outputs }).toEqual({ code: 1, outputs: {} });
    expect(outcome.output).toContain("@executablemd/core@0.15.0");
  });

  /**
   * Membership is read here the way every other selector reads it (spec §2):
   * identity from `deno.json`, exclusion from `package.json`. The generator
   * fans out no private member, and this boundary refuses one as well, so a
   * hand-written caller cannot publish what a tag would withhold.
   */
  it("refuses a member that declares private", function* () {
    const base = yield* useTempDirectory("release-run-");
    const checkout = join(base, "checkout");
    const tarballs = join(base, "npm-tarballs");
    yield* member(checkout, "packages/held", { name: "@executablemd/held", private: true });
    yield* packed(tarballs, `executablemd-held-${VERSION}.tgz`, {
      name: "@executablemd/held",
      version: VERSION,
    });

    const outcome = yield* runStep(yield* stepScript(SELECT_STEP), {
      cwd: checkout,
      env: { PACKAGE: "packages/held", VERSION, TARBALLS: tarballs },
    });

    expect({ code: outcome.code, outputs: outcome.outputs }).toEqual({ code: 1, outputs: {} });
    expect(outcome.output).toContain("declares private");
  });

  it("refuses a member whose deno.json names no @executablemd package", function* () {
    const base = yield* useTempDirectory("release-run-");
    const checkout = join(base, "checkout");
    const tarballs = join(base, "npm-tarballs");
    yield* member(checkout, "packages/foreign", { name: "@elsewhere/core" });
    yield* ensureDir(tarballs);

    const outcome = yield* runStep(yield* stepScript(SELECT_STEP), {
      cwd: checkout,
      env: { PACKAGE: "packages/foreign", VERSION, TARBALLS: tarballs },
    });

    expect({ code: outcome.code, outputs: outcome.outputs }).toEqual({ code: 1, outputs: {} });
    expect(outcome.output).toContain("does not name an @executablemd package");
  });
});

/**
 * `npm` is a shell function on the step's own script here. Nothing contacts a
 * registry, and nothing publishes: what the double records is the argument
 * vector npm was given and a copy of the file it was handed.
 */
describe("handing the selected tarball to npm", () => {
  function* publish(
    archive: string,
    options: { alreadyPublished: boolean },
  ): Operation<{ outcome: StepOutcome; invocations: string[]; uploaded: string }> {
    const scratch = yield* useTempDirectory("npm-double-");
    const invoked = join(scratch, "invocations");
    const uploaded = join(scratch, "uploaded.tgz");
    yield* writeTextFile(invoked, "");

    const double = [
      `npm() {`,
      `  printf '%s\\n' "$*" >> "$INVOKED"`,
      `  if [ "$1" = publish ]; then cp "$2" "$UPLOADED"; fi`,
      `  if [ "$1" = view ]; then return "$VIEW_CODE"; fi`,
      `}`,
    ].join("\n");

    const outcome = yield* runStep(`${double}\n${yield* stepScript(PUBLISH_STEP)}`, {
      cwd: scratch,
      env: {
        NAME: "@executablemd/core",
        VERSION,
        TARBALL: archive,
        INVOKED: invoked,
        UPLOADED: uploaded,
        VIEW_CODE: options.alreadyPublished ? "0" : "1",
      },
    });

    const invocations = (yield* readTextFile(invoked)).split("\n").filter((line) => line !== "");
    return { outcome, invocations, uploaded };
  }

  /**
   * The whole cutover is in the argument: npm is given the tarball, not a
   * directory to pack. Pack a directory here and the bytes on npm are a second
   * build of the tagged source that nothing in the rehearsal installed or ran.
   *
   * The copy the double keeps is what makes that a statement about bytes rather
   * than about a path — a step that repacked or rewrote the file on the way
   * would hand over a different digest under the same name.
   */
  it("publishes the artifact's own bytes, under public access", function* () {
    const { archive } = yield* release();

    const { outcome, invocations, uploaded } = yield* publish(archive, {
      alreadyPublished: false,
    });

    expect(outcome.code).toBe(0);
    expect(invocations).toEqual([
      `view @executablemd/core@${VERSION} version`,
      `publish ${archive} --access public`,
    ]);
    expect(yield* digest(uploaded)).toBe(yield* digest(archive));
  });

  /**
   * The guard that makes a tag rerun idempotent (spec §7). It is a read, and it
   * decides only whether to repeat a write that has already happened — a
   * version npm already carries is the one thing this path may skip.
   */
  it("skips a version npm already carries, without publishing", function* () {
    const { archive } = yield* release();

    const { outcome, invocations } = yield* publish(archive, { alreadyPublished: true });

    expect(outcome.code).toBe(0);
    expect(invocations).toEqual([`view @executablemd/core@${VERSION} version`]);
    expect(outcome.output).toContain(`@executablemd/core@${VERSION} is already on npm — skipping`);
  });
});
