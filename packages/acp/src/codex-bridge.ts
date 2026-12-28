/**
 * XMD's own Codex ACP worker: ACP on this process's standard streams, and the
 * host's `codex app-server` as its one child.
 *
 * It runs in place of the carried `@agentclientprotocol/codex-acp` archive on a
 * copy of XMD that carries no Node to run that archive with. The launch vector,
 * the saved coordinate, the session key and the host CLI selection are the ones
 * that adapter runs under, so one conversation moves between a bridged process
 * and a carried one.
 *
 * It uses only methods in the installed CLI's non-experimental app-server
 * schema: `initialize`, `initialized`, `account/read`, `thread/start`,
 * `thread/resume`, `model/list`, `turn/start` and `turn/interrupt`. Model,
 * effort and speed travel on `turn/start`.
 *
 * An approval the backend asks for is routed to the client's own ACP permission
 * path, under the options and words the carried adapter offers for it, and the
 * decision that comes back is the one the backend is told. Anything that is not
 * a decision — a refused, cancelled or unanswerable request, a turn nobody is
 * waiting on — grants nothing. Commands, edits and tool calls are reported as
 * they happen, confirmed compactions once per identity, and token readings both
 * live and on the response.
 *
 * What it does not answer, each a boundary a carried adapter owns: history
 * replay on load, signing in, MCP servers, slash commands, plan review and the
 * failure dialect. It states no execpolicy or network policy amendment among a
 * command's decisions, and no diff, location or terminal output beside the
 * activity it reports. A question only a declaring client answers — an MCP
 * server's elicitation, a tool's own prompt — is answered with the carried
 * adapter's own fail-safe rather than with an error, so a backend configured
 * with such servers cancels that question instead of failing on it.
 */

import { ensure, race, resource, sleep, spawn, suspend, useScope, withResolvers } from "effection";
import type { Operation, Scope } from "effection";
import { Buffer } from "node:buffer";
import { spawn as spawnChild } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import process from "node:process";
import type { Readable, Writable } from "node:stream";

import { EMBEDDED_ADAPTER_SNAPSHOTS as CODEX_SNAPSHOTS } from "../vendor/adapters/generated/snapshots.ts";

/** The key both carried adapters report a backend's acceptance of a turn on. */
const MATERIALIZATION = "executablemd.session-materialization/v1";

/**
 * The key an XMD-owned worker states its backend and configuration dialect on.
 *
 * The reported name says only that an XMD bridge is speaking, so this is what
 * says which backend it drives. It is a compatibility declaration and nothing
 * else: no key, route, launch refusal or usage label is derived from it.
 */
const BRIDGED = "executablemd.acp-bridge/v1";

/** How long the app-server has after its input ends, before it is signalled. */
const CHILD_EOF_GRACE_MS = 500;
const CHILD_TERM_GRACE_MS = 2000;

type Json = Record<string, unknown>;

/**
 * The carried Codex adapter whose configuration dialect this worker speaks.
 *
 * Read from the snapshot this build carries, which `scripts/build-adapter-snapshots.ts`
 * writes from `vendor/adapters/MANIFEST.json`. The worker names no version of
 * its own, so a refreshed snapshot cannot leave a stale dialect behind.
 */
function codexDialect(): { name: string; version: string } {
  const snapshot = CODEX_SNAPSHOTS.find((one) => one.provider === "codex");
  if (snapshot === undefined) {
    throw new Error("this build carries no Codex adapter snapshot for its worker to speak for");
  }
  return { name: snapshot.package, version: snapshot.version };
}

function recordOf(value: unknown): Json | undefined {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? { ...value }
    : undefined;
}

function objectAt(value: unknown, key: string): Json | undefined {
  return recordOf(Reflect.get(Object(value), key));
}

function stringAt(value: unknown, key: string): string | undefined {
  const member: unknown = Reflect.get(Object(value), key);
  return typeof member === "string" ? member : undefined;
}

function numberAt(value: unknown, key: string): number | undefined {
  const member: unknown = Reflect.get(Object(value), key);
  return typeof member === "number" && Number.isFinite(member) ? member : undefined;
}

function booleanAt(value: unknown, key: string): boolean | undefined {
  const member: unknown = Reflect.get(Object(value), key);
  return typeof member === "boolean" ? member : undefined;
}

function arrayAt(value: unknown, key: string): unknown[] {
  const member: unknown = Reflect.get(Object(value), key);
  return Array.isArray(member) ? member : [];
}

/** A JSON-RPC refusal this worker answers a request with. */
class Refusal extends Error {
  override name = "Refusal";
  constructor(
    readonly code: number,
    message: string,
    readonly data?: unknown,
  ) {
    super(message);
  }
}

