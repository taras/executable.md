/**
 * The standalone executable owning a session beside the Deno `xmd`, with no
 * terminal and no agent.
 *
 * `bun-sidekick-sessions.test.ts` moves a real chat between the builds, through
 * POSIX terminals. This suite asks what every release target has to answer: an
 * owner in either runtime excludes both builds, its death frees the lock and
 * leaves its record, and either build recovers what the other's owner abandoned.
 * Each build reaches the namespace through a home directory of the row's own.
 *
 * The peer needs `deno` on PATH and fails without it.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { ensure, scoped, until } from "effection";
import type { Operation } from "effection";
import { realpath } from "node:fs/promises";
import { delimiter, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { agentSessionKeyDigest } from "@executablemd/runtime";
import type { AgentSessionKey } from "@executablemd/runtime";
import { createAcpxSessionStore } from "@executablemd/acp";
import { createEmbeddedAdapters } from "@executablemd/acp/embedded-adapters";
import { deriveSessionKey } from "../../packages/acp/src/session-key.ts";

import { compileBun } from "../lib/compile-bun.ts";
import { SESSION } from "./advisory-lock-hosts.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const fixture = (name: string) => join(ROOT, "scripts/tests/fixtures", name);

type Command = readonly string[];
type Build = "deno" | "bun";

const DENO: Command = [
  "deno",
  "run",
  "--quiet",
  "--allow-all",
  // Another runtime installed this tree, so Deno reads it as it is.
  "--node-modules-dir=manual",
  "--frozen",
];

/** What runs a fixture under each runtime. */
const RUNTIMES: Record<Build, Command> = { deno: DENO, bun: [process.execPath] };

const KEY_DIGEST = agentSessionKeyDigest(SESSION);

interface Machine {
  readonly root: string;
  run(command: Command): Operation<ProcessResult>;
}

function* useMachine(): Operation<Machine> {
  const home = yield* useTempDirectory("xmd-bun-ownership-");
  const { denoDir } = JSON.parse(
    (yield* exec("deno", { arguments: ["info", "--json"], cwd: home }).expect()).stdout,
  );
  const inherited = Object.entries(process.env).flatMap(([name, value]) =>
    value === undefined ? [] : [[name, value] as const],
  );
  return {
    root: join(home, ".acpx", "xmd-native-sessions", "v1"),
    *run([program, ...args]) {
      return yield* exec(shellQuote(program!), {
        arguments: args,
        cwd: home,
        env: {
          ...Object.fromEntries(inherited),
          HOME: home,
          USERPROFILE: home,
          DENO_DIR: String(denoDir),
        },
      }).join();
    },
  };
}

/** Take the session, state its route and leave it, in a process of this runtime. */
function* settle(machine: Machine, runtime: Build): Operation<string> {
  const settled = yield* machine.run([
    ...RUNTIMES[runtime],
    fixture("advisory-session-settler.ts"),
    machine.root,
  ]);
  expect([settled.code, settled.stderr]).toEqual([0, ""]);
  return settled.stdout.trim();
}

/** Run `body` while a process of this runtime owns the session, then kill and join it. */
function whileHeld<T>(
  machine: Machine,
  runtime: Build,
  body: () => Operation<T>,
  session?: AgentSessionKey,
): Operation<T> {
  return scoped(function* () {
    const [program, ...args] = RUNTIMES[runtime];
    const owner = yield* exec(shellQuote(program!), {
      arguments: [
        ...args,
        fixture("advisory-session-owner.ts"),
        machine.root,
        ...(session === undefined ? [] : [JSON.stringify(session)]),
      ],
    });
    yield* ensure(function* () {
      try {
        process.kill(owner.pid, "SIGKILL");
      } catch {
        // Already exited.
      }
      yield* owner.join();
    });
    const output = yield* owner.stdout;
    const first = yield* output.next();
    expect(first.done ? "ended" : new TextDecoder().decode(first.value).trim()).toBe("held");
    return yield* body();
  });
}

