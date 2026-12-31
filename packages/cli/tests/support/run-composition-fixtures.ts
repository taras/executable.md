import { API, useHostFiles } from "@executablemd/runtime";
import { InMemoryStream } from "@executablemd/durable-streams";
import { collect, execute, inlineSource } from "@executablemd/core";
import { installAgentComponents } from "@executablemd/agent/host";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { useCompositionComponents } from "@executablemd/git";
import { useRunComposition } from "@executablemd/git/deno";
import { type Operation, scoped, until } from "effection";
import { realpath } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import process from "node:process";
import { FileStream } from "../../src/file-stream.ts";
import { testManagedGitLockOptions } from "../../../git/tests/support/managed-lock.ts";

/** Git, with an environment a caller's own configuration cannot reach into. */
export function git(args: readonly string[], cwd: string, home: string): string {
  const outcome = spawnSync("git", [...args], {
    cwd,
    env: {
      ...(process.env.PATH === undefined ? {} : { PATH: process.env.PATH }),
      HOME: home,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
      GIT_CONFIG_NOSYSTEM: "1",
      GIT_TERMINAL_PROMPT: "0",
      LC_ALL: "C",
      GIT_AUTHOR_NAME: "Fixture",
      GIT_AUTHOR_EMAIL: "fixture@example.invalid",
      GIT_COMMITTER_NAME: "Fixture",
      GIT_COMMITTER_EMAIL: "fixture@example.invalid",
    },
    stdio: ["ignore", "pipe", "pipe"],
    encoding: "utf8",
  });
  if (outcome.status !== 0) {
    throw new Error(`git ${args.join(" ")} exited ${outcome.status}: ${outcome.stderr}`);
  }
  return outcome.stdout.trim();
}

/** A bare repository a suite can publish to, made from a real checkout. */
export function* useRemote(): Operation<string> {
  const home = yield* useTempDirectory("xmd-orc-remote-home-");
  const parent = yield* until(realpath(yield* useTempDirectory("xmd-orc-remote-")));
  const seed = join(parent, "seed");
  git(["init", "--initial-branch=main", seed], parent, home);
  git(["commit", "--allow-empty", "-m", "first"], seed, home);
  const bare = join(parent, "remote.git");
  git(["clone", "--bare", "--", seed, bare], parent, home);
  return bare;
}

/** A repository the command is "run in", and a managed root of its own. */
export function* useAmbient(
  locator?: string,
): Operation<{ checkout: string; root: string; home: string }> {
  const home = yield* useTempDirectory("xmd-orc-home-");
  const parent = yield* until(realpath(yield* useTempDirectory("xmd-orc-ambient-")));
  const checkout = join(parent, "checkout");
  if (locator === undefined) {
    git(["init", "--initial-branch=main", checkout], parent, home);
    git(["commit", "--allow-empty", "-m", "first"], checkout, home);
  } else {
    git(["clone", "--", locator, checkout], parent, home);
  }
  const managed = yield* until(realpath(yield* useTempDirectory("xmd-orc-managed-")));
  return { checkout, root: join(managed, "repositories"), home };
}

/** Run one document under the ordinary provider, on a stream a caller chose. */
export function runOrdinary(
  source: string,
  options: {
    root: string;
    cwd: string;
    journal?: string;
    stream?: InMemoryStream;
    /** Installed after the components, where a provider's own middleware goes. */
    agent?: () => Operation<void>;
  },
): Operation<unknown> {
  return scoped(function* () {
    yield* API.Env.around(
      {
        // deno-lint-ignore require-yield
        *cwd(): Operation<string> {
          return options.cwd;
        },
      },
      { at: "min" },
    );
    yield* useHostFiles();
    yield* installAgentComponents();
    yield* useCompositionComponents();
    yield* useRunComposition({
      root: options.root,
      cwd: options.cwd,
      ...testManagedGitLockOptions(),
      // deno-lint-ignore require-yield
      *identity(): Operation<string | undefined> {
        return "Fixture <fixture@example.invalid> 0 +0000";
      },
    });
    if (options.agent !== undefined) {
      yield* options.agent();
    }
    const stream =
      options.journal === undefined
        ? (options.stream ?? new InMemoryStream())
        : new FileStream(options.journal);
    return yield* collect(yield* execute({ ...inlineSource(source), stream }));
  });
}
