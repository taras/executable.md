/**
 * The carried Codex adapter through the standalone Bun `xmd`, on a host whose PATH
 * holds the Codex CLI and no JavaScript runtime or package manager.
 *
 * Every row runs `xmd run` on a document, with a private home and therefore an empty
 * adapter store. The adapter is the one the build carries. The Codex CLI is the
 * scripted one, compiled so that it needs no runtime of its own. That also makes it a
 * Bun executable, so it answers no turn if a launch leaves `BUN_BE_BUN` in its
 * environment. No row reaches a provider or a registry.
 *
 * The rows that move a chat between hosts run the Deno `xmd` too. They need `deno` and
 * `node` on PATH and fail without them; no standalone process sees either.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, exists, readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { until } from "effection";
import type { Operation } from "effection";
import { appendFile, chmod, readdir, readFile, realpath, stat, symlink } from "node:fs/promises";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createAcpxSessionStore } from "@executablemd/acp";
import { createEmbeddedAdapters } from "@executablemd/acp/embedded-adapters";
import { agentSessionKeyDigest } from "@executablemd/runtime";
import { deriveSessionKey } from "../../packages/acp/src/session-key.ts";
import { compileBun } from "../lib/compile-bun.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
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

interface Host {
  readonly root: string;
  readonly store: string;
  readonly entry: string;
  /** Run the standalone `xmd`. PATH holds the Codex CLI, or failing stand-ins alone. */
  xmd(args: readonly string[], options?: { readonly codex?: boolean }): Operation<ProcessResult>;
  /** Ask one question in the row's one session, through the standalone `xmd` or Deno's. */
  ask(text: string, build?: "bun" | "deno"): Operation<ProcessResult>;
  document(source: string): Operation<string>;
  tripped(): Operation<string>;
  /** What the Codex CLI was started for and asked, in order. */
  events(): Operation<Record<string, unknown>[]>;
  sessions(): ReturnType<typeof createAcpxSessionStore>;
  readonly key: string;
  readonly coordinate: string;
  route(): Operation<string>;
}

