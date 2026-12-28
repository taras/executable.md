/**
 * The carried Codex and Claude adapters through the standalone Bun `xmd`, on a host whose
 * PATH holds an agent CLI and no JavaScript runtime or package manager.
 *
 * The adapters are the ones compiled into the executable, and every row has a private
 * home, so a row can say what became of its adapter store. The agent CLIs are the
 * scripted ones, compiled so that they need no runtime of their own. That also makes them
 * Bun executables, so they answer no turn if a launch leaves `BUN_BE_BUN` in their
 * environment. The Claude CLI runs the SessionStart hook it is given and reports what the
 * hook did. No row reaches a provider or a registry.
 *
 * The rows that move a chat between hosts run the Deno `xmd` too. They need `deno` and
 * `node` on PATH and fail without them; no standalone process sees either. The row for a
 * Claude CLI installed as a script gives its host `node`, which that CLI needs.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { all, ensure, scoped, sleep, spawn as spawnTask, until, withResolvers } from "effection";
import type { Operation } from "effection";
import { Buffer } from "node:buffer";
import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import { chmod, readdir, readFile, realpath, rm, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createAcpxSessionStore } from "@executablemd/acp";
import {
  createEmbeddedAdapters,
  embeddedAdapterIdentities,
} from "@executablemd/acp/embedded-adapters";
import { agentSessionKeyDigest } from "@executablemd/runtime";
import { readPackageArchive } from "../../packages/acp/src/adapter-archive.ts";
import type { EmbeddedAdapterSnapshot } from "../../packages/acp/src/adapter-snapshot-type.ts";
import { deriveSessionKey } from "../../packages/acp/src/session-key.ts";
import CLAUDE_CHANGES from "../../packages/acp/vendor/adapters/claude/standalone.json" with { type: "json" };
import { claudeAdapterModules, codexAdapterSource } from "../lib/carried-adapters.ts";
import { BunCompileBuilds, compileBun } from "../lib/compile-bun.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const SESSION = "parity";
const ANSWER = "parity answer";
const MODE = "__xmd-carried-adapter";
const FIXTURES = join(ROOT, "packages/acp/tests/fixtures");

/** Names a standalone process must not reach: each one records its call and fails. */
const TRIPWIRES = ["node", "npm", "npx", "pnpm", "yarn", "bun", "bunx", "deno"];

const DENO = [
  "deno",
  "run",
  "--quiet",
  "--allow-all",
  // Another runtime may have installed this tree, so Deno reads it as it is.
  "--node-modules-dir=manual",
  "--frozen",
  join(ROOT, "packages/cli/src/deno.ts"),
];

function carriedBy(provider: string): EmbeddedAdapterSnapshot {
  const carried = embeddedAdapterIdentities().find((one) => one.provider === provider);
  if (carried === undefined) {
    throw new Error(`this build carries no ${provider} adapter`);
  }
  return carried;
}

/** The digest of the adapter this checkout carries for `provider`. */
function digestOf(provider: string): string {
  return carriedBy(provider).sha256;
}

/** Compile the executable with Claude's source as its archive holds it, without the changes. */
function compileUnchanged(output: string): Operation<void> {
  return scoped(function* () {
    const build = yield* BunCompileBuilds.expect();
    const original = (loaded: unknown): unknown => {
      const { contents } = Object(loaded);
      if (!(contents instanceof Uint8Array)) {
        return loaded;
      }
      const source = Buffer.from(contents).toString("utf8");
      const change = Object.values(CLAUDE_CHANGES.changes).find(({ to }) => source.includes(to));
      return change === undefined
        ? loaded
        : { ...Object(loaded), contents: source.replace(change.to, () => change.from) };
    };
    yield* BunCompileBuilds.set((options) =>
      build({
        ...options,
        plugins: [options.plugins].flat().map((plugin) => ({
          ...Object(plugin),
          setup: (builder: object) =>
            Object(plugin).setup({
              onResolve: Reflect.get(builder, "onResolve").bind(builder),
              onLoad: (match: object, load: (module: object) => Promise<unknown>) =>
                Reflect.get(builder, "onLoad").call(builder, match, (module: object) =>
                  load(module).then(original),
                ),
            }),
        })),
      }),
    );
    yield* compileBun({ output });
  });
}

type AgentName = "codex" | "claude";

