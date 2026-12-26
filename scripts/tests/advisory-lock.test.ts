/**
 * What XMD's lock owners need from the operating system, on this runtime.
 *
 * Git checkouts, Workflow executors, `xmd upgrade` and native agent sessions
 * run their production acquisition here against real processes of this runtime.
 *
 * Under Bun the same rows then run against a Deno peer, because one lock file
 * has to exclude across the two. That block needs `deno` on PATH, as the
 * `standalone-bun` job has, and fails without it: a missing peer proves nothing
 * about interoperation. `-t "this runtime"` selects the rows that need Bun alone.
 *
 * A Bun host also compiles the peer, because an executable that carries Bun
 * reaches `bun:ffi` through what it embeds. That executable is a probe of the
 * lock and not `xmd`, which takes it for agent sessions alone;
 * `bun-session-ownership.test.ts` and `bun-sidekick-sessions.test.ts` drive that
 * one.
 *
 * On Windows the same rows run against its own lock. `xmd upgrade` is left out
 * there, because it replaces no Windows executable and so owns none.
 */
import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { cliRuntime, shellQuote } from "@executablemd/test-support/launch";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { exec } from "@effectionx/process";
import type { Process } from "@effectionx/process";
import { ensureDir, readTextFile } from "@effectionx/fs";
import { ensure, resource, scoped, sleep, spawn, suspend, until, withResolvers } from "effection";
import type { Operation } from "effection";
import { fstat, fstatSync } from "node:fs";
import { open } from "node:fs/promises";
import { constants } from "node:os";
import { dirname, join } from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { agentSessionKeyDigest } from "@executablemd/runtime";
import { compiledUpgradeComponents } from "../../packages/cli/src/compiled-upgrade.ts";
import { RELEASE_TARGETS } from "../../packages/cli/src/release-targets.ts";
import {
  createBunAgentSessionHost,
  createBunAgentSessionHostIO,
} from "../../packages/runtime/bun-agent-session-io.ts";
import { createAgentSessionHostFromIO } from "../../packages/runtime/deno-agent-session-coordinator.ts";
import { createBunDescriptorLock } from "../../packages/runtime/bun-descriptor-lock.ts";
import {
  locking,
  useAdvisoryLock as useGitLock,
} from "../../packages/git/src/deno/run-composition/advisory-lock.ts";
import {
  releaseAdvisoryLock,
  takeAdvisoryLock,
  useAdvisoryLock as useWorkflowLock,
  useWaitingAdvisoryLock,
} from "../../packages/workflow/src/deno/advisory-lock.ts";
import {
  advisorySessionHost,
  advisorySessionIO,
  SESSION,
  suspendWindowsProcess,
  useLockFiles,
} from "./advisory-lock-hosts.ts";

type Answer = "held" | "refused";
type Runtime = "deno" | "bun";
/** A runtime running a script, or an executable that carries both. */
type Launcher = Runtime | "standalone";

const HOST: Runtime = cliRuntime() === "bun" ? "bun" : "deno";

const WINDOWS = process.platform === "win32";

const PEER = fileURLToPath(new URL("./fixtures/advisory-lock-peer.ts", import.meta.url));
const NATIVE_SPAWN = fileURLToPath(
  new URL(`./fixtures/advisory-lock-${WINDOWS ? "windows" : "native"}-spawn.ts`, import.meta.url),
);
const SESSION_OWNER = fileURLToPath(
  new URL("./fixtures/advisory-session-owner.ts", import.meta.url),
);

function command(runtime: Launcher, script: string, args: string[]) {
  if (runtime === "standalone") {
    return { command: script, arguments: args };
  }
  if (runtime === "bun") {
    return { command: process.execPath, arguments: [script, ...args] };
  }
  // No configuration beside another runtime's dependency tree: resolving one
  // would let Deno rewrite the `node_modules` this suite is running from.
  const config = script === PEER ? ["--no-config"] : ["--frozen"];
  return {
    command: HOST === "deno" ? process.execPath : "deno",
    arguments: ["run", "--quiet", "--allow-all", ...config, script, ...args],
  };
}

interface Peer {
  readonly report: string;
  suspend(): Operation<void>;
  resume(): void;
  kill(): Operation<void>;
}