function refusalBody(error: unknown): Json {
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
interface Peer {
  request(method: string, params: unknown): Operation<Json>;
  notify(method: string, params: unknown): void;
}

interface PeerHandlers {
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
function usePeer(input: Readable, output: Writable, handlers: PeerHandlers): Operation<Peer> {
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

/** One model of the host's catalog, as `model/list` reports it. */
interface CatalogModel {
  readonly id: string;
  readonly displayName?: string;
  readonly description?: string;
  readonly additionalSpeedTiers: readonly string[];
  readonly defaultReasoningEffort?: string;
  readonly supportedReasoningEfforts: ReadonlyArray<{
    readonly reasoningEffort: string;
    readonly description?: string;
  }>;
}

function parseModel(value: unknown): CatalogModel | undefined {
  const id = stringAt(value, "id");
  if (id === undefined) {
    return undefined;
  }
  const displayName = stringAt(value, "displayName");
  const description = stringAt(value, "description");
  const defaultReasoningEffort = stringAt(value, "defaultReasoningEffort");
  return {
    id,
    ...(displayName === undefined ? {} : { displayName }),
    ...(description === undefined ? {} : { description }),
    ...(defaultReasoningEffort === undefined ? {} : { defaultReasoningEffort }),
    additionalSpeedTiers: arrayAt(value, "additionalSpeedTiers").filter(
      (tier) => typeof tier === "string",
    ),
    supportedReasoningEfforts: arrayAt(value, "supportedReasoningEfforts").flatMap((effort) => {
      const reasoningEffort = stringAt(effort, "reasoningEffort");
      if (reasoningEffort === undefined) {
        return [];
      }
      const description = stringAt(effort, "description");
      return [{ reasoningEffort, ...(description === undefined ? {} : { description }) }];
    }),
  };
}

/** A turn the app-server answered with, until it reports the turn complete. */
interface ActiveTurn {
  turnId: string | undefined;
  cancelled: boolean;
  /**
   * The last internal request's reading, as the carried adapter keeps it.
   *
   * One turn's, and no other's: the app-server reports it per internal request
   * and a response reports whichever was last, so a turn nothing was reported
   * for reports nothing rather than what the turn before it spent. The carried
   * adapter clears the same reading as each prompt begins. Nothing accumulates
   * it, which is exactly the limitation the usage semantics state.
   */
  usage: Json | undefined;
  /** The compactions this turn has already confirmed, by the identity each carried. */
  readonly compactions: Set<string>;
  /** The first compaction identity this turn saw, which names an unidentified one. */
  firstCompaction: string | undefined;
  legacyCompaction: boolean;
  readonly completed: ReturnType<typeof withResolvers<Json>>;
}

interface Session {
  readonly threadId: string;
  model: string;
  effort: string | undefined;
  fastModeEnabled: boolean;
  turn: ActiveTurn | undefined;
}

/** What the carried adapter states about a workspace when it opens a thread. */
function trusted(cwd: string): Json {
  return { projects: { [cwd]: { trust_level: "trusted" } } };
}

function titled(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** What ACP calls the state one App Server item reports about itself. */
const ITEM_STATUS: Readonly<Record<string, string>> = Object.freeze({
  inProgress: "in_progress",
  completed: "completed",
});

function itemStatus(item: Json): string {
  return ITEM_STATUS[stringAt(item, "status") ?? ""] ?? "failed";
}

/** A command as a person reads it: the shell wrapper a host added is not part of it. */
function strippedCommand(command: string): string {
  const bare = command.replace(/^(?:\/bin\/)?(?:bash|zsh|sh)\s+(?:-[lc]+\s+)?/u, "");
  return bare.startsWith("'") && bare.endsWith("'") ? bare.slice(1, -1) : bare;
}

/** The single action a command announced, when it announced exactly one. */
function loneAction(item: Json): Json | undefined {
  const actions = arrayAt(item, "commandActions");
  return actions.length === 1 ? recordOf(actions[0]) : undefined;
}

function searchTitle(query: string | undefined, path: string | undefined): string {
  if (query !== undefined && path !== undefined) {
    return `Search for '${query}' in ${path}`;
  }
  if (query !== undefined) {
    return `Search for '${query}'`;
  }
  if (path !== undefined) {
    return `Search in '${path}'`;
  }
  return "Search";
}

/**
 * One command the backend is running, as the tool call its activity belongs to.
 *
 * A command that announced exactly one thing it does is reported as that thing;
 * anything else is a shell. The shell carries a terminal of its own named by the
 * item, which is what makes it live shell activity to a client rather than a
 * tool call that happens to run something.
 */
function commandCall(id: string, item: Json): Json {
  const status = itemStatus(item);
  const cwd = stringAt(item, "cwd") ?? "";
  const action = loneAction(item);
  const type = action === undefined ? "unknown" : stringAt(action, "type");
  if (type === "read") {
    const path = stringAt(action, "path") ?? "";
    return {
      sessionUpdate: "tool_call",
      toolCallId: id,
      status,
      kind: "read",
      title: `Read file '${path}'`,
      locations: [{ path }],
    };
  }
  if (type === "search") {
    return {
      sessionUpdate: "tool_call",
      toolCallId: id,
      status,
      kind: "search",
      title: searchTitle(stringAt(action, "query"), stringAt(action, "path")),
    };
  }
  if (type === "listFiles") {
    const path = stringAt(action, "path");
    return {
      sessionUpdate: "tool_call",
      toolCallId: id,
      status,
      kind: "read",
      title: path === undefined ? "List files" : `List files in '${path}'`,
    };
  }
  const command = stringAt(action ?? item, "command") ?? "";
  return {
    sessionUpdate: "tool_call",
    toolCallId: id,
    status,
    kind: "execute",
    title: strippedCommand(command),
    content: [{ type: "terminal", terminalId: id }],
    rawInput: { command, cwd },
    _meta: { terminal_info: { cwd, terminal_id: id } },
  };
}

/** What a started item is, as activity, or nothing this worker reports for it. */
function startedCall(item: Json): Json | undefined {
  const id = stringAt(item, "id");
  if (id === undefined) {
    return undefined;
  }
  const type = stringAt(item, "type");
  if (type === "commandExecution") {
    return commandCall(id, item);
  }
  if (type === "fileChange") {
    return {
      sessionUpdate: "tool_call",
      toolCallId: id,
      title: "Editing files",
      kind: "edit",
      status: itemStatus(item),
    };
  }
  if (type === "dynamicToolCall") {
    return {
      sessionUpdate: "tool_call",
      toolCallId: id,
      kind: "execute",
      title: stringAt(item, "tool") ?? id,
      status: itemStatus(item),
      rawInput: { arguments: Reflect.get(item, "arguments") },
    };
  }
  return undefined;
}

/** What a completed item is, as activity, or nothing this worker reports for it. */
function completedCall(item: Json): Json | undefined {
  const id = stringAt(item, "id");
  if (id === undefined) {
    return undefined;
  }
  const reported = stringAt(item, "status");
  const status = reported === "completed" ? "completed" : "failed";
  const type = stringAt(item, "type");
  if (type === "commandExecution") {
    if (reported === "inProgress") {
      return undefined;
    }
    return {
      sessionUpdate: "tool_call_update",
      toolCallId: id,
      status,
      rawOutput: {
        formatted_output: stringAt(item, "aggregatedOutput") ?? "",
        exit_code: numberAt(item, "exitCode") ?? null,
      },
    };
  }
  if (type === "fileChange" || type === "dynamicToolCall") {
    return { sessionUpdate: "tool_call_update", toolCallId: id, status };
  }
  return undefined;
}

/** One reading as the carried adapter counts it: input net of its cached part. */
function tokenCount(reading: Json | undefined): Json | undefined {
  if (reading === undefined) {
    return undefined;
  }
  const input = numberAt(reading, "inputTokens") ?? 0;
  const cached = numberAt(reading, "cachedInputTokens") ?? 0;
  return {
    totalTokens: numberAt(reading, "totalTokens") ?? 0,
    inputTokens: input - cached,
    cachedInputTokens: cached,
    outputTokens: numberAt(reading, "outputTokens") ?? 0,
    reasoningOutputTokens: numberAt(reading, "reasoningOutputTokens") ?? 0,
  };
}

/** The same reading under the names a prompt response reports usage with. */
function promptUsage(count: Json): Json {
  return {
    totalTokens: count["totalTokens"],
    inputTokens: count["inputTokens"],
    cachedReadTokens: count["cachedInputTokens"],
    outputTokens: count["outputTokens"],
    thoughtTokens: count["reasoningOutputTokens"],
  };
}

/**
 * What one turn reports about its own usage, on every response that carries it.
 *
 * The carried adapter answers a completed, a cancelled and a failure-dialect
 * response with the same two views of the same reading, so a turn that ended
 * early keeps what was reported before it ended rather than reporting nothing.
 */
function reportedUsage(
  reading: Json | undefined,
  model: string,
): { usage: Json | null; quota: Json } {
  return {
    usage: reading === undefined ? null : promptUsage(reading),
    quota: {
      // Null, not absent: a turn nothing was reported for says so, which is a
      // source reporting null rather than a counter nobody mentioned.
      token_count: reading ?? null,
      model_usage: reading === undefined ? [] : [{ model, token_count: reading }],
    },
  };
}

/** One decision the host offered, under the option a client selects it by. */
interface Decision {
  readonly option: Json;
  readonly decision: unknown;
}

function choice(optionId: string, name: string, kind: string, decision: unknown): Decision {
  return { option: { optionId, name, kind }, decision };
}

/** Where each kind of answer belongs in a list a person reads: allowing first. */
const OPTION_ORDER: Readonly<Record<string, number>> = Object.freeze({
  allow_once: 0,
  allow_always: 1,
});

function optionOrder(decision: Decision): number {
  return OPTION_ORDER[String(decision.option["kind"])] ?? 2;
}

/** What a command approval is called, from the one action the command announced. */
function commandTitle(params: Json): string {
  const actions = arrayAt(params, "commandActions");
  const type = stringAt(recordOf(actions[0]), "type");
  if (type === "read") {
    return actions.length === 1 ? "Read file" : "Run command with file reads";
  }
  if (type === "listFiles") {
    return "List files";
  }
  if (type === "search") {
    return "Search files";
  }
  return "Run command";
}

/** The decisions a host offers for a command when it states none itself. */
function defaultDecisions(params: Json): unknown[] {
  if (objectAt(params, "additionalPermissions") !== undefined) {
    return ["accept", "cancel"];
  }
  return ["accept", "acceptForSession", "decline", "cancel"];
}

/**
 * One command's authoritative decision set, as the options to select from.
 *
 * Each option is the one the carried adapter offers for that decision, with its
 * own words, ordered the way it orders them. A decision this worker cannot
 * spell — the execpolicy and network policy amendments a host may add — is left
 * out rather than guessed at. A set that then has no way to allow or no way to
 * refuse is not a choice at all, and the caller cancels instead of asking.
 */
function commandDecisions(params: Json): Decision[] | undefined {
  const stated: unknown = params["availableDecisions"];
  const decisions = stated === undefined || stated === null ? defaultDecisions(params) : stated;
  if (!Array.isArray(decisions) || decisions.length === 0) {
    return undefined;
  }
  const network = objectAt(params, "networkApprovalContext") !== undefined;
  const permissions = objectAt(params, "additionalPermissions") !== undefined;
  const sessionName = (): string => {
    if (network) {
      return "Yes, and allow this host for this conversation";
    }
    if (permissions) {
      return "Yes, and allow these permissions for this session";
    }
    return "Yes, and don't ask again for this command in this session";
  };
  const offered = decisions.flatMap((decision) => {
    if (decision === "accept") {
      const name = network ? "Yes, just this once" : "Yes, proceed";
      return [choice("allow_once", name, "allow_once", decision)];
    }
    if (decision === "acceptForSession") {
      return [choice("allow_for_session", sessionName(), "allow_always", decision)];
    }
    if (decision === "decline") {
      return [choice("decline", "No, continue without running it", "reject_once", decision)];
    }
    if (decision === "cancel") {
      return [
        choice("cancel", "No, and tell Codex what to do differently", "reject_once", decision),
      ];
    }
    return [];
  });
  offered.sort((left, right) => optionOrder(left) - optionOrder(right));
  const ids = offered.map(({ option }) => option["optionId"]);
  const allows = offered.some(({ option }) => String(option["kind"]).startsWith("allow"));
  const refuses = offered.some(({ option }) => String(option["kind"]).startsWith("reject"));
  return allows && refuses && new Set(ids).size === ids.length ? offered : undefined;
}

/** What a command or an edit is answered with when no decision was reached. */
const CANCELLED: Json = Object.freeze({ decision: "cancel" });

/** What a request for additional sandbox permissions is answered with likewise. */
const UNGRANTED: Json = Object.freeze({
  permissions: {},
  scope: "turn",
  strictAutoReview: false,
});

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

/**
 * The program and arguments this host starts `codex app-server` with.
 *
 * Everywhere but Windows, and on Windows for a `.exe` or `.com`, that is the
 * launcher itself with one argument — the same structured vector ACPX passes a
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
export function appServerVector(
  executable: string,
  host: { readonly platform: string; readonly comSpec?: string },
): { command: string; args: readonly string[]; verbatim?: true } {
  if (host.platform !== "win32" || WINDOWS_DIRECT.test(executable)) {
    return { command: executable, args: ["app-server"] };
  }
  if (UNRUNNABLE.test(executable)) {
    throw new Error("the Codex launcher path cannot be run through the Windows command processor");
  }
  return {
    // A host that states no processor, and one that states an empty one, both
    // mean the processor every Windows host has.
    command: host.comSpec === undefined || host.comSpec === "" ? "cmd.exe" : host.comSpec,
    // `^"app-server^"` is that one argument escaped the way the vendored runtime
    // escapes an argument: quoted, then with the quotes themselves escaped.
    args: ["/d", "/s", "/c", `"${executable.replace(CMD_SYNTAX, "^$1")} ^"app-server^""`],
    verbatim: true,
  };
}

/**
 * Start the host CLI's app-server, as the only child this worker ever has.
 *
 * The cleanup is registered before the child exists, and it waits for the
 * child's own `close`: its input ends, then it is signalled, and nothing
 * outlives the worker. XMD selects the executable and states it here.
 */
function useAppServer(executable: string): Operation<ChildProcess> {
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
    const vector = appServerVector(executable, {
      platform: process.platform,
      ...(process.env["ComSpec"] === undefined ? {} : { comSpec: process.env["ComSpec"] }),
    });
    child = spawnChild(vector.command, [...vector.args], {
      stdio: ["pipe", "pipe", "inherit"],
      // The command line was escaped for the processor, so nothing escapes it
      // again on the way there.
      ...(vector.verbatim === true ? { windowsVerbatimArguments: true } : {}),
    });
    child.on("close", onClose);
    child.on("exit", onClose);
    yield* provide(child);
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
function within(operation: Operation<void>, ms: number): Operation<boolean> {
  return race([settles(operation), expires(ms)]);
}

/**
 * Serve one Codex conversation per ACP session, over this process's streams.
 *
 * `build` is the XMD release the worker belongs to; a reader of a session record
 * needs the program that actually spoke, and the title says which backend it
 * drove.
 */
export function* runCodexBridge(build: string): Operation<void> {
  const dialect = codexDialect();
  const sessions = new Map<string, Session>();
  let catalog: CatalogModel[] = [];
  const scope: Scope = yield* useScope();
  /** What the client said it is, for the app-server's own `initialize`. */
  let client: Json = {};
  const asked = withResolvers<void>();
  const ready = withResolvers<Peer>();
  let requested = false;

  /**
   * The app-server, started the first time a conversation needs one.
   *
   * `initialize` answers this worker's identity and starts nothing: an
   * availability probe opens a worker, reads that answer and closes it, and a
   * backend started for a probe would be a process nobody asked for.
   */
  function* appServer(): Operation<Peer> {
    if (!requested) {
      requested = true;
      asked.resolve();
    }
    return yield* ready.operation;
  }

  function sessionOf(params: Json): Session {
    const id = stringAt(params, "sessionId") ?? "";
    const session = sessions.get(id);
    if (session === undefined) {
      throw new Refusal(-32002, `Resource not found: ${id}`);
    }
    return session;
  }

  function speedTier(session: Session): boolean {
    return (
      catalog.find((model) => model.id === session.model)?.additionalSpeedTiers.includes("fast") ===
      true
    );
  }

  /**
   * The selectors XMD reads: `model` by category, effort by `thought_level` and
   * speed by `model_config`.
   *
   * A thread whose model is outside the catalog keeps that model as its own
   * first choice, with the id as the label, exactly as the carried adapter's
   * `createModelConfigOption` does. Without it a configured reopen would read a
   * current value the selector does not offer and refuse the turn.
   */
  function configOptions(session: Session): Json[] {
    const models: Json[] = catalog.map((model) => ({
      value: model.id,
      name: model.displayName ?? model.id,
      ...(model.description === undefined ? {} : { description: model.description }),
    }));
    if (!catalog.some((model) => model.id === session.model)) {
      models.unshift({ value: session.model, name: session.model, description: null });
    }
    const options: Json[] = [
      {
        id: "model",
        name: "Model",
        description: "Model Codex uses for the session",
        category: "model",
        type: "select",
        currentValue: session.model,
        options: models,
      },
    ];
    const efforts = catalog.find((model) => model.id === session.model)?.supportedReasoningEfforts;
    if (efforts !== undefined && efforts.length > 0 && session.effort !== undefined) {
      options.push({
        id: "reasoning_effort",
        name: "Reasoning effort",
        description: "How much reasoning effort the model should use",
        category: "thought_level",
        type: "select",
        currentValue: session.effort,
        options: efforts.map((effort) => ({
          value: effort.reasoningEffort,
          name: titled(effort.reasoningEffort),
          ...(effort.description === undefined ? {} : { description: effort.description }),
        })),
      });
    }
    if (speedTier(session)) {
      options.push({
        id: "fast-mode",
        name: "Fast mode",
        description: "1.5x speed, increased usage",
        category: "model_config",
        type: "select",
        currentValue: session.fastModeEnabled ? "on" : "off",
        options: [
          { value: "off", name: "Off", description: "Default speed, normal usage" },
          { value: "on", name: "On", description: "1.5x speed, increased usage" },
        ],
      });
    }
    return options;
  }

  function* readCatalog(): Operation<void> {
    const models: CatalogModel[] = [];
    let cursor: unknown = null;
    do {
      const page = yield* (yield* appServer()).request("model/list", { cursor, limit: null });
      for (const entry of arrayAt(page, "data")) {
        const model = parseModel(entry);
        if (model !== undefined) {
          models.push(model);
        }
      }
      cursor = page["nextCursor"] ?? null;
    } while (cursor !== null);
    catalog = models;
  }

  /** The answer `session/new`, `session/load` and `session/resume` share. */
  function* opened(answer: Json): Operation<Json> {
    // The thread the app-server answered with, never the one a request named.
    const threadId = stringAt(objectAt(answer, "thread"), "id") ?? "";
    yield* readCatalog();
    const model = stringAt(answer, "model") ?? "";
    // The installed CLI reports no effort for a thread that has not chosen one:
    // the model's own default is then what a turn runs with.
    const effort =
      stringAt(answer, "reasoningEffort") ??
      catalog.find((one) => one.id === model)?.defaultReasoningEffort;
    const session: Session = {
      threadId,
      model,
      effort,
      fastModeEnabled: stringAt(answer, "serviceTier") === "fast",
      turn: undefined,
    };
    sessions.set(threadId, session);
    return { configOptions: configOptions(session), _meta: { agentSessionId: threadId } };
  }

  /**
   * Refuse a conversation the CLI has no login for, as the carried adapter does.
   *
   * Without this the installed CLI opens a thread anyway and the first turn
   * fails instead, which loses the refusal a caller can act on.
   */
  function* signedIn(): Operation<void> {
    const account = yield* (yield* appServer()).request("account/read", { refreshToken: false });
    if (booleanAt(account, "requiresOpenaiAuth") === true && account["account"] == null) {
      throw new Refusal(-32000, "Authentication required");
    }
  }

  function* startThread(params: Json): Operation<Json> {
    const cwd = stringAt(params, "cwd") ?? process.cwd();
    yield* signedIn();
    const answer = yield* (yield* appServer()).request("thread/start", {
      cwd,
      config: trusted(cwd),
    });
    const opening = yield* opened(answer);
    return { sessionId: stringAt(objectAt(opening, "_meta"), "agentSessionId"), ...opening };
  }

  function* resumeThread(params: Json): Operation<Json> {
    const cwd = stringAt(params, "cwd") ?? process.cwd();
    yield* signedIn();
    return yield* opened(
      yield* (yield* appServer()).request("thread/resume", {
        threadId: stringAt(params, "sessionId") ?? "",
        cwd,
        config: trusted(cwd),
      }),
    );
  }

  function* setConfigOption(params: Json): Operation<Json> {
    const session = sessionOf(params);
    const value = stringAt(params, "value") ?? "";
    const configId = stringAt(params, "configId");
    if (configId === "model") {
      const model = catalog.find((one) => one.id === value);
      if (model === undefined) {
        throw new Refusal(-32602, "Invalid params");
      }
      session.model = model.id;
      const efforts = model.supportedReasoningEfforts.map((one) => one.reasoningEffort);
      if (session.effort === undefined || !efforts.includes(session.effort)) {
        session.effort = model.defaultReasoningEffort ?? efforts[0];
      }
    } else if (configId === "reasoning_effort") {
      const efforts = catalog.find((one) => one.id === session.model)?.supportedReasoningEfforts;
      if (!(efforts ?? []).some((one) => one.reasoningEffort === value)) {
        throw new Refusal(-32602, "Invalid params");
      }
      session.effort = value;
    } else if (configId === "fast-mode") {
      if (value !== "on" && value !== "off") {
        throw new Refusal(-32602, "Invalid params");
      }
      session.fastModeEnabled = value === "on";
    } else {
      throw new Refusal(-32602, "Invalid params");
    }
    // Read back from this worker's own state: the next `turn/start` carries it.
    return { configOptions: configOptions(session) };
  }

  let acp: Peer | undefined;

  function update(session: Session, body: Json): void {
    acp?.notify("session/update", { sessionId: session.threadId, update: body });
  }

  /**
   * Ask the client to decide one thing the app-server asked about a turn.
   *
   * Nobody is asked when nobody is waiting: a thread this worker does not hold,
   * a turn it has no prompt for, a turn already cancelled, or a turn other than
   * the one the request named. A client that refuses, errs or cancels reaches
   * the same answer — no decision — which every caller turns into the carried
   * adapter's own fail-safe rather than into an approval.
   */
  function* decided(
    params: Json,
    toolCall: Json,
    title: string,
    options: readonly Decision[],
  ): Operation<unknown> {
    const session = sessions.get(stringAt(params, "threadId") ?? "");
    const turn = session?.turn;
    const turnId = stringAt(params, "turnId");
    if (session === undefined || turn === undefined || turn.cancelled) {
      return undefined;
    }
    if (turnId !== undefined && turn.turnId !== undefined && turn.turnId !== turnId) {
      return undefined;
    }
    const peer = acp;
    if (peer === undefined) {
      return undefined;
    }
    const reason = stringAt(params, "reason")?.trim();
    try {
      const answer = yield* peer.request("session/request_permission", {
        sessionId: session.threadId,
        toolCall,
        options: options.map(({ option }) => option),
        _meta: {
          permission: {
            version: 1,
            title,
            ...(reason === undefined || reason === "" ? {} : { description: reason }),
          },
        },
      });
      const outcome = objectAt(answer, "outcome") ?? {};
      if (stringAt(outcome, "outcome") !== "selected") {
        return undefined;
      }
      const selected = stringAt(outcome, "optionId");
      return options.find(({ option }) => option["optionId"] === selected)?.decision;
    } catch {
      // A client that could not be asked decided nothing, and a turn that keeps
      // running on an unanswered request is worse than one that does not.
      return undefined;
    }
  }

  /** Decide one command the backend asked about before running it. */
  function* commandApproval(params: Json): Operation<Json> {
    const options = commandDecisions(params);
    if (options === undefined) {
      return CANCELLED;
    }
    const network = objectAt(params, "networkApprovalContext");
    const host = stringAt(network, "host");
    const protocol = stringAt(network, "protocol");
    const command = stringAt(params, "command");
    const cwd = stringAt(params, "cwd");
    const permissions = objectAt(params, "additionalPermissions");
    const rawInput: Json = {
      ...(command === undefined ? {} : { command: strippedCommand(command) }),
      ...(cwd === undefined ? {} : { cwd }),
      ...(protocol === "http" || protocol === "https" ? { url: `${protocol}://${host}` } : {}),
      ...(permissions === undefined ? {} : { additionalPermissions: permissions }),
    };
    const decision = yield* decided(
      params,
      {
        toolCallId: stringAt(params, "itemId") ?? "",
        kind: "execute",
        status: "pending",
        title:
          network === undefined ? commandTitle(params) : `${protocol} network access to ${host}`,
        ...(Object.keys(rawInput).length === 0 ? {} : { rawInput }),
      },
      network === undefined ? "Run command?" : "Allow network access?",
      options,
    );
    return typeof decision === "string" ? { decision } : CANCELLED;
  }

  /** Decide one set of edits the backend asked about before writing them. */
  function* fileChangeApproval(params: Json): Operation<Json> {
    const decision = yield* decided(
      params,
      {
        toolCallId: stringAt(params, "itemId") ?? "",
        kind: "edit",
        status: "pending",
        title: "Edit files",
      },
      "Make edits?",
      [
        choice("allow_once", "Yes, proceed", "allow_once", "accept"),
        choice(
          "allow_for_session",
          "Yes, and don't ask again for these files",
          "allow_always",
          "acceptForSession",
        ),
        choice("cancel", "No, and tell Codex what to do differently", "reject_once", "cancel"),
      ],
    );
    return typeof decision === "string" ? { decision } : CANCELLED;
  }

  /**
   * Decide one set of additional sandbox permissions the backend asked for.
   *
   * What is granted is what was asked for and nothing else, under the scope the
   * selected option names. Every other answer grants nothing at all.
   */
  function* permissionsApproval(params: Json): Operation<Json> {
    const asked = objectAt(params, "permissions") ?? {};
    const granted = recordOf(
      yield* decided(
        params,
        {
          toolCallId: stringAt(params, "itemId") ?? "",
          kind: "other",
          status: "pending",
          title: "Additional sandbox permissions",
          rawInput: {
            permissions: asked,
            cwd: params["cwd"],
            environmentId: params["environmentId"],
          },
        },
        "Grant permissions?",
        [
          choice(
            "allow_permissions_turn",
            "Yes, grant these permissions for this turn",
            "allow_once",
            {
              scope: "turn",
              strictAutoReview: false,
            },
          ),
          choice(
            "allow_permissions_turn_strict_auto_review",
            "Yes, grant for this turn with strict auto review",
            "allow_once",
            { scope: "turn", strictAutoReview: true },
          ),
          choice(
            "allow_permissions_session",
            "Yes, grant these permissions for this session",
            "allow_always",
            { scope: "session", strictAutoReview: false },
          ),
          choice(
            "reject_permissions",
            "No, continue without permissions",
            "reject_once",
            undefined,
          ),
        ],
      ),
    );
    if (granted === undefined) {
      return UNGRANTED;
    }
    const network = objectAt(asked, "network");
    const fileSystem = objectAt(asked, "fileSystem");
    return {
      permissions: {
        ...(network === undefined ? {} : { network }),
        ...(fileSystem === undefined ? {} : { fileSystem }),
      },
      ...granted,
    };
  }

  /**
   * Confirm one compaction, once per identity, for the turn that saw it.
   *
   * An unidentified report — the one a host sends about the thread rather than
   * about an item — names the turn's first identity, and is confirmed only when
   * no identified one already has been. This is the carried adapter's own rule,
   * and it is what keeps one compaction from being counted twice by a host that
   * reports it both ways.
   */
  function compacted(session: Session, id: string | undefined): void {
    const turn = session.turn;
    if (turn === undefined) {
      return;
    }
    if (id === undefined) {
      if (turn.legacyCompaction || turn.compactions.size > 0) {
        return;
      }
      turn.legacyCompaction = true;
      update(session, {
        sessionUpdate: "compaction_update",
        compactionId: turn.firstCompaction ?? "legacy",
        status: "completed",
      });
      return;
    }
    if (turn.compactions.has(id)) {
      return;
    }
    turn.compactions.add(id);
    if (turn.compactions.size === 1 && turn.legacyCompaction) {
      return;
    }
    update(session, {
      sessionUpdate: "compaction_update",
      compactionId: id,
      status: "completed",
    });
  }

  function* interrupt(session: Session, turn: ActiveTurn): Operation<void> {
    try {
      yield* (yield* appServer()).request("turn/interrupt", {
        threadId: session.threadId,
        turnId: turn.turnId,
      });
    } catch {
      // A turn the app-server has already finished cannot be interrupted, and a
      // cancelled turn settles through `turn/completed` either way.
    }
  }

  function* prompt(params: Json): Operation<Json> {
    const session = sessionOf(params);
    if (session.turn !== undefined) {
      throw new Refusal(-32600, "this session already has a turn in flight");
    }
    const input = arrayAt(params, "prompt").flatMap((block) =>
      stringAt(block, "type") === "text"
        ? [{ type: "text", text: stringAt(block, "text") ?? "", text_elements: [] }]
        : [],
    );
    const turn: ActiveTurn = {
      turnId: undefined,
      cancelled: false,
      usage: undefined,
      compactions: new Set<string>(),
      firstCompaction: undefined,
      legacyCompaction: false,
      completed: withResolvers<Json>(),
    };
    session.turn = turn;
    try {
      const started = yield* (yield* appServer()).request("turn/start", {
        threadId: session.threadId,
        input,
        // The carried adapter's own preset, restated so the app-server sees one
        // request rather than a configuration exchange this worker invented.
        approvalPolicy: "on-request",
        approvalsReviewer: "auto_review",
        sandboxPolicy: {
          type: "workspaceWrite",
          writableRoots: [],
          networkAccess: false,
          excludeTmpdirEnvVar: false,
          excludeSlashTmp: false,
        },
        summary: "auto",
        effort: session.effort ?? null,
        model: session.model,
        serviceTier: session.fastModeEnabled && speedTier(session) ? "fast" : null,
      });
      turn.turnId = stringAt(objectAt(started, "turn"), "id");
      // Acceptance is the app-server answering with a turn, and nothing earlier
      // or later. A client deferring durable state waits for exactly this.
      update(session, {
        sessionUpdate: "session_info_update",
        _meta: { [MATERIALIZATION]: { state: "accepted" } },
      });
      if (turn.cancelled) {
        yield* interrupt(session, turn);
      }
      const final = yield* turn.completed.operation;
      const status = stringAt(final, "status");
      if (status === "failed") {
        const error = objectAt(final, "error") ?? {};
        throw new Refusal(-32603, stringAt(error, "message") ?? "the Codex turn failed", error);
      }
      const reported = reportedUsage(turn.usage, session.model);
      if (status === "interrupted") {
        // A cancelled turn completed nothing, so it names no completed turn —
        // and keeps the readings it had reached, which is what a record of it
        // retains.
        return { stopReason: "cancelled", usage: reported.usage, _meta: { quota: reported.quota } };
      }
      return {
        stopReason: "end_turn",
        usage: reported.usage,
        _meta: { quota: reported.quota, codex: { turnId: stringAt(final, "id") } },
      };
    } finally {
      session.turn = undefined;
    }
  }

  const requests: Record<string, (params: Json) => Operation<Json>> = {
    *initialize(params) {
      client = objectAt(params, "clientInfo") ?? {};
      return {
        protocolVersion: 1,
        agentInfo: { name: "xmd-acp-bridge", title: "Codex", version: build },
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { embeddedContext: false, image: false },
          sessionCapabilities: { resume: {} },
          mcpCapabilities: { http: false, sse: false },
        },
        authMethods: [],
        _meta: { [BRIDGED]: { backend: "codex", adapter: dialect } },
      };
    },
    "session/new": startThread,
    "session/load": resumeThread,
    "session/resume": resumeThread,
    "session/set_config_option": setConfigOption,
    "session/prompt": prompt,
  };

  /** What the app-server tells this worker about a thread it holds. */
  function fromAppServer(method: string, params: Json): void {
    const session = sessions.get(stringAt(params, "threadId") ?? "");
    if (session === undefined) {
      return;
    }
    if (method === "item/agentMessage/delta") {
      update(session, {
        sessionUpdate: "agent_message_chunk",
        content: { type: "text", text: stringAt(params, "delta") ?? "" },
      });
      return;
    }
    if (method === "item/started") {
      const item = objectAt(params, "item") ?? {};
      if (stringAt(item, "type") === "contextCompaction") {
        const turn = session.turn;
        if (turn !== undefined) {
          turn.firstCompaction ??= stringAt(item, "id");
        }
        return;
      }
      const started = startedCall(item);
      if (started !== undefined) {
        update(session, started);
      }
      return;
    }
    if (method === "item/completed") {
      const item = objectAt(params, "item") ?? {};
      if (stringAt(item, "type") === "contextCompaction") {
        compacted(session, stringAt(item, "id"));
        return;
      }
      const finished = completedCall(item);
      if (finished !== undefined) {
        update(session, finished);
      }
      return;
    }
    if (method === "thread/compacted") {
      compacted(session, undefined);
      return;
    }
    if (method === "thread/tokenUsage/updated") {
      const reported = objectAt(params, "tokenUsage") ?? {};
      const last = tokenCount(objectAt(reported, "last"));
      const counted = session.turn;
      if (last !== undefined && counted !== undefined) {
        counted.usage = last;
      }
      const used = numberAt(last, "totalTokens");
      const size = numberAt(reported, "modelContextWindow");
      // Occupancy only: a window a host reports as absent or empty is not one a
      // client can show a reading against.
      if (used !== undefined && size !== undefined && size > 0) {
        update(session, { sessionUpdate: "usage_update", used, size });
      }
      return;
    }
    if (method === "turn/completed") {
      const completed = objectAt(params, "turn") ?? {};
      const turn = session.turn;
      if (turn !== undefined && (turn.turnId === undefined || turn.turnId === completed["id"])) {
        turn.completed.resolve(completed);
      }
    }
  }

  // The backend and its peer belong to this task, so they end when the worker
  // does and a worker nothing asked a conversation of starts no backend at all.
  yield* spawn(function* () {
    yield* asked.operation;
    try {
      const child = yield* useAppServer(process.env["CODEX_PATH"] ?? "codex");
      if (child.stdout === null || child.stdin === null) {
        throw new Error("the Codex app-server was started without its own standard streams");
      }
      const peer = yield* usePeer(child.stdout, child.stdin, {
        *request(method, params) {
          if (method === "item/commandExecution/requestApproval") {
            return yield* commandApproval(params);
          }
          if (method === "item/fileChange/requestApproval") {
            return yield* fileChangeApproval(params);
          }
          if (method === "item/permissions/requestApproval") {
            return yield* permissionsApproval(params);
          }
          // An MCP server's own question and a tool's own question are asked of
          // a client that declared it answers them, which this worker does not.
          // The carried adapter answers both with the same fail-safe it answers
          // a stale turn with, rather than with an error: a backend whose
          // request errs fails the tool call it was asked for, and a user whose
          // own configuration adds MCP servers did not ask for that.
          if (method === "mcpServer/elicitation/request") {
            return { action: "cancel", content: null, _meta: null };
          }
          if (method === "item/tool/requestUserInput") {
            return { answers: {} };
          }
          throw new Refusal(-32601, `this worker answers no ${method} request`);
        },
        notification: fromAppServer,
      });
      yield* peer.request("initialize", {
        clientInfo: {
          name: stringAt(client, "name") ?? "xmd",
          title: "Executable Markdown",
          version: stringAt(client, "version") ?? build,
        },
        capabilities: null,
      });
      peer.notify("initialized", undefined);
      ready.resolve(peer);
    } catch (error) {
      ready.reject(error instanceof Error ? error : new Error(String(error)));
      return;
    }
    yield* suspend();
  });

  const ended = withResolvers<void>();
  const onEnd = (): void => ended.resolve();
  try {
    process.stdin.on("end", onEnd);
    process.stdin.on("close", onEnd);
    acp = yield* usePeer(process.stdin, process.stdout, {
      *request(method, params) {
        const handler = requests[method];
        if (handler === undefined) {
          throw new Refusal(-32601, `Method not found: ${method}`);
        }
        return yield* handler(params);
      },
      notification(method, params) {
        if (method !== "session/cancel") {
          return;
        }
        const session = sessions.get(stringAt(params, "sessionId") ?? "");
        const turn = session?.turn;
        if (session === undefined || turn === undefined) {
          return;
        }
        turn.cancelled = true;
        // A cancel arriving before the app-server named the turn interrupts it
        // once it has; the prompt itself asks again on that path.
        if (turn.turnId !== undefined) {
          void scope.run(() => interrupt(session, turn));
        }
      },
    });
    yield* ended.operation;
  } finally {
    process.stdin.off("end", onEnd);
    process.stdin.off("close", onEnd);
  }
}
