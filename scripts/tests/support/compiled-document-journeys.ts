/**
 * The checked-in documents and inline documents the `smoke` job runs directly
 * with the Deno `dist/xmd`, run with any compiled `xmd`.
 *
 * `ci.yml` states the Deno commands as shell steps. `bun-standalone.test.ts`
 * runs these with the executable it builds. `specs/testing-spec.md` maps each
 * step to its journey.
 */

import { expect } from "@executablemd/test-support/expect";
import { cliRuntime } from "@executablemd/test-support/launch";
import { ensureDir, readdir, writeTextFile } from "@effectionx/fs";
import type { ProcessResult } from "@effectionx/process";
import { until } from "effection";
import type { Operation } from "effection";
import { chmod, cp } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { portRefuses } from "../../../packages/web/tests/server-support.ts";
import type { CompiledXmd } from "../../lib/compiled-xmd.ts";

const ROOT = fileURLToPath(new URL("../../../", import.meta.url));

/** The system's own commands, for a document that runs a shell. */
const COMMANDS = "/usr/bin:/bin";

/** A whole document suite, reported before Bun's own 300-second bound on a case. */
const SUITE_TIMEOUT = 240_000;

const SECRETS_DISABLED = "WARNING: secret detection is disabled; credentials may be persisted.";

/** The host's search path, for a document that starts a peer. */
function hostCommands(): string {
  const path = process.env.PATH;
  if (path === undefined) {
    throw new Error("the host states no PATH to find the document's peer on");
  }
  return path;
}

/** Bun smoke documents launch Bun and fail if an old-runtime command is reached. */
function* peerEnvironment(xmd: CompiledXmd): Operation<Record<string, string>> {
  const path = hostCommands();
  if (cliRuntime() !== "bun") {
    return { PATH: path };
  }
  const bin = join(xmd.directory, "peer-bin");
  yield* ensureDir(bin);
  for (const name of ["node", "deno"]) {
    const shim = join(bin, name);
    yield* writeTextFile(shim, "#!/bin/sh\nexit 97\n");
    yield* until(chmod(shim, 0o755));
  }
  return { PATH: `${bin}:${path}`, XMD_SMOKE_PEER: process.execPath };
}

/** A copy of `smoke-test/` in a directory holding nothing else. */
function* useSmokeDocuments(xmd: CompiledXmd): Operation<string> {
  const directory = join(xmd.directory, "documents");
  yield* ensureDir(directory);
  yield* until(cp(join(ROOT, "smoke-test"), join(directory, "smoke-test"), { recursive: true }));
  return directory;
}

/**
 * Run a checked-in Markdown suite from the checkout, where its relative paths
 * and its components' packages resolve, and require `passed` tests and no
 * failure. An exit status alone would accept a suite that ran nothing.
 */
function* expectSuite(
  xmd: CompiledXmd,
  args: readonly string[],
  passed: RegExp,
  env: Record<string, string>,
): Operation<ProcessResult> {
  const result = yield* xmd.run(["test", ...args, "--reporter=failures"], {
    cwd: ROOT,
    env,
    timeout: SUITE_TIMEOUT,
  });
  if (result.code !== 0) {
    throw new Error(
      `xmd test ${args.join(" ")} exited ${result.code}:\n${result.stdout}${result.stderr}`,
    );
  }
  expect(result.stderr).toMatch(passed);
  return result;
}

const GUIDE_INCLUDES = ["--include", "smoke-test", "--include", "packages/core/components"];

/** Every chapter of `smoke-test/README.md`, with its own components. */
export function* guideJourney(xmd: CompiledXmd): Operation<void> {
  yield* expectSuite(
    xmd,
    ["smoke-test/README.md", ...GUIDE_INCLUDES],
    /\b[1-9]\d* passed \| 0 failed/,
    yield* peerEnvironment(xmd),
  );
}

/** Two attached services reach each other, and neither outlives the run. */
export function* attachedServicesJourney(xmd: CompiledXmd): Operation<void> {
  const result = yield* expectSuite(
    xmd,
    ["smoke-test/attached-service-ping-pong.test.md", ...GUIDE_INCLUDES],
    /\b1 passed \| 0 failed/,
    yield* peerEnvironment(xmd),
  );
  const ports = new Map(
    [...result.stderr.matchAll(/service endpoint:(ping|pong):127\.0\.0\.1:(\d+)/g)].map(
      ([, name, port]) => [name, Number(port)],
    ),
  );
  expect([...ports.keys()].sort()).toEqual(["ping", "pong"]);
  for (const port of ports.values()) {
    expect(yield* portRefuses(port)).toBe(true);
  }
}

