/**
 * The standalone Bun executable owning sessions beside the published Deno-built
 * `xmd` people already have.
 *
 * The peer is that release's own bytes, held to digests this repository pins, so
 * nothing here runs under Deno or reads this checkout's Deno host. A release
 * runs no fixture either: it owns a session the way a person's does, through
 * `xmd run` and a turn whose answer has not come. Both builds derive the session
 * themselves, from one home, workspace and name.
 *
 * They answer for Claude differently. The release installs and runs the packaged
 * adapter, which is what needs Node and npm on PATH; the candidate runs the worker
 * it carries, under the coordinate that adapter was released with. Both launch one
 * compiled, scripted CLI, which records the conversation every process began or
 * resumed: that is what says a turn continued the session.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { exec, Stdio } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { ensure, race, scoped, sleep, until } from "effection";
import type { Operation } from "effection";
import { chmod, readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import { compileBun } from "../lib/compile-bun.ts";
import { DENO_BUILT_VERSION, downloadDenoBuiltRelease } from "../lib/deno-built-release.ts";
import { writeScratch } from "../lib/prepare-claude.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FAKE_CLAUDE = join(ROOT, "packages/acp/tests/fixtures/fake-claude-cli.cjs");
const EXE = process.platform === "win32" ? ".exe" : "";

/** Installing the packaged adapter and reaching a first turn. */
const REACH_MS = 120_000;
const SETTLE_MS = 30_000;

const REPLY = "scripted-claude-answer";
const SESSION_NAME = "compatibility";

type Build = "release" | "candidate";

interface ProviderEvent {
  readonly event: "started" | "prompt";
  readonly session: string;
  readonly resumed: boolean;
  readonly pid: number | undefined;
}

interface Machine {
  run(build: Build, args: readonly string[]): Operation<ProcessResult>;
  /** Ask the one named session for a turn. */
  turn(build: Build, text: string): Operation<ProcessResult>;
  /**
   * Run `body` while a turn `build` started stays unanswered, then kill that
   * process alone and wait for it and everything it launched to be gone. A
   * failure on the way kills all of them, and waits the same.
   */
  whileHeld<T>(build: Build, turns: number, body: () => Operation<T>): Operation<T>;
  provider(): Operation<ProviderEvent[]>;
  /** The one session this home knows, by the digest its records are named for. */
  digest(): Operation<string>;
  route(): Operation<string>;
}

/** This process's environment without what would reach past the disposable home. */
function inheritedEnv(): Record<string, string> {
  const omitted = new Set(["HOME", "USERPROFILE", "CLAUDE_CODE_EXECUTABLE", "CLAUDE_CONFIG_DIR"]);
  return Object.fromEntries(
    Object.entries(process.env).flatMap(([name, value]) =>
      value === undefined || omitted.has(name.toUpperCase()) ? [] : [[name, value] as const],
    ),
  );
}

function kill(pid: number): void {
  try {
    process.kill(pid, "SIGKILL");
  } catch {
    // Already exited.
  }
}

function running(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/**
 * Every process below `root`, which has to be running still: POSIX gives an
 * orphan another parent.
 *
 * Read from the machine's table because the adapter leads a process group of its
 * own, so the owner's group does not reach it. Windows keeps naming a parent that
 * has exited, and may give its id to a later process; only a child no older than
 * the process holding that id is one it launched.
 */
function* descendants(root: number): Operation<number[]> {
  const [program, args] =
    process.platform === "win32"
      ? ([
          "powershell.exe",
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "Get-CimInstance Win32_Process | ForEach-Object { '{0} {1} {2}' -f $_.ProcessId, $_.ParentProcessId, $_.CreationDate.Ticks }",
          ],
        ] as const)
      : (["ps", ["-A", "-o", "pid=", "-o", "ppid="]] as const);
  const { stdout } = yield* scoped(function* () {
    // The table is this suite's own question, not output to report.
    yield* Stdio.around({
      // deno-lint-ignore require-yield
      *stdout() {},
    });
    return yield* exec(program, { arguments: [...args] }).expect();
  });
  const table = stdout.split("\n").flatMap((line) => {
    const [pid, parent, started = ""] = line.trim().split(/\s+/);
    return pid && parent ? [{ pid: Number(pid), parent: Number(parent), started }] : [];
  });
  const found = table.filter((one) => one.pid === root);
  if (found.length === 0) {
    throw new Error(`process ${root} is not running, so what it launched cannot be listed`);
  }
  // Grows as it is read, so each process found is searched below in its turn.
  for (const parent of found) {
    found.push(
      ...table.filter(
        (one) => one.parent === parent.pid && one.started >= parent.started && !found.includes(one),
      ),
    );
  }
  return found.slice(1).map((one) => one.pid);
}