describe("session ownership between the Deno and standalone Bun builds", () => {
  let builds: Record<Build, Command>;

  beforeAll(function* () {
    const binary = join(
      yield* useTempDirectory("xmd-bun-owner-"),
      process.platform === "win32" ? "xmd.exe" : "xmd",
    );
    yield* compileBun({ output: binary });
    builds = { deno: [...DENO, join(ROOT, "packages/cli/src/deno.ts")], bun: [binary] };
  });

  for (const [first, second, constructed] of [
    ["deno", "bun", "client-native"],
    ["bun", "deno", "acp-first"],
  ] as const) {
    it(`a session a ${first} process constructed keeps its route when a ${second} process owns it`, function* () {
      const machine = yield* useMachine();
      expect(yield* settle(machine, first)).toBe(constructed);
      expect(yield* settle(machine, second)).toBe(constructed);
      expect(yield* settle(machine, first)).toBe(constructed);
    });

    it(`a ${first} owner excludes both builds, and the ${second} build recovers it once it is killed`, function* () {
      const machine = yield* useMachine();
      const recovery = (revision: string) => [
        ...["session", "recover", "--key-digest", KEY_DIGEST],
        ...["--expect", revision, "--force", "--json"],
      ];
      const revision = yield* whileHeld(machine, first, function* () {
        const seen: string[] = [];
        for (const build of [builds.deno, builds.bun]) {
          const inspected = yield* machine.run([
            ...build,
            ...["session", "ownership", "--key-digest", KEY_DIGEST, "--json"],
          ]);
          expect([inspected.code, inspected.stderr]).toEqual([0, ""]);
          seen.push(JSON.parse(inspected.stdout).recordRevision);
        }
        expect(seen[0]).toBe(seen[1]);
        for (const build of [builds.deno, builds.bun]) {
          const refused = yield* machine.run([...build, ...recovery(seen[0]!)]);
          expect(refused.code).toBe(1);
          expect(JSON.parse(refused.stderr).code).toBe("busy");
        }
        return seen[0]!;
      });

      // The lock died with its owner; what the owner left unfinished did not.
      expect(yield* settle(machine, first)).toBe("AgentSessionRecoveryRequired");
      expect(yield* settle(machine, second)).toBe("AgentSessionRecoveryRequired");
      const recovered = yield* machine.run([...builds[second], ...recovery(revision)]);
      expect([recovered.code, recovered.stderr]).toEqual([0, ""]);
      expect(JSON.parse(recovered.stdout)).toMatchObject({ release: "forced" });
      expect(yield* settle(machine, first)).toBe(constructed);
    });
  }

  if (process.platform === "win32") {
    describe("Windows embedded Claude and Codex launch through standalone Bun", () => {
      type AgentName = "claude" | "codex";

      interface WindowsProviderEvent {
        readonly event: "started" | "prompt";
        readonly session: string;
        readonly resumed?: boolean;
      }

      interface LaunchRecord {
        readonly execPath: string;
        readonly version: boolean;
        readonly appServer?: boolean;
        readonly hasSessionId?: boolean;
        readonly hasResume?: boolean;
      }

      function normalizeWindowsPath(path: string): string {
        return path.toLowerCase();
      }

      function* readJsonLines(path: string): Operation<Record<string, unknown>[]> {
        if (!(yield* exists(path))) {
          return [];
        }
        return (yield* readTextFile(path))
          .split("\n")
          .filter((line) => line.trim().length > 0)
          .map((line) => JSON.parse(line));
      }

      function* compileDouble(source: string, outfile: string, bunCache: string): Operation<void> {
        const built = yield* exec(shellQuote(process.execPath), {
          arguments: ["--no-install", "build", "--compile", source, "--outfile", outfile],
          cwd: ROOT,
          env: {
            ...Object.fromEntries(
              Object.entries(process.env).flatMap(([name, value]) =>
                value === undefined ? [] : [[name, value] as const],
              ),
            ),
            BUN_INSTALL_CACHE_DIR: bunCache,
            BUN_CONFIG_REGISTRY: "http://127.0.0.1:1",
          },
        }).join();
        expect([built.code, built.stderr]).toEqual([0, ""]);
      }

      function* readProviderEvents(
        agent: AgentName,
        path: string,
      ): Operation<WindowsProviderEvent[]> {
        const lines = yield* readJsonLines(path);
        const events: WindowsProviderEvent[] = [];
        for (const line of lines) {
          if (agent === "claude") {
            const kind = line.event;
            if (kind === "started" || kind === "prompt") {
              events.push({
                event: kind,
                session: String(line.session),
                resumed: line.resumed === true,
              });
            }
          } else {
            const kind = line.event;
            const thread = String(line.thread);
            if (kind === "thread/start") {
              events.push({ event: "started", session: thread, resumed: false });
            } else if (kind === "thread/resume") {
              events.push({ event: "started", session: thread, resumed: true });
            } else if (kind === "turn/accepted") {
              events.push({ event: "prompt", session: thread });
            }
          }
        }
        return events;
      }

      function* readLaunches(path: string): Operation<LaunchRecord[]> {
        const lines = yield* readJsonLines(path);
        return lines.map((line) => ({
          execPath: String(line.execPath),
          version: line.version === true,
          ...(typeof line.appServer === "boolean" ? { appServer: line.appServer } : {}),
          ...(typeof line.hasSessionId === "boolean" ? { hasSessionId: line.hasSessionId } : {}),
          ...(typeof line.hasResume === "boolean" ? { hasResume: line.hasResume } : {}),
        }));
      }

      it("launches real packaged Claude and Codex adapters with spaces, continues legacy string records, and enforces Deno/Bun ownership and recovery", function* () {
        const scratch = yield* until(realpath(yield* useTempDirectory("xmd-win-agents-")));
        const home = join(scratch, "User Home & Co");
        const workspace = join(scratch, "Work Space");
        const binDir = join(scratch, "Program Files");
        const explicitDir = join(scratch, "Explicit Tools");
        const bunCache = join(scratch, "Bun Cache");
        const claudeState = join(scratch, "State Claude");
        const codexState = join(scratch, "State Codex");
        for (const dir of [
          home,
          workspace,
          join(workspace, ".git"),
          binDir,
          explicitDir,
          bunCache,
          claudeState,
          codexState,
          join(codexState, "holders"),
          join(codexState, "replies"),
        ]) {
          yield* ensureDir(dir);
        }
        for (const [turn, answer] of [
          [1, "win-codex-answer-1"],
          [2, "win-codex-answer-2"],
          [3, "win-codex-answer-3"],
        ] as const) {
          yield* writeTextFile(join(codexState, "replies", `${turn}.txt`), answer);
        }

        const claudeExe = join(binDir, "claude.exe");
        const codexExe = join(explicitDir, "codex host.exe");
        yield* compileDouble(
          join(ROOT, "packages/acp/tests/fixtures/fake-claude-cli.cjs"),
          claudeExe,
          bunCache,
        );
        yield* compileDouble(
          join(ROOT, "packages/acp/tests/fixtures/fake-codex-app-server.cjs"),
          codexExe,
          bunCache,
        );

        const { denoDir } = JSON.parse(
          (yield* exec("deno", { arguments: ["info", "--json"], cwd: home }).expect()).stdout,
        );
        const baseEnv: Record<string, string> = {};
        let currentPath = "";
        for (const [name, value] of Object.entries(process.env)) {
          if (value === undefined) {
            continue;
          }
          const upper = name.toUpperCase();
          if (upper === "PATH") {
            currentPath = value;
            continue;
          }
          if (
            upper === "HOME" ||
            upper === "USERPROFILE" ||
            upper === "CLAUDE_CODE_EXECUTABLE" ||
            upper === "CODEX_PATH" ||
            upper === "DENO_DIR" ||
            upper === "NPM_CONFIG_UPDATE_NOTIFIER"
          ) {
            continue;
          }
          baseEnv[name] = value;
        }
        const sharedEnv: Record<string, string> = {
          ...baseEnv,
          HOME: home,
          USERPROFILE: home,
          DENO_DIR: String(denoDir),
          NPM_CONFIG_UPDATE_NOTIFIER: "false",
          PATH: `${binDir}${delimiter}${currentPath}`,
        };

        const machine: Machine = {
          root: join(home, ".acpx", "xmd-native-sessions", "v1"),
          *run([program, ...args]) {
            return yield* exec(shellQuote(program!), {
              arguments: args,
              cwd: workspace,
              env: sharedEnv,
            }).join();
          },
        };

        const adapters = createEmbeddedAdapters(join(home, ".xmd", "adapters"));
        const store = createAcpxSessionStore(join(home, ".acpx"));
        const sessionName = "win-session";

        function* runTurn(
          agent: AgentName,
          docName: string,
          promptText: string,
          extraEnv: Record<string, string>,
        ): Operation<ProcessResult> {
          const docPath = join(workspace, docName);
          yield* writeTextFile(
            docPath,
            `<Session name="${sessionName}">\n  <Prompt text="${promptText}" />\n</Session>\n`,
          );
          const [program, ...prefix] = builds.bun;
          return yield* exec(shellQuote(program!), {
            arguments: [...prefix, "run", docPath, "--default-agent", agent, "--deny-all", "--raw"],
            cwd: workspace,
            env: { ...sharedEnv, ...extraEnv },
          }).join();
        }

        const claudeLog = join(claudeState, "events.jsonl");
        const claudeLaunchLog = join(claudeState, "launch.jsonl");
        const codexLog = join(codexState, "events.jsonl");
        const codexLaunchLog = join(codexState, "launch.jsonl");

        const agentCases = [
          {
            agent: "claude" as const,
            expectedExe: yield* until(realpath(claudeExe)),
            firstAnswer: "win-claude-answer",
            secondAnswer: "win-claude-answer",
            eventLog: claudeLog,
            launchLog: claudeLaunchLog,
            // PATH discovery for claude.exe in the spaced Program Files directory.
            env: {
              FAKE_CLAUDE_LOG: claudeLog,
              FAKE_CLAUDE_LAUNCH_LOG: claudeLaunchLog,
              FAKE_CLAUDE_STATE_DIR: claudeState,
              FAKE_CLAUDE_REPLY: "win-claude-answer",
            },
          },
          {
            agent: "codex" as const,
            expectedExe: yield* until(realpath(codexExe)),
            firstAnswer: "win-codex-answer-1",
            secondAnswer: "win-codex-answer-2",
            eventLog: codexLog,
            launchLog: codexLaunchLog,
            // Explicit spaced CODEX_PATH override for codex host.exe.
            env: {
              CODEX_PATH: codexExe,
              FAKE_CODEX_WRITERS: codexState,
              FAKE_CODEX_LAUNCH_LOG: codexLaunchLog,
            },
          },
        ] as const;

        let claudeTuple: AgentSessionKey | undefined;
        let claudeRouteBytes = "";
        let claudeDigest = "";

        for (const row of agentCases) {
          const legacyCommand = adapters.command(row.agent);
          const expectedArgv = ["node", adapters.executablePath(row.agent)];
          const sessionKey = deriveSessionKey(legacyCommand, workspace, sessionName);
          const tuple: AgentSessionKey = {
            provider: "acpx",
            agent: legacyCommand,
            sessionKey,
          };
          const digest = agentSessionKeyDigest(tuple);
          const routePath = join(machine.root, "routes", `${digest}.json`);

          // Turn 1: fresh creation via real packaged adapter and compiled xmd.exe.
          const first = yield* runTurn(row.agent, `${row.agent}-1.md`, "turn one", row.env);
          expect([first.code, first.stderr]).toEqual([0, ""]);
          expect(first.stdout).toContain(row.firstAnswer);

          const launchesAfterFirst = yield* readLaunches(row.launchLog);
          expect(
            launchesAfterFirst.some(
              (entry) =>
                entry.version &&
                normalizeWindowsPath(entry.execPath) === normalizeWindowsPath(row.expectedExe),
            ),
          ).toBe(true);
          if (row.agent === "codex") {
            expect(
              launchesAfterFirst.some(
                (entry) =>
                  entry.appServer === true &&
                  normalizeWindowsPath(entry.execPath) === normalizeWindowsPath(row.expectedExe),
              ),
            ).toBe(true);
          } else {
            expect(
              launchesAfterFirst.some(
                (entry) =>
                  entry.hasSessionId === true &&
                  normalizeWindowsPath(entry.execPath) === normalizeWindowsPath(row.expectedExe),
              ),
            ).toBe(true);
          }

          const eventsAfterFirst = yield* readProviderEvents(row.agent, row.eventLog);
          const startsAfterFirst = eventsAfterFirst.filter((entry) => entry.event === "started");
          const promptsAfterFirst = eventsAfterFirst.filter((entry) => entry.event === "prompt");
          expect(startsAfterFirst).toHaveLength(1);
          expect(startsAfterFirst[0]?.resumed).toBe(false);
          expect(promptsAfterFirst).toHaveLength(1);
          expect(promptsAfterFirst[0]?.session).toBe(startsAfterFirst[0]?.session);

          const record = yield* until(store.load(sessionKey));
          if (record === undefined) {
            throw new Error(`missing ${row.agent} session record after first turn`);
          }
          expect(record.agentCommand).toBe(legacyCommand);
          expect(record.agentArgv).toEqual(expectedArgv);
          expect(record.acpSessionId).toBeDefined();
          expect(record.agentSessionId).toBeDefined();

          const originalRoute = yield* readTextFile(routePath);
          expect(JSON.parse(originalRoute)).toMatchObject({
            route: "acp-first",
            provider: "acpx",
            agent: legacyCommand,
            sessionKey,
          });

          // Round-trip through the real store removing only agentArgv, then verify
          // the legacy string-only seed before launching the fresh xmd.exe process.
          const { agentArgv: _removed, ...legacySeed } = record;
          yield* until(store.save(legacySeed));
          const verifiedSeed = yield* until(store.load(sessionKey));
          expect(verifiedSeed?.agentCommand).toBe(legacyCommand);
          expect(verifiedSeed?.agentArgv).toBe(undefined);
          expect(verifiedSeed?.acpSessionId).toBe(record.acpSessionId);
          expect(verifiedSeed?.agentSessionId).toBe(record.agentSessionId);
          expect(verifiedSeed?.messages).toEqual(record.messages);

          // Turn 2: fresh xmd.exe process continues the legacy string-only seed.
          const second = yield* runTurn(row.agent, `${row.agent}-2.md`, "turn two", row.env);
          expect([second.code, second.stderr]).toEqual([0, ""]);
          expect(second.stdout).toContain(row.secondAnswer);

          const eventsAfterSecond = yield* readProviderEvents(row.agent, row.eventLog);
          expect(new Set(eventsAfterSecond.map((entry) => entry.session)).size).toBe(1);
          const startsAfterSecond = eventsAfterSecond.filter((entry) => entry.event === "started");
          const promptsAfterSecond = eventsAfterSecond.filter((entry) => entry.event === "prompt");
          expect(startsAfterSecond.filter((entry) => entry.resumed === false)).toHaveLength(1);
          expect(
            startsAfterSecond.filter((entry) => entry.resumed === true).length,
          ).toBeGreaterThan(0);
          expect(promptsAfterSecond).toHaveLength(2);

          const continued = yield* until(store.load(sessionKey));
          expect(continued?.agentCommand).toBe(legacyCommand);
          expect(continued?.agentArgv).toEqual(expectedArgv);
          expect(continued?.acpSessionId).toBe(record.acpSessionId);
          expect(continued?.agentSessionId).toBe(record.agentSessionId);
          expect(yield* readTextFile(routePath)).toBe(originalRoute);

          if (row.agent === "claude") {
            claudeTuple = tuple;
            claudeRouteBytes = originalRoute;
            claudeDigest = digest;
          }
        }

        // Step W.3: hold the original Claude tuple in the Deno owner fixture,
        // verify compiled contention refusal and live force refusal, kill and join,
        // require recovery, reject stale revision, force with current revision,
        // and verify explicit retry continues the original conversation.
        const claudeRow = agentCases[0];
        const inspect = ["session", "ownership", "--key-digest", claudeDigest, "--json"];
        const recover = (revision: string) => [
          "session",
          "recover",
          "--key-digest",
          claudeDigest,
          "--expect",
          revision,
          "--force",
          "--json",
        ];
        const eventsBeforeHold = (yield* readProviderEvents("claude", claudeLog)).length;

        const revision = yield* whileHeld(
          machine,
          "deno",
          function* () {
            const seen: string[] = [];
            for (const build of [builds.deno, builds.bun]) {
              const inspected = yield* machine.run([...build, ...inspect]);
              expect([inspected.code, inspected.stderr]).toEqual([0, ""]);
              seen.push(JSON.parse(inspected.stdout).recordRevision);
            }
            expect(seen[0]).toBe(seen[1]);

            const contended = yield* runTurn("claude", "claude-busy.md", "unsent", claudeRow.env);
            expect(contended.code).not.toBe(0);
            expect(contended.stderr).toContain("another live owner holds this session");
            expect((yield* readProviderEvents("claude", claudeLog)).length).toBe(eventsBeforeHold);

            for (const build of [builds.deno, builds.bun]) {
              const liveForce = yield* machine.run([...build, ...recover(seen[0]!)]);
              expect(liveForce.code).toBe(1);
              expect(JSON.parse(liveForce.stderr).code).toBe("busy");
            }
            return seen[0]!;
          },
          claudeTuple,
        );

        // Owner died: compiled retry refuses until recovery, stale revision fails,
        // current revision succeeds, and explicit retry continues the original session.
        const beforeRecovery = yield* runTurn(
          "claude",
          "claude-blocked.md",
          "unsent",
          claudeRow.env,
        );
        expect(beforeRecovery.code).not.toBe(0);
        expect(beforeRecovery.stderr).toContain("session ownership requires recovery");
        expect((yield* readProviderEvents("claude", claudeLog)).length).toBe(eventsBeforeHold);

        const staleRevision = revision === "0".repeat(64) ? "1".repeat(64) : "0".repeat(64);
        const staleForce = yield* machine.run([...builds.bun, ...recover(staleRevision)]);
        expect(staleForce.code).toBe(1);
        expect(JSON.parse(staleForce.stderr).code).toBe("stale-expectation");

        const recovered = yield* machine.run([...builds.bun, ...recover(revision)]);
        expect([recovered.code, recovered.stderr]).toEqual([0, ""]);
        expect(JSON.parse(recovered.stdout)).toMatchObject({ release: "forced" });

        const third = yield* runTurn("claude", "claude-3.md", "turn three", claudeRow.env);
        expect([third.code, third.stderr]).toEqual([0, ""]);
        expect(third.stdout).toContain(claudeRow.secondAnswer);

        const eventsAfterThird = yield* readProviderEvents("claude", claudeLog);
        expect(new Set(eventsAfterThird.map((entry) => entry.session)).size).toBe(1);
        expect(
          eventsAfterThird.filter((entry) => entry.event === "started" && entry.resumed === false),
        ).toHaveLength(1);
        expect(eventsAfterThird.filter((entry) => entry.event === "prompt")).toHaveLength(3);
        expect(yield* readTextFile(join(machine.root, "routes", `${claudeDigest}.json`))).toBe(
          claudeRouteBytes,
        );
      });
    });
  }
});