/** Every document beneath core's source, with no search path for a built-in. */
export function* builtInsJourney(xmd: CompiledXmd): Operation<void> {
  yield* expectSuite(xmd, ["packages/core/src"], /\b[1-9]\d* passed \| 0 failed/, {
    PATH: COMMANDS,
  });
}

/**
 * `xmd run` reaching `xmd test-agent` through ACPX, both of them this
 * executable. The document holds the unmatched prompt and both teardown proofs.
 */
export function* agentJourney(xmd: CompiledXmd): Operation<void> {
  yield* expectSuite(
    xmd,
    ["smoke-test/agent/README.md", "--include", "smoke-test/agent/components"],
    /\b4 passed \| 0 failed/,
    { PATH: COMMANDS },
  );
}

/** An inline document renders, resolves from the working directory and writes nothing. */
export function* inlineDocumentJourney(xmd: CompiledXmd): Operation<void> {
  const cwd = yield* useSmokeDocuments(xmd);
  const before = (yield* readdir(cwd)).sort();

  const heading = yield* xmd.run(["-e", "# Hello", "--raw"], { cwd });
  expect(heading.code).toBe(0);
  expect(heading.stdout.trimEnd()).toBe("# Hello");

  const component = yield* xmd.run(["-e", "<Badge />", "--include", "smoke-test", "--raw"], {
    cwd,
  });
  expect(component.code).toBe(0);
  expect(component.stdout).toContain("✓ verified");

  const file = yield* xmd.run(["-e", '<File path="smoke-test/Badge.md" />', "--raw"], { cwd });
  expect(file.code).toBe(0);
  expect(file.stdout).toContain("verified");

  const stray = yield* xmd.run(["-e", "<Else>orphan</Else>", "--raw"], { cwd });
  expect(stray.code).toBe(1);
  expect(stray.stderr).toContain("(<eval>:1:1)");

  expect((yield* readdir(cwd)).sort()).toEqual(before);
}

/**
 * Secret detection refuses a credential by default, and only the bare opt-out
 * turns it off. The credential is assembled here, so no usable-looking literal
 * is committed.
 */
export function* secretDetectionJourney(xmd: CompiledXmd): Operation<void> {
  const canary = `ghp_${"abcdefghijklmnopqrstuvwxyz0123456789"}`;
  const document = `# Smoke\n\ntoken ${canary}\n`;

  const refused = yield* xmd.run(["-e", document, "--raw"]);
  expect(refused.code).toBeGreaterThan(0);
  expect(refused.stderr).toContain("secret detection rejected content");
  expect(refused.stdout + refused.stderr).not.toContain(canary);

  const allowed = yield* xmd.run(["-e", document, "--raw", "--no-secret-detection"]);
  expect(allowed.code).toBe(0);
  expect(allowed.stdout).toContain(canary);
  expect(allowed.stderr.split(/\r?\n/).filter((line) => line === SECRETS_DISABLED)).toHaveLength(1);

  const valued = yield* xmd.run(["-e", document, "--raw", "--secret-detection=false"]);
  expect(valued.code).toBeGreaterThan(0);
  expect(valued.stderr).toContain("does not take a value");
}

/** A value root prints its JSON result and nothing of its body. */
export function* valueRootJourney(xmd: CompiledXmd): Operation<void> {
  const cwd = yield* useSmokeDocuments(xmd);
  const result = yield* xmd.run(["run", "smoke-test/value-root.md"], { cwd });
  expect(result.code).toBe(0);
  expect(result.stdout.trimEnd()).toBe('{"passed":true,"summary":"no findings"}');
}

/** Help lists a document's targets in order, and a target runs without its sibling. */
export function* documentTargetsJourney(xmd: CompiledXmd): Operation<void> {
  const cwd = yield* useSmokeDocuments(xmd);
  const document = "smoke-test/document-targets.md";

  const help = yield* xmd.run(["run", document, "--help"], { cwd });
  expect(help.code).toBe(0);
  expect(help.stdout.match(/smoke-test\/document-targets\.md#[A-Za-z]*/g)).toEqual([
    `${document}#Alpha`,
    `${document}#Beta`,
  ]);
  expect(help.stdout).toContain("ALPHA_DESCRIBED");

  const targeted = yield* xmd.run(["run", `${document}#Alpha`, "--raw"], { cwd });
  expect(targeted.code).toBe(0);
  expect(targeted.stdout).toContain("ALPHA_RAN");
  expect(targeted.stdout).not.toContain("BETA_RAN");
}