/** Poll `check` until it holds, or fail with what `explain` saw. */
function* eventually(
  ms: number,
  check: () => Operation<boolean>,
  explain: () => Operation<string>,
): Operation<void> {
  const deadline = Date.now() + ms;
  while (!(yield* check())) {
    if (Date.now() > deadline) {
      throw new Error(yield* explain());
    }
    yield* sleep(100);
  }
}

function* useMachine(builds: Record<Build, string>, claude: string): Operation<Machine> {
  const home = yield* until(realpath(yield* useTempDirectory("xmd-release-peer-")));
  const workspace = join(home, "workspace");
  const state = join(home, "provider");
  const sessions = join(home, ".acpx", "xmd-native-sessions", "v1");
  const log = join(state, "events.jsonl");
  const hold = join(state, "hold");
  // A repository root, so neither build looks for the session above it.
  yield* ensureDir(join(workspace, ".git"));
  yield* ensureDir(state);
  const env = {
    ...inheritedEnv(),
    HOME: home,
    USERPROFILE: home,
    NPM_CONFIG_UPDATE_NOTIFIER: "false",
    CLAUDE_CODE_EXECUTABLE: claude,
    FAKE_CLAUDE_LOG: log,
    FAKE_CLAUDE_STATE_DIR: state,
    FAKE_CLAUDE_HOLD: hold,
    FAKE_CLAUDE_REPLY: REPLY,
  };

  function launch(build: Build, args: readonly string[]) {
    return exec(shellQuote(builds[build]), { arguments: [...args], cwd: workspace, env });
  }

  function* turnArgs(text: string): Operation<string[]> {
    const document = join(workspace, "turn.md");
    yield* writeTextFile(
      document,
      `<Session name="${SESSION_NAME}">\n  <Prompt text="${text}" />\n</Session>\n`,
    );
    return ["run", document, "--default-agent", "claude", "--deny-all", "--raw"];
  }

  function* provider(): Operation<ProviderEvent[]> {
    if (!(yield* exists(log))) {
      return [];
    }
    // The CLI may be part way through its last line.
    const complete = (yield* readTextFile(log)).split("\n").slice(0, -1);
    return complete.flatMap((line): ProviderEvent[] => {
      const { event, session, resumed, pid } = JSON.parse(line);
      return event === "started" || event === "prompt"
        ? [
            {
              event,
              session: String(session),
              resumed: resumed === true,
              pid: typeof pid === "number" ? pid : undefined,
            },
          ]
        : [];
    });
  }

  function* digest(): Operation<string> {
    // A record being replaced has its next version staged beside it.
    const names = (yield* until(readdir(join(sessions, "ownership")))).filter((name) =>
      name.endsWith(".json"),
    );
    expect(names).toHaveLength(1);
    return names[0]!.replace(/\.json$/, "");
  }

  return {
    provider,
    digest,
    run(build, args) {
      return launch(build, args).join();
    },
    *turn(build, text) {
      return yield* launch(build, yield* turnArgs(text)).join();
    },
    *whileHeld(build, turns, body) {
      return yield* scoped(function* () {
        yield* writeTextFile(hold, "");
        const owner = yield* launch(build, yield* turnArgs("held turn"));
        let launched: number[] | undefined;
        let gone = false;

        function* allGone(): Operation<void> {
          yield* owner.join();
          const left = () => (launched ?? []).filter(running);
          yield* eventually(
            SETTLE_MS,
            // deno-lint-ignore require-yield
            function* () {
              return left().length === 0;
            },
            // deno-lint-ignore require-yield
            function* () {
              return `processes ${left().join(", ")} outlived the killed ${build} owner`;
            },
          );
          gone = true;
        }

        yield* ensure(function* () {
          if (gone) {
            return;
          }
          for (const pid of [owner.pid, ...(launched ?? [])]) {
            kill(pid);
          }
          yield* allGone();
        });
        // Runs before the cleanup above, which kills whether or not this succeeds.
        yield* ensure(function* () {
          if (launched === undefined && running(owner.pid)) {
            launched = yield* descendants(owner.pid);
          }
        });

        yield* race([
          eventually(
            REACH_MS,
            function* () {
              return (yield* provider()).filter((one) => one.event === "prompt").length >= turns;
            },
            function* () {
              return `the ${build} build never asked for turn ${turns}: ${JSON.stringify(yield* provider())}`;
            },
          ),
          (function* (): Operation<void> {
            const ended = yield* owner.join();
            throw new Error(`the ${build} owner ended with ${ended.code} before its turn was held`);
          })(),
        ]);
        const value = yield* body();
        // What held the session to here is this process, still alive.
        expect(running(owner.pid)).toBe(true);
        launched = yield* descendants(owner.pid);
        const cli = (yield* provider()).filter((one) => one.event === "started").at(-1)?.pid;
        expect(launched).toContain(cli);

        // Only the owner is killed: what it launched ends once its input does.
        kill(owner.pid);
        yield* allGone();
        yield* rm(hold);
        return value;
      });
    },
    *route() {
      return yield* readTextFile(join(sessions, "routes", `${yield* digest()}.json`));
    },
  };
}