function firstLine(child: Process): Operation<string> {
  return scoped(function* () {
    const output = yield* child.stdout;
    const decoder = new TextDecoder();
    let seen = "";
    while (!seen.includes("\n")) {
      const next = yield* output.next();
      if (next.done) {
        throw new Error(`the peer ended without reporting: ${seen}`);
      }
      seen += decoder.decode(next.value, { stream: true });
    }
    return seen.slice(0, seen.indexOf("\n"));
  });
}

/** A process that has reported whether it holds the lock. */
function usePeer(runtime: Launcher, script: string, args: string[]): Operation<Peer> {
  return resource<Peer>(function* (provide) {
    const { command: executable, arguments: argv } = command(runtime, script, args);
    const child = yield* exec(shellQuote(executable), { arguments: argv });
    let ended = false;
    function* kill(): Operation<void> {
      if (!ended) {
        // The one signal a stopped process still obeys.
        try {
          process.kill(child.pid, "SIGKILL");
        } catch {
          // It already exited, which is how a refused peer ends.
        }
        yield* child.join();
        ended = true;
      }
    }
    yield* ensure(kill);
    yield* provide({
      report: yield* firstLine(child),
      *suspend() {
        if (WINDOWS) {
          suspendWindowsProcess(child.pid, true);
          return;
        }
        process.kill(child.pid, "SIGSTOP");
        while (!(yield* processState(child.pid)).startsWith("T")) {
          yield* sleep(10);
        }
      },
      resume: () => {
        if (WINDOWS) {
          suspendWindowsProcess(child.pid, false);
          return;
        }
        process.kill(child.pid, "SIGCONT");
      },
      kill,
    });
  });
}

function* processState(pid: number): Operation<string> {
  const result = yield* exec("ps", { arguments: ["-o", "stat=", "-p", String(pid)] }).join();
  return result.stdout.trim();
}

function* alive(pid: number): Operation<boolean> {
  if (!WINDOWS) {
    return (yield* processState(pid)) !== "";
  }
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
}

function* attempt(
  runtime: Launcher,
  path: string,
  mode = "exclusive",
  script = PEER,
): Operation<string> {
  return yield* scoped(function* () {
    return (yield* usePeer(runtime, script, [path, mode])).report;
  });
}

interface Owner {
  readonly name: string;
  lockFile(dir: string): string;
  /** Acquire as production does, and hold for the caller's scope. */
  claim(dir: string): Operation<Answer>;
}

const SESSION_LEASE = join("leases", `${agentSessionKeyDigest(SESSION)}.lease`);

const EVERY_OWNER: Owner[] = [
  {
    name: "a managed Git checkout",
    lockFile: (dir) => join(dir, "checkout.lock"),
    *claim(dir) {
      return (yield* useGitLock(this.lockFile(dir))) ? "held" : "refused";
    },
  },
  {
    name: "a Workflow executor",
    lockFile: (dir) => join(dir, "run.lock"),
    *claim(dir) {
      return (yield* useWorkflowLock(this.lockFile(dir))) ? "held" : "refused";
    },
  },
  {
    name: "xmd upgrade",
    lockFile: (dir) => `${join(dir, "xmd")}.upgrade-lock`,
    claim: claimInstallation,
  },
  {
    name: "a native agent session",
    lockFile: (dir) => join(dir, SESSION_LEASE),
    claim: claimSession,
  },
];

const OWNERS = EVERY_OWNER.filter((owner) => !WINDOWS || owner.name !== "xmd upgrade");

const TARGET = RELEASE_TARGETS[0]!;

/** `<Upgrade.Releases>`, which owns the installation before it reads a release. */
function* claimInstallation(dir: string): Operation<Answer> {
  const executablePath = join(dir, "xmd");
  yield* exec("cp", { arguments: ["/bin/echo", executablePath] }).expect();
  const components = yield* compiledUpgradeComponents(
    { executablePath, currentVersion: "0.0.1", target: TARGET },
    { requestedTag: null, status: false, allowDowngrade: false, allowPrerelease: false },
    {
      *transport() {
        return {
          status: 200,
          location: undefined,
          contentLength: 2,
          body: new Response("[]").body ?? undefined,
          *cancel() {},
        };
      },
    },
  );
  const releases = components.find(({ name }) => name === "Upgrade.Releases");
  if (!releases) {
    throw new Error("xmd upgrade lists no releases");
  }
  const phase = releases.factory(function* () {
    return "unused";
  });
  const answer = yield* phase({ requestedTag: null }, { hasContent: () => false });
  const code = Reflect.get(Object(Reflect.get(Object(answer), "error")), "code");
  if (code !== undefined && code !== "busy") {
    throw new Error(`the upgrade failed before ownership: ${String(code)}`);
  }
  return code === "busy" ? "refused" : "held";
}

