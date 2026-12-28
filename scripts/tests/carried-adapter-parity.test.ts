/**
 * The carried Codex and Claude adapters through the standalone Bun `xmd`, on a host that
 * has an agent CLI and no JavaScript runtime or package manager.
 *
 * Each row has a private home. The agent CLIs are scripted and compiled, so they need no
 * runtime either; that also makes them Bun executables, which answer no turn if a launch
 * leaves `BUN_BE_BUN` in their environment. The Claude CLI runs the SessionStart hook it is
 * given. No row reaches a provider.
 *
 * The rows that move a chat between hosts also run the Deno `xmd`, which needs `node`, `npm`
 * and a registry. No standalone process sees any of them.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { all, until } from "effection";
import type { Operation } from "effection";
import { chmod, realpath, rm, symlink } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createAcpxSessionStore } from "@executablemd/acp";
import {
  createEmbeddedAdapters,
  embeddedAdapterIdentities,
} from "@executablemd/acp/embedded-adapters";
import { agentSessionKeyDigest } from "@executablemd/runtime";
import { deriveSessionKey } from "../../packages/acp/src/session-key.ts";
import { readCarriedSource } from "../lib/carried-adapters.ts";
import { carriedModules, compileBun } from "../lib/compile-bun.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURES = join(ROOT, "packages/acp/tests/fixtures");
const SESSION = "parity";
const ANSWER = "parity answer";
const MODE = "__xmd-carried-adapter";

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

/** The digest of the adapter this checkout carries for `provider`. */
function digestOf(provider: string): string {
  const carried = embeddedAdapterIdentities().find((one) => one.provider === provider);
  if (carried === undefined) {
    throw new Error(`this build carries no ${provider} adapter`);
  }
  return carried.sha256;
}

type AgentName = "codex" | "claude";
type Line = Record<string, unknown>;

/** What an agent CLI recorded, in the terms both share. */
interface AgentEvent {
  readonly event: "began" | "resumed" | "asked";
  readonly conversation: string;
}