/** What an agent CLI recorded, in the terms both share. */
interface AgentEvent {
  readonly event: "began" | "resumed" | "asked";
  readonly conversation: string;
}

/** One scripted agent CLI: its source, how a host selects it, and what it recorded. */
interface Agent {
  readonly source: string;
  /** What names the CLI to an adapter that no `xmd` started. */
  readonly variable: string;
  prepare(state: string): Operation<Record<string, string>>;
  read(line: Record<string, unknown>): AgentEvent | undefined;
}

const AGENTS: Record<AgentName, Agent> = {
  codex: {
    source: "fake-codex-app-server.cjs",
    variable: "CODEX_PATH",
    *prepare(state) {
      yield* ensureDir(join(state, "holders"));
      yield* ensureDir(join(state, "replies"));
      for (const turn of [1, 2, 3]) {
        yield* writeTextFile(join(state, "replies", `${turn}.txt`), ANSWER);
      }
      return { FAKE_CODEX_WRITERS: state };
    },
    read({ event, thread }) {
      const conversation = String(thread);
      switch (event) {
        case "thread/start":
          return { event: "began", conversation };
        case "thread/resume":
          return { event: "resumed", conversation };
        case "turn/accepted":
          return { event: "asked", conversation };
        default:
          return undefined;
      }
    },
  },
  claude: {
    source: "fake-claude-cli.cjs",
    variable: "CLAUDE_CODE_EXECUTABLE",
    // deno-lint-ignore require-yield
    *prepare(state) {
      return {
        FAKE_CLAUDE_LOG: join(state, "events.jsonl"),
        FAKE_CLAUDE_STATE_DIR: state,
        FAKE_CLAUDE_HOLD: join(state, "hold"),
        FAKE_CLAUDE_HOOK_LOG: join(state, "hooks.jsonl"),
        FAKE_CLAUDE_REPLY: ANSWER,
      };
    },
    read({ event, session, resumed }) {
      const conversation = String(session);
      switch (event) {
        case "started":
          return { event: resumed === true ? "resumed" : "began", conversation };
        case "prompt":
          return { event: "asked", conversation };
        default:
          return undefined;
      }
    },
  },
};

type Message = Record<string, unknown>;

/** An ACP client of one adapter process. */
interface Client {
  /** Send a request and wait for the message that answers it. */
  request(method: string, params: Message): Operation<Message>;
  notify(method: string, params: Message): void;
}

interface Ending {
  readonly code: number | null;
  readonly signal: string | null;
  readonly stdout: string;
  readonly stderr: string;
}

interface AdapterRun {
  /** How the process ends once `talk` is done: its input closes, or it is signalled. */
  readonly ending: "eof" | NodeJS.Signals;
  /** What to ask before that; nothing by default. */
  talk?(client: Client): Operation<void>;
  /** The name of the option to answer a permission request with. */
  readonly permit?: string;
  readonly cli?: string;
}

interface Host {
  readonly root: string;
  readonly workspace: string;
  readonly store: string;
  readonly entry: string;
  /** Run the standalone `xmd`. PATH holds the agent CLI, or failing stand-ins alone. */
  xmd(args: readonly string[], options?: { readonly cli?: boolean }): Operation<ProcessResult>;
  adapter(command: readonly string[], run: AdapterRun): Operation<Ending>;
  /** Ask one question in the row's one session, through the standalone `xmd` or Deno's. */
  ask(text: string, build?: "bun" | "deno", binary?: string): Operation<ProcessResult>;
  document(source: string): Operation<string>;
  tripped(): Operation<string>;
  /** Every record a scripted CLI left in one of its logs, in order. */
  recorded(log: "events" | "hooks"): Operation<Message[]>;
  sessions(): ReturnType<typeof createAcpxSessionStore>;
  readonly key: string;
  readonly coordinate: string;
  route(): Operation<string>;
}