function claimSession(dir: string): Operation<Answer> {
  return resource<Answer>(function* (provide) {
    const answered = withResolvers<Answer>();
    yield* spawn(function* () {
      const outcome = yield* advisorySessionHost(dir).coordinator.coordinate(
        SESSION,
        { kind: "prompt", operationId: "claimant" },
        function* (ownership) {
          ownership.quiesced();
          answered.resolve("held");
          yield* suspend();
        },
      );
      if (!outcome.ok && outcome.error.name === "AgentSessionBusy") {
        answered.resolve("refused");
      } else if (!outcome.ok) {
        answered.reject(outcome.error);
      }
    });
    yield* provide(yield* answered.operation);
  });
}

function describeExclusion(peer: Runtime): void {
  for (const owner of OWNERS) {
    it(`${owner.name} and a ${peer} process exclude each other until the holder is gone`, function* () {
      const dir = yield* useTempDirectory("xmd-lock-");
      const path = owner.lockFile(dir);
      yield* ensureDir(dirname(path));
      const holder = yield* usePeer(peer, PEER, [path, "exclusive"]);
      expect(holder.report).toBe("held");
      expect(yield* scoped(() => owner.claim(dir))).toBe("refused");

      // A stopped process runs nothing and still owns what it held.
      yield* holder.suspend();
      expect(yield* scoped(() => owner.claim(dir))).toBe("refused");
      yield* holder.kill();

      yield* scoped(function* () {
        expect(yield* owner.claim(dir)).toBe("held");
        expect(yield* scoped(() => owner.claim(dir))).toBe("refused");
        expect(yield* attempt(peer, path)).toBe("refused");
      });
      expect(yield* attempt(peer, path)).toBe("held");
    });
  }

  it(`shared holders admit a sharing ${peer} process and exclude an exclusive one`, function* () {
    const path = join(yield* useTempDirectory("xmd-lock-"), "run.recovery.lock");
    const connection = yield* takeAdvisoryLock(path, { exclusive: false });
    let released = false;
    yield* ensure(() => {
      if (!released) {
        releaseAdvisoryLock(connection);
      }
    });
    const sharing = yield* usePeer(peer, PEER, [path, "shared"]);
    expect(sharing.report).toBe("held");
    expect(yield* attempt(peer, path)).toBe("refused");

    const inspecting = withResolvers<void>();
    let acquired = false;
    yield* spawn(function* () {
      yield* useWaitingAdvisoryLock(path);
      acquired = true;
      inspecting.resolve();
      yield* suspend();
    });
    releaseAdvisoryLock(connection);
    released = true;
    // Several of the waiter's own attempts, all behind the remaining sharer.
    yield* sleep(100);
    expect(acquired).toBe(false);
    yield* sharing.kill();
    yield* inspecting.operation;
    expect(yield* attempt(peer, path, "shared")).toBe("refused");
  });

  it(`a cancelled waiter behind a stopped ${peer} process leaves nothing locked`, function* () {
    const path = join(yield* useTempDirectory("xmd-lock-"), "run.recovery.lock");
    const holder = yield* usePeer(peer, PEER, [path, "exclusive"]);
    yield* holder.suspend();
    let acquired = false;
    const waiter = yield* spawn(function* () {
      yield* useWaitingAdvisoryLock(path);
      acquired = true;
      yield* suspend();
    });
    yield* sleep(100);
    yield* waiter.halt();
    expect(acquired).toBe(false);

    holder.resume();
    expect(yield* attempt(peer, path)).toBe("refused");
    yield* holder.kill();
    expect(yield* attempt(peer, path)).toBe("held");
  });

  it(`a ${peer} holder's surviving child does not keep its lock`, function* () {
    const path = join(yield* useTempDirectory("xmd-lock-"), "checkout.lock");
    const holder = yield* usePeer(peer, PEER, [path, "exclusive", "descendant"]);
    const descendant = Number(holder.report.replace("held ", ""));
    expect(descendant).toBeGreaterThan(0);
    yield* ensure(() => {
      process.kill(descendant, "SIGKILL");
    });
    yield* holder.kill();
    expect(yield* alive(descendant)).toBe(true);
    expect(yield* attempt(peer, path)).toBe("held");
  });
}

