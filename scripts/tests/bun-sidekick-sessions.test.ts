/**
 * One retained Sidekick chat, moved between the Deno `xmd` and the standalone
 * Bun one.
 *
 * Both executables run as a person runs them: a real terminal, a real history
 * and the machine-wide session namespace, all beneath a `HOME` of the row's own.
 * The packaged Claude and Codex adapters are real; what each launches is a
 * scripted CLI in `packages/acp/tests/fixtures`, which records the conversation
 * every process began or resumed. That record is what says a turn continued the
 * chat instead of beginning another one.
 *
 * The peer needs `deno` on PATH and fails without it: a chat Bun created itself
 * proves nothing about the ones people already have.
 */

import { beforeAll, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensureDir, exists, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import type { ProcessResult } from "@effectionx/process";
import { scoped, sleep, until } from "effection";
import type { Operation } from "effection";
import { readdir, realpath } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";

import {
  click,
  ended,
  printedLocation,
} from "../../packages/cli/tests/support/repl-files-journey.ts";
import {
  allocate,
  leaveRepl,
  replOpened,
  showing,
  terminalDataHome,
} from "../../packages/cli/tests/support/pty.ts";
import type { Pty } from "../../packages/cli/tests/support/pty.ts";
import { SEND } from "../../packages/cli/tests/support/screen-journeys.ts";
import { compileBun } from "../lib/compile-bun.ts";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
const FIXTURES = join(ROOT, "packages/acp/tests/fixtures");

/** Loading an entrypoint, and installing the packaged adapter on a first turn. */
const REACH_MS = 90_000;
const ACT_MS = 60_000;

/** Focuses the Sidekick's message field. */
const MESSAGE = "\x071";

/** What the scripted agent says to every question. */
const REPLY = "Scripted answer.";

/** What one conversation's process was started for, or was asked. */
interface ProviderEvent {
  readonly event: "started" | "prompt";
  readonly session: string;
  readonly resumed?: boolean;
}

/** One scripted agent: what its CLI is told, and how to read what it recorded. */
interface Provider {
  prepare(directory: string): Operation<Record<string, string>>;
  readonly log: string;
  event(line: Record<string, unknown>): ProviderEvent | undefined;
}

const CLAUDE: Provider = {
  *prepare(directory) {
    return {
      CLAUDE_CODE_EXECUTABLE: join(FIXTURES, "fake-claude-cli.cjs"),
      FAKE_CLAUDE_LOG: join(directory, "events.jsonl"),
      FAKE_CLAUDE_STATE_DIR: directory,
      FAKE_CLAUDE_HOLD: join(directory, "hold"),
      FAKE_CLAUDE_REPLY: `<Output>${REPLY}</Output>`,
    };
  },
  log: "events.jsonl",
  event({ event, session, resumed }) {
    return event === "started" || event === "prompt"
      ? { event, session: String(session), resumed: resumed === true }
      : undefined;
  },
};

const CODEX: Provider = {
  *prepare(directory) {
    yield* ensureDir(join(directory, "holders"));
    yield* ensureDir(join(directory, "replies"));
    for (const turn of [1, 2, 3]) {
      yield* writeTextFile(join(directory, "replies", `${turn}.txt`), `<Output>${REPLY}</Output>`);
    }
    return {
      CODEX_PATH: join(FIXTURES, "fake-codex-app-server.cjs"),
      FAKE_CODEX_WRITERS: directory,
    };
  },
  log: "events.jsonl",
  event({ event, thread }) {
    const session = String(thread);
    switch (event) {
      case "thread/start":
        return { event: "started", session, resumed: false };
      case "thread/resume":
        return { event: "started", session, resumed: true };
      case "turn/accepted":
        return { event: "prompt", session };
      default:
        return undefined;
    }
  },
};

type Xmd = readonly string[];

interface Machine {
  /** Open `xmd repl` in a terminal, at a retained location when one is given. */
  open(xmd: Xmd, location?: string): Operation<Pty>;
  /** Run a command that needs no terminal. */
  run(xmd: Xmd, args: readonly string[]): Operation<ProcessResult>;
  /** The process the last {@link open} started. */
  pid(): Operation<number>;
  provider(): Operation<ProviderEvent[]>;
  /** The one session this machine knows, by the digest its records are named for. */
  digest(): Operation<string>;
  ownership(): Operation<Record<string, unknown>>;
  route(): Operation<string>;
  /** Leave every turn unanswered while `held`. */
  hold(held: boolean): Operation<void>;
}

function* useMachine(agent: "claude" | "codex"): Operation<Machine> {
  const provider = agent === "claude" ? CLAUDE : CODEX;
  const home = yield* until(realpath(yield* useTempDirectory("xmd-bun-chat-")));
  const project = join(home, "project");
  const state = join(home, "provider");
  yield* ensureDir(project);
  yield* ensureDir(state);
  const log = join(state, provider.log);
  const hold = join(state, "hold");
  const pidFile = join(home, "xmd.pid");
  const sessions = join(home, ".acpx", "xmd-native-sessions", "v1");
  const denoDir = JSON.parse(
    (yield* exec("deno", { arguments: ["info", "--json"], cwd: home }).expect()).stdout,
  ).denoDir;
  const settings: Record<string, string> = {
    ...(yield* provider.prepare(state)),
    DENO_DIR: String(denoDir),
    // npm writes its own upgrade notice over the screen otherwise.
    NPM_CONFIG_UPDATE_NOTIFIER: "false",
  };
  function* digest(): Operation<string> {
    // A record being replaced has its next version staged beside it.
    const [name, ...others] = (yield* until(readdir(join(sessions, "ownership")))).filter((one) =>
      one.endsWith(".json"),
    );
    if (name === undefined || others.length > 0) {
      throw new Error(`this machine names ${others.length + (name ? 1 : 0)} sessions, not one`);
    }
    return name.replace(/\.json$/, "");
  }
  return {
    *open(xmd, location) {
      const words = [
        ...xmd,
        "repl",
        ...(location === undefined ? [] : [location]),
        "--sidekick-agent",
        agent,
        "--deny-all",
      ];
      const assigned = Object.entries(settings).map(
        ([name, value]) => `export ${name}=${shellQuote(value)}`,
      );
      // The shell becomes `xmd`, so its own number is the one to signal.
      const script = `echo $$ > ${shellQuote(pidFile)}; exec ${words.map(shellQuote).join(" ")}`;
      const pty = yield* allocate(
        [`cd ${shellQuote(project)}`, ...assigned, `sh -c ${shellQuote(script)}`].join("; "),
        home,
      );
      yield* replOpened(pty, REACH_MS);
      return pty;
    },
    *run(xmd, args) {
      const [command, ...prefix] = xmd;
      return yield* exec(command!, {
        arguments: [...prefix, ...args],
        cwd: project,
        env: {
          ...settings,
          HOME: home,
          XDG_DATA_HOME: terminalDataHome(home),
          PATH: process.env.PATH ?? "",
        },
      }).join();
    },
    *pid() {
      return Number(yield* readTextFile(pidFile));
    },
    *provider() {
      if (!(yield* exists(log))) {
        return [];
      }
      return (yield* readTextFile(log))
        .split("\n")
        .filter((line) => line !== "")
        .flatMap((line) => provider.event(JSON.parse(line)) ?? []);
    },
    digest,
    *ownership() {
      return JSON.parse(
        yield* readTextFile(join(sessions, "ownership", `${yield* digest()}.json`)),
      );
    },
    *hold(held) {
      yield* held ? writeTextFile(hold, "") : rm(hold);
    },
    *route() {
      return yield* readTextFile(join(sessions, "routes", `${yield* digest()}.json`));
    },
  };
}

/** Write one message and press Send. */
function* send(pty: Pty, text: string): Operation<void> {
  yield* pty.type(MESSAGE);
  yield* sleep(300);
  yield* pty.type(text);
  yield* showing(pty, text, ACT_MS);
  yield* click(pty, SEND);
}

/** Wait until the provider has been asked for this many turns. */
function* asked(machine: Machine, pty: Pty, turns: number): Operation<void> {
  const deadline = Date.now() + REACH_MS;
  while ((yield* prompts(machine)).length < turns) {
    if (Date.now() > deadline) {
      throw new Error(
        `the provider was never asked for turn ${turns}. provider=` +
          JSON.stringify(yield* machine.provider()) +
          ` screen=\n${(yield* pty.shows()).join("\n")}`,
      );
    }
    yield* sleep(150);
  }
}

function* prompts(machine: Machine): Operation<ProviderEvent[]> {
  return (yield* machine.provider()).filter((one) => one.event === "prompt");
}

/** Wait until ownership reached this state, which is how a turn says it settled. */
function* owned(machine: Machine, state: string): Operation<Record<string, unknown>> {
  const deadline = Date.now() + ACT_MS;
  while (true) {
    const record = yield* machine.ownership();
    if (record.state === state) {
      return record;
    }
    if (Date.now() > deadline) {
      throw new Error(`ownership never became ${state}: ${JSON.stringify(record)}`);
    }
    yield* sleep(100);
  }
}

/** The tray of a Sidekick at rest: a working one offers Enqueue where Send was. */
const AT_REST = new RegExp(`↻ Loop\\s+${SEND}\\b`);

/**
 * Wait until the chat shows this many replies, the retained ones included, and
 * the Sidekick is at rest.
 *
 * The text alone may be the live preview of a reply still being evaluated.
 * Leaving then records no reply, and a reopened chat has none to show. The
 * provider's turn has settled by that point, so its ownership says nothing about
 * this either.
 */
function* answered(pty: Pty, replies: number): Operation<void> {
  const deadline = Date.now() + ACT_MS;
  while (true) {
    const screen = yield* pty.shows();
    if (
      screen.filter((line) => line.includes(REPLY)).length >= replies &&
      screen.some((line) => AT_REST.test(line))
    ) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `the chat never came to rest showing ${replies} replies. screen=\n${screen.join("\n")}`,
      );
    }
    yield* sleep(150);
  }
}