describe("the carried Codex adapter on a host with no JavaScript runtime", () => {
  let xmd = "";
  let codex = "";

  beforeAll(function* () {
    const built = yield* until(realpath(yield* useTempDirectory("xmd-parity-build-")));
    xmd = join(built, "xmd");
    codex = join(built, "codex");
    yield* compileBun({ output: xmd });
    yield* exec(shellQuote(process.execPath), {
      arguments: [
        "--no-install",
        "build",
        "--compile",
        join(ROOT, "packages/acp/tests/fixtures/fake-codex-app-server.cjs"),
        "--outfile",
        codex,
      ],
      cwd: ROOT,
    }).expect();
  });

  function* useHost(): Operation<Host> {
    const root = yield* until(realpath(yield* useTempDirectory("xmd-parity-")));
    const home = join(root, "home");
    const workspace = join(root, "work");
    const bin = join(root, "bin");
    const guard = join(root, "guard");
    const state = join(root, "state");
    for (const directory of [
      home,
      join(workspace, ".git"),
      bin,
      guard,
      join(root, "tmp"),
      join(state, "holders"),
      join(state, "replies"),
    ]) {
      yield* ensureDir(directory);
    }
    for (const turn of [1, 2, 3]) {
      yield* writeTextFile(join(state, "replies", `${turn}.txt`), ANSWER);
    }
    yield* until(symlink(codex, join(bin, "codex")));
    const calls = join(root, "tripwire.log");
    for (const name of TRIPWIRES) {
      const path = join(guard, name);
      yield* writeTextFile(path, `#!/bin/sh\necho "${name} $*" >> '${calls}'\nexit 97\n`);
      yield* until(chmod(path, 0o755));
    }
    const env: Record<string, string> = {
      HOME: home,
      TMPDIR: join(root, "tmp"),
      FAKE_CODEX_WRITERS: state,
      NPM_CONFIG_REGISTRY: "http://127.0.0.1:9/",
      BUN_CONFIG_REGISTRY: "http://127.0.0.1:9/",
    };
    const store = join(home, ".xmd", "adapters");
    const adapters = createEmbeddedAdapters(store);
    const coordinate = adapters.command("codex");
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

    const host: Host = {
      root,
      store,
      entry: adapters.executablePath("codex"),
      xmd: (args, { codex: installed = true } = {}) =>
        run([xmd, ...args], installed ? `${guard}:${bin}` : guard),
      *ask(text, build = "bun") {
        const args = [
          "run",
          yield* host.document(
            `<Session name="${SESSION}">\n  <Prompt text="${text}" />\n</Session>\n`,
          ),
          "--default-agent",
          "codex",
          "--deny-all",
          "--raw",
        ];
        if (build === "bun") {
          return yield* host.xmd(args);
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
      *events() {
        const path = join(state, "events.jsonl");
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
  function* expectOneConversation(host: Host, turns: number): Operation<void> {
    const events = yield* host.events();
    const began = events.filter((one) => one.event === "thread/start");
    const resumed = events.filter((one) => one.event === "thread/resume");
    const accepted = events.filter((one) => one.event === "turn/accepted");
    expect(began).toHaveLength(1);
    expect(resumed.length).toBeGreaterThanOrEqual(turns - 1);
    expect(accepted).toHaveLength(turns);
    expect(new Set([...began, ...resumed, ...accepted].map((one) => one.thread)).size).toBe(1);
  }

  it("a first turn materializes into an empty store, and a second process reuses it", function* () {
    const host = yield* useHost();
    expect(yield* exists(host.store)).toBe(false);
    expectAnswered(yield* host.ask("one"));

    const before = yield* until(stat(host.entry));
    expect((yield* until(readdir(host.store))).filter((name) => name.startsWith("."))).toEqual([]);
    expectAnswered(yield* host.ask("two"));
    const after = yield* until(stat(host.entry));
    expect([after.ino, after.mtimeMs]).toEqual([before.ino, before.mtimeMs]);
    expect(yield* host.tripped()).toBe("");

    yield* expectOneConversation(host, 2);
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

  it("an edited adapter is replaced before anything runs from it", function* () {
    const host = yield* useHost();
    expectAnswered(yield* host.ask("one"));
    const carried = yield* until(readFile(host.entry));
    yield* until(appendFile(host.entry, "\nthrow new Error('edited adapter ran');\n"));
    expectAnswered(yield* host.ask("two"));
    expect((yield* until(readFile(host.entry))).equals(carried)).toBe(true);
  });

  for (const form of ["string", "vector"] as const) {
    it(`continues a chat Deno saved with the ${form} launch, and Deno continues it again`, function* () {
      const host = yield* useHost();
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
      yield* expectOneConversation(host, 3);
      expect(yield* host.tripped()).toBe("");
    });
  }

  it("the internal launch runs the carried adapter and no other file", function* () {
    const host = yield* useHost();
    expectAnswered(yield* host.ask("one"));

    const marker = join(host.root, "ran");
    const script = `require("node:fs").writeFileSync(${JSON.stringify(marker)}, "");\n`;
    const other = join(host.root, "other.cjs");
    yield* writeTextFile(other, script);
    // The right name in a store of somebody's own, beside a marker that vouches for it.
    const forged = host.entry.replace(host.store, join(host.root, "forged"));
    const tree = dirname(dirname(forged));
    yield* ensureDir(dirname(forged));
    yield* writeTextFile(join(tree, "package.json"), '{ "type": "commonjs" }\n');
    yield* writeTextFile(forged, script);

    for (const args of [[], [other], [forged], [host.entry, "extra"], ["codex"]]) {
      const refused = yield* host.xmd([MODE, ...args]);
      expect([refused.code, refused.stdout]).toEqual([1, ""]);
      expect(refused.stderr).toContain("carries");
    }
    yield* until(appendFile(host.entry, `\n${script}`));
    expect((yield* host.xmd([MODE, host.entry])).code).toBe(1);
    expect(yield* exists(marker)).toBe(false);
  });

  it("a host without the Codex CLI is refused before anything is asked", function* () {
    const host = yield* useHost();
    const path = yield* host.document('<Prompt text="unsent" />\n');
    const refused = yield* host.xmd(["run", path, "--default-agent", "codex", "--deny-all"], {
      codex: false,
    });
    expect([refused.code, refused.stdout.trim()]).toEqual([1, ""]);
    expect(yield* host.events()).toEqual([]);
    expect(yield* host.tripped()).toBe("");
  });

  it("a document that asks for no agent creates no store", function* () {
    const host = yield* useHost();
    const result = yield* host.xmd(["run", yield* host.document("Nothing to ask.\n"), "--raw"]);
    expect([result.code, result.stderr]).toEqual([0, ""]);
    expect(yield* exists(host.store)).toBe(false);
    expect(yield* host.tripped()).toBe("");
  });
});