describe("advisory locks between processes of this runtime", () => {
  beforeEach(useLockFiles);
  describeExclusion(HOST);

  it("a killed session owner releases its lock and keeps its ownership record", function* () {
    const root = yield* useTempDirectory("xmd-lock-");
    const holder = yield* usePeer(HOST, SESSION_OWNER, [root]);
    expect(holder.report).toBe("held");
    expect(yield* scoped(() => claimSession(root))).toBe("refused");
    yield* holder.kill();

    const { coordinator, ownershipAdministration } = advisorySessionHost(root);
    const keyDigest = agentSessionKeyDigest(SESSION);
    const record = join(root, "ownership", `${keyDigest}.json`);
    const abandoned = yield* readTextFile(record);
    expect(JSON.parse(abandoned)).toMatchObject({ state: "active", operationId: "killed-owner" });

    const refused = yield* coordinator.coordinate(
      SESSION,
      { kind: "prompt", operationId: "successor" },
      function* () {
        throw new Error("an abandoned session was entered");
      },
    );
    expect(refused.ok ? "" : refused.error.name).toBe("AgentSessionRecoveryRequired");
    expect(yield* readTextFile(record)).toBe(abandoned);

    const inspected = yield* ownershipAdministration.inspectOwnership(keyDigest);
    if (!inspected.ok) {
      throw inspected.error;
    }
    const recovered = yield* ownershipAdministration.forceRecoverOwnership({
      keyDigest,
      expectedRevision: inspected.value.recordRevision,
      force: true,
    });
    expect(recovered.ok).toBe(true);
    expect(yield* scoped(() => claimSession(root))).toBe("held");
  });

  it("an owner whose unlock failed has given up the lock by the time it says so", function* () {
    const root = yield* useTempDirectory("xmd-lock-");
    const io = advisorySessionIO();
    const { coordinator } = createAgentSessionHostFromIO(root, {
      ...io,
      open: (path, options) =>
        io.open(path, options).then((file) => ({
          ...file,
          unlock: () => Promise.reject(new Error("the unlock failed")),
        })),
    });
    let raised = "";
    let free = false;
    try {
      yield* coordinator.coordinate(
        SESSION,
        { kind: "prompt", operationId: "unlock-fails" },
        function* (ownership) {
          ownership.quiesced();
        },
      );
    } catch (error) {
      raised = String(error);
      // Nothing may run between the owner settling and the next one asking.
      const next = locking().openSync(join(root, SESSION_LEASE), {
        read: true,
        write: true,
        create: true,
      });
      free = next.tryLockSync(true);
      next.close();
    }
    expect(raised).toContain("the unlock failed");
    expect(free).toBe(true);
  });

  it("a flush the filesystem cannot perform raises instead of settling for less", function* () {
    // A device has nothing to flush. Deno's own sync refuses it, on macOS where
    // a plain `fsync` would have answered that it worked. Windows refuses any
    // file, a directory included, that was not opened to be written.
    const path = WINDOWS ? yield* useTempDirectory("xmd-lock-") : "/dev/null";
    const file = yield* until(advisorySessionIO().open(path, { read: true }));
    const outcome = yield* until(
      file.sync().then(
        () => "flushed",
        () => "raised",
      ),
    );
    file.close();
    expect(outcome).toBe("raised");
  });

  it("a record and the directory naming it are flushed through what is opened to be flushed", function* () {
    const root = yield* useTempDirectory("xmd-lock-");
    const io = advisorySessionIO();
    const record = join(root, "record.json");
    (yield* until(io.open(record, { write: true, createNew: true, mode: 0o600 }))).close();
    for (const path of [record, root]) {
      const file = yield* until(io.open(path, { read: true, flushed: true }));
      yield* until(file.sync().finally(() => file.close()));
    }
  });

  it("a lock the operating system cannot take raises instead of reading as contention", function* () {
    const path = join(yield* useTempDirectory("xmd-lock-"), "checkout.lock");
    const file = locking().openSync(path, { read: true, write: true, create: true });
    file.close();
    expect(() => file.tryLockSync(true)).toThrow();
  });
});

