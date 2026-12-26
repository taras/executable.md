/**
 * Bounded process-group ownership for Bun producer commands.
 *
 * Both the terminal-runtime and Markdown Bun producers invoke compilers and
 * package tools that spawn descendant processes. On POSIX, each command runs in
 * its own process group; on failure, timeout or halt, the group is signalled
 * with SIGTERM and escalated to SIGKILL after two seconds, with five more
 * seconds to prove via `LC_ALL=C ps -A -o pgid= -o stat=` that nothing in the
 * group can still run. Only exited zombie members (`Z*`) after direct close are
 * harmless. If settlement cannot be proved, the process abandons immediately so
 * scratch directories are never removed beneath live writers.
 *
 * On Windows, no POSIX process group exists: the individual child is joined to
 * completion without signalling or `ps`.
 */

import { ProcessApi } from "@effectionx/process";
import type { ExitStatus, Process } from "@effectionx/process";
import { Err, Ok, ensure, scoped, sleep, spawn, suspend, until, withResolvers } from "effection";
import type { Operation, Result } from "effection";
import { Buffer } from "node:buffer";
import { execFile } from "node:child_process";
import process from "node:process";
import { promisify } from "node:util";

/** How long a program's process group gets after each signal. */
export const STOPPING = [
  ["SIGTERM", 2_000],
  ["SIGKILL", 5_000],
] as const;

export interface BunProcessHost {
  /** The Bun running this, by absolute path. */
  readonly executable: string;
  readonly platform: string;
  readonly arch: string;
  readonly environment: Readonly<Record<string, string | undefined>>;
  kill(pid: number, signal: "SIGTERM" | "SIGKILL" | 0): unknown;
  /** The process group and state of every process, one to a line. */
  processes(): Operation<string>;
  /** End this process at once, leaving everything where it is. */
  abandon(message: string): never;
}