describe("the carried adapters on a host with no JavaScript runtime", () => {
  let built = "";
  let xmd = "";
  const doubles = { codex: "", claude: "", plan: "" };

  beforeAll(function* () {
    built = yield* until(realpath(yield* useTempDirectory("xmd-parity-build-")));
    xmd = join(built, "xmd");
    const compiled = function* (name: keyof typeof doubles, source: string): Operation<void> {
      doubles[name] = join(built, name);
      yield* exec(shellQuote(process.execPath), {
        arguments: [
          "--no-install",
          "build",
          "--compile",
          join(FIXTURES, source),
          "--outfile",
          doubles[name],
        ],
        cwd: ROOT,
      }).expect();
    };
    yield* all([
      compileBun({ output: xmd }),
      compiled("codex", AGENTS.codex.source),
      compiled("claude", AGENTS.claude.source),
      compiled("plan", "fake-plan-claude-cli.cjs"),
    ]);
  });

  function* useHost(agent: AgentName): Operation<Host> {
    const root = yield* until(realpath(yield* useTempDirectory("xmd-parity-")));
    const home = join(root, "home");
    const workspace = join(root, "work");
    const bin = join(root, "bin");
    const guard = join(root, "guard");
    const state = join(root, "state");
    for (const directory of [home, join(workspace, ".git"), bin, guard, join(root, "tmp"), state]) {
      yield* ensureDir(directory);
    }
    yield* until(symlink(doubles[agent], join(bin, agent)));
    const calls = join(root, "tripwire.log");
    for (const name of TRIPWIRES) {
      const path = join(guard, name);
      yield* writeTextFile(path, `#!/bin/sh\necho "${name} $*" >> '${calls}'\nexit 97\n`);
      yield* until(chmod(path, 0o755));
    }
    const env: Record<string, string> = {
      HOME: home,
      TMPDIR: join(root, "tmp"),
      ...(yield* AGENTS[agent].prepare(state)),
      NPM_CONFIG_REGISTRY: "http://127.0.0.1:9/",
      BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/",
    };
    const store = join(home, ".xmd", "adapters");
    const adapters = createEmbeddedAdapters(store);
    const coordinate = adapters.command(agent);
    const key = deriveSessionKey(coordinate, workspace, SESSION);
    let documents = 0;

    function* run(
      command: readonly string[],
      path: string,
      extra: Record<string, string> = {},
    ): Operation<ProcessResult> {
      const [program, ...args] = command;
      return yield* exec(shellQuote(program!), {
        arguments: args,
        cwd: workspace,
        env: { ...env, ...extra, PATH: path },
      }).join();
    }

    function* adapter(
      [program, ...args]: readonly string[],
      { ending, talk, permit, cli = doubles[agent] }: AdapterRun,
    ): Operation<Ending> {
      return yield* scoped(function* () {
        let child: ChildProcess | undefined;
        let stdout = "";
        let stderr = "";
        let read = 0;
        let asked = 0;
        const answers = new Map<unknown, Message>();
        const closed = withResolvers<[number | null, NodeJS.Signals | null]>();
        const send = (message: Message): void => {
          child?.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
        };
        const onStdout = (chunk: Buffer): void => {
          stdout += chunk;
          for (let at = stdout.indexOf("\n", read); at >= 0; at = stdout.indexOf("\n", read)) {
            const message: Message = JSON.parse(stdout.slice(read, at));
            read = at + 1;
            if (message.method === undefined) {
              answers.set(message.id, message);
            } else if (message.id !== undefined) {
              const { options } = Object(message.params);
              const option = Array.isArray(options)
                ? options.find((one) => permit !== undefined && String(one.name).includes(permit))
                : undefined;
              send({
                id: message.id,
                result: {
                  outcome:
                    option === undefined
                      ? { outcome: "cancelled" }
                      : { outcome: "selected", optionId: option.optionId },
                },
              });
            }
          }
        };
        const onStderr = (chunk: Buffer): void => {
          stderr += chunk;
        };
        const onClose = (code: number | null, signal: NodeJS.Signals | null): void => {
          closed.resolve([code, signal]);
        };
        yield* ensure(function* () {
          if (child !== undefined) {
            try {
              child.kill("SIGKILL");
              yield* closed.operation;
            } finally {
              child.stdout?.off("data", onStdout);
              child.stderr?.off("data", onStderr);
              child.off("close", onClose);
            }
          }
        });
        child = spawn(program!, args, {
          cwd: workspace,
          env: { ...env, PATH: `${guard}:${bin}`, [AGENTS[agent].variable]: cli },
          stdio: ["pipe", "pipe", "pipe"],
        });
        child.on("close", onClose);
        child.stdout?.on("data", onStdout);
        child.stderr?.on("data", onStderr);
        const running = child;
        yield* (
          talk?.({
            *request(method, params) {
              const id = (asked += 1);
              send({ id, method, params });
              for (;;) {
                const answer = answers.get(id);
                if (answer !== undefined) {
                  return answer;
                }
                if (running.exitCode !== null || running.signalCode !== null) {
                  throw new Error(`the adapter ended before it answered ${method}: ${stderr}`);
                }
                yield* sleep(10);
              }
            },
            notify: (method, params) => send({ method, params }),
          }) ?? sleep(0)
        );
        if (ending === "eof") {
          child.stdin?.end();
        } else {
          child.kill(ending);
        }
        const [code, signal] = yield* closed.operation;
        return { code, signal, stdout, stderr };
      });
    }

    const host: Host = {
      root,
      workspace,
      adapter,
      store,
      entry: adapters.executablePath(agent),
      xmd: (args, { cli = true } = {}) => run([xmd, ...args], cli ? `${guard}:${bin}` : guard),
      *ask(text, build = "bun", binary = xmd) {
        const args = [
          "run",
          yield* host.document(
            `<Session name="${SESSION}">\n  <Prompt text="${text}" />\n</Session>\n`,
          ),
          "--default-agent",
          agent,
          "--deny-all",
          "--raw",
        ];
        if (build === "bun") {
          return yield* run([binary, ...args], `${guard}:${bin}`);
        }
        const { denoDir } = JSON.parse(
          (yield* exec("deno", { arguments: ["info", "--json"], cwd: home }).expect()).stdout,
        );
        return yield* run([...DENO, ...args], `${bin}:${process.env.PATH ?? ""}`, {
          DENO_DIR: String(denoDir),
        });
      },
      *document(source) {
        const path = join(workspace, `turn-${++documents}.md`);
        yield* writeTextFile(path, source);
        return path;
      },
      *tripped() {
        return (yield* exists(calls)) ? yield* readTextFile(calls) : "";
      },
      *recorded(log) {
        const path = join(state, `${log}.jsonl`);
        if (!(yield* exists(path))) {
          return [];
        }
        return (yield* readTextFile(path))
          .split("\n")
          .filter((line) => line !== "")
          .map((line) => JSON.parse(line));
      },
      sessions: () => createAcpxSessionStore(join(home, ".acpx")),
      key,
      coordinate,
      *route() {
        const digest = agentSessionKeyDigest({
          provider: "acpx",
          agent: coordinate,
          sessionKey: key,
        });
        return yield* readTextFile(
          join(home, ".acpx", "xmd-native-sessions", "v1", "routes", `${digest}.json`),
        );
      },
    };
    return host;
  }

  function expectAnswered(result: ProcessResult): void {
    expect([result.code, result.stderr]).toEqual([0, ""]);
    expect(result.stdout).toContain(ANSWER);
  }

  /** The CLI began one conversation, resumed it for every later process, and answered each. */
  function* expectOneConversation(host: Host, agent: AgentName, turns: number): Operation<void> {
    const events = (yield* host.recorded("events")).flatMap(
      (line) => AGENTS[agent].read(line) ?? [],
    );
    const count = (event: AgentEvent["event"]): number =>
      events.filter((one) => one.event === event).length;
    expect(count("began")).toBe(1);
    expect(count("resumed")).toBeGreaterThanOrEqual(turns - 1);
    expect(count("asked")).toBe(turns);
    expect(new Set(events.map((one) => one.conversation)).size).toBe(1);
  }

  /** Each Claude CLI ran the hook it was given, and the hook was this executable. */
  function* expectCompiledHooks(host: Host, turns: number): Operation<void> {
    const hooks = yield* host.recorded("hooks");
    expect(hooks.length).toBeGreaterThanOrEqual(turns);
    expect(hooks.map(({ source }) => source)).toContain("startup");
    for (const { source: _source, ...hook } of hooks) {
      expect(hook).toEqual({
        command: xmd,
        args: [MODE, "claude", digestOf("claude"), "session-start"],
        status: 0,
        stdout: "",
        stderr: "",
      });
    }
  }

  const INITIALIZE = { protocolVersion: 1, clientCapabilities: {} };

  function* openSession(client: Client, host: Host): Operation<string> {
    yield* client.request("initialize", INITIALIZE);
    const opened = yield* client.request("session/new", { cwd: host.workspace, mcpServers: [] });
    if (opened.error !== undefined) {
      throw new Error(JSON.stringify(opened.error));
    }
    return String(Object(opened.result).sessionId);
  }

  /**
   * An ending without what differs between two runs of one program: the conversation's
   * name, the notifications that may still have been on their way, and Claude's report that
   * its client left first, which only some runs are quick enough to write.
   */
  function comparable(ending: Ending): Ending {
    const answers = ending.stdout.split("\n").filter((line) => line.startsWith('{"jsonrpc"'));
    const plain = (text: string): string =>
      text.replace(/thread-[0-9a-f]+|[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}/g, "<id>");
    const reports = ending.stderr
      .split(/^(?=Unhandled Rejection at:)/m)
      .filter((one) => !/^Unhandled Rejection at:[^]*ACP connection closed/.test(one));
    return {
      ...ending,
      stdout: plain(answers.filter((line) => JSON.parse(line).method === undefined).join("\n")),
      stderr: plain(reports.join("")),
    };
  }

  function* nodeExecutable(): Operation<string> {
    return (yield* exec("node", { arguments: ["-p", "process.execPath"] }).expect()).stdout.trim();
  }

  for (const agent of ["codex", "claude"] as const) {
    it(`${agent}: a first turn and a second process run the compiled adapter, and neither creates a store`, function* () {
      const host = yield* useHost(agent);
      expectAnswered(yield* host.ask("one"));
      expectAnswered(yield* host.ask("two"));
      expect(yield* exists(host.store)).toBe(false);
      expect(yield* host.tripped()).toBe("");

      yield* expectOneConversation(host, agent, 2);
      if (agent === "claude") {
        yield* expectCompiledHooks(host, 2);
      }
      // What is saved names the released launch, and nothing about this executable.
      expect(yield* until(host.sessions().load(host.key))).toMatchObject({
        agentCommand: host.coordinate,
        agentArgv: ["node", host.entry],
      });
      expect(JSON.parse(yield* host.route())).toMatchObject({
        route: "acp-first",
        agent: host.coordinate,
        sessionKey: host.key,
      });
    });

    it(`${agent}: a store it cannot read, holding a damaged adapter, decides nothing`, function* () {
      const host = yield* useHost(agent);
      const damaged = "throw new Error('the adapter on disk ran');\n";
      yield* ensureDir(dirname(host.entry));
      yield* writeTextFile(host.entry, damaged);
      yield* ensure(() => until(chmod(host.store, 0o755)));
      yield* until(chmod(host.store, 0o000));
      expectAnswered(yield* host.ask("one"));
      expectAnswered(yield* host.ask("two"));
      yield* until(chmod(host.store, 0o755));

      yield* expectOneConversation(host, agent, 2);
      expect(yield* until(readdir(host.store))).toEqual([digestOf(agent)]);
      expect(yield* until(readFile(host.entry, "utf8"))).toBe(damaged);
    });

    for (const form of ["string", "vector"] as const) {
      it(`${agent}: continues a chat Deno saved with the ${form} launch, and Deno continues it again`, function* () {
        const host = yield* useHost(agent);
        const sessions = host.sessions();
        expectAnswered(yield* host.ask("one", "deno"));
        const saved = yield* until(sessions.load(host.key));
        if (saved === undefined) {
          throw new Error("the Deno xmd saved no session");
        }
        expect(saved.agentArgv).toEqual(["node", host.entry]);
        if (form === "string") {
          const { agentArgv: _argv, ...legacy } = saved;
          yield* until(sessions.save(legacy));
          expect((yield* until(sessions.load(host.key)))?.agentArgv).toBe(undefined);
        }
        const route = yield* host.route();

        for (const [build, turn] of [
          ["bun", "two"],
          ["deno", "three"],
        ] as const) {
          expectAnswered(yield* host.ask(turn, build));
          const record = yield* until(sessions.load(host.key));
          expect(record).toMatchObject({
            agentCommand: host.coordinate,
            agentArgv: ["node", host.entry],
            acpSessionId: saved.acpSessionId,
            agentSessionId: saved.agentSessionId,
          });
          expect(record?.messages.slice(0, saved.messages.length)).toEqual(saved.messages);
          expect(yield* host.route()).toBe(route);
        }
        yield* expectOneConversation(host, agent, 3);
        expect(yield* host.tripped()).toBe("");
      });
    }

    it(`${agent}: a host without its CLI is refused before anything is asked`, function* () {
      const host = yield* useHost(agent);
      const path = yield* host.document('<Prompt text="unsent" />\n');
      const refused = yield* host.xmd(["run", path, "--default-agent", agent, "--deny-all"], {
        cli: false,
      });
      expect([refused.code, refused.stdout.trim()]).toEqual([1, ""]);
      expect(yield* host.recorded("events")).toEqual([]);
      expect(yield* host.tripped()).toBe("");
    });

    it(`${agent}: the internal launch answers and ends as \`node\` running the same adapter does`, function* () {
      const host = yield* useHost(agent);
      const reference = createEmbeddedAdapters(join(host.root, "reference"));
      yield* reference.materialize(agent);
      const launches = [
        [yield* nodeExecutable(), reference.executablePath(agent)],
        [xmd, MODE, agent, digestOf(agent)],
      ];
      const hold = join(host.root, "state", "hold");
      const opened = function* (client: Client): Operation<void> {
        yield* openSession(client, host);
      };
      const cancelled = function* (client: Client): Operation<void> {
        const sessionId = yield* openSession(client, host);
        const before = (yield* host.recorded("events")).length;
        const turn = yield* spawnTask(() =>
          client.request("session/prompt", { sessionId, prompt: [{ type: "text", text: "held" }] }),
        );
        while ((yield* host.recorded("events")).length === before) {
          yield* sleep(10);
        }
        client.notify("session/cancel", { sessionId });
        expect(Object((yield* turn).result).stopReason).toBe("cancelled");
      };
      const runs: [string, AdapterRun][] = [
        ["no input", { ending: "eof" }],
        ["eof", { ending: "eof", talk: opened }],
        ["SIGTERM", { ending: "SIGTERM", talk: opened }],
        ["SIGINT", { ending: "SIGINT", talk: opened }],
        ...(agent === "claude"
          ? ([["cancel", { ending: "eof", talk: cancelled }]] as [string, AdapterRun][])
          : []),
      ];
      for (const [name, run] of runs) {
        if (name === "cancel") {
          yield* writeTextFile(hold, "");
        }
        const endings: Ending[] = [];
        for (const launch of launches) {
          endings.push(comparable(yield* host.adapter(launch, run)));
        }
        expect([name, endings[1]]).toEqual([name, endings[0]]);
        expect(endings[1]!.stdout === "").toBe(name === "no input");
      }

      // Every CLI an adapter started saw its input close.
      const events = function* (...names: string[]): Operation<number> {
        return (yield* host.recorded("events")).filter((one) => names.includes(String(one.event)))
          .length;
      };
      const started = yield* events("connected", "started");
      expect(started).toBeGreaterThanOrEqual(launches.length * 3);
      for (
        let waited = 0;
        (yield* events("eof", "exit")) < started && waited < 5_000;
        waited += 25
      ) {
        yield* sleep(25);
      }
      expect(yield* events("eof", "exit")).toBe(started);
      expect(yield* exists(host.store)).toBe(false);
    });
  }

  it("a Claude CLI installed as a script runs under its own `node`, and the adapter does not", function* () {
    const host = yield* useHost("claude");
    const script = join(host.root, "cli.js");
    yield* writeTextFile(
      script,
      `#!/usr/bin/env node\nrequire(${JSON.stringify(join(FIXTURES, AGENTS.claude.source))});\n`,
    );
    yield* until(chmod(script, 0o755));
    const selected = join(host.root, "bin", "claude");
    yield* until(rm(selected));
    yield* until(symlink(script, selected));
    const started = join(host.root, "node.log");
    yield* writeTextFile(
      join(host.root, "guard", "node"),
      `#!/bin/sh\necho "$1" >> '${started}'\nexec '${yield* nodeExecutable()}' "$@"\n`,
    );

    expectAnswered(yield* host.ask("one"));
    expectAnswered(yield* host.ask("two"));
    yield* expectOneConversation(host, "claude", 2);
    yield* expectCompiledHooks(host, 2);
    // The CLI is started by its own path to answer `--version`, and by name for a session.
    const scripts = (yield* readTextFile(started)).trim().split("\n");
    expect(new Set(scripts)).toEqual(new Set([script]));
    expect(yield* exists(host.store)).toBe(false);
    expect(yield* host.tripped()).toBe("");
  });

  it("Claude's adapter needs both recorded changes to run in the executable", function* () {
    const unchanged = join(built, "unchanged");
    yield* compileUnchanged(unchanged);
    const launch = [unchanged, MODE, "claude", digestOf("claude")];
    const refused = function* (host: Host, cli?: string): Operation<string> {
      let error = "";
      yield* host.adapter(launch, {
        ending: "eof",
        ...(cli === undefined ? {} : { cli }),
        *talk(client) {
          yield* client.request("initialize", INITIALIZE);
          const opening = { cwd: host.workspace, mcpServers: [] };
          error = JSON.stringify((yield* client.request("session/new", opening)).error);
        },
      });
      return error;
    };

    // The hook is a path in the executable's own file system, which it reads as a document.
    const native = yield* useHost("claude");
    expect(yield* refused(native)).toContain("Claude SessionStart identity confirmation failed");
    const hooks = yield* native.recorded("hooks");
    expect(hooks).toHaveLength(1);
    expect(hooks[0]).toMatchObject({
      command: unchanged,
      args: [expect.stringContaining("session-start.js")],
      status: 1,
    });

    const scripted = yield* useHost("claude");
    const script = join(scripted.root, "cli.js");
    yield* writeTextFile(script, "");
    expect(yield* refused(scripted, script)).toContain("exited with code 97");
    expect(yield* scripted.tripped()).toContain(`bun ${script} `);
  });

  it("Claude's notices name the public session after a plan clears the context", function* () {
    const host = yield* useHost("claude");
    let sessionId = "";
    const ended = yield* host.adapter([xmd, MODE, "claude", digestOf("claude")], {
      ending: "eof",
      permit: "clear context",
      cli: doubles.plan,
      *talk(client) {
        sessionId = yield* openSession(client, host);
        const answer = yield* client.request("session/prompt", {
          sessionId,
          prompt: [{ type: "text", text: "plan" }],
        });
        expect(Object(answer.result).stopReason).toBe("end_turn");
      },
    });
    const updates = ended.stdout
      .split("\n")
      .filter((line) => line.includes('"session/update"'))
      .map((line) => JSON.parse(line).params);
    expect(new Set(updates.map((update) => update.sessionId))).toEqual(new Set([sessionId]));
    expect(JSON.stringify(updates)).toContain("Stop hook blocked: run the linter first");
    // The approval began a second conversation, whose CLI ran the hook as well.
    yield* expectCompiledHooks(host, 2);
  });

  it("the internal launch accepts a carried adapter's digest and nothing else", function* () {
    const host = yield* useHost("claude");
    const marker = join(host.root, "ran");
    const script = join(host.root, "other.cjs");
    yield* writeTextFile(
      script,
      `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "");\n`,
    );
    yield* ensureDir(dirname(host.entry));
    yield* writeTextFile(host.entry, yield* readTextFile(script));

    const codex = digestOf("codex");
    const claude = digestOf("claude");
    const refusals = [
      [],
      [script],
      [host.entry],
      ["session-start"],
      ["codex"],
      ["claude"],
      [codex],
      [claude],
      ["codex", script],
      ["claude", host.entry],
      ["codex", "0".repeat(64)],
      ["claude", "0".repeat(64)],
      ["codex", codex.toUpperCase()],
      ["codex", claude],
      ["claude", codex],
      ["codex", codex, "login"],
      ["codex", codex, "session-start"],
      ["codex", codex, script],
      ["claude", claude, "--cli"],
      ["claude", claude, script],
      ["claude", claude, "session-start", script],
      ["claude", codex, "session-start"],
      ["claude", "session-start", claude],
    ];
    const answers = yield* all(refusals.map((args) => host.xmd([MODE, ...args])));
    for (const [at, args] of refusals.entries()) {
      const refused = answers[at]!;
      expect([args, refused.code, refused.stdout]).toEqual([args, 1, ""]);
      expect(refused.stderr).toContain("carries");
    }
    expect(yield* exists(marker)).toBe(false);
    expect(yield* host.recorded("events")).toEqual([]);
    expect(yield* host.tripped()).toBe("");
  });

  it("the build takes the adapters' source from archives that match their records", function* () {
    const reference = createEmbeddedAdapters(join(yield* useTempDirectory("xmd-source-"), "tree"));
    yield* all([reference.materialize("codex"), reference.materialize("claude")]);
    const installed = yield* until(readFile(reference.executablePath("codex")));
    expect(installed.equals(codexAdapterSource())).toBe(true);

    // Every file of Claude's but the changed ones is the file `node` would run.
    const claude = claudeAdapterModules();
    const modules = reference.executablePath("claude").slice(0, -claude.entry.length);
    const carried = carriedBy("claude");
    const paths = [
      ...readPackageArchive(Buffer.from(carried.base64, "base64")).map(
        ({ path }) => `${carried.package}/${path}`,
      ),
      ...readPackageArchive(Buffer.from(carried.dependencies!.base64, "base64")).map(
        ({ path }) => path,
      ),
    ];
    for (const path of paths) {
      const same = (yield* until(readFile(join(modules, path)))).equals(claude.source(path));
      expect([path, same]).toEqual([path, !claude.changed.includes(path)]);
    }
    expect(paths).toEqual(
      expect.arrayContaining([
        `${carried.package}/LICENSE`,
        `${carried.package}/SDK-NOTICE.md`,
        "@agentclientprotocol/sdk/LICENSE",
        "zod/LICENSE",
      ]),
    );

    for (const [agent, read] of [
      ["codex", codexAdapterSource],
      ["claude", claudeAdapterModules],
      [
        "claude",
        (dependencies: EmbeddedAdapterSnapshot) =>
          claudeAdapterModules({ ...carried, dependencies }),
      ],
    ] as const) {
      const snapshot = carriedBy(agent);
      const bytes = Buffer.from(snapshot.base64, "base64");
      bytes[bytes.length >> 1]! ^= 1;
      for (const [tampered, why] of [
        [{ ...snapshot, base64: bytes.toString("base64") }, "hashes to"],
        [{ ...snapshot, base64: snapshot.base64.slice(0, -4) }, "bytes, and this build records"],
        [{ ...snapshot, sha256: "0".repeat(64) }, "hashes to"],
      ] as const) {
        expect(() => read(tampered)).toThrow(why);
      }
    }
    const { dependencies: _dependencies, ...alone } = carried;
    expect(() => claudeAdapterModules(alone)).toThrow("without the packages it imports");
  });

  // deno-lint-ignore require-yield
  it("the build refuses a change it cannot apply exactly as recorded, and an import it does not carry", function* () {
    const { changes } = CLAUDE_CHANGES;
    const hook = changes["startup-hook"];
    const altered = (change: Partial<typeof hook>) => () =>
      claudeAdapterModules(undefined, {
        ...CLAUDE_CHANGES,
        changes: { ...changes, "startup-hook": { ...hook, ...change } },
      });
    expect(altered({})).not.toThrow();
    expect(altered({ from: "a line the adapter no longer has" })).toThrow("applies 0 times");
    expect(altered({ from: "process.execPath" })).toThrow(/applies [2-9] times/);
    expect(altered({ to: "args: []," })).toThrow("and its record is");
    expect(altered({ file: "dist/gone.js" })).toThrow("hold no");
    for (const left of ["startup-hook", "cli-runtime"] as const) {
      expect(() =>
        claudeAdapterModules(undefined, {
          ...CLAUDE_CHANGES,
          changes: { ...changes, [left]: undefined },
        }),
      ).toThrow(`${left} change is not recorded`);
    }
    expect(() =>
      claudeAdapterModules(undefined, { ...CLAUDE_CHANGES, archive: "0".repeat(64) }),
    ).toThrow("are recorded for");

    const { entry, resolve } = claudeAdapterModules();
    expect(resolve("zod/v4", entry)).toBe("zod/v4/index.js");
    expect([resolve("fs", entry), resolve("node:fs", entry)]).toEqual([undefined, undefined]);
    for (const missing of [
      "ws",
      "undici",
      "bun",
      "bun:ffi",
      "effection",
      "./gone.js",
      "zod/gone",
      "/etc/hosts",
    ]) {
      expect(() => resolve(missing, entry)).toThrow();
    }
  });

  it("a document that asks for no agent creates no store", function* () {
    const host = yield* useHost("claude");
    const result = yield* host.xmd(["run", yield* host.document("Nothing to ask.\n"), "--raw"]);
    expect([result.code, result.stderr]).toEqual([0, ""]);
    expect(yield* exists(host.store)).toBe(false);
    expect(yield* host.tripped()).toBe("");
  });
});