/** One scripted native answer: what `flock` returns, and the errno it reports, if any. */
type NativeAnswer = [result: unknown, errno?: number];

const { EBADF, EINTR, EWOULDBLOCK } = constants.errno;
const fstatDescriptor = promisify(fstat);

/**
 * `bun:ffi` answering from a script, over a real errno cell.
 *
 * The failures these rows need are ones the kernel gives no way to ask for.
 */
function useScriptedFlock(
  answers: NativeAnswer[],
  stale = 0,
  fcntl: (descriptor: number, command: number) => number = () => 0,
): Operation<void> {
  return resource<void>(function* (provide) {
    const original = process.getBuiltinModule;
    yield* ensure(() => {
      process.getBuiltinModule = original;
    });
    const errno = new Int32Array([stale]);
    const symbols = {
      ioctl: () => 0,
      fcntl,
      flock() {
        const [result, reported] = answers.shift() ?? ["no answer was scripted"];
        if (reported !== undefined) {
          errno[0] = reported;
        }
        return result;
      },
      __error: () => 1,
      __errno_location: () => 1,
    };
    const ffi = { dlopen: () => ({ symbols }), toArrayBuffer: () => errno.buffer };
    Reflect.set(process, "getBuiltinModule", () => ffi);
    yield* provide(undefined);
  });
}

const STATUS_FILE_LOCK_CONFLICT = 0xc000_0054 | 0;
const STATUS_LOCK_NOT_GRANTED = 0xc000_0055 | 0;

/** A Windows x64 Bun whose kernel answers from a script, and what it was asked. */
function useScriptedWindows(
  answers: unknown[],
  handle: (descriptor: number) => unknown = (descriptor) => BigInt(0x100 + descriptor),
): Operation<Record<string, unknown>[]> {
  return resource<Record<string, unknown>[]>(function* (provide) {
    const calls: Record<string, unknown>[] = [];
    const symbols = {
      uv_get_osfhandle: handle,
      NtLockFile(...args: any[]) {
        const [held, event, apc, context, , offset, length, , immediately, exclusive] = args;
        expect([event, apc, context]).toEqual([null, null, null]);
        calls.push({
          call: "NtLockFile",
          handle: held,
          offset: offset[0],
          length: length[0],
          waits: immediately !== 1,
          exclusive: exclusive === 1,
        });
        return answers.shift();
      },
      NtUnlockFile(held: bigint, _completion: unknown, offset: any, length: any) {
        calls.push({ call: "NtUnlockFile", handle: held, offset: offset[0], length: length[0] });
        return answers.shift();
      },
    };
    const held = ["platform", "arch", "getBuiltinModule"].map(
      (name) => [name, Object.getOwnPropertyDescriptor(process, name)] as const,
    );
    yield* ensure(() => {
      for (const [name, descriptor] of held) {
        Reflect.deleteProperty(process, name);
        if (descriptor) {
          Object.defineProperty(process, name, descriptor);
        }
      }
    });
    for (const [name, value] of [
      ["platform", "win32"],
      ["arch", "x64"],
      ["getBuiltinModule", () => ({ dlopen: () => ({ symbols }) })],
    ] as const) {
      Object.defineProperty(process, name, { configurable: true, value });
    }
    yield* provide(calls);
  });
}

function scriptedLock() {
  const lock = createBunDescriptorLock();
  if (!lock) {
    throw new Error("this host has no descriptor lock");
  }
  return lock;
}

