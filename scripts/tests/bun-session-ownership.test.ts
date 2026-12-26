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
  run(command: Command, extraEnv?: Record<string, string>): Operation<ProcessResult>;
}

function inheritedEnv(omit: readonly string[] = []): Record<string, string> {
  const excluded = new Set(omit.map((name) => name.toUpperCase()));
  return Object.fromEntries(
    Object.entries(process.env).flatMap(([name, value]) =>
      value === undefined || excluded.has(name.toUpperCase()) ? [] : [[name, value] as const],
    ),
  );
}

function* useMachine(
  options: {
    readonly home?: string;
    readonly cwd?: string;
    readonly env?: Record<string, string>;
    readonly omitEnv?: readonly string[];
  } = {},
): Operation<Machine> {
  const home = options.home ?? (yield* useTempDirectory("xmd-bun-ownership-"));
  const { denoDir } = JSON.parse(
    (yield* exec("deno", { arguments: ["info", "--json"], cwd: home }).expect()).stdout,
  );
  const env: Record<string, string> = {
    ...inheritedEnv(options.omitEnv),
    HOME: home,
    USERPROFILE: home,
    DENO_DIR: String(denoDir),
    ...options.env,
  };
  return {
    root: join(home, ".acpx", "xmd-native-sessions", "v1"),
    *run([program, ...args], extraEnv) {
      return yield* exec(shellQuote(program!), {
        arguments: args,
        cwd: options.cwd ?? home,
        env: extraEnv === undefined ? env : { ...env, ...extraEnv },
      }).join();
    },
  };
}

function recoverArgs(digest: string, revision: string): Command {
  return ["session", "recover", "--key-digest", digest, "--expect", revision, "--force", "--json"];
}

