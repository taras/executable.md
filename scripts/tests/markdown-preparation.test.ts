import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import {
  all,
  createSignal,
  ensure,
  race,
  scoped,
  sleep,
  spawn,
  until,
  withResolvers,
} from "effection";
import type { Operation } from "effection";
import { ensureDir, exists, readdir, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { exec, ExecError, ProcessApi, Stdio } from "@effectionx/process";
import type { ExecOptions, ExitStatus, Process } from "@effectionx/process";
import { Buffer } from "node:buffer";
import { chmod, lstat, readFile, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { useTempDirectory } from "@executablemd/test-support/temp";

import { bunProcessHost, groupEnded } from "../lib/bun-producer-process.ts";
import { sha256 } from "../lib/claude-snapshot-module.ts";
import {
  BUN_PREPARED_MARKER,
  MARKDOWN_BOUNDARY_OUTPUT,
  MARKDOWN_BOUNDARY_SOURCE,
  PREPARED_MARKER,
} from "../lib/prepared.ts";
import { FileRenames, FileWrites } from "../lib/staged-write.ts";
import { prepareMarkdownWithBun } from "../prepare-markdown-bun.ts";
import type { ProcessHost } from "../prepare-markdown-bun.ts";
import { HOLDER } from "./fixtures/tty-bun-fixture.ts";

const REPO = new URL("../../", import.meta.url);
const CRATE = [
  "Cargo.lock",
  "Cargo.toml",
  "recipe.json",
  "rust-toolchain.toml",
  "src/indent.rs",
  "src/lib.rs",
];
const TARGET = "wasm32-unknown-unknown";
const COMMIT = "58cf8f9c35b355199727627d07ae34a4e2846d67";
const PRIOR = "previous complete module\n";
const SIBLING = "markdown-boundary.ts.sibling.staged";
/** Above every process ID a system hands out, so no signal here reaches a process. */
const NO_GROUP = 2 ** 30;

type Stage =
  | "toolchain list"
  | "toolchain install"
  | "target list"
  | "target add"
  | "rustc"
  | "fetch"
  | "build";

interface Answer {
  code?: number;
  stdout?: string;
}

interface Call {
  stage: Stage;
  command: string;
  args: string[];
  cwd?: string;
  shell?: boolean | string;
}

type Start = (command: string, args: string[]) => Operation<Process>;

interface Producer {
  /** What a stage answers in place of its success. */
  answers?: Partial<Record<Stage, Answer>>;
  /** The bytes the compiler leaves, or how it runs instead. */
  wasm?: Uint8Array;
  build?: (target: string, start: Start) => Operation<Process>;
  /** Override any rustup stage with a custom Process. */
  onStage?: (stage: Stage, args: string[], start: Start) => Operation<Process | undefined>;
  /** Changes to the crate's own files, by name. */
  edit?: (name: string, text: string) => string;
  /** The module already there, or none. */
  module?: Uint8Array | string | null;
  host?: ProcessHost;
  limit?: number;
}

const STAGES: Stage[] = ["toolchain list", "target list", "rustc", "fetch", "build"];

const SUCCESS: Record<Stage, Answer> = {
  "toolchain list": { stdout: "stable-x86_64-host\n1.99.1-x86_64-host (active)\n" },
  "toolchain install": {},
  "target list": { stdout: `x86_64-host\n${TARGET}\n` },
  "target add": {},
  rustc: { stdout: `rustc 1.99.1\r\ncommit-hash: ${COMMIT}\r\nrelease: 1.99.1\r\n` },
  fetch: {},
  build: {},
};

function stageOf(args: string[]): Stage {
  const named =
    args[0] === "run" ? (args[2] === "cargo" ? args[3] : args[2]) : args.slice(0, 2).join(" ");
  for (const stage of [...STAGES, "toolchain install", "target add"] as const) {
    if (stage === named) {
      return stage;
    }
  }
  throw new Error(`Unexpected command: ${args.join(" ")}`);
}

/** A program that has ended. Its status follows its output, as a real one's does. */
function ended(answer: Answer, command: string, options: ExecOptions, pid = NO_GROUP): Process {
  const chunks = answer.stdout === undefined ? [] : [Buffer.from(answer.stdout)];
  const drained = withResolvers<void>();
  const status: ExitStatus = { code: answer.code ?? 0 };
  function* join(): Operation<ExitStatus> {
    yield* drained.operation;
    return status;
  }
  return {
    pid,
    stdin: { send() {} },
    stdout: {
      *[Symbol.iterator]() {
        return {
          *next() {
            const value = chunks.shift();
            if (value === undefined) {
              drained.resolve();
              return { done: true, value: undefined };
            }
            return { done: false, value };
          },
        };
      },
    },
    stderr: {
      *[Symbol.iterator]() {
        return {
          *next() {
            return { done: true, value: undefined };
          },
        };
      },
    },
    join,
    *expect() {
      const ending = yield* join();
      if (ending.code !== 0) {
        throw new ExecError(ending, command, options);
      }
      return ending;
    },
    around: Stdio.around,
  };
}

function wasmOf(module: Uint8Array): Uint8Array {
  const encoded = Buffer.from(module).toString("utf8").split('"')[1];
  return Buffer.from(encoded ?? "", "base64");
}

function* writeBuiltWasm(target: string, wasm: Uint8Array): Operation<void> {
  const release = join(target, TARGET, "release");
  yield* ensureDir(release);
  yield* until(writeFile(join(release, "xmd_markdown_boundary.wasm"), wasm));
}

/**
 * The real crate and recipe in a directory whose name holds a space, with a
 * double for Rustup. The compiler double leaves the module Deno prepared here, so
 * every check runs against the bytes the recipe pins and nothing is downloaded.
 * Each run starts beside another invocation's staging, which none may touch.
 */
function* useProducer(change: Producer = {}) {
  const reference = yield* until(readFile(new URL(MARKDOWN_BOUNDARY_OUTPUT, REPO)));
  const base = join(yield* useTempDirectory("markdown-producer-"), "a checkout");
  const root = pathToFileURL(`${base}/`);
  const crate = join(base, MARKDOWN_BOUNDARY_SOURCE);
  yield* ensureDir(join(crate, "src"));
  for (const name of CRATE) {
    const text = yield* readTextFile(new URL(MARKDOWN_BOUNDARY_SOURCE + name, REPO));
    yield* writeTextFile(join(crate, name), change.edit?.(name, text) ?? text);
  }
  const output = join(base, MARKDOWN_BOUNDARY_OUTPUT);
  yield* ensureDir(dirname(output));
  yield* writeTextFile(join(dirname(output), SIBLING), "owned elsewhere");
  const prior = change.module === undefined ? PRIOR : change.module;
  if (prior !== null) {
    yield* until(writeFile(output, prior));
  }

  const calls: Call[] = [];
  const rustup: Parameters<typeof ProcessApi.around>[0] = {
    *exec([command, options], next) {
      if (command !== "rustup") {
        return yield* next(command, options);
      }
      const args = options.arguments ?? [];
      const stage = stageOf(args);
      calls.push({ stage, command, args, cwd: options.cwd, shell: options.shell });
      const start: Start = (program, given) => next(program, { ...options, arguments: given });
      if (change.onStage) {
        const custom = yield* change.onStage(stage, args, start);
        if (custom !== undefined) {
          return custom;
        }
      }
      if (stage === "build") {
        const target = args[args.indexOf("--target-dir") + 1] ?? "";
        if (change.build) {
          return yield* change.build(target, start);
        }
        yield* writeBuiltWasm(target, change.wasm ?? wasmOf(reference));
      }
      return ended(change.answers?.[stage] ?? SUCCESS[stage], command, options);
    },
  };
  // Where the host's own adapter is: beneath what the preparation puts around it.
  yield* ProcessApi.around(rustup, { at: "min" });

  return {
    base,
    root,
    calls,
    crate,
    output,
    reference,
    run: (...args: string[]): Operation<void> =>
      prepareMarkdownWithBun({
        root,
        args,
        bun: "1.5.0",
        host: change.host ?? bunProcessHost(),
        limit: change.limit,
      }),
    attempt: (args: string[], bun: string | undefined): Operation<string> =>
      refusalOf(
        prepareMarkdownWithBun({
          root,
          args,
          bun,
          host: change.host ?? bunProcessHost(),
          limit: change.limit,
        }),
      ),
    stages: (): Stage[] => calls.map(({ stage }) => stage),
    target(): string {
      const build = calls.find(({ stage }) => stage === "build");
      const at = build?.args.indexOf("--target-dir") ?? -1;
      const target = build?.args[at + 1];
      if (at < 0 || target === undefined) {
        throw new Error("No build started");
      }
      return target;
    },
    /** Nothing published, nothing of this run's left, nothing of another's touched. */
    *unpublished(): Operation<void> {
      const names = [SIBLING, ...(prior === null ? [] : ["markdown-boundary.ts"])].sort();
      expect((yield* readdir(dirname(output))).sort()).toEqual(names);
      if (prior !== null) {
        expect((yield* until(readFile(output))).equals(Buffer.from(prior))).toBe(true);
      }
      expect(yield* readTextFile(join(dirname(output), SIBLING))).toBe("owned elsewhere");
      expect(yield* exists(join(base, PREPARED_MARKER))).toBe(false);
      expect(yield* exists(join(base, BUN_PREPARED_MARKER))).toBe(false);
      for (const { args } of calls.filter(({ stage }) => stage === "build")) {
        expect(yield* exists(args[args.indexOf("--target-dir") + 1]!)).toBe(false);
      }
    },
  };
}

function* refusalOf(operation: Operation<void>): Operation<string> {
  try {
    yield* operation;
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error("The preparation succeeded");
}

/** `CARGO_HOME` for one test, restored after it. */
function* withCargoHome(value: string | undefined): Operation<void> {
  const before = process.env.CARGO_HOME;
  const set = (next: string | undefined): void => {
    if (next === undefined) {
      delete process.env.CARGO_HOME;
    } else {
      process.env.CARGO_HOME = next;
    }
  };
  yield* ensure(() => {
    set(before);
  });
  set(value);
}

function gate(): { promise: Promise<void>; open(): void } {
  let open = (): void => {};
  const promise = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { promise, open };
}

function* within<T>(what: string, operation: Operation<T>): Operation<T> {
  return yield* race([
    operation,
    (function* (): Operation<never> {
      yield* sleep(15_000);
      throw new Error(`Timed out waiting for ${what}`);
    })(),
  ]);
}

function appears(path: string): Operation<void> {
  return within(path, {
    *[Symbol.iterator]() {
      while (!(yield* exists(path))) {
        yield* sleep(5);
      }
    },
  });
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function* stateOf(pid: number): Operation<string> {
  const listed = yield* exec("ps", { arguments: ["-o", "stat=", "-p", String(pid)] }).join();
  return listed.stdout.trim();
}

function* running(pid: number): Operation<boolean> {
  const state = yield* stateOf(pid);
  return state !== "" && !state.startsWith("Z");
}

function* waitUntilReaped(pid: number): Operation<void> {
  yield* within(`process ${pid} to exit`, {
    *[Symbol.iterator]() {
      while (yield* running(pid)) {
        yield* sleep(10);
      }
    },
  });
}

function* holderPid(held: string): Operation<number> {
  const path = join(held, "pid");
  yield* appears(path);
  return Number(yield* readTextFile(path));
}

function* stoppedWriting(held: string, pid: number): Operation<void> {
  expect([pid, yield* running(pid)]).toEqual([pid, false]);
  const writes = join(held, "writes");
  const size = function* (): Operation<number> {
    return (yield* exists(writes)) ? (yield* until(lstat(writes))).size : 0;
  };
  const before = yield* size();
  yield* sleep(60);
  expect(yield* size()).toBe(before);
}

function system(code: string): Error {
  return Object.assign(new Error(`kill ${code}`), { code });
}

function signalledHost(host: ProcessHost, signals: unknown[]): ProcessHost {
  return {
    ...host,
    kill(pid, signal) {
      if (signal !== 0) {
        signals.push(signal);
      }
      return host.kill(pid, signal);
    },
  };
}

function driverCommand(driver: string, state: string): { command: string; arguments: string[] } {
  if (process.versions.bun) {
    return { command: process.execPath, arguments: ["--no-install", driver, state] };
  }
  if ("Deno" in globalThis) {
    return {
      command: process.execPath,
      arguments: ["run", "--allow-all", "--frozen", driver, state],
    };
  }
  return {
    command: fileURLToPath(new URL("../../node_modules/.bin/tsx", import.meta.url)),
    arguments: [driver, state],
  };
}

describe("Markdown preparation with Bun: entry and tools", () => {
  it("refuses another Bun or another argument before it reads the recipe", function* () {
    const producer = yield* useProducer({ edit: () => "unreadable" });
    expect(yield* producer.attempt([], undefined)).toBe(
      "this preparation runs under Bun 1.5.0, not another runtime",
    );
    expect(yield* producer.attempt(["--verify"], "1.5.1")).toBe(
      "this preparation runs under Bun 1.5.0, not 1.5.1",
    );
    for (const args of [["--check"], ["--verify", "--compare"], ["--compare", "--compare"], [""]]) {
      expect(yield* producer.attempt(args, "1.5.0")).toContain("usage: ");
    }
    expect(yield* producer.attempt([], "1.5.0")).toContain("recipe.json is invalid");
    expect(producer.calls).toEqual([]);
    yield* producer.unpublished();
  });

  it("refuses a recipe for another target before any tool", function* () {
    const producer = yield* useProducer({
      edit: (_name, text) => text.replace(TARGET, "wasm32-wasi"),
    });
    expect(yield* producer.attempt([], "1.5.0")).toContain("recipe.json is invalid");
    expect(producer.calls).toEqual([]);
  });

  it("pins the release and target that rust-toolchain.toml names", function* () {
    const read = (name: string): Operation<string> =>
      readTextFile(new URL(MARKDOWN_BOUNDARY_SOURCE + name, REPO));
    const recipe = JSON.parse(yield* read("recipe.json"));
    const toolchain = yield* read("rust-toolchain.toml");
    expect(toolchain).toContain(`channel = "${recipe.toolchain}"\n`);
    expect(toolchain).toContain(`targets = ["${recipe.target}"]\n`);
  });

  it("fetches once, then builds offline from the crate with both paths remapped", function* () {
    const cargoHome = join(yield* useTempDirectory("markdown-cargo-"), "cargo home");
    yield* withCargoHome(cargoHome);
    const producer = yield* useProducer();
    yield* producer.run();
    expect((yield* until(readFile(producer.output))).equals(producer.reference)).toBe(true);

    const cwd = producer.crate.replace(/\/$/, "");
    const flags = JSON.stringify([
      `--remap-path-prefix=${join(cargoHome, "registry", "src")}=/cargo-registry`,
      `--remap-path-prefix=${cwd}=/markdown-boundary`,
    ]);
    const cargo = ["run", "1.99.1", "cargo"];
    expect(producer.calls.map(({ args }) => args)).toEqual([
      ["toolchain", "list"],
      ["target", "list", "--installed", "--toolchain", "1.99.1"],
      ["run", "1.99.1", "rustc", "--version", "--verbose"],
      [...cargo, "fetch", "--locked", "--target", TARGET],
      [
        ...cargo,
        ...["build", "--locked", "--offline", "--release", "--target", TARGET],
        ...["--target-dir", producer.target()],
        ...["--config", `target.${TARGET}.rustflags=${flags}`],
      ],
    ]);
    for (const { command, cwd: from, shell } of producer.calls) {
      expect({ command, from, shell }).toEqual({ command: "rustup", from: cwd, shell: undefined });
    }
    expect(yield* exists(producer.target())).toBe(false);

    // A second build owns another target, and the default Cargo home applies.
    yield* withCargoHome(undefined);
    const first = producer.target();
    producer.calls.length = 0;
    yield* producer.run();
    expect(producer.target()).not.toBe(first);
    expect(producer.calls.at(-1)?.args.at(-1)).toContain(
      `=${join(homedir(), ".cargo", "registry", "src")}=/cargo-registry`,
    );
  });

  it("installs only the toolchain and target that are missing", function* () {
    const producer = yield* useProducer({
      answers: {
        "toolchain list": { stdout: "stable-x86_64-host\n1.99.10-x86_64-host\n" },
        "target list": { stdout: `${TARGET}-extra\n` },
      },
    });
    yield* producer.run();
    expect(producer.stages()).toEqual([
      "toolchain list",
      "toolchain install",
      "target list",
      "target add",
      "rustc",
      "fetch",
      "build",
    ]);
    expect(producer.calls[1]?.args).toEqual([
      "toolchain",
      "install",
      "1.99.1",
      "--profile",
      "minimal",
      "--no-self-update",
    ]);
    expect(producer.calls[3]?.args).toEqual(["target", "add", "--toolchain", "1.99.1", TARGET]);
  });

  it("stops at a target it cannot add and at a compiler that is nearly the pinned one", function* () {
    yield* scoped(function* () {
      const missing = yield* useProducer({
        answers: { "target list": { stdout: "x86_64-host\n" }, "target add": { code: 1 } },
        host: {
          ...bunProcessHost(),
          environment: { ...process.env, HTTPS_PROXY: "http://user:secret@proxy.invalid" },
        },
      });
      const refused = yield* missing.attempt([], "1.5.0");
      expect(refused).toBe(`rustup target add --toolchain 1.99.1 ${TARGET} exited 1`);
      expect(refused).not.toContain("secret");
      expect(missing.stages()).toEqual(["toolchain list", "target list", "target add"]);
      yield* missing.unpublished();
    });
    yield* scoped(function* () {
      const near = yield* useProducer({
        answers: { rustc: { stdout: `commit-hash: ${COMMIT}0\n` } },
      });
      expect(yield* near.attempt([], "1.5.0")).toContain("does not match the preparation recipe");
      expect(near.stages()).toEqual(["toolchain list", "target list", "rustc"]);
      yield* near.unpublished();
    });
  });
});

describe("Markdown preparation with Bun: inputs and failure", () => {
  const damaged = Buffer.from("not the pinned WASM");
  const cases: [string, Producer, string, Stage[]][] = [
    ["a failed fetch", { answers: { fetch: { code: 101 } } }, "exited 101", STAGES.slice(0, 4)],
    [
      "a failed build that left output",
      { answers: { build: { code: 101 } } },
      "exited 101",
      STAGES,
    ],
    ["other compiled bytes", { wasm: damaged }, "Markdown boundary WASM: expected SHA-256", STAGES],
    [
      "another module expectation",
      {
        edit: (_name, text) =>
          text.replace(/"moduleSha256": "\w+"/, `"moduleSha256": "${"0".repeat(64)}"`),
      },
      `Markdown boundary module: expected SHA-256 ${"0".repeat(64)}`,
      STAGES,
    ],
  ];
  for (const [name, change, message, stages] of cases) {
    it(`refuses ${name} before it stages anything`, function* () {
      const producer = yield* useProducer(change);
      const written: string[] = [];
      const refused = yield* FileWrites.with(
        (path, text) => {
          written.push(path.href);
          return writeFile(path, text);
        },
        () => refusalOf(producer.run()),
      );
      expect(refused).toContain(message);
      expect(producer.stages()).toEqual(stages);
      expect(written).toEqual([]);
      yield* producer.unpublished();
    });
  }
});

describe("Markdown preparation with Bun: cancellation", () => {
  /** Closes its output, ignores the stop request, and holds its exit for the test. */
  const HELD = `gate=$1 role=$2 target=$3
exec >/dev/null 2>&1
trap ': > "$gate/$role.term"' TERM
if [ "$role" = leader ]; then /bin/sh "$0" "$gate" member "$target" & fi
echo $$ > "$gate/$role.pid" && mv "$gate/$role.pid" "$gate/$role.ready"
i=0
while [ ! -f "$gate/$role.release" ] && [ "$i" -lt 1000 ]; do sleep 0.02; i=$((i + 1)); done
: > "$target/$role" && : > "$gate/$role.wrote"
`;

  function* held() {
    const gate = yield* useTempDirectory("markdown-gate-");
    const script = join(gate, "held.sh");
    yield* writeTextFile(script, HELD);
    return {
      build: (target: string, start: Start) => start("/bin/sh", [script, gate, "leader", target]),
      release: (role: string): Operation<void> => writeTextFile(join(gate, `${role}.release`), ""),
      told: (role: string): Operation<void> => appears(join(gate, `${role}.term`)),
      wrote: (role: string): Operation<boolean> => exists(join(gate, `${role}.wrote`)),
      *pid(role: string): Operation<number> {
        yield* appears(join(gate, `${role}.ready`));
        return Number(yield* readTextFile(join(gate, `${role}.ready`)));
      },
    };
  }

  it("keeps the target until a halted build and the process it started have exited", function* () {
    const program = yield* held();
    const producer = yield* useProducer({ build: program.build });
    const task = yield* spawn(() => producer.run());
    // After the task, so a failed assertion frees the build before the task is awaited.
    yield* ensure(function* () {
      yield* program.release("leader");
      yield* program.release("member");
    });
    const leader = yield* program.pid("leader");
    const member = yield* program.pid("member");

    let returned = false;
    const halting = yield* spawn(function* () {
      yield* task.halt();
      returned = true;
    });
    yield* program.told("leader");
    yield* program.told("member");
    yield* race([halting, sleep(250)]);
    expect({ returned, target: yield* exists(producer.target()) }).toEqual({
      returned: false,
      target: true,
    });

    yield* program.release("leader");
    yield* within("the leader to exit", {
      *[Symbol.iterator]() {
        while (alive(leader)) {
          yield* sleep(5);
        }
      },
    });
    yield* race([halting, sleep(250)]);
    expect({ returned, target: yield* exists(producer.target()) }).toEqual({
      returned: false,
      target: true,
    });

    yield* program.release("member");
    yield* within("the halt to return", halting);
    expect([alive(leader), alive(member)]).toEqual([false, false]);
    // Both could still write their last file where they were told to build.
    expect([yield* program.wrote("leader"), yield* program.wrote("member")]).toEqual([true, true]);
    expect(producer.stages()).toEqual(STAGES);
    yield* producer.unpublished();
  });

  it("escalates SIGTERM to SIGKILL for a stubborn live descendant writer with closed streams", function* () {
    const heldDir = yield* useTempDirectory("markdown-stubborn-");
    const signals: unknown[] = [];
    const producer = yield* useProducer({
      host: signalledHost(bunProcessHost(), signals),
      build: (_target, start) => start("perl", ["-e", HOLDER, heldDir, "stubborn-orphan", "-1"]),
    });
    const task = yield* spawn(() => producer.run());
    const writerPid = yield* holderPid(heldDir);

    let returned = false;
    const begun = performance.now();
    const halting = yield* spawn(function* () {
      yield* task.halt();
      returned = true;
    });
    // Stubborn descendant ignores SIGTERM for the 2-second grace window.
    yield* race([halting, sleep(300)]);
    expect({
      returned,
      writerRunning: yield* running(writerPid),
      targetPresent: yield* exists(producer.target()),
    }).toEqual({
      returned: false,
      writerRunning: true,
      targetPresent: true,
    });

    yield* within("SIGTERM to SIGKILL escalation", halting);
    expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
    expect(performance.now() - begun).toBeLessThan(5_000);
    yield* stoppedWriting(heldDir, writerPid);
    yield* producer.unpublished();
  });

  it("stops a stubborn descendant writer after leader failure or broken exit 0", function* () {
    yield* all(
      (
        [
          ["killed leader", "sigkill", "was stopped by SIGKILL"],
          ["failed leader", 7, "exited 7"],
          ["broken exit 0", 0, "exited 0 and left a process running"],
        ] as const
      ).map(([name, mode, expectedMessage]) =>
        scoped(function* () {
          const heldDir = yield* useTempDirectory("markdown-orphan-");
          const signals: unknown[] = [];
          let leaderPid = 0;
          const producer = yield* useProducer({
            host: signalledHost(bunProcessHost(), signals),
            *build(_target, start) {
              const exitArg = mode === "sigkill" ? "-1" : String(mode);
              const child = yield* start("perl", [
                "-e",
                HOLDER,
                heldDir,
                "stubborn-orphan",
                exitArg,
              ]);
              leaderPid = child.pid;
              return child;
            },
          });
          const refused = yield* spawn(() => refusalOf(producer.run()));
          const writerPid = yield* holderPid(heldDir);
          if (mode === "sigkill") {
            process.kill(leaderPid, "SIGKILL");
          }
          const message = yield* within(name, refused);
          expect([name, message]).toEqual([name, expect.stringContaining(expectedMessage)]);
          expect([name, signals]).toEqual([name, ["SIGTERM", "SIGKILL"]]);
          yield* stoppedWriting(heldDir, writerPid);
          yield* producer.unpublished();
        }),
      ),
    );
  });

  it("completes within the bound when an exited descendant stays unreaped", function* () {
    for (const [code, outcome] of [
      [-1, "halted"],
      [7, "exited 7"],
      [0, "published"],
    ] as const) {
      yield* scoped(function* () {
        const heldDir = yield* useTempDirectory("markdown-zombie-");
        let keeper = 0;
        // Release and reap the keeper outside the build's scope on every exit path.
        yield* ensure(function* () {
          yield* writeTextFile(join(heldDir, "release"), "");
          if (keeper > 0) {
            yield* waitUntilReaped(keeper);
          }
        });
        const signals: unknown[] = [];
        const reference = yield* until(readFile(new URL(MARKDOWN_BOUNDARY_OUTPUT, REPO)));
        const producer = yield* useProducer({
          host: signalledHost(bunProcessHost(), signals),
          *build(target, start) {
            if (code === 0) {
              yield* writeBuiltWasm(target, wasmOf(reference));
            }
            return yield* start("perl", ["-e", HOLDER, heldDir, "zombie", String(code)]);
          },
        });
        const task = yield* spawn(function* () {
          try {
            yield* producer.run();
            return "published";
          } catch (error) {
            return error instanceof Error ? error.message : String(error);
          }
        });
        keeper = yield* holderPid(heldDir);
        const begun = performance.now();
        if (code === -1) {
          yield* within("bounded zombie halt", task.halt());
        } else {
          expect(yield* within(`bounded zombie ${outcome}`, task)).toContain(outcome);
        }
        expect(performance.now() - begun).toBeLessThan(2_000);
        // The keeper is still alive holding the zombie unreaped after preparation finished.
        expect(yield* running(keeper)).toBe(true);
        expect(signals).toEqual(code === -1 ? ["SIGTERM"] : []);
        expect(yield* exists(producer.target())).toBe(false);
        if (code === 0) {
          expect((yield* until(readFile(producer.output))).equals(producer.reference)).toBe(true);
          expect(yield* exists(join(producer.base, PREPARED_MARKER))).toBe(false);
          expect(yield* exists(join(producer.base, BUN_PREPARED_MARKER))).toBe(false);
        } else {
          yield* producer.unpublished();
        }
      });
    }
  });

  it("abandons a real entry with retained scratch, diagnostic, first failure, and no marker", function* () {
    const work = yield* useTempDirectory("markdown-abandon-");
    const tmpdir = join(work, "tmp");
    const binDir = join(work, "bin");
    const heldDir = join(work, "held");
    const checkout = join(work, "checkout");
    const crate = join(checkout, MARKDOWN_BOUNDARY_SOURCE);
    yield* ensureDir(tmpdir);
    yield* ensureDir(binDir);
    yield* ensureDir(heldDir);
    yield* ensureDir(join(crate, "src"));
    for (const name of CRATE) {
      const text = yield* readTextFile(new URL(MARKDOWN_BOUNDARY_SOURCE + name, REPO));
      yield* writeTextFile(join(crate, name), text);
    }
    const output = join(checkout, MARKDOWN_BOUNDARY_OUTPUT);
    yield* ensureDir(dirname(output));
    yield* writeTextFile(output, PRIOR);

    const holderScript = join(work, "holder.pl");
    yield* writeTextFile(holderScript, HOLDER);
    const fakeRustup = join(binDir, "rustup");
    yield* writeTextFile(
      fakeRustup,
      `#!/bin/sh
case "$*" in
  "toolchain list") printf '1.99.1-x86_64-host (active)\\n';;
  "target list"*) printf '${TARGET}\\n';;
  *" rustc --version --verbose") printf 'rustc 1.99.1\\ncommit-hash: ${COMMIT}\\nrelease: 1.99.1\\n';;
  *" cargo fetch "*) exit 0;;
  *" cargo build "*) exec perl '${holderScript}' '${heldDir}' escaped 0;;
  *) exit 64;;
esac
`,
    );
    yield* until(chmod(fakeRustup, 0o755));

    const stateFile = join(work, "state.json");
    yield* writeTextFile(
      stateFile,
      JSON.stringify({
        root: pathToFileURL(`${checkout}/`).href,
        args: [],
        limit: 1_500,
        tmpdir,
        binDir,
      }),
    );

    let escapedPid = 0;
    yield* ensure(function* () {
      yield* writeTextFile(join(heldDir, "release"), "");
      if (escapedPid > 0) {
        yield* waitUntilReaped(escapedPid);
      }
      // Clean up the intentionally retained build scratch once the fixture is reaped.
      yield* rm(tmpdir, { recursive: true, force: true });
    });

    const driver = fileURLToPath(
      new URL("./fixtures/markdown-preparation-driver.ts", import.meta.url),
    );
    const launch = driverCommand(driver, stateFile);
    const child = yield* ProcessApi.operations.exec(launch.command, {
      arguments: launch.arguments,
      cwd: fileURLToPath(REPO),
    });
    const errors: Uint8Array[] = [];
    yield* child.around({
      *stderr([bytes], next) {
        errors.push(bytes);
        return yield* next(bytes);
      },
    });
    escapedPid = yield* holderPid(heldDir);
    const status = yield* within("abandoned Markdown entry to exit", child.join());
    expect(status.code).toBe(1);

    const report = Buffer.concat(errors).toString();
    expect(report).toContain("the preparation did not finish within 1.5 seconds\n");
    expect(report).toMatch(/process group \d+ could not be stopped: it has gone, and a process/);
    const kept = yield* readdir(tmpdir);
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatch(/^xmd-markdown-boundary-/);
    expect(report).toContain(`Stop it, then remove ${join(tmpdir, kept[0]!)}`);
    expect(yield* running(escapedPid)).toBe(true);
    expect(yield* readTextFile(output)).toBe(PRIOR);
    expect(yield* exists(join(checkout, PREPARED_MARKER))).toBe(false);
    expect(yield* exists(join(checkout, BUN_PREPARED_MARKER))).toBe(false);
  });

  it("stops a stubborn build when the preparation time limit expires", function* () {
    const heldDir = yield* useTempDirectory("markdown-timeout-");
    const producer = yield* useProducer({
      limit: 1_500,
      build: (_target, start) => start("perl", ["-e", HOLDER, heldDir, "stubborn-orphan", "-1"]),
    });
    const refused = yield* spawn(() => refusalOf(producer.run()));
    const writerPid = yield* holderPid(heldDir);
    expect(yield* within("timeout refusal", refused)).toBe(
      "the preparation did not finish within 1.5 seconds",
    );
    yield* stoppedWriting(heldDir, writerPid);
    yield* producer.unpublished();
  });

  it("reports a build that never started and removes its target", function* () {
    const producer = yield* useProducer({
      build: (_target, start) => start("/nonexistent/rustup", []),
    });
    expect(yield* refusalOf(producer.run())).toContain("ENOENT");
    yield* producer.unpublished();
  });

  /** A build whose end the test decides, on a host whose signals it answers. */
  function* simulated(host: ProcessHost) {
    const started = withResolvers<void>();
    const joined = withResolvers<void>();
    const close = withResolvers<void>();
    const producer = yield* useProducer({
      host,
      *build() {
        started.resolve();
        function* closed(): Operation<ExitStatus> {
          joined.resolve();
          yield* close.operation;
          return { code: 0 };
        }
        return { ...ended({}, "rustup", {}, 4242), join: closed, expect: closed };
      },
    });
    const task = yield* spawn(() => scoped(() => producer.run()));
    yield* ensure(() => {
      close.resolve();
    });
    yield* started.operation;
    yield* joined.operation;
    return { producer, task, close };
  }

  it("waits for a build on Windows without signalling or listing processes", function* () {
    const signals: unknown[] = [];
    let listed = 0;
    const { producer, task, close } = yield* simulated({
      ...bunProcessHost(),
      platform: "win32",
      arch: "x64",
      kill: (...signal) => signals.push(signal),
      *processes() {
        listed += 1;
        return "";
      },
    });
    let returned = false;
    const halting = yield* spawn(function* () {
      yield* task.halt();
      returned = true;
    });
    yield* race([halting, sleep(100)]);
    expect({ returned, target: yield* exists(producer.target()) }).toEqual({
      returned: false,
      target: true,
    });
    close.resolve();
    yield* within("the halt to return", halting);
    expect(signals).toEqual([]);
    expect(listed).toBe(0);
    yield* producer.unpublished();
  });

  it("distinguishes mixed live-and-zombie groups, EPERM, and exact PGIDs", function* () {
    const group = 4242;
    const mixedUnderZero = yield* groupEnded(
      {
        kill: () => true,
        *processes() {
          return `1 Ss\n${group} Z\n${group} S+\n`;
        },
      },
      group,
    );
    expect(mixedUnderZero).toEqual({ ok: true, value: false });

    const mixedUnderEperm = yield* groupEnded(
      {
        kill() {
          throw system("EPERM");
        },
        *processes() {
          return `1 Ss\n${group} Z\n${group} R+\n`;
        },
      },
      group,
    );
    expect(mixedUnderEperm).toEqual({ ok: true, value: false });

    // Mixed live+zombie during halt must escalate SIGTERM -> SIGKILL until the live member exits,
    // then settle cleanly while the zombie and another group (`42420 R`) remain listed.
    const signals: unknown[] = [];
    let killed = false;
    const { producer, task, close } = yield* simulated({
      ...bunProcessHost(),
      platform: "darwin",
      kill(pid, signal) {
        if (pid !== -group) {
          throw system("ESRCH");
        }
        if (signal !== 0) {
          signals.push(signal);
        }
        if (signal === "SIGKILL") {
          killed = true;
        }
        throw system("EPERM");
      },
      *processes() {
        return killed
          ? `    1 Ss\n${group} Z\n${String(group).padStart(8)} Zs+ \n${group}0 R\n`
          : `    1 Ss\n${group} Z\n${group} S+\n${group}0 R\n`;
      },
      abandon(message) {
        throw new Error(message);
      },
    });
    close.resolve();
    const halting = yield* spawn(() => task.halt());
    yield* race([halting, sleep(300)]);
    expect(killed).toBe(false);
    expect(yield* exists(producer.target())).toBe(true);
    yield* within("mixed live+zombie escalation", halting);
    expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
    yield* producer.unpublished();

    // Unlisted group that vanished between ps and the follow-up kill(0) check settles cleanly.
    let checks = 0;
    const reference = yield* until(readFile(new URL(MARKDOWN_BOUNDARY_OUTPUT, REPO)));
    const producerRace = yield* useProducer({
      host: {
        ...bunProcessHost(),
        platform: "darwin",
        kill(pid) {
          if (pid === -group) {
            checks += 1;
            throw system(checks === 1 ? "EPERM" : "ESRCH");
          }
          throw system("ESRCH");
        },
        *processes() {
          return "1 Ss\n";
        },
      },
      *build(target) {
        yield* writeBuiltWasm(target, wasmOf(reference));
        return ended({}, "rustup", {}, group);
      },
    });
    yield* producerRace.run();
    expect(checks).toBe(2);
    expect((yield* until(readFile(producerRace.output))).equals(producerRace.reference)).toBe(true);
  });

  it("stops signalling once ESRCH reports the group gone", function* () {
    const group = 2 ** 31 - 1;
    yield* all(
      (
        [
          { name: "delayed close after ESRCH", closing: 2_200, abandons: false },
          { name: "escaped open output after ESRCH", closing: undefined, abandons: true },
        ] as const
      ).map(({ name, closing, abandons }) =>
        scoped(function* () {
          const sent: unknown[] = [];
          const left = withResolvers<void>();
          const closed = withResolvers<ExitStatus>();
          let output = "open";
          yield* spawn(function* () {
            yield* left.operation;
            if (closing !== undefined) {
              yield* sleep(closing);
              output = "closed";
              closed.resolve({ code: 0 });
            }
          });
          const abandoned: string[] = [];
          const producer = yield* useProducer({
            host: {
              ...bunProcessHost(),
              platform: "linux",
              kill(pid, signal) {
                if (pid === -group) {
                  sent.push(signal);
                  left.resolve();
                }
                throw system("ESRCH");
              },
              *processes() {
                return `${group} R\n`;
              },
              abandon(message) {
                abandoned.push(message);
                throw new Error(message);
              },
            },
            *build() {
              const silent = createSignal<Uint8Array, void>();
              return {
                pid: group,
                stdin: { send() {} },
                stdout: silent,
                stderr: silent,
                *around() {},
                join: () => closed.operation,
                expect: () => closed.operation,
              };
            },
          });
          const task = yield* spawn(() => producer.run());
          yield* within(name, {
            *[Symbol.iterator]() {
              while (!producer.stages().includes("build")) {
                yield* sleep(5);
              }
            },
          });
          if (abandons) {
            const refused = yield* within(name, refusalOf(task.halt()));
            expect(refused).toContain(
              "it has gone, and a process that left it holds its output open",
            );
            expect(refused).toContain(`then remove ${producer.target()}`);
          } else {
            yield* within(name, task.halt());
          }
          expect([name, { sent, output, abandoned: abandoned.length }]).toEqual([
            name,
            {
              sent: ["SIGTERM"],
              output: abandons ? "open" : "closed",
              abandoned: abandons ? 1 : 0,
            },
          ]);
        }),
      ),
    );
  });

  it("abandons with first failure, group, and scratch path when settlement cannot be proved", function* () {
    const group = 4242;
    const cases: [
      string,
      {
        stage: "build" | "fetch";
        code: number;
        kill: (pid: number, signal: "SIGTERM" | "SIGKILL" | 0) => unknown;
        processes: () => Operation<string>;
      },
      string,
      string,
    ][] = [
      [
        "mixed live member alongside zombie behind EPERM",
        {
          stage: "build",
          code: 101,
          kill: () => {
            throw system("EPERM");
          },
          *processes() {
            return `1 Ss\n${group} Z\n${group} S+\n`;
          },
        },
        "exited 101",
        "one of its processes is still running",
      ],
      [
        "unlisted group still behind EPERM",
        {
          stage: "build",
          code: 0,
          kill: () => {
            throw system("EPERM");
          },
          *processes() {
            return "1 Ss\n";
          },
        },
        "exited 0 and left a process running",
        "one of its processes is still running",
      ],
      [
        "failed ps",
        {
          stage: "build",
          code: 101,
          kill: () => {
            throw system("EPERM");
          },
          *processes() {
            throw new Error("ps: no such thing");
          },
        },
        "exited 101",
        "ps: no such thing",
      ],
      [
        "unreadable ps",
        {
          stage: "build",
          code: 0,
          kill: () => {
            throw system("EPERM");
          },
          *processes() {
            return "PGID STAT\n";
          },
        },
        "exited 0 and left a process running",
        "unreadable line",
      ],
      [
        "fetch failure before build scratch exists",
        {
          stage: "fetch",
          code: 101,
          kill: () => {
            throw system("EPERM");
          },
          *processes() {
            return `1 Ss\n${group} S+\n`;
          },
        },
        "cargo fetch --locked --target wasm32-unknown-unknown exited 101",
        "one of its processes is still running",
      ],
    ];

    yield* all(
      cases.map(([name, spec, firstFailure, reason]) =>
        scoped(function* () {
          const abandoned: string[] = [];
          const signals: unknown[] = [];
          const producer = yield* useProducer({
            host: {
              ...bunProcessHost(),
              platform: "linux",
              kill(pid, signal) {
                if (pid !== -group) {
                  throw system("ESRCH");
                }
                if (signal !== 0) {
                  signals.push(signal);
                }
                return spec.kill(pid, signal);
              },
              processes: spec.processes,
              abandon(message) {
                abandoned.push(message);
                throw new Error(message);
              },
            },
            *onStage(stage) {
              if (stage === spec.stage) {
                return ended({ code: spec.code }, "rustup", {}, group);
              }
              return undefined;
            },
          });
          const refused = yield* within(name, refusalOf(producer.run()));
          expect([name, refused]).toEqual([name, expect.stringContaining(firstFailure)]);
          expect([name, refused]).toEqual([name, expect.stringContaining(reason)]);
          expect(refused).toContain(`process group ${group} could not be stopped`);
          expect(signals).toEqual(["SIGTERM", "SIGKILL"]);
          expect(abandoned).toHaveLength(1);
          if (spec.stage === "build") {
            expect(refused).toContain(`Stop it, then remove ${producer.target()}`);
          } else {
            expect(refused).toContain("Stop it.");
            expect(refused).not.toContain("markdown-boundary");
          }
          expect(yield* exists(join(producer.base, PREPARED_MARKER))).toBe(false);
          expect(yield* exists(join(producer.base, BUN_PREPARED_MARKER))).toBe(false);
        }),
      ),
    );
  });

  it("reports a tool's failure before the failure to clean up scratch after it", function* () {
    const parent = yield* useTempDirectory("markdown-cleanup-fail-");
    let locked = false;
    yield* ensure(function* () {
      if (locked) {
        yield* until(chmod(parent, 0o755));
      }
    });
    const producer = yield* useProducer({
      host: {
        ...bunProcessHost(),
        environment: { ...process.env, TMPDIR: parent },
      },
      *build() {
        yield* until(chmod(parent, 0o555));
        locked = true;
        return ended({ code: 101 }, "rustup", {});
      },
    });
    const refused = yield* refusalOf(producer.run());
    const [first, second] = refused.split("\n");
    expect(first).toContain("cargo build");
    expect(first).toContain("exited 101");
    expect(second).toContain("cleanup failed too:");
    expect(yield* exists(join(producer.base, PREPARED_MARKER))).toBe(false);
    expect(yield* exists(join(producer.base, BUN_PREPARED_MARKER))).toBe(false);
  });
});

describe("Markdown preparation with Bun: publication", () => {
  it("waits for a held write when halted, and publishes nothing", function* () {
    const producer = yield* useProducer();
    const started = withResolvers<void>();
    const release = gate();
    const order: string[] = [];
    yield* FileWrites.with(
      (path, text) => {
        started.resolve();
        return release.promise
          .then(() => writeFile(path, text))
          .then(() => {
            order.push("write:settle");
          });
      },
      function* () {
        const task = yield* spawn(() => scoped(() => producer.run()));
        yield* ensure(() => {
          release.open();
        });
        yield* started.operation;
        const halting = yield* spawn(function* () {
          yield* task.halt();
          order.push("halt:return");
        });
        yield* race([halting, sleep(100)]);
        expect(order).toEqual([]);
        expect(yield* readTextFile(producer.output)).toBe(PRIOR);
        release.open();
        yield* within("the halt to return", halting);
      },
    );
    expect(order).toEqual(["write:settle", "halt:return"]);
    yield* producer.unpublished();
  });

  it("leaves complete new bytes behind a rename that had started when halted", function* () {
    const producer = yield* useProducer();
    const started = withResolvers<void>();
    const release = gate();
    yield* FileRenames.with(
      (from, to) => {
        started.resolve();
        return release.promise.then(() => rename(from, to));
      },
      function* () {
        const task = yield* spawn(() => scoped(() => producer.run()));
        yield* ensure(() => {
          release.open();
        });
        yield* started.operation;
        const halting = yield* spawn(() => task.halt());
        yield* race([halting, sleep(100)]);
        expect(yield* readTextFile(producer.output)).toBe(PRIOR);
        release.open();
        yield* within("the halt to return", halting);
      },
    );
    expect((yield* until(readFile(producer.output))).equals(producer.reference)).toBe(true);
    expect((yield* readdir(dirname(producer.output))).sort()).toEqual([
      "markdown-boundary.ts",
      SIBLING,
    ]);
    expect(yield* exists(producer.target())).toBe(false);
  });

  it("keeps the previous module when it cannot be replaced", function* () {
    for (const [context, operation] of [
      [FileWrites, "write"],
      [FileRenames, "rename"],
    ] as const) {
      yield* scoped(function* () {
        const producer = yield* useProducer();
        const refused = yield* context.with(
          () => Promise.reject(new Error(`${operation} refused`)),
          () => refusalOf(producer.run()),
        );
        expect(refused).toBe(`${operation} refused`);
        yield* producer.unpublished();
      });
    }
  });
});

describe("Markdown preparation with Bun: a supplied module", () => {
  it("refuses a missing or altered module before any tool", function* () {
    const reference = yield* until(readFile(new URL(MARKDOWN_BOUNDARY_OUTPUT, REPO)));
    const cases: [string | Uint8Array | null, string][] = [
      [null, "markdown-boundary.ts is absent"],
      [Buffer.concat([reference, Buffer.from("x")]), "markdown-boundary.ts: expected SHA-256"],
      ['throw new Error("evaluated");\n', "markdown-boundary.ts: expected SHA-256"],
    ];
    for (const [module, message] of cases) {
      for (const flag of ["--verify", "--compare"]) {
        yield* scoped(function* () {
          const producer = yield* useProducer({ module });
          expect(yield* refusalOf(producer.run(flag))).toContain(message);
          expect(producer.calls).toEqual([]);
          yield* producer.unpublished();
        });
      }
    }
  });

  it("holds the declaration and the WASM to the recipe, not the file's hash alone", function* () {
    const reference = yield* until(readFile(new URL(MARKDOWN_BOUNDARY_OUTPUT, REPO)));
    const pinning = (module: Uint8Array): Producer => ({
      module,
      edit: (name, text) =>
        name === "recipe.json" ? text.replace(sha256(reference), sha256(module)) : text,
    });
    const crlf = Buffer.from(reference.toString("utf8").replace("\n", "\r\n"));
    const loose = Buffer.from('export const markdownBoundaryBase64: string = "AB==";\n');
    for (const [change, message] of [
      [pinning(crlf), "is not the generated declaration"],
      [pinning(loose), "is not the generated declaration"],
      [
        {
          module: reference,
          edit: (_name: string, text: string) =>
            text.replace(/"wasmSha256": "\w+"/, `"wasmSha256": "${"0".repeat(64)}"`),
        },
        `WASM: expected SHA-256 ${"0".repeat(64)}`,
      ],
    ] as const) {
      for (const flag of ["--verify", "--compare"]) {
        yield* scoped(function* () {
          const producer = yield* useProducer(change);
          expect(yield* refusalOf(producer.run(flag))).toContain(message);
          expect(producer.calls).toEqual([]);
        });
      }
    }
  });

  it("verifies on Windows without starting any program, signal, or process listing", function* () {
    const reference = yield* until(readFile(new URL(MARKDOWN_BOUNDARY_OUTPUT, REPO)));
    let killed = 0;
    let listed = 0;
    const windowsHost: ProcessHost = {
      ...bunProcessHost(),
      platform: "win32",
      arch: "x64",
      kill() {
        killed += 1;
        throw new Error("Windows --verify must not signal any process");
      },
      *processes() {
        listed += 1;
        throw new Error("Windows --verify must not list processes");
      },
    };
    yield* scoped(function* () {
      const producer = yield* useProducer({ module: reference, host: windowsHost });
      yield* producer.run("--verify");
      expect(producer.calls).toEqual([]);
      expect(killed).toBe(0);
      expect(listed).toBe(0);
      expect(yield* exists(join(producer.base, PREPARED_MARKER))).toBe(false);
      expect(yield* exists(join(producer.base, BUN_PREPARED_MARKER))).toBe(false);
    });
    for (const [module, message] of [
      [null, "markdown-boundary.ts is absent"],
      [Buffer.concat([reference, Buffer.from("x")]), "markdown-boundary.ts: expected SHA-256"],
    ] as const) {
      yield* scoped(function* () {
        const producer = yield* useProducer({ module, host: windowsHost });
        expect(yield* refusalOf(producer.run("--verify"))).toContain(message);
        expect(producer.calls).toEqual([]);
        expect(killed).toBe(0);
        expect(listed).toBe(0);
        yield* producer.unpublished();
      });
    }
  });

  it("verifies without a tool, and compares by building once somewhere else", function* () {
    const reference = yield* until(readFile(new URL(MARKDOWN_BOUNDARY_OUTPUT, REPO)));
    const producer = yield* useProducer({ module: reference });
    const written: string[] = [];
    yield* FileWrites.with(
      (path, text) => {
        written.push(dirname(fileURLToPath(path)));
        return writeFile(path, text);
      },
      function* () {
        yield* producer.run("--verify");
        expect(producer.calls).toEqual([]);
        yield* producer.run("--compare");
      },
    );
    expect(producer.stages()).toEqual(STAGES);
    expect(written).toHaveLength(1);
    expect(written[0]).not.toBe(dirname(producer.output));
    expect(yield* exists(written[0]!)).toBe(false);
    yield* producer.unpublished();
  });

  it("refuses a different rebuild and leaves the supplied module as it was", function* () {
    const reference = yield* until(readFile(new URL(MARKDOWN_BOUNDARY_OUTPUT, REPO)));
    const producer = yield* useProducer({ module: reference, wasm: Buffer.from("different") });
    expect(yield* refusalOf(producer.run("--compare"))).toContain(
      "Markdown boundary WASM: expected SHA-256",
    );
    expect(producer.stages()).toEqual(STAGES);
    yield* producer.unpublished();
  });
});
