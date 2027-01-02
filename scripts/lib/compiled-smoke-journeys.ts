/**
 * What only a compiled `xmd` shows about running a document, observed from
 * outside its process.
 *
 * `scripts/smoke-*.ts` runs these with the Deno `dist/xmd` and
 * `bun-standalone.test.ts` with the Bun executable it builds, so neither can
 * assert less than the other.
 */

import { shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "./temp-directory.ts";
import { when } from "@effectionx/converge";
import { ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { call, ensure, race, resource, scoped, spawn, withResolvers } from "effection";
import type { Operation, Task } from "effection";
import { createServer } from "node:http";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { CompiledXmd } from "./compiled-xmd.ts";

/** Where core declares `printErrors`, which a component marks itself with. */
const COMPONENT_FAILURES = fileURLToPath(
  new URL("../../packages/core/src/component-failures.ts", import.meta.url),
);

/** The system's own commands, for a document that runs `bash` or Git. */
const COMMANDS = "/usr/bin:/bin";

/** How long a run has to reach the command its document holds open. */
const STARTUP_BOUND = 60_000;

/** How long a held run may last, which covers every run made while it is held. */
const HELD_BOUND = 180_000;

/** Wait for what a held run does, or report that it ended without doing it. */
function reaching(
  running: Task<ProcessResult>,
  what: string,
  reached: () => Operation<boolean>,
): Operation<void> {
  return race([
    call(function* () {
      yield* when(
        function* () {
          if (!(yield* reached())) {
            throw new Error(`the run never reached ${what}`);
          }
        },
        { timeout: STARTUP_BOUND },
      );
    }),
    call(function* () {
      const ended = yield* running;
      throw new Error(`the run exited ${ended.code} before ${what}:\n${ended.stderr}`);
    }),
  ]);
}

/**
 * A command's output arrives while the run is still going.
 *
 * Gated rather than timed: the command cannot print its last line until this
 * has seen its first and released it.
 */
export function progressiveOutputJourney(xmd: CompiledXmd): Operation<void> {
  return scoped(function* () {
    const release = join(xmd.directory, "release");
    yield* writeTextFile(
      join(xmd.directory, "progressive.md"),
      [
        "# Progressive",
        "",
        "```bash exec",
        `echo EARLY; while [ ! -f ${shellQuote(release)} ]; do sleep 0.05; done; echo LATE`,
        "```",
        "",
      ].join("\n"),
    );

    let seen = "";
    const decoder = new TextDecoder();
    yield* Stdio.around({
      *stdout(line, next) {
        seen += decoder.decode(line[0], { stream: true });
        return yield* next(...line);
      },
    });
    const running = yield* spawn(() =>
      xmd.run(["run", "progressive.md", "--raw"], {
        env: { PATH: COMMANDS },
        timeout: HELD_BOUND,
      }),
    );
    yield* reaching(running, "its first output", function* () {
      return seen.includes("EARLY");
    });
    // A run that printed the command's source would show both words here.
    assert.ok(!seen.includes("LATE"));

    yield* writeTextFile(release, "go");
    const finished = yield* running;
    assert.deepEqual({ code: finished.code, stderr: finished.stderr }, { code: 0, stderr: "" });
    assert.ok(finished.stdout.includes("LATE"));
  });
}

/** A failed command ends the document and the process, with no `<Output>` declared. */
export function* failFastJourney(xmd: CompiledXmd): Operation<void> {
  const marker = join(xmd.directory, "never");
  yield* writeTextFile(
    join(xmd.directory, "failing.md"),
    [
      "# Failing",
      "",
      "```bash exec",
      "echo BEFORE; exit 4",
      "```",
      "",
      "```bash exec",
      `touch ${shellQuote(marker)}`,
      "```",
      "",
    ].join("\n"),
  );

  const failed = yield* xmd.run(["run", "failing.md", "--raw"], { env: { PATH: COMMANDS } });
  // A run ended by a signal has no status, and is not the exit this is about.
  assert.ok(failed.code !== undefined && failed.code > 0);
  assert.ok(failed.stdout.includes("BEFORE"));
  assert.equal(yield* exists(marker), false);
}

/**
 * A component marked by a second copy of core keeps its declaration.
 *
 * `bundle` writes that copy, self-contained, with the host's own bundler. The
 * component throws, so the run succeeds only if the executable's engine reads
 * the mark: the failure is printed and the document continues past it.
 */
export function* loadedCopyJourney(
  xmd: CompiledXmd,
  bundle: (input: string, output: string) => Operation<void>,
): Operation<void> {
  const installed = join(xmd.directory, "node_modules/@executablemd/core/mod.js");
  yield* ensureDir(dirname(installed));
  yield* bundle(COMPONENT_FAILURES, installed);

  const components = join(xmd.directory, "components");
  yield* ensureDir(components);
  yield* writeTextFile(
    join(components, "LoadedCopyPrintedError.ts"),
    [
      'import { printErrors } from "../node_modules/@executablemd/core/mod.js";',
      "",
      "export default printErrors(function* () {",
      '  throw new Error("LOADED_COPY_PRINT_ERRORS");',
      "});",
      "",
    ].join("\n"),
  );

  const result = yield* xmd.run([
    "-e",
    "<LoadedCopyPrintedError />\n\nAFTER_LOADED_COPY",
    "--include",
    components,
    "--raw",
  ]);
  expectSuccess(result);
  assert.ok(result.stdout.includes("LOADED_COPY_PRINT_ERRORS"));
  assert.ok(result.stdout.includes("AFTER_LOADED_COPY"));
}

/** A run that exited zero, or a failure carrying what it printed. */
function expectSuccess(result: ProcessResult): void {
  if (result.code !== 0) {
    throw new Error(`the compiled xmd exited ${result.code}:\n${result.stdout}${result.stderr}`);
  }
}

interface Loopback {
  readonly origin: string;
  readonly requests: readonly string[];
}

function useLoopback(): Operation<Loopback> {
  return resource(function* (provide) {
    const requests: string[] = [];
    const server = createServer((request, response) => {
      requests.push(`${request.method} ${request.url}`);
      response.setHeader("content-type", "application/json");
      response.setHeader("x-observed", "smoke");
      response.writeHead(200);
      response.end('{"greeting":"hello"}');
    });

    const listening = withResolvers<void>();
    // `yield* ensure(...)` is itself a suspension, so the handler is attached
    // only once its removal is registered.
    let onError: ((error: Error) => void) | undefined;
    yield* ensure(() => {
      if (onError) {
        server.off("error", onError);
      }
    });
    onError = (error: Error) => listening.reject(error);
    server.on("error", onError);

    yield* ensure(function* () {
      const closed = withResolvers<void>();
      server.closeAllConnections();
      server.close(() => closed.resolve());
      yield* closed.operation;
    });
    server.listen(0, "127.0.0.1", () => listening.resolve());
    yield* listening.operation;

    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("the loopback server reported no TCP address");
    }
    yield* provide({ origin: `http://127.0.0.1:${address.port}`, requests });
  });
}

/**
 * `<Fetch>` resolves with no search path, makes one request and binds a
 * detached response.
 */
export function fetchJourney(xmd: CompiledXmd): Operation<void> {
  return scoped(function* () {
    const server = yield* useLoopback();
    // Not `fetch.md`: the run's own directory is a component search path, and on
    // a case-insensitive filesystem a document with that name shadows `<Fetch>`.
    yield* writeTextFile(
      join(xmd.directory, "read.md"),
      [
        "```js eval",
        "const ready = true;",
        "```",
        "",
        `<Fetch url="${server.origin}/greeting" headers={{ Accept: "application/json" }} as="answer" />`,
        "",
        "```js eval",
        "const said = `${answer.status} ${answer.headers['x-observed']} ${JSON.parse(answer.body).greeting}`;",
        "```",
        "",
        "CAPTURED {said}",
        "",
      ].join("\n"),
    );

    const run = yield* xmd.run(["run", "read.md", "--raw"]);
    expectSuccess(run);
    assert.ok(run.stdout.includes("CAPTURED 200 smoke hello"));
    assert.deepEqual(server.requests, ["GET /greeting"]);
  });
}

/** Git, run with an environment a caller's own configuration cannot reach. */
function* git(args: readonly string[], cwd: string, home: string): Operation<string> {
  const ran = yield* exec("git", {
    arguments: [...args],
    cwd,
    env: {
      PATH: COMMANDS,
      HOME: home,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      LC_ALL: "C",
      GIT_AUTHOR_NAME: "Smoke",
      GIT_AUTHOR_EMAIL: "smoke@example.invalid",
      GIT_COMMITTER_NAME: "Smoke",
      GIT_COMMITTER_EMAIL: "smoke@example.invalid",
    },
  }).join();
  if (ran.code !== 0) {
    throw new Error(`git ${args.join(" ")} failed: ${ran.stderr}`);
  }
  return ran.stdout.trim();
}

/**
 * Repository composition: the ambient repository, the lock on a managed
 * checkout, and the authored Git vocabulary.
 *
 * The provider is assembled at a runtime-named entrypoint, holds a managed
 * checkout with a kernel-released lock, and finds the ambient repository from
 * the directory the command runs in. The managed root follows `HOME`, which is
 * a temporary directory here.
 */
export function repositoryCompositionJourney(xmd: CompiledXmd): Operation<void> {
  return scoped(function* () {
    const home = yield* useTempDirectory("xmd-smoke-orc-home-");
    const managed = yield* useTempDirectory("xmd-smoke-orc-managed-");
    const workspace = yield* useTempDirectory("xmd-smoke-orc-");
    const checkout = join(workspace, "checkout");
    const run = (document: string, cwd: string, timeout?: number): Operation<ProcessResult> =>
      xmd.run(["run", document, "--allow-absolute", "--raw"], {
        cwd,
        timeout,
        env: {
          PATH: COMMANDS,
          HOME: managed,
          GIT_CONFIG_GLOBAL: join(home, ".gitconfig"),
          GIT_CONFIG_SYSTEM: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
          GIT_TERMINAL_PROMPT: "0",
          LC_ALL: "C",
        },
      });

    // A run commits as the invoking user and refuses when the host names none.
    yield* writeTextFile(
      join(home, ".gitconfig"),
      ["[user]", "\tname = Smoke Runner", "\temail = smoke@example.invalid", ""].join("\n"),
    );
    yield* git(["init", "--initial-branch=main", checkout], workspace, home);
    yield* git(["commit", "--allow-empty", "-m", "first"], checkout, home);
    const started = yield* git(["rev-parse", "HEAD"], checkout, home);

    // The command writes where it stands to a file, so what is read back is the
    // checkout Git resolved and not a line parsed out of a rendered document.
    const release = join(workspace, "release");
    const marker = join(workspace, "standing-in");
    yield* writeTextFile(
      join(checkout, "smoke.md"),
      [
        "# Ordinary repository composition",
        "",
        '<Worktree name="smoke" branch="smoke" as="worktree" />',
        "",
        "<Dir path={worktree}>",
        "",
        "```bash exec",
        `git rev-parse --show-toplevel > ${shellQuote(marker)}; while [ ! -f ${shellQuote(release)} ]; do sleep 0.05; done`,
        "```",
        "",
        "</Dir>",
        "",
      ].join("\n"),
    );

    const holding = yield* spawn(() => run("smoke.md", checkout, HELD_BOUND));
    yield* reaching(holding, "its worktree command", () => exists(marker));

    // The gate is still closed, so a run that waited for the slot instead of
    // being refused would end at its own deadline here.
    const contended = yield* run("smoke.md", checkout);
    assert.ok(contended.code !== undefined && contended.code > 0);
    assert.ok((contended.stdout + contended.stderr).includes("another process is working in"));

    yield* writeTextFile(release, "go\n");
    expectSuccess(yield* holding);

    // The checkout outlives its run as a linked worktree of the ambient
    // repository, which was left where it was.
    const slot = (yield* readTextFile(marker)).trim();
    assert.equal(yield* exists(slot), true);
    assert.match(yield* readTextFile(join(slot, ".git")), /^gitdir:/u);
    assert.equal(yield* git(["rev-parse", "--show-toplevel"], slot, home), slot);
    assert.equal(yield* git(["rev-parse", "--abbrev-ref", "HEAD"], slot, home), "smoke");
    assert.equal(yield* git(["rev-parse", "HEAD"], checkout, home), started);

    // Removed first, so what it holds afterwards is the later run's own answer.
    yield* rm(marker);
    expectSuccess(yield* run("smoke.md", checkout));
    assert.equal((yield* readTextFile(marker)).trim(), slot);
    assert.equal(yield* exists(slot), true);

    const origin = join(workspace, "origin.git");
    yield* git(["init", "--bare", "--initial-branch=main", origin], workspace, home);
    yield* git(["push", origin, "main:main"], checkout, home);
    yield* writeTextFile(
      join(workspace, "vocabulary.md"),
      [
        "# The authored Git vocabulary",
        "",
        `<Repository name="vocabulary" url="${origin}">`,
        "",
        '<Worktree name="release" branch="release">',
        "",
        '<Git.Switch branch="published" />',
        "",
        '<File path="published.md">',
        "published by the compiled binary",
        "</File>",
        "",
        '<Git.Add paths="published.md" />',
        "",
        '<Git.Commit message="Publish from the compiled binary" as="commit" />',
        "",
        "<Git.Push />",
        "",
        "</Worktree>",
        "",
        "</Repository>",
        "",
      ].join("\n"),
    );
    expectSuccess(yield* run("vocabulary.md", workspace));

    // Read at the origin, the one place outside the process that holds the ref
    // the push created, the commit it published and the bytes that were staged.
    const published = yield* git(["rev-parse", "--verify", "refs/heads/published"], origin, home);
    assert.equal(
      yield* git(["log", "-1", "--pretty=%s", published], origin, home),
      "Publish from the compiled binary",
    );
    assert.equal(
      yield* git(["show", `${published}:published.md`], origin, home),
      "published by the compiled binary",
    );
  });
}