/** One scripted agent CLI: its source, how a person selects it, and what it recorded. */
interface Agent {
  readonly source: string;
  readonly variable: string;
  prepare(state: string): Operation<Record<string, string>>;
  read(line: Line): AgentEvent | undefined;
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

interface Host {
  readonly root: string;
  /** Directories the standalone `xmd` finds on PATH: the stand-ins, then the agent CLI. */
  readonly guard: string;
  readonly bin: string;
  readonly store: string;
  readonly entry: string;
  readonly coordinate: string;
  readonly key: string;
  readonly sessions: ReturnType<typeof createAcpxSessionStore>;
  xmd(args: readonly string[], extra?: Record<string, string>): Operation<ProcessResult>;
  /** Ask one question in the row's one session, through the standalone `xmd` or Deno's. */
  ask(
    text: string,
    build?: "bun" | "deno",
    extra?: Record<string, string>,
  ): Operation<ProcessResult>;
  tripped(): Operation<string>;
  /** Every record a scripted CLI left in one of its logs, in order. */
  recorded(log: "events" | "hooks"): Operation<Line[]>;
  route(): Operation<string>;
}

describe("the carried adapters on a host with no JavaScript runtime", () => {
  let xmd = "";
  const doubles = { codex: "", claude: "" };

  beforeAll(function* () {
    const built = yield* until(realpath(yield* useTempDirectory("xmd-parity-build-")));
    xmd = join(built, "xmd");
    const compiled = function* (agent: AgentName): Operation<void> {
      doubles[agent] = join(built, agent);
      yield* exec(shellQuote(process.execPath), {
        arguments: [
          "--no-install",
          "build",
          "--compile",
          join(FIXTURES, AGENTS[agent].source),
          "--outfile",
          doubles[agent],
        ],
        cwd: ROOT,
      }).expect();
    };
    yield* all([compileBun({ output: xmd }), compiled("codex"), compiled("claude")]);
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
    const env = {
      HOME: home,
      TMPDIR: join(root, "tmp"),
      ...(yield* AGENTS[agent].prepare(state)),
    };
    const store = join(home, ".xmd", "adapters");
    const adapters = createEmbeddedAdapters(store);
    const coordinate = adapters.command(agent);
    const key = deriveSessionKey(coordinate, workspace, SESSION);
    let documents = 0;

    function* run(
      [program, ...args]: readonly string[],
      extra: Record<string, string>,
    ): Operation<ProcessResult> {
      return yield* exec(shellQuote(program!), {
        arguments: args,
        cwd: workspace,
        env: { ...env, ...extra },
      }).join();
    }

    const host: Host = {
      root,
      guard,
      bin,
      store,
      entry: adapters.executablePath(agent),
      coordinate,
      key,
      sessions: createAcpxSessionStore(join(home, ".acpx")),
      xmd: (args, extra = {}) =>
        run([xmd, ...args], {
          PATH: `${guard}:${bin}`,
          NPM_CONFIG_REGISTRY: "http://127.0.0.1:9/",
          BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/",
          ...extra,
        }),
      *ask(text, build = "bun", extra = {}) {
        const document = join(workspace, `turn-${++documents}.md`);
        yield* writeTextFile(
          document,
          `<Session name="${SESSION}">\n  <Prompt text="${text}" />\n</Session>\n`,
        );
        const args = ["run", document, "--default-agent", agent, "--deny-all", "--raw"];
        if (build === "bun") {
          return yield* host.xmd(args, extra);
        }
        const { denoDir } = JSON.parse(
          (yield* exec("deno", { arguments: ["info", "--json"], cwd: home }).expect()).stdout,
        );
        return yield* run([...DENO, ...args], {
          PATH: `${bin}:${process.env.PATH ?? ""}`,
          DENO_DIR: String(denoDir),
          NPM_CONFIG_UPDATE_NOTIFIER: "false",
        });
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
  function* expectCompiledHooks(host: Host): Operation<void> {
    const hooks = yield* host.recorded("hooks");
    expect(new Set(hooks.map(({ source }) => source))).toEqual(new Set(["startup", "resume"]));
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

  for (const agent of ["codex", "claude"] as const) {
    it(`${agent}: two processes hold one conversation, start no runtime and leave no adapter tree`, function* () {
      const host = yield* useHost(agent);
      expectAnswered(yield* host.ask("one"));
      expectAnswered(yield* host.ask("two"));
      expect(yield* host.tripped()).toBe("");
      expect(yield* exists(host.store)).toBe(false);

      yield* expectOneConversation(host, agent, 2);
      if (agent === "claude") {
        yield* expectCompiledHooks(host);
      }
      // What is saved names the released launch, and nothing about this executable.
      const record = yield* until(host.sessions.load(host.key));
      expect(record).toMatchObject({
        agentCommand: host.coordinate,
        agentArgv: ["node", host.entry],
      });
      expect(JSON.stringify(record)).not.toContain(xmd);
      expect(JSON.parse(yield* host.route())).toMatchObject({
        route: "acp-first",
        agent: host.coordinate,
        sessionKey: host.key,
      });
    });

    for (const form of ["string", "vector"] as const) {
      it(`${agent}: continues a chat Deno saved with the ${form} launch, and Deno continues it again`, function* () {
        const host = yield* useHost(agent);
        expectAnswered(yield* host.ask("one", "deno"));
        const saved = yield* until(host.sessions.load(host.key));
        if (saved === undefined) {
          throw new Error("the Deno xmd saved no session");
        }
        expect(saved.agentArgv).toEqual(["node", host.entry]);
        if (form === "string") {
          const { agentArgv: _argv, ...legacy } = saved;
          yield* until(host.sessions.save(legacy));
          expect((yield* until(host.sessions.load(host.key)))?.agentArgv).toBe(undefined);
        }
        const route = yield* host.route();

        for (const [build, turn] of [
          ["bun", "two"],
          ["deno", "three"],
        ] as const) {
          expectAnswered(yield* host.ask(turn, build));
          const record = yield* until(host.sessions.load(host.key));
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

    it(`${agent}: a selected CLI that is a script runs under its own \`node\`, and nothing else does`, function* () {
      const host = yield* useHost(agent);
      const script = join(host.root, "cli.js");
      yield* writeTextFile(
        script,
        `#!/usr/bin/env node\nrequire(${JSON.stringify(join(FIXTURES, AGENTS[agent].source))});\n`,
      );
      yield* until(chmod(script, 0o755));
      // Only the selection can answer: the CLI on PATH is one more failing stand-in.
      yield* until(rm(join(host.bin, agent)));
      yield* until(symlink(join(host.guard, "bun"), join(host.bin, agent)));
      const node = (yield* exec("node", {
        arguments: ["-p", "process.execPath"],
      }).expect()).stdout.trim();
      const started = join(host.root, "node.log");
      yield* writeTextFile(
        join(host.guard, "node"),
        `#!/bin/sh\necho "$1" >> '${started}'\nexec '${node}' "$@"\n`,
      );

      const selected = { [AGENTS[agent].variable]: script };
      expectAnswered(yield* host.ask("one", "bun", selected));
      expectAnswered(yield* host.ask("two", "bun", selected));
      yield* expectOneConversation(host, agent, 2);
      expect(new Set((yield* readTextFile(started)).trim().split("\n"))).toEqual(new Set([script]));
      expect(yield* host.tripped()).toBe("");
      expect(yield* exists(host.store)).toBe(false);
      if (agent === "claude") {
        yield* expectCompiledHooks(host);
      }
    });
  }

  it("the build refuses an import that Bun would answer with a module of its own", function* () {
    const carried = yield* readCarriedSource();
    const entry = join(yield* useTempDirectory("xmd-carried-"), "entry.js");
    const adapter = carried.programs.codex;
    yield* writeTextFile(entry, `import ${JSON.stringify(`carried:${adapter}`)};\n`);

    function* bundled(source: string): Operation<string> {
      const planted = {
        ...carried,
        source: (path: string) =>
          path === adapter ? new TextEncoder().encode(source) : carried.source(path),
      };
      const { build } = Reflect.get(globalThis, "Bun");
      const { success, logs } = yield* until<{ success: boolean; logs: unknown[] }>(
        build({
          entrypoints: [entry],
          target: "bun",
          plugins: [carriedModules(planted)],
          throw: false,
        }),
      );
      return success ? "built" : logs.map(String).join("\n");
    }

    expect(yield* bundled('#!/usr/bin/env node\nimport "node:fs";\n')).toBe("built");
    for (const name of ["ws", "undici", "bun", "bun:ffi", "node-fetch", "node:ws"]) {
      for (const source of [`import "${name}";`, `import("${name}");`, `require("${name}");`]) {
        expect(yield* bundled(source)).toContain(
          `${adapter} imports ${name}, which this build does not carry`,
        );
      }
    }
  });

  it("the internal launch accepts a carried adapter's digest and nothing else", function* () {
    const host = yield* useHost("claude");
    const marker = join(host.root, "ran");
    const script = join(host.root, "other.cjs");
    yield* writeTextFile(
      script,
      `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "");\n`,
    );
    const codex = digestOf("codex");
    const claude = digestOf("claude");
    const refusals = [
      [],
      [script],
      ["codex"],
      [claude],
      ["session-start"],
      ["codex", script],
      ["codex", claude],
      ["claude", "0".repeat(64)],
      ["codex", codex.toUpperCase()],
      ["codex", codex, "session-start"],
      ["claude", claude, script],
      ["claude", claude, "session-start", script],
      ["claude", codex, "session-start"],
    ];
    const answers = yield* all(refusals.map((args) => host.xmd([MODE, ...args])));
    for (const [at, args] of refusals.entries()) {
      const { code, stdout, stderr } = answers[at]!;
      expect([args, code, stdout, stderr]).toEqual([
        args,
        1,
        "",
        "an internal launch did not name an adapter this build carries\n",
      ]);
    }
    expect(yield* exists(marker)).toBe(false);
    expect(yield* host.recorded("events")).toEqual([]);
    expect(yield* host.tripped()).toBe("");
  });
});