export interface ProducerProgram {
  readonly executable: string;
  readonly args: readonly string[];
  readonly cwd: string;
  readonly environment: Record<string, string>;
  readonly label?: string;
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function codeOf(error: unknown): unknown {
  return error instanceof Error && "code" in error ? error.code : undefined;
}

/**
 * Do `work` in a scope of its own, within `limit` when there is one, and keep its
 * failure when cleaning up after it fails too. `work` is given what has failed so
 * far, for cleanup that cannot return to have it reported.
 */
export function* reported<T>(
  work: (failures: readonly unknown[]) => Operation<T>,
  limit?: number,
): Operation<T> {
  const failures: unknown[] = [];
  function* noting<R>(operation: () => Operation<R>): Operation<R> {
    try {
      return yield* operation();
    } catch (error) {
      failures.push(error);
      throw error;
    }
  }
  try {
    return yield* scoped(function* () {
      if (limit !== undefined) {
        yield* spawn(() =>
          noting(function* () {
            yield* sleep(limit);
            throw new Error(`the preparation did not finish within ${limit / 1000} seconds`);
          }),
        );
      }
      return yield* noting(() => work(failures));
    });
  } catch (error) {
    if (failures.length === 0 || failures.includes(error)) {
      throw error;
    }
    throw new Error(`${why(failures[0])}\ncleanup failed too: ${why(error)}`, {
      cause: failures[0],
    });
  }
}

/** Past a halt, wait for `work` to settle: until then it can still touch a file. */
export function joined<T>(work: () => Promise<T>): Operation<T> {
  return scoped(function* () {
    let pending: Promise<unknown> = Promise.resolve();
    yield* ensure(() =>
      until(
        pending.then(
          () => {},
          () => {},
        ),
      ),
    );
    const started = work();
    pending = started;
    return yield* until(started);
  });
}

/**
 * Whether nothing in a process group can still run, asked once its leader has
 * closed. A group exists for as long as an exited member is unreaped, which may be
 * forever when whatever adopted it never waits, so an existing group is judged by
 * its members' states. An error is an answer that could not be had.
 */
export function* groupEnded(
  host: Pick<BunProcessHost, "kill" | "processes">,
  group: number,
): Operation<Result<boolean>> {
  function remains(): boolean {
    try {
      host.kill(-group, 0);
      return true;
    } catch (error) {
      const code = codeOf(error);
      // macOS answers EPERM for a group whose members have all exited.
      if (code !== "ESRCH" && code !== "EPERM") {
        throw error;
      }
      return code === "EPERM";
    }
  }
  try {
    if (!remains()) {
      return Ok(true);
    }
    const lines = (yield* host.processes()).split("\n").filter((line) => line.trim() !== "");
    const states: string[] = [];
    for (const line of lines) {
      const [, id, state] = /^\s*(\d+)\s+(\S+)\s*$/.exec(line) ?? [];
      if (id === undefined || state === undefined) {
        throw new Error(`ps printed an unreadable line: ${JSON.stringify(line)}`);
      }
      if (Number(id) === group) {
        states.push(state);
      }
    }
    // One that is not listed may have gone since it was asked about.
    return Ok(states.length === 0 ? !remains() : states.every((state) => state.startsWith("Z")));
  } catch (error) {
    return Err(new Error(`process group ${group} cannot be read: ${why(error)}`, { cause: error }));
  }
}

/**
 * Stop everything a program started and wait until none of it can still write.
 *
 * `child` must stay acquired throughout. If that cannot be shown in the time
 * allowed, this process ends here: returning would let the scratch those programs
 * may still be using be removed, and the process adapter would wait for output
 * that may never end.
 */
export function* stopGroup(
  host: BunProcessHost,
  child: Process,
  directory: string | undefined,
  failure: () => string,
): Operation<void> {
  yield* scoped(function* () {
    let closed = false;
    yield* spawn(function* () {
      try {
        yield* child.join();
      } catch {
        // `join` rejects for whoever is waiting on the program. Here it has closed.
      }
      closed = true;
    });
    let unproved = "";
    // Once the group is gone the machine may give its number to somebody else, so
    // nothing more is sent to it or asked of it. Only the output is waited for.
    let gone = false;
    for (const [signal, patience] of STOPPING) {
      if (!gone) {
        try {
          host.kill(-child.pid, signal);
        } catch (error) {
          gone = codeOf(error) === "ESRCH";
          unproved = `${signal} was refused: ${why(error)}`;
        }
      }
      const deadline = performance.now() + patience;
      while (performance.now() < deadline) {
        if (closed) {
          const ended = gone ? Ok(true) : yield* groupEnded(host, child.pid);
          if (ended.ok && ended.value) {
            return;
          }
          unproved = ended.ok ? "one of its processes is still running" : ended.error.message;
        } else {
          unproved = gone
            ? "it has gone, and a process that left it holds its output open"
            : "its output is still open";
        }
        yield* sleep(25);
      }
    }
    const cleanup = directory === undefined ? "Stop it." : `Stop it, then remove ${directory}`;
    host.abandon(
      `${failure()}\nprocess group ${child.pid} could not be stopped: ${unproved}. ${cleanup}`,
    );
  });
}

/**
 * Run one program and hand back what it printed, once nothing it started is left.
 *
 * The process adapter starts a POSIX program in a group of its own, but its own
 * teardown signals that group and waits only for the output to end, and Cargo and
 * clang start programs of their own. An `ExecError` prints its environment, proxy
 * credentials included, so a failure is described here instead.
 */
export function runProgram(
  host: BunProcessHost,
  directory: string | undefined,
  { executable, args, cwd, environment, label: prefix = "producer" }: ProducerProgram,
): Operation<string> {
  return scoped(function* () {
    const commandLabel = [executable, ...args].join(" ");
    console.log(`${prefix}: ${commandLabel}`);
    const launch = withResolvers<void>();
    const acquired = withResolvers<Result<Process>>();
    const printed = withResolvers<string>();
    let owned = false;
    let failure = `${commandLabel} was cancelled`;

    // Older than the teardown below, so the adapter in it outlives that teardown.
    yield* spawn(function* () {
      yield* launch.operation;
      try {
        // `exec()` would split a path that holds a space.
        const child = yield* ProcessApi.operations.exec(executable, {
          arguments: [...args],
          cwd,
          env: environment,
        });
        const output = yield* child.stdout;
        acquired.resolve(Ok(child));
        const chunks: Uint8Array[] = [];
        let next = yield* output.next();
        while (!next.done) {
          chunks.push(next.value);
          next = yield* output.next();
        }
        printed.resolve(Buffer.concat(chunks).toString());
        yield* suspend();
      } catch (error) {
        acquired.resolve(Err(error instanceof Error ? error : new Error(String(error))));
      }
    });
    yield* ensure(function* () {
      if (!owned) {
        return;
      }
      const child = yield* acquired.operation;
      if (!child.ok) {
        return;
      }
      if (host.platform === "win32") {
        try {
          yield* child.value.join();
        } catch {
          // Join failure is handled by the caller; teardown only waits for direct close.
        }
        return;
      }
      if (Number.isSafeInteger(child.value.pid)) {
        yield* stopGroup(host, child.value, directory, () => failure);
      }
    });
    owned = true;
    launch.resolve();

    const child = yield* acquired.operation;
    let status: ExitStatus;
    try {
      if (!child.ok) {
        throw child.error;
      }
      status = yield* child.value.join();
    } catch (error) {
      failure = `${executable} did not start: ${why(error)}`;
      throw new Error(failure, { cause: error });
    }
    if (host.platform === "win32") {
      owned = false;
      if (status.code !== 0) {
        const outcome = status.signal ? `was stopped by ${status.signal}` : `exited ${status.code}`;
        failure = `${commandLabel} ${outcome}`;
        throw new Error(failure);
      }
      return yield* printed.operation;
    }
    const ended = yield* groupEnded(host, child.value.pid);
    owned = !ended.ok || !ended.value;
    if (status.code !== 0) {
      const outcome = status.signal ? `was stopped by ${status.signal}` : `exited ${status.code}`;
      failure = `${commandLabel} ${outcome}`;
      throw new Error(failure);
    }
    if (!ended.ok || !ended.value) {
      failure = `${commandLabel} exited 0 and left a process running`;
      throw new Error(ended.ok ? failure : `${failure}: ${ended.error.message}`);
    }
    return yield* printed.operation;
  });
}

/** The running Bun, and the machine's own process table. */
export function bunProcessHost(): BunProcessHost {
  return {
    executable: process.execPath,
    platform: process.platform,
    arch: process.arch,
    environment: process.env,
    kill: (pid, signal) => process.kill(pid, signal),
    *processes() {
      const listed = yield* joined(() =>
        promisify(execFile)("ps", ["-A", "-o", "pgid=", "-o", "stat="], {
          env: { PATH: process.env.PATH, LC_ALL: "C" },
          timeout: 2_000,
          killSignal: "SIGKILL",
          maxBuffer: 16 * 1024 * 1024,
        }),
      );
      return listed.stdout;
    },
    abandon(message) {
      console.error(message);
      process.exit(1);
    },
  };
}