function* expectContendedOwnership(
  machine: Machine,
  builds: Record<Build, Command>,
  digest: string,
): Operation<string> {
  const seen: string[] = [];
  for (const build of [builds.deno, builds.bun]) {
    const inspected = yield* machine.run([
      ...build,
      "session",
      "ownership",
      "--key-digest",
      digest,
      "--json",
    ]);
    expect([inspected.code, inspected.stderr]).toEqual([0, ""]);
    seen.push(JSON.parse(inspected.stdout).recordRevision);
  }
  expect(seen[0]).toBe(seen[1]);
  for (const build of [builds.deno, builds.bun]) {
    const refused = yield* machine.run([...build, ...recoverArgs(digest, seen[0]!)]);
    expect(refused.code).toBe(1);
    expect(JSON.parse(refused.stderr).code).toBe("busy");
  }
  return seen[0]!;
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
      const revision = yield* whileHeld(machine, first, () =>
        expectContendedOwnership(machine, builds, KEY_DIGEST),
      );

      // The lock died with its owner; what the owner left unfinished did not.
      expect(yield* settle(machine, first)).toBe("AgentSessionRecoveryRequired");
      expect(yield* settle(machine, second)).toBe("AgentSessionRecoveryRequired");
      const recovered = yield* machine.run([
        ...builds[second],
        ...recoverArgs(KEY_DIGEST, revision),
      ]);
      expect([recovered.code, recovered.stderr]).toEqual([0, ""]);
      expect(JSON.parse(recovered.stdout)).toMatchObject({ release: "forced" });
      expect(yield* settle(machine, first)).toBe(constructed);
    });
  }

  if (process.platform === "win32") {
    describe("Windows embedded Claude and Codex launch through standalone Bun", () => {
      type AgentName = "claude" | "codex";

      interface ProviderEvent {
        readonly event: "started" | "prompt";
        readonly session: string;
        readonly resumed?: boolean;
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
            ...inheritedEnv(),
            BUN_INSTALL_CACHE_DIR: bunCache,
            BUN_CONFIG_REGISTRY: "http://127.0.0.1:1",
          },
        }).join();
        expect([built.code, built.stderr]).toEqual([0, ""]);
      }

      function* readProviderEvents(agent: AgentName, path: string): Operation<ProviderEvent[]> {
        return (yield* readJsonLines(path)).flatMap((line): ProviderEvent[] => {
          const kind = line.event;
          if (agent === "claude") {
            return kind === "started" || kind === "prompt"
              ? [{ event: kind, session: String(line.session), resumed: line.resumed === true }]
              : [];
          }
          const session = String(line.thread);
          if (kind === "thread/start") {
            return [{ event: "started", session, resumed: false }];
          }
          if (kind === "thread/resume") {
            return [{ event: "started", session, resumed: true }];
          }
          return kind === "turn/accepted" ? [{ event: "prompt", session }] : [];
        });
      }

      function expectProviderState(
        events: readonly ProviderEvent[],
        expected: { prompts: number; resumed: boolean },
      ): void {
        expect(new Set(events.map((entry) => entry.session)).size).toBe(1);
        const starts = events.filter((entry) => entry.event === "started");
        expect(starts.filter((entry) => entry.resumed === false)).toHaveLength(1);
        if (expected.resumed) {
          expect(starts.filter((entry) => entry.resumed === true).length).toBeGreaterThan(0);
        } else {
          expect(starts).toHaveLength(1);
        }
        expect(events.filter((entry) => entry.event === "prompt")).toHaveLength(expected.prompts);
      }

      function hasLaunch(
        launches: readonly Record<string, unknown>[],
        expectedExe: string,
        flag: "version" | "appServer" | "hasSessionId",
      ): boolean {
        const target = expectedExe.toLowerCase();
        return launches.some(
          (entry) => entry[flag] === true && String(entry.execPath).toLowerCase() === target,
        );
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
          join(workspace, ".git"),
          binDir,
          explicitDir,
          bunCache,
          claudeState,
          join(codexState, "holders"),
          join(codexState, "replies"),
        ]) {
          yield* ensureDir(dir);
        }
        for (const turn of [1, 2, 3]) {
          yield* writeTextFile(
            join(codexState, "replies", `${turn}.txt`),
            `win-codex-answer-${turn}`,
          );
        }

        const claudeExe = join(binDir, "claude.exe");
        const codexExe = join(explicitDir, "codex host.exe");
        for (const [source, outfile] of [
          ["packages/acp/tests/fixtures/fake-claude-cli.cjs", claudeExe],
          ["packages/acp/tests/fixtures/fake-codex-app-server.cjs", codexExe],
        ] as const) {
          yield* compileDouble(join(ROOT, source), outfile, bunCache);
        }

        const currentPath =
          Object.entries(process.env).find(([name]) => name.toUpperCase() === "PATH")?.[1] ?? "";
        const machine = yield* useMachine({
          home,
          cwd: workspace,
          omitEnv: [
            "PATH",
            "HOME",
            "USERPROFILE",
            "CLAUDE_CODE_EXECUTABLE",
            "CODEX_PATH",
            "DENO_DIR",
            "NPM_CONFIG_UPDATE_NOTIFIER",
          ],
          env: { NPM_CONFIG_UPDATE_NOTIFIER: "false", PATH: `${binDir}${delimiter}${currentPath}` },
        });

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
          return yield* machine.run(
            [...builds.bun, "run", docPath, "--default-agent", agent, "--deny-all", "--raw"],
            extraEnv,
          );
        }

        const agentCases = [
          {
            agent: "claude" as const,
            expectedExe: yield* until(realpath(claudeExe)),
            childFlag: "hasSessionId" as const,
            answers: ["win-claude-answer", "win-claude-answer"] as const,
            eventLog: join(claudeState, "events.jsonl"),
            launchLog: join(claudeState, "launch.jsonl"),
            // PATH discovery for claude.exe in the spaced Program Files directory.
            env: {
              FAKE_CLAUDE_LOG: join(claudeState, "events.jsonl"),
              FAKE_CLAUDE_LAUNCH_LOG: join(claudeState, "launch.jsonl"),
              FAKE_CLAUDE_STATE_DIR: claudeState,
              FAKE_CLAUDE_REPLY: "win-claude-answer",
            },
          },
          {
            agent: "codex" as const,
            expectedExe: yield* until(realpath(codexExe)),
            childFlag: "appServer" as const,
            answers: ["win-codex-answer-1", "win-codex-answer-2"] as const,
            eventLog: join(codexState, "events.jsonl"),
            launchLog: join(codexState, "launch.jsonl"),
            // Explicit spaced CODEX_PATH override for codex host.exe.
            env: {
              CODEX_PATH: codexExe,
              FAKE_CODEX_WRITERS: codexState,
              FAKE_CODEX_LAUNCH_LOG: join(codexState, "launch.jsonl"),
            },
          },
        ] as const;

        let claudeHold:
          | { readonly tuple: AgentSessionKey; readonly digest: string; readonly route: string }
          | undefined;

        for (const row of agentCases) {
          const legacyCommand = adapters.command(row.agent);
          const expectedArgv = ["node", adapters.executablePath(row.agent)];
          const sessionKey = deriveSessionKey(legacyCommand, workspace, sessionName);
          const tuple: AgentSessionKey = { provider: "acpx", agent: legacyCommand, sessionKey };
          const digest = agentSessionKeyDigest(tuple);
          const routePath = join(machine.root, "routes", `${digest}.json`);

          // Turn 1: fresh creation via real packaged adapter and compiled xmd.exe.
          const first = yield* runTurn(row.agent, `${row.agent}-1.md`, "turn one", row.env);
          expect([first.code, first.stderr]).toEqual([0, ""]);
          expect(first.stdout).toContain(row.answers[0]);

          const launches = yield* readJsonLines(row.launchLog);
          expect(hasLaunch(launches, row.expectedExe, "version")).toBe(true);
          expect(hasLaunch(launches, row.expectedExe, row.childFlag)).toBe(true);
          expectProviderState(yield* readProviderEvents(row.agent, row.eventLog), {
            prompts: 1,
            resumed: false,
          });

          const record = yield* until(store.load(sessionKey));
          if (record === undefined) {
            throw new Error(`missing ${row.agent} session record after first turn`);
          }
          expect(record).toMatchObject({ agentCommand: legacyCommand, agentArgv: expectedArgv });
          expect(record.acpSessionId).toBeDefined();
          expect(record.agentSessionId).toBeDefined();

          const originalRoute = yield* readTextFile(routePath);
          expect(JSON.parse(originalRoute)).toMatchObject({ route: "acp-first", ...tuple });

          // Round-trip removing only agentArgv, then verify the legacy string-only seed.
          const { agentArgv: _removed, ...legacySeed } = record;
          yield* until(store.save(legacySeed));
          const verifiedSeed = yield* until(store.load(sessionKey));
          expect(verifiedSeed?.agentArgv).toBe(undefined);
          expect(verifiedSeed).toMatchObject({
            agentCommand: legacyCommand,
            acpSessionId: record.acpSessionId,
            agentSessionId: record.agentSessionId,
            messages: record.messages,
          });

          // Turn 2: fresh xmd.exe process continues the legacy string-only seed.
          const second = yield* runTurn(row.agent, `${row.agent}-2.md`, "turn two", row.env);
          expect([second.code, second.stderr]).toEqual([0, ""]);
          expect(second.stdout).toContain(row.answers[1]);

          expectProviderState(yield* readProviderEvents(row.agent, row.eventLog), {
            prompts: 2,
            resumed: true,
          });
          expect(yield* until(store.load(sessionKey))).toMatchObject({
            agentCommand: legacyCommand,
            agentArgv: expectedArgv,
            acpSessionId: record.acpSessionId,
            agentSessionId: record.agentSessionId,
          });
          expect(yield* readTextFile(routePath)).toBe(originalRoute);

          if (row.agent === "claude") {
            claudeHold = { tuple, digest, route: originalRoute };
          }
        }

        // Step W.3: Deno owner holds the original Claude tuple, blocking compiled
        // execution and live force; killing it requires current-revision recovery.
        const claudeRow = agentCases[0];
        const { tuple: claudeTuple, digest: claudeDigest, route: claudeRoute } = claudeHold!;
        const eventsBeforeHold = (yield* readProviderEvents("claude", claudeRow.eventLog)).length;

        function* expectRefusedTurn(docName: string, expectedError: string): Operation<void> {
          const refused = yield* runTurn("claude", docName, "unsent", claudeRow.env);
          expect(refused.code).not.toBe(0);
          expect(refused.stderr).toContain(expectedError);
          expect((yield* readProviderEvents("claude", claudeRow.eventLog)).length).toBe(
            eventsBeforeHold,
          );
        }

        const revision = yield* whileHeld(
          machine,
          "deno",
          function* () {
            const heldRevision = yield* expectContendedOwnership(machine, builds, claudeDigest);
            yield* expectRefusedTurn("claude-busy.md", "another live owner holds this session");
            return heldRevision;
          },
          claudeTuple,
        );

        yield* expectRefusedTurn("claude-blocked.md", "session ownership requires recovery");

        const staleRevision = revision === "0".repeat(64) ? "1".repeat(64) : "0".repeat(64);
        const staleForce = yield* machine.run([
          ...builds.bun,
          ...recoverArgs(claudeDigest, staleRevision),
        ]);
        expect(staleForce.code).toBe(1);
        expect(JSON.parse(staleForce.stderr).code).toBe("stale-expectation");

        const recovered = yield* machine.run([
          ...builds.bun,
          ...recoverArgs(claudeDigest, revision),
        ]);
        expect([recovered.code, recovered.stderr]).toEqual([0, ""]);
        expect(JSON.parse(recovered.stdout)).toMatchObject({ release: "forced" });

        const third = yield* runTurn("claude", "claude-3.md", "turn three", claudeRow.env);
        expect([third.code, third.stderr]).toEqual([0, ""]);
        expect(third.stdout).toContain(claudeRow.answers[1]);

        expectProviderState(yield* readProviderEvents("claude", claudeRow.eventLog), {
          prompts: 3,
          resumed: true,
        });
        expect(yield* readTextFile(join(machine.root, "routes", `${claudeDigest}.json`))).toBe(
          claudeRoute,
        );
      });
    });
  }
});