describe(`session ownership between published v${DENO_BUILT_VERSION} and standalone Bun`, () => {
  let builds: Record<Build, string>;
  let claude: string;

  beforeAll(function* () {
    const missing: string[] = [];
    for (const program of ["node", "npm"]) {
      const lookup =
        process.platform === "win32"
          ? { command: "where.exe", arguments: [program] }
          : { command: "sh", arguments: ["-c", `command -v ${program}`] };
      if ((yield* exec(lookup.command, { arguments: lookup.arguments }).join()).code !== 0) {
        missing.push(program);
      }
    }
    if (missing.length > 0) {
      throw new Error(`The published Deno-built peer requires ${missing.join(" and ")} on PATH`);
    }
    const directory = yield* useTempDirectory("xmd-release-peer-builds-");
    const release = join(directory, `release${EXE}`);
    const candidate = process.env.XMD_REHEARSAL_CANDIDATE ?? join(directory, `candidate${EXE}`);
    claude = join(directory, `claude${EXE}`);

    yield* writeScratch(release, yield* downloadDenoBuiltRelease(process.platform, process.arch));
    yield* until(chmod(release, 0o755));
    const version = yield* exec(shellQuote(release), {
      arguments: ["--version"],
      cwd: directory,
    }).expect();
    expect(version.stdout.trim()).toBe(DENO_BUILT_VERSION);

    if (process.env.XMD_REHEARSAL_CANDIDATE === undefined) {
      yield* compileBun({ output: candidate });
    }
    expect(yield* exists(candidate)).toBe(true);
    // Windows runs no shebang, so every target launches the CLI as an executable.
    yield* exec(shellQuote(process.execPath), {
      arguments: ["--no-install", "build", "--compile", FAKE_CLAUDE, "--outfile", claude],
      cwd: ROOT,
      env: { ...inheritedEnv(), BUN_INSTALL_CACHE_DIR: join(directory, "bun-cache") },
    }).expect();
    builds = { release, candidate };
  });

  for (const [holder, other] of [
    ["release", "candidate"],
    ["candidate", "release"],
  ] as const) {
    it(`a session the ${holder} created and holds excludes the ${other}, which recovers and continues it`, function* () {
      const machine = yield* useMachine(builds, claude);

      function* answered(build: Build, text: string): Operation<void> {
        const result = yield* machine.turn(build, text);
        expect([result.code, result.code === 0 ? "" : result.stderr]).toEqual([0, ""]);
        expect(result.stdout).toContain(REPLY);
      }

      function* refused(build: Build, text: string, reason: string): Operation<void> {
        const before = yield* machine.provider();
        const result = yield* machine.turn(build, text);
        expect(result.code).not.toBe(0);
        expect(result.stderr).toContain(reason);
        expect(yield* machine.provider()).toEqual(before);
      }

      function* inspect(build: Build, digest: string): Operation<Record<string, unknown>> {
        const args = ["session", "ownership", "--key-digest", digest, "--json"];
        const result = yield* machine.run(build, args);
        expect([result.code, result.stderr]).toEqual([0, ""]);
        return JSON.parse(result.stdout);
      }

      function recover(build: Build, digest: string, revision: string): Operation<ProcessResult> {
        return machine.run(build, [
          "session",
          "recover",
          "--key-digest",
          digest,
          "--expect",
          revision,
          "--force",
          "--json",
        ]);
      }

      yield* answered(holder, "first turn");
      const digest = yield* machine.digest();
      const route = yield* machine.route();
      expect(yield* inspect(other, digest)).toMatchObject({
        record: { keyDigest: digest, state: "idle", release: "quiesced" },
      });

      const revision = yield* machine.whileHeld(holder, 2, function* () {
        const seen = yield* inspect(other, digest);
        expect(seen).toMatchObject({
          record: { keyDigest: digest, state: "active", release: "none" },
        });
        expect(yield* inspect(holder, digest)).toEqual(seen);
        const expected = String(seen.recordRevision);
        for (const build of [other, holder]) {
          const busy = yield* recover(build, digest, expected);
          expect(busy.code).toBe(1);
          expect(JSON.parse(busy.stderr).code).toBe("busy");
        }
        yield* refused(other, "contending turn", "another live owner holds this session");
        return expected;
      });

      // The lock died with its owner; what the owner left unfinished did not.
      yield* refused(other, "unrecovered turn", "session ownership requires recovery");
      const wrong = revision === "0".repeat(64) ? "1".repeat(64) : "0".repeat(64);
      const stale = yield* recover(other, digest, wrong);
      expect(stale.code).toBe(1);
      expect(JSON.parse(stale.stderr).code).toBe("stale-expectation");
      expect((yield* inspect(other, digest)).recordRevision).toBe(revision);
      const recovered = yield* recover(other, digest, revision);
      expect([recovered.code, recovered.stderr]).toEqual([0, ""]);
      expect(JSON.parse(recovered.stdout)).toMatchObject({
        previousRecordRevision: revision,
        release: "forced",
      });

      yield* answered(other, "turn after recovery");
      yield* answered(holder, "turn after the other build");

      const events = yield* machine.provider();
      expect(new Set(events.map((one) => one.session)).size).toBe(1);
      expect(events.filter((one) => one.event === "prompt")).toHaveLength(4);
      const [created, ...later] = events.filter((one) => one.event === "started");
      expect(created?.resumed).toBe(false);
      expect(later.length).toBeGreaterThan(0);
      expect(later.every((one) => one.resumed)).toBe(true);
      // Neither build named the session again, or restated how it was constructed.
      expect(yield* machine.digest()).toBe(digest);
      expect(yield* machine.route()).toBe(route);
    });
  }
});
