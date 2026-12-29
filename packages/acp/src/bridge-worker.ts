/**
 * What both of XMD's own ACP workers are built from.
 *
 * A worker reads messages it did not write — a client's requests on one side, an
 * installed CLI's frames on the other — so everything here parses rather than
 * asserts, and answers "nothing" where a field is absent or the wrong shape. The
 * JSON-RPC conversation a client holds with a worker is here too, because both
 * workers hold the same one. The host child is the other shared concern: how it
 * is launched on each platform, and how it is made to leave.
 *
 * It carries no provider knowledge. A backend's dialect, its configuration and
 * what one of its turns means belong to that backend's worker.
 */

import { ensure, race, resource, sleep, useScope, withResolvers } from "effection";
import type { Operation } from "effection";
import { Buffer } from "node:buffer";
import { spawn as spawnChild } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import process from "node:process";
import type { Readable, Writable } from "node:stream";

/** One JSON object, as a message carries it. */
export type Json = Record<string, unknown>;

export function recordOf(value: unknown): Json | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? { ...value }
    : undefined;
}

export function objectAt(value: unknown, key: string): Json | undefined {
  return recordOf(Reflect.get(Object(value), key));
}

export function stringAt(value: unknown, key: string): string | undefined {
  const member: unknown = Reflect.get(Object(value), key);
  return typeof member === "string" ? member : undefined;
}

export function numberAt(value: unknown, key: string): number | undefined {
  const member: unknown = Reflect.get(Object(value), key);
  return typeof member === "number" && Number.isFinite(member) ? member : undefined;
}

export function booleanAt(value: unknown, key: string): boolean | undefined {
  const member: unknown = Reflect.get(Object(value), key);
  return typeof member === "boolean" ? member : undefined;
}

export function arrayAt(value: unknown, key: string): unknown[] {
  const member: unknown = Reflect.get(Object(value), key);
  return Array.isArray(member) ? member : [];
}