if (HOST === "bun") {
  describe("the Bun descriptor lock in this runtime", () => {
    it("a child the operating system spawned does not keep an inheritable file's lock", function* () {
      const path = join(yield* useTempDirectory("xmd-lock-"), "checkout.lock");
      const holder = yield* usePeer("bun", NATIVE_SPAWN, [path]);
      const descendant = Number(holder.report.replace("held ", ""));
      expect(descendant).toBeGreaterThan(0);
      yield* ensure(() => {
        process.kill(descendant, "SIGKILL");
      });
      expect(yield* attempt("bun", path)).toBe("refused");
      yield* holder.kill();
      expect(yield* alive(descendant)).toBe(true);
      expect(yield* attempt("bun", path)).toBe("held");
    });

    it("a standalone lock probe excludes other processes until it is gone", function* () {
      const dir = yield* useTempDirectory("xmd-lock-");
      const probe = join(dir, WINDOWS ? "lock-probe.exe" : "lock-probe");
      yield* exec(shellQuote(process.execPath), {
        arguments: ["build", "--compile", PEER, "--outfile", probe],
      }).expect();
      const path = join(dir, "checkout.lock");
      const holder = yield* usePeer("standalone", probe, [path, "exclusive"]);
      expect(holder.report).toBe("held");
      expect(yield* attempt("standalone", path, "exclusive", probe)).toBe("refused");
      expect(yield* attempt("bun", path)).toBe("refused");
      yield* holder.suspend();
      expect(yield* attempt("standalone", path, "exclusive", probe)).toBe("refused");
      yield* holder.kill();
      expect(yield* attempt("standalone", path, "exclusive", probe)).toBe("held");
    });
  });

  if (!WINDOWS) {
    describe("the Bun descriptor lock over a scripted C library", () => {
      it("an interrupted lock is asked for again", function* () {
        yield* useScriptedFlock([
          [-1, EINTR],
          [0],
          [-1, EINTR],
          [-1, EWOULDBLOCK],
          [-1, EINTR],
          [0],
        ]);
        const lock = scriptedLock();
        expect(lock.tryLock(3, true)).toBe(true);
        expect(lock.tryLock(3, true)).toBe(false);
        lock.unlock(3);
      });

      it("a flush that failed leaves no descriptor open", function* () {
        const dir = yield* useTempDirectory("xmd-lock-");
        const target = join(dir, "record.json");
        const identity = yield* scoped(function* () {
          const created = yield* until(open(target, "wx"));
          yield* ensure(() => until(created.close()));
          return yield* until(created.stat());
        });

        const lower = yield* until(open("/dev/null"));
        let lowerClosed = false;
        yield* ensure(function* () {
          if (!lowerClosed) {
            yield* until(lower.close());
          }
        });

        let opened: number | undefined;
        let matchedTarget = false;
        let raised = "";
        yield* scoped(function* () {
          const platform = Object.getOwnPropertyDescriptor(process, "platform");
          yield* ensure(() => {
            Reflect.deleteProperty(process, "platform");
            if (platform) {
              Object.defineProperty(process, "platform", platform);
            }
          });
          Object.defineProperty(process, "platform", { configurable: true, value: "darwin" });
          yield* useScriptedFlock([], 0, (descriptor) => {
            opened = descriptor;
            // Synchronous FFI callback: verify the opened descriptor's file
            // identity before `flush` closes it on rejection.
            // oxlint-disable-next-line local/no-sync-filesystem
            const current = fstatSync(descriptor);
            matchedTarget = current.dev === identity.dev && current.ino === identity.ino;
            return -1;
          });
          const host = createBunAgentSessionHost(dir)!;
          try {
            yield* until(host.flush(target));
          } catch (error) {
            raised = String(error);
          }
        });

        expect(raised).toContain("advisory lock call");
        expect(matchedTarget).toBe(true);

        // Unrelated descriptor churn in both directions must not affect the check.
        const occupant = yield* until(open("/dev/null"));
        yield* ensure(() => until(occupant.close()));
        lowerClosed = true;
        yield* until(lower.close());

        let stillOpen = false;
        try {
          const current = yield* until(fstatDescriptor(opened!));
          stillOpen = current.dev === identity.dev && current.ino === identity.ino;
        } catch (error) {
          if (Reflect.get(Object(error), "code") !== "EBADF") {
            throw error;
          }
        }
        expect(stillOpen).toBe(false);
      });

      it("a session record is flushed once, out of a macOS drive's own cache", function* () {
        const flushed: number[] = [];
        yield* useScriptedFlock([], 0, (_descriptor, command) => {
          flushed.push(command);
          return 0;
        });
        const io = createBunAgentSessionHostIO();
        const path = join(yield* useTempDirectory("xmd-lock-"), "record.json");
        const file = yield* until(io!.open(path, { write: true, createNew: true, mode: 0o600 }));
        yield* until(file.sync());
        file.close();
        const F_FULLFSYNC = 51;
        expect(flushed).toEqual(process.platform === "darwin" ? [F_FULLFSYNC] : []);
      });

      it("a system whose C library is another one has no lock rather than a failure", function* () {
        const original = process.getBuiltinModule;
        yield* ensure(() => {
          process.getBuiltinModule = original;
        });
        const dlopen = () => {
          throw new Error("libc.so.6: cannot open shared object file");
        };
        Reflect.set(process, "getBuiltinModule", () => ({ dlopen }));
        expect(createBunDescriptorLock()).toBe(undefined);
      });

      const unexplained: [string, NativeAnswer, number][] = [
        ["reports no reason", [-1, 0], 0],
        ["leaves an earlier contention's reason in place", [-1], EWOULDBLOCK],
        ["reports another reason", [-1, EBADF], 0],
        ["answers something else", [undefined, EWOULDBLOCK], 0],
      ];
      for (const [name, answer, stale] of unexplained) {
        it(`a failed call that ${name} is neither a lock nor contention`, function* () {
          yield* useScriptedFlock([answer, answer], stale);
          const lock = scriptedLock();
          expect(() => lock.tryLock(3, true)).toThrow("advisory lock call");
          expect(() => lock.unlock(3)).toThrow("advisory lock call");
        });
      }
    });
  }

  describe("the Bun descriptor lock over a scripted Windows kernel", () => {
    const WHOLE_FILE = 0xffff_ffff_ffff_ffffn;

    it("takes and releases the whole-file range Deno does, on the descriptor's own handle", function* () {
      const calls = yield* useScriptedWindows([0, 0, 0]);
      const lock = scriptedLock();
      expect(lock.tryLock(5, true)).toBe(true);
      expect(lock.tryLock(5, false)).toBe(true);
      lock.unlock(5);
      const range = { handle: 0x105n, offset: 0n, length: WHOLE_FILE };
      expect(calls).toEqual([
        { call: "NtLockFile", ...range, waits: false, exclusive: true },
        { call: "NtLockFile", ...range, waits: false, exclusive: false },
        { call: "NtUnlockFile", ...range },
      ]);
    });

    it("reads only the two lock conflicts Deno does as contention", function* () {
      yield* useScriptedWindows([STATUS_LOCK_NOT_GRANTED, STATUS_FILE_LOCK_CONFLICT]);
      const lock = scriptedLock();
      expect(lock.tryLock(5, true)).toBe(false);
      expect(lock.tryLock(5, true)).toBe(false);
    });

    const unexplained: [string, unknown][] = [
      ["is still pending", 0x103],
      ["names a closed handle", 0xc000_0008 | 0],
      ["is denied", 0xc000_0022 | 0],
      ["answers nothing", undefined],
    ];
    for (const [name, answer] of unexplained) {
      it(`a call that ${name} is neither a lock nor contention`, function* () {
        yield* useScriptedWindows([answer, answer]);
        const lock = scriptedLock();
        expect(() => lock.tryLock(5, true)).toThrow("advisory lock call");
        expect(() => lock.unlock(5)).toThrow("advisory lock call");
      });
    }

    it("asks the kernel for nothing when a descriptor has no handle", function* () {
      for (const missing of [-1n, -2n, undefined]) {
        yield* scoped(function* () {
          const calls = yield* useScriptedWindows([0, 0], () => missing);
          const lock = scriptedLock();
          expect(() => lock.tryLock(5, true)).toThrow("no Windows handle");
          expect(() => lock.unlock(5)).toThrow("no Windows handle");
          expect(calls).toEqual([]);
        });
      }
    });
  });

  describe("advisory locks shared with a required Deno process", () => {
    beforeEach(useLockFiles);
    describeExclusion("deno");
  });
}