/** Ask one question in a REPL of its own, leave, and answer with where it is retained. */
function* ask(
  machine: Machine,
  xmd: Xmd,
  turn: number,
  location?: string,
  answers = turn,
): Operation<string> {
  return yield* scoped(function* () {
    const pty = yield* machine.open(xmd, location);
    if (location !== undefined) {
      yield* showing(pty, REPLY, ACT_MS);
    }
    yield* send(pty, `question ${turn}`);
    yield* asked(machine, pty, turn);
    yield* owned(machine, "idle");
    yield* answered(pty, answers);
    yield* leaveRepl(pty);
    expect(yield* ended(pty)).toBe(0);
    return printedLocation(yield* pty.finalOutput());
  });
}

/** Every turn went to the conversation the first process began, and none to another. */
function* expectOneConversation(machine: Machine): Operation<void> {
  const events = yield* machine.provider();
  expect(new Set(events.map((one) => one.session)).size).toBe(1);
  const [first, ...later] = events.filter((one) => one.event === "started");
  expect(first?.resumed).toBe(false);
  expect(later.length).toBeGreaterThan(0);
  expect(later.every((one) => one.resumed)).toBe(true);
}

describe("a retained Sidekick chat across xmd builds", () => {
  const deno: Xmd = [
    "deno",
    "run",
    "--quiet",
    "--allow-all",
    // Another runtime may have installed this tree, so Deno reads it as it is.
    "--node-modules-dir=manual",
    "--frozen",
    join(ROOT, "packages/cli/src/deno.ts"),
  ];
  let bun: Xmd;

  beforeAll(function* () {
    const binary = join(yield* useTempDirectory("xmd-bun-sessions-"), "xmd");
    yield* compileBun({ output: binary });
    bun = [binary];
  });

  for (const agent of ["claude", "codex"] as const) {
    it(`standalone Bun continues a ${agent} chat Deno created, and Deno continues it again`, function* () {
      const machine = yield* useMachine(agent);
      const created = yield* ask(machine, deno, 1);
      const route = yield* machine.route();
      const continued = yield* ask(machine, bun, 2, created);
      expect(yield* machine.ownership()).toMatchObject({ state: "idle", release: "quiesced" });
      yield* ask(machine, deno, 3, continued);
      yield* expectOneConversation(machine);
      // How the chat was constructed is stated once, by the build that did it.
      expect(yield* machine.route()).toBe(route);
    });
  }

  it("a live owner excludes the other build, and a killed one is recovered explicitly", function* () {
    const machine = yield* useMachine("claude");
    const location = yield* ask(machine, deno, 1);
    const digest = yield* machine.digest();
    const inspect = ["session", "ownership", "--key-digest", digest, "--json"];
    const recover = (revision: string) => [
      "session",
      "recover",
      "--key-digest",
      digest,
      "--expect",
      revision,
      "--force",
      "--json",
    ];
    let revision = "";

    yield* scoped(function* () {
      const held = yield* machine.open(bun, location);
      const holder = yield* machine.pid();
      yield* machine.hold(true);
      yield* send(held, "question 2");
      yield* asked(machine, held, 2);
      yield* owned(machine, "active");

      const observed = yield* machine.run(deno, inspect);
      expect(observed.code).toBe(0);
      revision = JSON.parse(observed.stdout).recordRevision;
      for (const xmd of [deno, bun]) {
        const refused = yield* machine.run(xmd, recover(revision));
        expect(refused.code).toBe(1);
        expect(JSON.parse(refused.stderr).code).toBe("busy");
      }
      const contender = yield* machine.open(deno, location);
      yield* send(contender, "question from Deno");
      yield* showing(contender, "another live owner holds this session", ACT_MS);
      expect(yield* prompts(machine)).toHaveLength(2);

      process.kill(holder, "SIGKILL");
      expect(yield* ended(held)).toBe(137);
    });
    yield* machine.hold(false);

    // The kernel released the lock with the process, and the record still says
    // nobody knows what that turn came to.
    yield* scoped(function* () {
      const pty = yield* machine.open(bun, location);
      yield* send(pty, "question before recovery");
      yield* showing(pty, "session ownership requires recovery", ACT_MS);
      expect(yield* prompts(machine)).toHaveLength(2);
      expect(yield* machine.ownership()).toMatchObject({ state: "active" });
    });
    const inspected = yield* machine.run(bun, inspect);
    expect(JSON.parse(inspected.stdout).recordRevision).toBe(revision);
    const recovered = yield* machine.run(bun, recover(revision));
    expect(recovered.stderr).toBe("");
    expect(recovered.code).toBe(0);
    expect(yield* machine.ownership()).toMatchObject({ state: "idle", release: "forced" });

    // Turn 2 was asked and never answered.
    yield* ask(machine, bun, 3, location, 2);
    yield* expectOneConversation(machine);
  });
});