/** A JSON-RPC refusal a worker answers a request with. */
export class Refusal extends Error {
  override name = "Refusal";
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

export function refusalBody(error: unknown): Json {
  if (error instanceof Refusal) {
    return {
      code: error.code,
      message: error.message,
      ...(error.data === undefined ? {} : { data: error.data }),
    };
  }
  return { code: -32603, message: error instanceof Error ? error.message : String(error) };
}

/** One newline-delimited JSON-RPC 2.0 peer over a pair of byte streams. */
export interface Peer {
  request(method: string, params: unknown): Operation<Json>;
  notify(method: string, params: unknown): void;
}

export interface PeerHandlers {
  request(method: string, params: Json): Operation<Json>;
  notification(method: string, params: Json): void;
}

/**
 * Speak JSON-RPC over `input` and `output` for this scope's lifetime.
 *
 * The data listener is removed in a synchronous `finally`, established before
 * the first byte can arrive. A peer whose input ends refuses everything still
 * waiting for an answer rather than leaving those requests suspended: a child
 * that has gone answers nothing, and a turn waiting on it would otherwise hold
 * the conversation open forever.
 */
export function usePeer(
  input: Readable,
  output: Writable,
  handlers: PeerHandlers,
): Operation<Peer> {
  return resource(function* (provide) {
    const scope = yield* useScope();
    const pending = new Map<number, ReturnType<typeof withResolvers<Json>>>();
    let next = 0;
    let buffer = "";
    let failure: Error | undefined;

    function write(message: Json): void {
      if (output.writable) {
        output.write(`${JSON.stringify({ jsonrpc: "2.0", ...message })}\n`);
      }
    }

    function answer(id: unknown, method: string, params: Json): void {
      // The handler runs in this peer's own scope, so a halt takes it with the
      // connection and a failure becomes the refusal rather than raising here.
      void scope.run(function* () {
        try {
          write({ id, result: yield* handlers.request(method, params) });
        } catch (error) {
          write({ id, error: refusalBody(error) });
        }
      });
    }

    function receive(message: Json): void {
      const method: unknown = message["method"];
      const id: unknown = message["id"];
      const params = objectAt(message, "params") ?? {};
      if (typeof method === "string" && id !== undefined) {
        answer(id, method, params);
        return;
      }
      if (typeof method === "string") {
        handlers.notification(method, params);
        return;
      }
      if (typeof id !== "number") {
        return;
      }
      const waiting = pending.get(id);
      if (waiting === undefined) {
        return;
      }
      pending.delete(id);
      const error = objectAt(message, "error");
      if (error !== undefined) {
        const code: unknown = error["code"];
        waiting.reject(
          new Refusal(
            typeof code === "number" ? code : -32603,
            stringAt(error, "message") ?? "the peer refused the request",
            error["data"],
          ),
        );
        return;
      }
      waiting.resolve(objectAt(message, "result") ?? {});
    }

    function onData(chunk: Uint8Array): void {
      buffer += Buffer.from(chunk).toString("utf8");
      let index = buffer.indexOf("\n");
      while (index >= 0) {
        const line = buffer.slice(0, index);
        buffer = buffer.slice(index + 1);
        index = buffer.indexOf("\n");
        if (line.trim() !== "") {
          try {
            receive(JSON.parse(line));
          } catch {
            // A line this peer cannot read is not a message it can answer.
          }
        }
      }
    }

    const closed = withResolvers<void>();
    function onEnd(): void {
      failure ??= new Error("the peer's input ended");
      for (const waiting of pending.values()) {
        waiting.reject(failure);
      }
      pending.clear();
      closed.resolve();
    }

    try {
      input.on("data", onData);
      input.on("end", onEnd);
      input.on("close", onEnd);
      yield* provide({
        *request(method, params) {
          if (failure !== undefined) {
            throw failure;
          }
          const id = next++;
          const answered = withResolvers<Json>();
          pending.set(id, answered);
          write({ id, method, params });
          return yield* answered.operation;
        },
        notify(method, params) {
          write({ method, params });
        },
      });
    } finally {
      input.off("data", onData);
      input.off("end", onEnd);
      input.off("close", onEnd);
    }
  });
}

function* settles(operation: Operation<void>): Operation<boolean> {
  yield* operation;
  return true;
}

function* expires(ms: number): Operation<boolean> {
  yield* sleep(ms);
  return false;
}

/** Whether `operation` settled inside `ms`. */
export function within(operation: Operation<void>, ms: number): Operation<boolean> {
  return race([settles(operation), expires(ms)]);
}

/**
 * What Windows starts itself. Everything else — a `.cmd` or `.bat` shim, and
 * the extensionless name an npm installation is normally resolved to — goes
 * through the command processor, which is the rule cross-spawn applies to every
 * command this repository already launches on Windows (cross-spawn's
 * `lib/parse.js`, reached from `@effectionx/process`'s own `src/exec/win32.ts`,
 * which is what resolves and runs the host's `--version` check).
 */
const WINDOWS_DIRECT = /\.(?:com|exe)$/i;

/**
 * What a Windows command processor reads as syntax, which a launcher path
 * carries as text. Each is escaped with `^` rather than removed — the set and
 * the escape are the vendored runtime's own, which launches a carried adapter's
 * `.cmd` the same way (`../vendor/acpx/generated/agent-registry-*.js`,
 * `buildAgentSpawnCommand`).
 */
const CMD_SYNTAX = /([()\][%!^"`<>&|;, *?])/g;

/**
 * What no escaping carries through a command line: a quote, which would end the
 * one the path sits in and which Windows forbids in a path anyway, a per cent
 * sign, which the processor expands before any escape is read, and a line
 * break, which ends the command. A path holding one is refused.
 */
const UNRUNNABLE = /["%\r\n]/;

/** Where a host child's program and arguments were decided. */
export interface LaunchHost {
  readonly platform: string;
  readonly comSpec?: string;
}

export interface LaunchVector {
  readonly command: string;
  readonly args: readonly string[];
  readonly verbatim?: true;
}

/**
 * The program and arguments this host starts an installed CLI with.
 *
 * Everywhere but Windows, and on Windows for a `.exe` or `.com`, that is the
 * launcher itself with `args` — the same structured vector ACPX passes a
 * carried adapter, so spaces and platform separators survive without
 * command-line splitting.
 *
 * Windows cannot execute anything else, and an npm installation gives it two
 * things it cannot: the `.cmd` shim, and the extensionless file beside it that
 * the host's own executable search normally returns first. Both go to the
 * command processor, which finds the shim from either name by appending
 * `PATHEXT` itself, in the form that processor documents: `/d /s /c` followed
 * by one argument holding the whole command line in a single pair of quotes,
 * with every character the processor reads as syntax escaped inside it. `/s` is
 * what makes that outer pair the one it strips; without it the processor strips
 * the quotes around a path instead, and a path like `C:\Program Files
 * (x86)\nodejs\codex.cmd` stops being one path. The line is therefore
 * pre-escaped and spawned verbatim, which is how the vendored runtime starts
 * the same shim for a carried adapter.
 */
export function hostAgentVector(
  executable: string,
  args: readonly string[],
  host: LaunchHost,
  product: string,
): LaunchVector {
  if (host.platform !== "win32" || WINDOWS_DIRECT.test(executable)) {
    return { command: executable, args: [...args] };
  }
  if (UNRUNNABLE.test(executable)) {
    throw new Error(
      `the ${product} launcher path cannot be run through the Windows command processor`,
    );
  }
  const line = [
    executable.replace(CMD_SYNTAX, "^$1"),
    ...args.map((argument) => `"${quotedBackslashes(argument)}"`.replace(CMD_SYNTAX, "^$1")),
  ].join(" ");
  return {
    // A host that states no processor, and one that states an empty one, both
    // mean the processor every Windows host has.
    command: host.comSpec === undefined || host.comSpec === "" ? "cmd.exe" : host.comSpec,
    args: ["/d", "/s", "/c", `"${line}"`],
    verbatim: true,
  };
}

/**
 * The backslash run a Windows argument needs to survive being quoted.
 *
 * The vendored runtime's own `escapeBackslashesForQuoting`: a run before a
 * quote doubles and the quote is escaped, a trailing run doubles, and every
 * other run passes through. This is what keeps `C:\\path\\` from ending the
 * quoted argument with an escape.
 */
function quotedBackslashes(value: string): string {
  let result = "";
  let backslashes = 0;
  for (const character of value) {
    if (character === "\\") {
      backslashes += 1;
      continue;
    }
    result += "\\".repeat(character === '"' ? backslashes * 2 + 1 : backslashes) + character;
    backslashes = 0;
  }
  return result + "\\".repeat(backslashes * 2);
}

/** The current process's view of where a host child is launched. */
export function currentLaunchHost(): LaunchHost {
  return {
    platform: process.platform,
    ...(process.env["ComSpec"] === undefined ? {} : { comSpec: process.env["ComSpec"] }),
  };
}

/** How long a host CLI has after its input ends, before it is signalled. */
export const CHILD_EOF_GRACE_MS = 500;
export const CHILD_TERM_GRACE_MS = 2000;

export interface HostAgentOptions {
  /** The directory the CLI runs in, for a backend that reads one from there. */
  readonly cwd?: string;
  /** The environment the CLI runs with, in place of this process's own. */
  readonly env?: Readonly<Record<string, string | undefined>>;
  /**
   * What is asked of the CLI before its input ends, for a CLI that does not
   * leave on its own while work is in flight.
   *
   * Best effort by construction: it runs while the worker is already unwinding,
   * and whatever it fails to achieve the escalation below achieves anyway.
   */
  readonly quiesce?: () => Operation<void>;
}

/**
 * Start one installed CLI, as a child this scope owns.
 *
 * The cleanup is registered before the child exists, and it waits for the
 * child's own `close`: it is asked to stop, then its input ends, then it is
 * signalled, and nothing outlives the scope. XMD selects the executable and
 * states it here.
 */
export function useHostAgent(
  vector: LaunchVector,
  options: HostAgentOptions = {},
): Operation<ChildProcess> {
  return resource(function* (provide) {
    let child: ChildProcess | undefined;
    const closed = withResolvers<void>();
    let settled = false;
    const onClose = (): void => {
      settled = true;
      closed.resolve();
    };
    // Established before the child exists, and it keeps the handler attached
    // through the wait it needs it for: `closed` is what that handler resolves,
    // so removing it first would leave this waiting on an event nothing reports.
    yield* ensure(function* () {
      if (child === undefined) {
        return;
      }
      try {
        if (!settled) {
          if (options.quiesce !== undefined) {
            yield* options.quiesce();
          }
          child.stdin?.end();
          if (!(yield* within(closed.operation, CHILD_EOF_GRACE_MS))) {
            child.kill("SIGTERM");
            if (!(yield* within(closed.operation, CHILD_TERM_GRACE_MS))) {
              child.kill("SIGKILL");
              yield* closed.operation;
            }
          }
        }
      } finally {
        child.off("close", onClose);
        child.off("exit", onClose);
      }
    });
    child = spawnChild(vector.command, [...vector.args], {
      stdio: ["pipe", "pipe", "inherit"],
      ...(options.cwd === undefined ? {} : { cwd: options.cwd }),
      ...(options.env === undefined ? {} : { env: { ...options.env } }),
      // The command line was escaped for the processor, so nothing escapes it
      // again on the way there.
      ...(vector.verbatim === true ? { windowsVerbatimArguments: true } : {}),
    });
    child.on("close", onClose);
    child.on("exit", onClose);
    yield* provide(child);
  });
}
