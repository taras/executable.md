/**
 * XMD's own Claude ACP worker: ACP on this process's standard streams, and the
 * host's `claude` CLI in stream-json mode as its child.
 *
 * It runs in place of the carried `@agentclientprotocol/claude-agent-acp`
 * archive on a copy of XMD that carries no Node to run that archive with. The
 * launch vector, the saved coordinate, the session key and the host CLI
 * selection are the ones that adapter runs under, so one conversation moves
 * between a bridged process and a carried one.
 *
 * It speaks the CLI's own stdio dialect rather than the agent SDK: newline
 * JSON, `control_request`/`control_response` for `initialize`, `set_model`,
 * `apply_flag_settings`, `get_context_usage` and `interrupt`, and the CLI's own
 * `can_use_tool` question in the other direction. Identity is confirmed the way
 * the carried adapter confirms it — a `SessionStart` hook whose response names
 * the exact session this worker asked for.
 *
 * An approval the CLI asks for is routed to the client's own ACP permission
 * path, under the options and words the carried adapter offers for it, and the
 * decision that comes back is the one the CLI is told. Anything that is not a
 * decision — a refused, cancelled, retired or unanswerable request, a turn
 * nobody is waiting on — grants nothing. Commands, edits and tool calls are
 * reported as they happen, confirmed compactions once per boundary, and token
 * readings both live and on the response.
 *
 * What it does not answer, each a boundary a carried adapter owns: history
 * replay on load, signing in, MCP servers handed over ACP, slash commands,
 * session lists and forks, task plans, subagent transcripts, title generation
 * and edit diffs. A question only a declaring client answers is answered with
 * the carried adapter's own fail-safe rather than with an error.
 */

import { resource, scoped, spawn, suspend, useScope, withResolvers } from "effection";
import type { Operation, Scope, Task } from "effection";
import { readTextFile } from "@effectionx/fs";
import { Buffer } from "node:buffer";
import type { ChildProcess } from "node:child_process";
import { randomUUID } from "node:crypto";
import { homedir } from "node:os";
import { join, resolve as resolvePath } from "node:path";
import process from "node:process";

import {
  arrayAt,
  booleanAt,
  currentLaunchHost,
  hostAgentVector,
  numberAt,
  objectAt,
  recordOf,
  Refusal,
  stringAt,
  useHostAgent,
  usePeer,
  within,
} from "./bridge-worker.ts";
import type { Json, LaunchHost, LaunchVector, Peer } from "./bridge-worker.ts";
import { CLAUDE_SNAPSHOT } from "../generated/claude-snapshot.ts";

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

/** How long a turn's terminal result is drained for before the CLI is stopped. */
const TURN_DRAIN_MS = 2000;

/** The ACP config option ids the carried adapter surfaces, and XMD reads. */
const MODEL_CONFIG_ID = "model";
const EFFORT_CONFIG_ID = "effort";

/** The effort value that clears the override rather than naming a level. */
const EFFORT_DEFAULT = "default";

/**
 * The window a conversation is reported to occupy until the backend names one.
 *
 * The carried adapter's own `DEFAULT_CONTEXT_WINDOW`, and for the same reason:
 * `used` without `size` is not a reading ACP has — the client refuses the whole
 * notification as invalid params and the turn's report is lost with it. A CLI
 * that never reports a window (no `modelUsage` on its result, and no context
 * report to ask for on a conversation that was not reopened) still gets a
 * truthful occupancy against the window the backend serves by default, and any
 * window it does report replaces this one at once.
 */
const DEFAULT_CONTEXT_WINDOW = 200_000;

/**
 * Commands the CLI answers locally, without dispatching a turn.
 *
 * The carried adapter's own set. A local-only command publishes no acceptance,
 * because nothing accepted it.
 */
const LOCAL_ONLY_COMMANDS = new Set(["/context", "/heapdump", "/extra-usage"]);

/** The tool the carried adapter disables for a client that renders no form. */
const QUESTION_TOOL = "AskUserQuestion";

/**
 * What a session that cannot confirm its identity refuses with.
 *
 * The carried adapter's own two messages, kept verbatim: one for a hook that
 * answered wrongly, one for a CLI whose output ended having answered nothing.
 * A CLI that stays up and simply never reports is neither — that case is the
 * host's own session-creation timeout, which is retryable for this route.
 */
/** What the carried adapter answers a question nobody can decide any more. */
const ABORTED = "Tool use aborted";

const IDENTITY_FAILED = "Claude SessionStart identity confirmation failed";
const IDENTITY_MISSING = "Claude SessionStart identity confirmation missing";

/**
 * The carried Claude adapter whose configuration dialect this worker speaks.
 *
 * Read from the snapshot this build carries, which `deno task deps` writes from
 * the verified recipe. The worker names no version of its own, so a refreshed
 * snapshot cannot leave a stale dialect behind.
 */
function claudeDialect(): { name: string; version: string } {
  return { name: CLAUDE_SNAPSHOT.package, version: CLAUDE_SNAPSHOT.version };
}

/** One model the CLI's `initialize` catalog reports. */
interface CatalogModel {
  readonly value: string;
  readonly displayName: string;
  readonly description: string;
  readonly resolvedModel?: string;
  readonly supportsEffort: boolean;
  readonly supportedEffortLevels: readonly string[];
}

function parseModel(value: unknown): CatalogModel | undefined {
  const id = stringAt(value, "value");
  if (id === undefined) {
    return undefined;
  }
  const resolvedModel = stringAt(value, "resolvedModel");
  return {
    value: id,
    displayName: stringAt(value, "displayName") ?? id,
    description: stringAt(value, "description") ?? "",
    ...(resolvedModel === undefined ? {} : { resolvedModel }),
    supportsEffort: booleanAt(value, "supportsEffort") === true,
    supportedEffortLevels: arrayAt(value, "supportedEffortLevels").filter(
      (level): level is string => typeof level === "string",
    ),
  };
}

/** One tally of the four counters Claude reports, in the carried adapter's shape. */
interface Tally {
  inputTokens: number;
  outputTokens: number;
  cachedReadTokens: number;
  cachedWriteTokens: number;
}

function emptyTally(): Tally {
  return { inputTokens: 0, outputTokens: 0, cachedReadTokens: 0, cachedWriteTokens: 0 };
}

function finiteCount(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/** Sum a tally's four counters: input excludes the cache counters at the API. */
function tallyTotal(usage: Tally): number {
  return usage.inputTokens + usage.outputTokens + usage.cachedReadTokens + usage.cachedWriteTokens;
}

/** One `token_count` object, under the names a prompt response reports usage with. */
function quotaTokenCount(usage: Tally): Json {
  return {
    totalTokens: tallyTotal(usage),
    inputTokens: usage.inputTokens,
    cachedInputTokens: usage.cachedReadTokens,
    cachedWriteTokens: usage.cachedWriteTokens,
    outputTokens: usage.outputTokens,
    // Always zero: Claude bills thinking inside its output tokens and never
    // breaks it out. The key is kept so the shape stays uniform across agents.
    reasoningOutputTokens: 0,
  };
}

/** `result.modelUsage` projected into the tally shape, coercing absent counters. */
function normalizeModelUsage(reported: Json | undefined): Record<string, Tally> {
  const tally: Record<string, Tally> = {};
  for (const [model, usage] of Object.entries(reported ?? {})) {
    tally[model] = {
      inputTokens: finiteCount(Reflect.get(Object(usage), "inputTokens")),
      outputTokens: finiteCount(Reflect.get(Object(usage), "outputTokens")),
      cachedReadTokens: finiteCount(Reflect.get(Object(usage), "cacheReadInputTokens")),
      cachedWriteTokens: finiteCount(Reflect.get(Object(usage), "cacheCreationInputTokens")),
    };
  }
  return tally;
}

/**
 * `current - previous` per model, dropping models with nothing to report.
 *
 * `result.modelUsage` is a running total for the whole conversation, so one
 * result's own spend is what it added to the previous reading. A reading that
 * fell below the previous one means the running total restarted — a mid-session
 * clear, a resumed conversation starting fresh — and there is no usable
 * reference left to subtract, so the reading itself is the increment.
 */
function modelUsageIncrement(
  current: Record<string, Tally>,
  previous: Record<string, Tally>,
): Record<string, Tally> {
  const increment: Record<string, Tally> = {};
  for (const [model, usage] of Object.entries(current)) {
    const base = previous[model];
    const subtracted: Tally =
      base === undefined
        ? usage
        : {
            inputTokens: usage.inputTokens - base.inputTokens,
            outputTokens: usage.outputTokens - base.outputTokens,
            cachedReadTokens: usage.cachedReadTokens - base.cachedReadTokens,
            cachedWriteTokens: usage.cachedWriteTokens - base.cachedWriteTokens,
          };
    const resolved = Object.values(subtracted).some((count) => count < 0) ? usage : subtracted;
    if (tallyTotal(resolved) > 0) {
      increment[model] = resolved;
    }
  }
  return increment;
}

function addModelUsage(
  base: Record<string, Tally>,
  increment: Record<string, Tally>,
): Record<string, Tally> {
  const merged: Record<string, Tally> = { ...base };
  for (const [model, usage] of Object.entries(increment)) {
    const existing = merged[model];
    merged[model] =
      existing === undefined
        ? usage
        : {
            inputTokens: existing.inputTokens + usage.inputTokens,
            outputTokens: existing.outputTokens + usage.outputTokens,
            cachedReadTokens: existing.cachedReadTokens + usage.cachedReadTokens,
            cachedWriteTokens: existing.cachedWriteTokens + usage.cachedWriteTokens,
          };
  }
  return merged;
}

/** One block of live text this worker already sent, as it accumulated. */
interface StreamedBlock {
  readonly index: number;
  readonly type: "text" | "thinking";
  text: string;
}

/** One permission question the CLI asked, while a client is deciding it. */
interface PendingQuestion {
  readonly requestId: string;
  readonly task: Task<void>;
}

/** A turn the CLI accepted, until it reports the turn complete. */
interface Turn {
  /** The uuid this worker put on the submitted user frame. */
  readonly promptUuid: string;
  cancelled: boolean;
  /** Whether the CLI answered no model call at all for this command. */
  readonly localOnly: boolean;
  /** Set once this turn published that the CLI dispatched it. */
  published: boolean;
  /** The last top-level assistant uuid this turn owned, for the checkpoint. */
  latestAssistantUuid: string | undefined;
  /** Whether any reply text has already reached the client this turn. */
  deliveredText: boolean;
  /** This turn's own main-loop usage, accumulated across its results. */
  usage: Tally;
  /** Whether any result at all reported usage for this turn. */
  measured: boolean;
  /** The same tally split by model, differenced out of the running total. */
  modelUsage: Record<string, Tally>;
  readonly compactions: Set<string>;
  readonly questions: Map<string, PendingQuestion>;
  readonly completed: ReturnType<typeof withResolvers<Json>>;
}

function newTurn(promptUuid: string, localOnly: boolean): Turn {
  return {
    promptUuid,
    cancelled: false,
    localOnly,
    published: false,
    latestAssistantUuid: undefined,
    deliveredText: false,
    usage: emptyTally(),
    measured: false,
    modelUsage: {},
    compactions: new Set<string>(),
    questions: new Map<string, PendingQuestion>(),
    completed: withResolvers<Json>(),
  };
}

/** One Claude conversation: its CLI child, its catalog, and its active turn. */
interface Session {
  readonly sessionId: string;
  readonly cwd: string;
  /** Every model the CLI reported, before the settings allowlist. */
  readonly reported: readonly CatalogModel[];
  /** The models this session offers, after the allowlist. */
  readonly offered: readonly CatalogModel[];
  model: string;
  effort: string;
  /** The model the last top-level assistant message named, for the window. */
  lastModel: string | undefined;
  /** Every tool use this conversation has already told the client about. */
  readonly emitted: Set<string>;
  contextWindow: number;
  contextUsed: number;
  turn: Turn | undefined;
  /** The running `result.modelUsage` total the next increment is measured from. */
  lastModelUsageReading: Record<string, Tally>;
  readonly cli: Cli;
  /** Live text already sent for the message now streaming, in document order. */
  readonly streamed: StreamedBlock[];
  /** The api message id the streaming chunks belong to. */
  streamMessageId: string | undefined;
  /** Whether a compaction the CLI announced is still running. */
  compacting: boolean;
  compactionId: string | undefined;
  compactionSequence: number;
  compactionHadBoundary: boolean;
}

/** The host CLI, as the one thing this worker writes frames to. */
interface Cli {
  /** Send one stream-json frame on the CLI's standard input. */
  send(frame: Json): void;
  /** Ask the CLI one control request and wait for its answer. */
  control(subtype: string, body?: Json): Operation<Json>;
  /** Answer one control request the CLI asked. */
  answer(requestId: string, response: Json): void;
  /** Refuse one control request the CLI asked. */
  refuse(requestId: string, message: string): void;
}

/** A CLI this worker started, and what closes it again. */
interface StartedCli {
  readonly cli: Cli;
  readonly close: () => Operation<void>;
}

interface CliHandlers {
  /** One frame the CLI wrote that is not a control response. */
  frame(frame: Json): void;
  /** One control request the CLI asked, answered through `answer`/`refuse`. */
  request(requestId: string, request: Json): void;
  /** The CLI withdrew a control request it had asked. */
  cancel(requestId: string): void;
  /** The CLI's output ended. */
  ended(failure: Error): void;
}

/**
 * Speak the CLI's stdio dialect over a started child, for this scope.
 *
 * The data listener is removed in a synchronous `finally`, established before
 * the first byte can arrive. A CLI whose output ends refuses everything still
 * waiting for an answer rather than leaving those requests suspended.
 */
function useCli(child: ChildProcess, handlers: CliHandlers): Operation<Cli> {
  return resource(function* (provide) {
    const input = child.stdout;
    const output = child.stdin;
    if (input === null || output === null) {
      throw new Error("the Claude CLI was started without its own standard streams");
    }
    const pending = new Map<string, ReturnType<typeof withResolvers<Json>>>();
    let buffer = "";
    let failure: Error | undefined;

    function write(frame: Json): void {
      if (output !== null && output.writable) {
        output.write(`${JSON.stringify(frame)}\n`);
      }
    }

    function receive(frame: Json): void {
      const type = stringAt(frame, "type");
      if (type === "control_response") {
        const response = objectAt(frame, "response") ?? {};
        const id = stringAt(response, "request_id") ?? "";
        const waiting = pending.get(id);
        if (waiting === undefined) {
          return;
        }
        pending.delete(id);
        if (stringAt(response, "subtype") === "success") {
          waiting.resolve(objectAt(response, "response") ?? {});
        } else {
          waiting.reject(
            new Refusal(-32603, stringAt(response, "error") ?? "the Claude CLI refused"),
          );
        }
        return;
      }
      if (type === "control_request") {
        const id = stringAt(frame, "request_id");
        const request = objectAt(frame, "request");
        if (id !== undefined && request !== undefined) {
          handlers.request(id, request);
        }
        return;
      }
      if (type === "control_cancel_request") {
        const id = stringAt(frame, "request_id");
        if (id !== undefined) {
          handlers.cancel(id);
        }
        return;
      }
      handlers.frame(frame);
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
            // A line this worker cannot read is not a frame it can act on.
          }
        }
      }
    }

    function onEnd(): void {
      failure ??= new Error("the Claude CLI's output ended");
      for (const waiting of pending.values()) {
        waiting.reject(failure);
      }
      pending.clear();
      handlers.ended(failure);
    }

    try {
      input.on("data", onData);
      input.on("end", onEnd);
      input.on("close", onEnd);
      yield* provide({
        send: write,
        *control(subtype, body) {
          if (failure !== undefined) {
            throw failure;
          }
          const id = randomUUID();
          const answered = withResolvers<Json>();
          pending.set(id, answered);
          write({
            type: "control_request",
            request_id: id,
            request: { subtype, ...(body ?? {}) },
          });
          return yield* answered.operation;
        },
        answer(requestId, response) {
          write({
            type: "control_response",
            response: { subtype: "success", request_id: requestId, response },
          });
        },
        refuse(requestId, message) {
          write({
            type: "control_response",
            response: { subtype: "error", request_id: requestId, error: message },
          });
        },
      });
    } finally {
      input.off("data", onData);
      input.off("end", onEnd);
      input.off("close", onEnd);
    }
  });
}

/** Where Claude Code keeps the settings a person writes for themselves. */
function claudeConfigDir(): string {
  const stated = process.env["CLAUDE_CONFIG_DIR"];
  return stated !== undefined && stated !== "" ? stated : join(homedir(), ".claude");
}

/** The managed settings file this platform's administrator owns. */
function managedSettingsPath(): string {
  if (process.platform === "darwin") {
    return "/Library/Application Support/ClaudeCode/managed-settings.json";
  }
  if (process.platform === "win32") {
    return "C:\\Program Files\\ClaudeCode\\managed-settings.json";
  }
  return "/etc/claude-code/managed-settings.json";
}

/** What one settings source is called where precedence and trust are decided. */
type SettingsSource = "user" | "project" | "local" | "managed";

/**
 * The settings sources the CLI merges, in ascending precedence.
 *
 * The agent SDK's own order (`userSettings`, `projectSettings`, `localSettings`,
 * then the administrator's policy), which is what decides both the effective
 * value and which source supplied it.
 */
function settingsSources(cwd: string): ReadonlyArray<{ source: SettingsSource; path: string }> {
  return [
    { source: "user", path: join(claudeConfigDir(), "settings.json") },
    { source: "project", path: join(cwd, ".claude", "settings.json") },
    { source: "local", path: join(cwd, ".claude", "settings.local.json") },
    { source: "managed", path: managedSettingsPath() },
  ];
}

/** The permission modes a repository-committed source may not escalate into. */
const ESCALATING_MODES = new Set(["bypassPermissions", "auto", "acceptEdits"]);

/** Settings spellings the CLI accepts for a permission mode, and what each means. */
const PERMISSION_MODE_ALIASES: Readonly<Record<string, string>> = Object.freeze({
  auto: "auto",
  default: "default",
  manual: "default",
  acceptedits: "acceptEdits",
  dontask: "dontAsk",
  plan: "plan",
  bypasspermissions: "bypassPermissions",
  bypass: "bypassPermissions",
});

/**
 * Whether bypassing permissions works at all for this process.
 *
 * The carried adapter's own test: it does not work for root, so it is only
 * offered where it would be honoured.
 */
function allowBypass(): boolean {
  const euid = process.geteuid?.() ?? process.getuid?.();
  return euid !== 0 || process.env["IS_SANDBOX"] !== undefined;
}

/** The effective settings this worker reads, and where each value came from. */
interface EffectiveSettings {
  /** `permissions.defaultMode`, resolved to a wire mode and trust-filtered. */
  readonly permissionMode: string;
  readonly disableAllHooks: boolean;
  readonly model: string | undefined;
  readonly effortLevel: string | undefined;
  readonly availableModels: readonly string[] | undefined;
  readonly modelOverrides: Readonly<Record<string, string>> | undefined;
}

function textList(value: unknown): readonly string[] | undefined {
  return Array.isArray(value)
    ? value.filter((one): one is string => typeof one === "string")
    : undefined;
}

function textMap(value: unknown): Readonly<Record<string, string>> | undefined {
  const record = recordOf(value);
  if (record === undefined) {
    return undefined;
  }
  const mapped: Record<string, string> = {};
  for (const [key, member] of Object.entries(record)) {
    if (typeof member === "string") {
      mapped[key] = member;
    }
  }
  return mapped;
}

/**
 * The settings the CLI will see for this workspace, as far as this worker reads.
 *
 * The carried adapter resolves the same merge through the SDK and keeps a
 * watcher on it; this reads it once, at the point a session opens, because
 * nothing here re-reads a preference after that. Only the values a turn or a
 * selector actually depends on are read: an unreadable or malformed file
 * contributes nothing rather than refusing the session, which is what the
 * adapter's own resolution does.
 *
 * `permissions.defaultMode` carries the CLI's trust policy: an escalating mode
 * whose winning source is the repository-committed `project` file is dropped,
 * so a checked-in settings file cannot widen what a person's own machine
 * allows.
 */
function* resolveSettings(cwd: string): Operation<EffectiveSettings> {
  const loaded: Array<{ source: SettingsSource; settings: Json }> = [];
  for (const { source, path } of settingsSources(cwd)) {
    try {
      const parsed = recordOf(JSON.parse(yield* readTextFile(path)));
      if (parsed !== undefined && Object.keys(parsed).length > 0) {
        loaded.push({ source, settings: parsed });
      }
    } catch {
      // A settings file that is absent, unreadable or not an object states
      // nothing, exactly as the adapter's own resolution treats it.
    }
  }
  let permissionMode: string | undefined;
  let modeSource: SettingsSource | undefined;
  let disableAllHooks = false;
  let model: string | undefined;
  let effortLevel: string | undefined;
  let availableModels: readonly string[] | undefined;
  let modelOverrides: Readonly<Record<string, string>> | undefined;
  for (const { source, settings } of loaded) {
    const stated = stringAt(objectAt(settings, "permissions"), "defaultMode");
    if (stated !== undefined) {
      permissionMode = stated;
      modeSource = source;
    }
    if (booleanAt(settings, "disableAllHooks") !== undefined) {
      disableAllHooks = booleanAt(settings, "disableAllHooks") === true;
    }
    model = stringAt(settings, "model") ?? model;
    effortLevel = stringAt(settings, "effortLevel") ?? effortLevel;
    availableModels = textList(settings["availableModels"]) ?? availableModels;
    modelOverrides = textMap(settings["modelOverrides"]) ?? modelOverrides;
  }
  return {
    permissionMode: resolvePermissionMode(permissionMode, modeSource),
    disableAllHooks,
    model,
    effortLevel,
    availableModels,
    modelOverrides,
  };
}

function resolvePermissionMode(
  stated: string | undefined,
  source: SettingsSource | undefined,
): string {
  if (stated === undefined) {
    return "default";
  }
  const mapped = PERMISSION_MODE_ALIASES[stated.trim().toLowerCase()];
  if (mapped === undefined) {
    return "default";
  }
  if (mapped === "bypassPermissions" && !allowBypass()) {
    return "default";
  }
  // The CLI's trust policy: a repository-committed source may not escalate.
  if (source === "project" && ESCALATING_MODES.has(mapped)) {
    return "default";
  }
  return mapped;
}

/**
 * The setting sources the CLI itself reads for this run.
 *
 * ACPX decides this for the carried adapter and the decision is the same here:
 * the project and its local overlay by default, and a person's own user
 * settings only when they opted in. The adapter-side resolution above is
 * independent of it, exactly as the carried `dist/settings.js` is.
 */
function cliSettingSources(): readonly string[] {
  return process.env["ACPX_CLAUDE_INCLUDE_USER_SETTINGS"]?.trim() === "1"
    ? ["user", "project", "local"]
    : ["project", "local"];
}

/** What a client said it can present, as the carried adapter reads it. */
interface ClientSupport {
  readonly form: boolean;
  readonly url: boolean;
  readonly terminalOutput: boolean;
}

function clientSupportOf(capabilities: Json): ClientSupport {
  const elicitation = objectAt(capabilities, "elicitation");
  return {
    form: booleanAt(elicitation, "form") === true,
    url: booleanAt(elicitation, "url") === true,
    terminalOutput: booleanAt(objectAt(capabilities, "_meta"), "terminal_output") === true,
  };
}

/** What XMD asked this session to run under, as ACPX states it. */
export interface SessionRequest {
  readonly model: string | undefined;
  readonly settingSources: readonly string[] | undefined;
  readonly systemPrompt: string | undefined;
  readonly appendSystemPrompt: string | undefined;
  readonly allowedTools: readonly string[] | undefined;
  readonly disallowedTools: readonly string[] | undefined;
  readonly maxTurns: number | undefined;
  readonly tools: readonly string[] | undefined;
  readonly environment: Readonly<Record<string, string>> | undefined;
}

/**
 * The configuration one `session/new` or `session/load` carries.
 *
 * `_meta.claudeCode.options` is what ACPX fills in, and the system prompt
 * travels either as its own replacement string or as the preset's `append`.
 * An omitted list and an explicitly empty one are different answers and stay
 * different: an empty `tools` disables the built-ins, an absent one keeps the
 * preset.
 */
export function sessionRequestOf(params: Json): SessionRequest {
  const meta = objectAt(params, "_meta") ?? {};
  const options = objectAt(objectAt(meta, "claudeCode"), "options") ?? {};
  const prompt: unknown = meta["systemPrompt"];
  const append = stringAt(prompt, "append");
  const tools = textList(options["tools"]);
  return {
    model: stringAt(options, "model"),
    settingSources: textList(options["settingSources"]),
    systemPrompt: typeof prompt === "string" && prompt.length > 0 ? prompt : undefined,
    appendSystemPrompt: append !== undefined && append.length > 0 ? append : undefined,
    allowedTools: textList(options["allowedTools"]),
    disallowedTools: textList(options["disallowedTools"]),
    maxTurns: numberAt(options, "maxTurns"),
    tools: booleanAt(meta, "disableBuiltInTools") === true ? [] : tools,
    environment: textMap(options["env"]),
  };
}

/**
 * The no-op SessionStart hook this worker confirms identity through.
 *
 * It has to be something the host can run with no Node, because a copy of XMD
 * that carries a worker carries no Node either. A shell's own successful no-op
 * is what the wire probe confirmed the CLI accepts; Windows has no `true`, so
 * its processor states the same outcome.
 */
function confirmationHook(): Json {
  return process.platform === "win32"
    ? { type: "command", command: "cmd /c exit 0" }
    : { type: "command", command: "true" };
}

/** The `--settings` payload that composes this worker's hook with the session's. */
function hookSettings(resuming: boolean): Json {
  return {
    hooks: {
      SessionStart: [{ matcher: resuming ? "resume" : "startup", hooks: [confirmationHook()] }],
    },
  };
}

/** The arguments the host CLI is started with for one conversation. */
export function claudeCliArguments(
  sessionId: string,
  resuming: boolean,
  request: SessionRequest,
  support: ClientSupport,
  permissionMode: string,
): readonly string[] {
  const disallowed = [
    ...(request.disallowedTools ?? []),
    // The question tool surfaces as a dialog this worker renders as a form
    // elicitation. Without form support there is no way to present it, so it
    // stays disabled — the carried adapter's own rule.
    ...(support.form ? [] : [QUESTION_TOOL]),
  ];
  const args: string[] = [
    "--output-format",
    "stream-json",
    "--verbose",
    "--input-format",
    "stream-json",
  ];
  if (request.maxTurns !== undefined) {
    args.push("--max-turns", String(request.maxTurns));
  }
  args.push("--permission-prompt-tool", "stdio");
  if (resuming) {
    args.push(`--resume=${sessionId}`);
  }
  if (request.allowedTools !== undefined && request.allowedTools.length > 0) {
    args.push("--allowedTools", request.allowedTools.join(","));
  }
  if (disallowed.length > 0) {
    args.push("--disallowedTools", disallowed.join(","));
  }
  args.push("--tools", request.tools === undefined ? "default" : request.tools.join(","));
  args.push(`--setting-sources=${(request.settingSources ?? cliSettingSources()).join(",")}`);
  if (request.model !== undefined && request.model.trim() !== "") {
    args.push("--model", request.model);
  }
  args.push("--permission-mode", permissionMode);
  if (allowBypass()) {
    args.push("--allow-dangerously-skip-permissions");
  }
  args.push("--include-partial-messages");
  if (!resuming) {
    args.push(`--session-id=${sessionId}`);
  }
  // The CLI reads the queued prompt from its input rather than from the command
  // line, and the trailing empty argument is the placeholder the SDK passes in
  // place of one.
  args.push("--replay-user-messages", "");
  args.push("--settings", JSON.stringify(hookSettings(resuming)));
  return args;
}

/** The option ids the carried adapter offers a choice under. */
const OPTION_ID = Object.freeze({
  allowOnce: "allow-once",
  allowWithUpdates: "allow-with-updates",
  allowSkillExact: "allow-skill-exact",
  allowSkillPrefix: "allow-skill-prefix",
  reject: "reject",
});

/** One choice a client can select, and what the CLI is told when it does. */
interface Choice {
  readonly optionId: string;
  readonly name: string;
  readonly kind: string;
}

/** Where each kind of answer belongs in a list a person reads: allowing first. */
const OPTION_ORDER: Readonly<Record<string, number>> = Object.freeze({
  allow_once: 0,
  allow_always: 1,
  reject_once: 3,
  reject_always: 3,
});

function ordered(options: readonly Choice[]): Choice[] {
  return [...options].sort(
    (left, right) => (OPTION_ORDER[left.kind] ?? 2) - (OPTION_ORDER[right.kind] ?? 2),
  );
}

function allowOnce(name = "Yes"): Choice {
  return { optionId: OPTION_ID.allowOnce, name, kind: "allow_once" };
}

function allowWithUpdates(name: string): Choice {
  return { optionId: OPTION_ID.allowWithUpdates, name, kind: "allow_always" };
}

function reject(name = "No"): Choice {
  return { optionId: OPTION_ID.reject, name, kind: "reject_once" };
}

function plainString(value: unknown): string | undefined {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : undefined;
}

/** A durable suggestion bundle, when every update in it is one this worker can read. */
function durableChangeSet(suggestions: unknown, forcedAsk: boolean): unknown[] | undefined {
  if (forcedAsk || !Array.isArray(suggestions) || suggestions.length === 0) {
    return undefined;
  }
  const destinations = new Set([
    "session",
    "cliArg",
    "userSettings",
    "projectSettings",
    "localSettings",
  ]);
  const behaviors = new Set(["allow", "deny", "ask"]);
  const modes = new Set(["default", "acceptEdits", "bypassPermissions", "plan", "dontAsk", "auto"]);
  const known = suggestions.every((update) => {
    const record = recordOf(update);
    if (record === undefined || !destinations.has(stringAt(record, "destination") ?? "")) {
      return false;
    }
    const type = stringAt(record, "type");
    if (type === "addRules" || type === "replaceRules" || type === "removeRules") {
      const rules = arrayAt(record, "rules");
      return (
        (type === "replaceRules" || rules.length > 0) &&
        rules.every((rule) => plainString(stringAt(rule, "toolName")) !== undefined) &&
        behaviors.has(stringAt(record, "behavior") ?? "")
      );
    }
    if (type === "setMode") {
      return modes.has(stringAt(record, "mode") ?? "");
    }
    if (type === "addDirectories" || type === "removeDirectories") {
      const directories = arrayAt(record, "directories");
      return (
        directories.length > 0 &&
        directories.every((one) => plainString(one as string) !== undefined)
      );
    }
    return false;
  });
  // Snapshotted, because the label a person approved and the effect the CLI is
  // told must not diverge through a later edit of the same payload.
  return known ? (JSON.parse(JSON.stringify(suggestions)) as unknown[]) : undefined;
}

/** The rules one change set adds, flattened for the label builders. */
function changeSetRules(updates: readonly unknown[]): Json[] {
  return updates.flatMap((update) =>
    stringAt(update, "type") === "addRules"
      ? arrayAt(update, "rules").flatMap((rule) => {
          const record = recordOf(rule);
          return record === undefined ? [] : [record];
        })
      : [],
  );
}

function displayList(values: readonly string[]): string {
  if (values.join(", ").length > 50) {
    return "similar";
  }
  if (values.length === 1) {
    return values[0] ?? "";
  }
  if (values.length === 2) {
    return `${values[0]} and ${values[1]}`;
  }
  return `${values.slice(0, -1).join(", ")}, and ${values.at(-1)}`;
}

/**
 * The persistent-allow label a shell suggestion earns, when it earns one.
 *
 * The carried adapter's own rule: the option is offered only when every update
 * in the bundle is one the label can honestly describe. A bundle that mixes
 * paths and commands, or that this worker cannot spell, offers no persistent
 * choice at all rather than an inaccurate one.
 */
function shellSuggestionLabel(toolName: string, updates: readonly unknown[]): string | undefined {
  const representable = updates.every((update) => {
    const type = stringAt(update, "type");
    if (type === "addDirectories") {
      return stringAt(update, "destination") === "session";
    }
    if (type !== "addRules" || stringAt(update, "behavior") !== "allow") {
      return false;
    }
    return arrayAt(update, "rules").every((rule) => {
      const named = stringAt(rule, "toolName");
      return (
        (named === toolName || named === "Read") &&
        plainString(stringAt(rule, "ruleContent")) !== undefined
      );
    });
  });
  if (!representable) {
    return undefined;
  }
  const rules = changeSetRules(updates);
  const readPaths = rules
    .filter((rule) => stringAt(rule, "toolName") === "Read")
    .flatMap((rule) => {
      const content = stringAt(rule, "ruleContent")?.replace(/\/\*\*$/u, "");
      return content === undefined || content === "" ? [] : [content];
    });
  const commands = [
    ...new Set(
      rules
        .filter((rule) => stringAt(rule, "toolName") === toolName)
        .flatMap((rule) => {
          const content = stringAt(rule, "ruleContent");
          if (content === undefined || content === "") {
            return [];
          }
          return [content.endsWith(":*") ? content.slice(0, -2) : content];
        }),
    ),
  ];
  const directories = updates.flatMap((update) =>
    stringAt(update, "type") === "addDirectories"
      ? arrayAt(update, "directories").filter((one): one is string => typeof one === "string")
      : [],
  );
  const paths = [...directories, ...readPaths];
  if (paths.length === 0 && commands.length === 0) {
    return undefined;
  }
  if (commands.length === 0) {
    return `Yes, and always allow access to ${displayList(paths)} from this project`;
  }
  if (paths.length === 0) {
    return `Yes, and don't ask again for ${displayList(commands)} commands`;
  }
  return paths.length === 1 && commands.length === 1
    ? `Yes, and allow access to ${displayList(paths)} and ${displayList(commands)} commands`
    : `Yes, and allow ${displayList(paths)} access and ${displayList(commands)} commands`;
}

/** Whether every update in the bundle allows the prompted tool without restriction. */
function allowsToolOutright(updates: readonly unknown[], toolName: string): boolean {
  return (
    updates.length > 0 &&
    updates.every(
      (update) =>
        stringAt(update, "type") === "addRules" &&
        stringAt(update, "behavior") === "allow" &&
        arrayAt(update, "rules").length > 0 &&
        arrayAt(update, "rules").every(
          (rule) =>
            stringAt(rule, "toolName") === toolName && stringAt(rule, "ruleContent") === undefined,
        ),
    )
  );
}

interface ChoiceContext {
  readonly toolName: string;
  readonly displayName: string | undefined;
  readonly input: Json;
  readonly changeSet: readonly unknown[] | undefined;
  readonly persistent: boolean;
}

function withOptionalUpdate(
  changeSet: readonly unknown[] | undefined,
  updateName: string | undefined,
): Choice[] {
  const options = [allowOnce()];
  if (changeSet !== undefined && updateName !== undefined) {
    options.push(allowWithUpdates(updateName));
  }
  options.push(reject());
  return options;
}

/**
 * The choices one permission question offers, as the carried adapter offers them.
 *
 * A persistent choice appears only where the carried adapter validated one: a
 * suggestion bundle whose effect the label truthfully describes, a skill name,
 * a fetch host. Every other question offers allow-once and refuse.
 */
function permissionChoices(context: ChoiceContext): Choice[] {
  const { toolName, input, changeSet, persistent } = context;
  if (toolName === "Bash" || toolName === "PowerShell") {
    return ordered(
      withOptionalUpdate(
        changeSet,
        changeSet === undefined ? undefined : shellSuggestionLabel(toolName, changeSet),
      ),
    );
  }
  if (toolName === "WebFetch") {
    const url = plainString(input["url"]);
    if (url !== undefined && persistent) {
      try {
        const { hostname } = new URL(url);
        if (hostname !== "") {
          return ordered([
            allowOnce(),
            allowWithUpdates(`Yes, and don't ask again for ${hostname}`),
            reject(),
          ]);
        }
      } catch {
        // Input the adapter could not turn into a host offers no domain option.
      }
    }
    return ordered([allowOnce(), reject()]);
  }
  if (toolName === "Skill") {
    const skill = plainString(input["skill"]);
    const options = [allowOnce()];
    if (skill !== undefined && persistent) {
      options.push({
        optionId: OPTION_ID.allowSkillExact,
        name: `Yes, and don't ask again for ${skill}`,
        kind: "allow_always",
      });
      const space = skill.indexOf(" ");
      if (space > 0) {
        options.push({
          optionId: OPTION_ID.allowSkillPrefix,
          name: `Yes, and don't ask again for ${skill.slice(0, space)}:* commands`,
          kind: "allow_always",
        });
      }
    }
    options.push(reject());
    return ordered(options);
  }
  if (toolName === "EnterPlanMode") {
    return ordered([allowOnce("Yes, enter plan mode"), reject("No, start implementing now")]);
  }
  if (
    toolName === "Read" ||
    toolName === "Glob" ||
    toolName === "Grep" ||
    toolName === "Edit" ||
    toolName === "Write" ||
    toolName === "NotebookEdit" ||
    toolName === "SandboxNetworkAccess"
  ) {
    // The carried adapter builds a session-scoped label here from the exact
    // paths a bundle covers. This worker offers the persistent choice only for
    // a bundle whose own rules name the prompted tool without restriction,
    // which is the one case the label is true for whatever path was asked.
    const named =
      changeSet !== undefined && allowsToolOutright(changeSet, toolName)
        ? "Yes, during this session"
        : undefined;
    return ordered(withOptionalUpdate(changeSet, named));
  }
  const label = plainString(context.displayName) ?? toolName;
  if (toolName.startsWith("mcp__")) {
    const bundle =
      persistent && changeSet !== undefined && allowsToolOutright(changeSet, toolName)
        ? changeSet
        : undefined;
    return ordered(
      withOptionalUpdate(
        bundle,
        bundle === undefined ? undefined : `Yes, and don't ask again for ${label} commands`,
      ),
    );
  }
  if (persistent) {
    return ordered([
      allowOnce(),
      allowWithUpdates(`Yes, and don't ask again for ${label} commands`),
      reject(),
    ]);
  }
  return ordered([allowOnce(), reject()]);
}

/** One local-settings allow rule, as the carried adapter writes it. */
function localAllowRule(toolName: string, ruleContent?: string): unknown[] {
  return [
    {
      type: "addRules",
      rules: [{ toolName, ...(ruleContent === undefined ? {} : { ruleContent }) }],
      behavior: "allow",
      destination: "localSettings",
    },
  ];
}

/**
 * What the CLI is told, for the exact option a client selected.
 *
 * Only an authorized choice attaches updates, and only the ones that choice
 * stands for: an ordinary allow carries the original input and nothing else. An
 * option this worker did not offer, or cannot spell an effect for, grants
 * nothing.
 */
function permissionResult(
  optionId: string,
  context: ChoiceContext,
  toolUseId: string,
): Json | undefined {
  const allow = (updates?: readonly unknown[], permanent = false): Json => ({
    behavior: "allow",
    updatedInput: context.input,
    ...(updates === undefined ? {} : { updatedPermissions: [...updates] }),
    toolUseID: toolUseId,
    decisionClassification: permanent ? "user_permanent" : "user_temporary",
  });
  if (optionId === OPTION_ID.allowOnce) {
    return allow();
  }
  if (optionId === OPTION_ID.reject) {
    return {
      behavior: "deny",
      message: "User refused permission to run tool",
      toolUseID: toolUseId,
      decisionClassification: "user_reject",
    };
  }
  if (optionId === OPTION_ID.allowSkillExact || optionId === OPTION_ID.allowSkillPrefix) {
    const skill = plainString(context.input["skill"]);
    if (skill === undefined || skill.length > 1000) {
      return undefined;
    }
    if (optionId === OPTION_ID.allowSkillExact) {
      return allow(localAllowRule("Skill", skill), true);
    }
    const space = skill.indexOf(" ");
    return space > 0
      ? allow(localAllowRule("Skill", `${skill.slice(0, space)}:*`), true)
      : undefined;
  }
  if (optionId !== OPTION_ID.allowWithUpdates) {
    return undefined;
  }
  if (context.toolName === "WebFetch") {
    const url = plainString(context.input["url"]);
    if (url === undefined) {
      return undefined;
    }
    try {
      const { hostname } = new URL(url);
      return hostname === ""
        ? undefined
        : allow(localAllowRule("WebFetch", `domain:${hostname}`), true);
    } catch {
      return undefined;
    }
  }
  if (context.changeSet !== undefined) {
    return allow(context.changeSet, true);
  }
  // The generated bundle the carried adapter writes for a tool it has no
  // special rule for.
  return allow(localAllowRule(context.toolName), true);
}

/** One tool call, as activity: what the client is told it is and what it does. */
interface ToolInfo {
  readonly title: string;
  readonly kind: string;
  readonly content: Json[];
  readonly locations?: Json[];
}

/** A project-relative path for display, when the file is inside the workspace. */
function displayPath(filePath: string, cwd: string): string {
  const base = resolvePath(cwd);
  const file = resolvePath(filePath);
  if (file === base || file.startsWith(base + "/") || file.startsWith(base + "\\")) {
    return file.slice(base.length + 1) || filePath;
  }
  return filePath;
}

function textContent(text: string): Json {
  return { type: "content", content: { type: "text", text } };
}

function grepLabel(input: Json): string {
  let label = "grep";
  for (const flag of ["-i", "-n"]) {
    if (input[flag] === true) {
      label += ` ${flag}`;
    }
  }
  for (const flag of ["-A", "-B", "-C"]) {
    const value = numberAt(input, flag);
    if (value !== undefined) {
      label += ` ${flag} ${value}`;
    }
  }
  const mode = stringAt(input, "output_mode");
  if (mode === "files_with_matches") {
    label += " -l";
  } else if (mode === "count") {
    label += " -c";
  }
  const head = numberAt(input, "head_limit");
  if (head !== undefined) {
    label += ` | head -${head}`;
  }
  const glob = stringAt(input, "glob");
  if (glob !== undefined) {
    label += ` --include="${glob}"`;
  }
  const type = stringAt(input, "type");
  if (type !== undefined) {
    label += ` --type=${type}`;
  }
  if (input["multiline"] === true) {
    label += " -P";
  }
  const pattern = stringAt(input, "pattern");
  if (pattern !== undefined) {
    label += ` "${pattern}"`;
  }
  const path = stringAt(input, "path");
  if (path !== undefined) {
    label += ` ${path}`;
  }
  return label;
}

/**
 * What one tool use is, as the activity the client receives.
 *
 * The carried adapter's titles, kinds and locations, which is what decides the
 * activity a host shows and what a read-approving policy reads: `read` and
 * `search` are the kinds that decision is made from, so Read, Glob and Grep
 * keep them exactly.
 */
export function toolInfoOf(
  name: string,
  id: string,
  input: Json,
  cwd: string,
  terminalOutput: boolean,
): ToolInfo {
  if (name === "Agent" || name === "Task") {
    const prompt = stringAt(input, "prompt");
    return {
      title: stringAt(input, "description") ?? "Task",
      kind: "think",
      content: prompt === undefined ? [] : [textContent(prompt)],
    };
  }
  if (name === "Bash") {
    const command = stringAt(input, "command");
    const description = stringAt(input, "description");
    return {
      title: command ?? "Terminal",
      kind: "execute",
      content: terminalOutput
        ? [{ type: "terminal", terminalId: id }]
        : description === undefined
          ? []
          : [textContent(description)],
    };
  }
  if (name === "Read") {
    const file = stringAt(input, "file_path");
    const limit = numberAt(input, "limit");
    const offset = numberAt(input, "offset");
    let range = "";
    if (limit !== undefined && limit > 0) {
      range = ` (${offset ?? 1} - ${(offset ?? 1) + limit - 1})`;
    } else if (offset !== undefined) {
      range = ` (from line ${offset})`;
    }
    return {
      title: `Read ${file === undefined ? "File" : displayPath(file, cwd)}${range}`,
      kind: "read",
      locations: file === undefined ? [] : [{ path: file, line: offset ?? 1 }],
      content: [],
    };
  }
  if (name === "Write" || name === "Edit" || name === "NotebookEdit") {
    const key = name === "NotebookEdit" ? "notebook_path" : "file_path";
    const file = stringAt(input, key);
    const shown = file === undefined ? undefined : displayPath(file, cwd);
    if (name === "Write") {
      const content = stringAt(input, "content");
      return {
        title: shown === undefined ? "Preparing file…" : `Write ${shown}`,
        kind: "edit",
        content:
          file !== undefined
            ? [{ type: "diff", path: file, oldText: null, newText: content }]
            : content !== undefined
              ? [textContent(content)]
              : [],
        locations: file === undefined ? [] : [{ path: file }],
      };
    }
    const oldText = stringAt(input, "old_string");
    const newText = stringAt(input, "new_string");
    return {
      title: shown === undefined ? name : `${name === "Edit" ? "Edit" : "Edit"} ${shown}`,
      kind: "edit",
      content:
        file !== undefined && (oldText !== undefined || newText !== undefined)
          ? [{ type: "diff", path: file, oldText: oldText ?? null, newText: newText ?? "" }]
          : [],
      locations: file === undefined ? [] : [{ path: file }],
    };
  }
  if (name === "Glob") {
    const path = stringAt(input, "path");
    const pattern = stringAt(input, "pattern");
    let label = "Find";
    if (path !== undefined) {
      label += ` \`${path}\``;
    }
    if (pattern !== undefined) {
      label += ` \`${pattern}\``;
    }
    return {
      title: label,
      kind: "search",
      content: [],
      locations: path === undefined ? [] : [{ path }],
    };
  }
  if (name === "Grep") {
    return { title: grepLabel(input), kind: "search", content: [] };
  }
  if (name === "WebFetch") {
    const url = stringAt(input, "url");
    const prompt = stringAt(input, "prompt");
    return {
      title: url === undefined ? "Fetch" : `Fetch ${url}`,
      kind: "fetch",
      content: prompt === undefined ? [] : [textContent(prompt)],
    };
  }
  if (name === "WebSearch") {
    const query = stringAt(input, "query");
    return {
      title: query === undefined ? "Web search" : `Search "${query}"`,
      kind: "fetch",
      content: [],
    };
  }
  if (name === "TodoWrite") {
    const todos = arrayAt(input, "todos");
    return {
      title:
        todos.length === 0
          ? "Update TODOs"
          : `Update TODOs: ${todos.map((todo) => stringAt(todo, "content") ?? "").join(", ")}`,
      kind: "think",
      content: [],
    };
  }
  if (name === "ExitPlanMode") {
    const plan = stringAt(input, "plan");
    return {
      title: "Approve Plan",
      kind: "switch_mode",
      content: plan === undefined ? [] : [textContent(plan)],
    };
  }
  if (name === "Skill") {
    const skill = stringAt(input, "skill");
    return {
      title: skill === undefined ? "Load skill" : `Load skill: ${skill}`,
      kind: "other",
      content: [],
    };
  }
  if (name === QUESTION_TOOL) {
    const questions = arrayAt(input, "questions").flatMap((one) => {
      const text = stringAt(one, "question");
      return text === undefined ? [] : [text];
    });
    return {
      title:
        questions.length === 1
          ? (questions[0] ?? "Asking for your input")
          : "Asking for your input",
      kind: "other",
      content: questions.map((text) => textContent(text)),
    };
  }
  return { title: name === "" ? "Unknown Tool" : name, kind: "other", content: [] };
}

/** One tool use the client is told about, as the carried adapter states it. */
function toolCallUpdate(
  name: string,
  id: string,
  input: Json,
  cwd: string,
  terminalOutput: boolean,
): Json {
  const info = toolInfoOf(name, id, input, cwd, terminalOutput);
  return {
    sessionUpdate: "tool_call",
    toolCallId: id,
    rawInput: input,
    status: "pending",
    title: info.title,
    kind: info.kind,
    content: info.content,
    ...(info.locations === undefined || info.locations.length === 0
      ? {}
      : { locations: info.locations }),
    _meta: { claudeCode: { toolName: name } },
  };
}

/** The text a tool result carried, as the client's own content blocks. */
function resultContent(content: unknown): Json[] {
  if (typeof content === "string") {
    return content === "" ? [] : [textContent(content)];
  }
  if (!Array.isArray(content)) {
    return [];
  }
  return content.flatMap((block) => {
    const type = stringAt(block, "type");
    if (type === "text") {
      const text = stringAt(block, "text");
      return text === undefined || text === "" ? [] : [textContent(text)];
    }
    if (type === "image") {
      const source = objectAt(block, "source");
      const data = stringAt(source, "data");
      const media = stringAt(source, "media_type");
      return data === undefined || media === undefined
        ? []
        : [{ type: "content", content: { type: "image", data, mimeType: media } }];
    }
    return [];
  });
}

/** The display spelling of a context-window hint, as the CLI persists it. */
const CONTEXT_HINT = /\[(\d+m)\]$/i;
/** The same hint in the id-suffix spelling the catalog uses. */
const CONTEXT_HINT_SUFFIX = /-(\d+m)$/i;

/** A model string with its context-window hint removed, in either spelling. */
function strippedHints(value: string): string {
  return value.replace(/\[\d+m\]/gi, "").replace(CONTEXT_HINT_SUFFIX, "");
}

/**
 * One model id, in the one spelling two ids are compared in.
 *
 * The CLI persists a display spelling (`opus[1m]`) and reports an id spelling
 * (`claude-opus-5-6-1m`) for the same model. The hint itself is kept: the bare
 * and the 1M model are different models with different windows.
 */
function canonicalModelId(value: string): string {
  return value.trim().toLowerCase().replace(CONTEXT_HINT_SUFFIX, "[$1]");
}

function contextHintOf(value: string): string | undefined {
  return canonicalModelId(value).match(CONTEXT_HINT)?.[1];
}

const FAMILY_VERSION = /\b(\d+)(?:[-.](\d+))?\b/;

function familyVersion(value: string): string | undefined {
  const match = strippedHints(value).match(FAMILY_VERSION);
  if (match === null) {
    return undefined;
  }
  return match[2] === undefined ? match[1] : `${match[1]}.${match[2]}`;
}

/** Whether a preference and a catalog row name the same model generation. */
function sameFamilyVersion(preference: string, candidate: CatalogModel): boolean {
  const preferred = familyVersion(preference);
  if (preferred === undefined) {
    return true;
  }
  const version =
    familyVersion(candidate.value) ??
    familyVersion(candidate.displayName) ??
    familyVersion(candidate.description);
  return version === undefined || version === preferred;
}

function modelTokens(preference: string): { tokens: string[]; hint: string | undefined } {
  const lower = preference.trim().toLowerCase();
  const hint = lower.match(CONTEXT_HINT)?.[1];
  const tokens = lower
    .replace(CONTEXT_HINT, " $1 ")
    .split(/[^a-z0-9]+/)
    .filter((token) => token !== "")
    .map((token) => {
      if (token === "opusplan") {
        return "opus";
      }
      return token === "best" || token === "default" ? "" : token;
    })
    .filter((token) => token !== "" && token !== "claude")
    .filter((token) => /[a-z]/.test(token) || token.endsWith("m"));
  return { tokens, hint };
}

function modelScore(
  model: CatalogModel,
  tokens: readonly string[],
  hint: string | undefined,
): number {
  const haystack = `${model.value} ${model.displayName}`.toLowerCase();
  let score = 0;
  let matchedBeyondHint = false;
  for (const token of tokens) {
    if (haystack.includes(token)) {
      if (token !== hint) {
        matchedBeyondHint = true;
      }
      score += token === hint ? 3 : 1;
    }
  }
  return hint !== undefined && !matchedBeyondHint ? 0 : score;
}

/**
 * The catalog row one stated preference names, as the carried adapter resolves it.
 *
 * This is what keeps a conversation whose saved model the installed CLI no
 * longer offers reopenable: a retired id lands on the row that still describes
 * it rather than refusing the selection. The tiers are the adapter's own —
 * exact id or display name, the alias's resolved id, a substring whose context
 * lane agrees, then a scored token match within the same model generation.
 */
export function resolveModelPreference(
  models: readonly CatalogModel[],
  preference: string,
): CatalogModel | undefined {
  const trimmed = preference.trim();
  if (trimmed === "") {
    return undefined;
  }
  const lower = trimmed.toLowerCase();
  const canonical = canonicalModelId(trimmed);
  const direct = models.find(
    (model) =>
      model.value === trimmed ||
      canonicalModelId(model.value) === canonical ||
      model.displayName.toLowerCase() === lower,
  );
  if (direct !== undefined) {
    return direct;
  }
  const resolves = (model: CatalogModel): boolean =>
    model.resolvedModel !== undefined && canonicalModelId(model.resolvedModel) === canonical;
  // The default row shares its resolution with whichever alias the CLI
  // recommends, so a named pin lands on that alias rather than on "default".
  const resolved =
    models.find((model) => model.value !== "default" && resolves(model)) ?? models.find(resolves);
  if (resolved !== undefined) {
    return resolved;
  }
  const hint = contextHintOf(trimmed);
  const substring = models.find((model) => {
    if (!sameFamilyVersion(trimmed, model) || contextHintOf(model.value) !== hint) {
      return false;
    }
    const value = model.value.toLowerCase();
    const display = model.displayName.toLowerCase();
    return value.includes(lower) || display.includes(lower) || lower.includes(value);
  });
  if (substring !== undefined) {
    return substring;
  }
  const { tokens, hint: tokenHint } = modelTokens(trimmed);
  if (tokens.length === 0) {
    return undefined;
  }
  let best: CatalogModel | undefined;
  let bestScore = 0;
  for (const model of models) {
    if (!sameFamilyVersion(trimmed, model)) {
      continue;
    }
    const score = modelScore(model, tokens, tokenHint);
    if (score > 0 && (best === undefined || score > bestScore)) {
      best = model;
      bestScore = score;
    }
  }
  return best;
}

/**
 * The catalog row a resumed session's live model is, as the adapter maps it.
 *
 * The CLI restores a resumed conversation's model from its transcript and
 * reports the concrete api id. A model no row names is kept verbatim rather
 * than replaced, so the session's own bookkeeping stays truthful about what it
 * runs.
 */
export function matchResumedModel(models: readonly CatalogModel[], live: string): CatalogModel {
  const canonical = canonicalModelId(live);
  const fallback = models.find((model) => model.value === "default");
  const fallbackResolved =
    fallback?.resolvedModel === undefined ? undefined : canonicalModelId(fallback.resolvedModel);
  if (fallback !== undefined && fallbackResolved === canonical) {
    return fallback;
  }
  const exact = models.find(
    (model) =>
      model.resolvedModel !== undefined && canonicalModelId(model.resolvedModel) === canonical,
  );
  if (exact !== undefined) {
    return exact;
  }
  if (
    fallback !== undefined &&
    fallbackResolved !== undefined &&
    strippedHints(fallbackResolved) === strippedHints(canonical)
  ) {
    return fallback;
  }
  return (
    resolveModelPreference(models, live) ?? {
      value: live,
      displayName: live,
      description: "",
      supportsEffort: false,
      supportedEffortLevels: [],
    }
  );
}

/**
 * The catalog restricted to a person's own `availableModels`, as documented.
 *
 * The default row is never restricted, an entry the settings redirect is
 * offered under the target it redirects to, and an entry no reported model
 * resembles is still offered — those are the deployments that name a model the
 * catalog does not describe.
 */
export function applyAvailableModels(
  reported: readonly CatalogModel[],
  allowlist: readonly string[],
  overrides: Readonly<Record<string, string>> | undefined,
): CatalogModel[] {
  const fallback = reported.find((model) => model.value === "default") ?? {
    value: "default",
    displayName: "Default",
    description: "",
    supportsEffort: false,
    supportedEffortLevels: [],
  };
  const offered: CatalogModel[] = [fallback];
  const seen = new Set<string>([fallback.value]);
  const named = reported.filter((model) => model.value !== "default");
  for (const entry of allowlist) {
    const trimmed = entry.trim();
    if (trimmed === "" || seen.has(trimmed)) {
      continue;
    }
    const effective = overrides?.[trimmed] ?? trimmed;
    if (seen.has(effective)) {
      continue;
    }
    const match = resolveModelPreference(named, trimmed);
    offered.push(
      match === undefined
        ? {
            value: effective,
            displayName: trimmed,
            description: "",
            supportsEffort: false,
            supportedEffortLevels: [],
          }
        : { ...match, value: effective },
    );
    seen.add(effective);
  }
  return offered;
}

/** `low` and `very_high` as a person reads them in a selector. */
function titled(value: string): string {
  return value
    .split(/[_-]/)
    .map((part) => (part === "" ? part : part.charAt(0).toUpperCase() + part.slice(1)))
    .join(" ");
}

/**
 * The selectors XMD reads: `model` by category and effort by `thought_level`.
 *
 * The effort selector exists only while the selected model reports levels for
 * it, which is the carried adapter's own rule, and a session running a model
 * outside its offered list still names that model as its current value so a
 * reopened conversation reads a value its selector offers.
 */
function configOptions(session: Session): Json[] {
  const models: Json[] = session.offered.map((model) => {
    if (model.value === "default") {
      const resolved = model.resolvedModel;
      const alias =
        resolved === undefined
          ? undefined
          : session.offered.find(
              (one) => one.value !== "default" && one.resolvedModel === resolved,
            );
      return {
        value: model.value,
        name: model.displayName,
        ...(resolved === undefined
          ? { description: model.description }
          : { description: alias?.displayName ?? resolved }),
      };
    }
    return { value: model.value, name: model.displayName, description: model.description };
  });
  if (!session.offered.some((model) => model.value === session.model)) {
    models.unshift({ value: session.model, name: session.model, description: "" });
  }
  const options: Json[] = [
    {
      id: MODEL_CONFIG_ID,
      name: "Model",
      description: "AI model to use",
      category: "model",
      type: "select",
      currentValue: session.model,
      options: models,
    },
  ];
  const current =
    session.reported.find((model) => model.value === session.model) ??
    session.offered.find((model) => model.value === session.model);
  const levels = current?.supportsEffort === true ? current.supportedEffortLevels : [];
  if (levels.length > 0) {
    const valid = session.effort === EFFORT_DEFAULT || levels.includes(session.effort);
    options.push({
      id: EFFORT_CONFIG_ID,
      name: "Effort",
      description: "Available effort levels for this model",
      category: "thought_level",
      type: "select",
      currentValue: valid ? session.effort : EFFORT_DEFAULT,
      options: [
        { value: EFFORT_DEFAULT, name: "Default" },
        ...levels.map((level) => ({ value: level, name: titled(level) })),
      ],
    });
  }
  return options;
}

/** What the flag layer is told about effort: a cleared level is explicit. */
function flagEffort(value: string): unknown {
  return value === EFFORT_DEFAULT ? null : value;
}

/**
 * How the host's `claude` is started, on each platform.
 *
 * The shared Windows rules apply: a `.exe` or `.com` is started directly, and
 * everything else goes through the command processor, which is how the vendored
 * runtime starts the same shim for a carried adapter.
 */
export function claudeVector(
  executable: string,
  args: readonly string[],
  host: LaunchHost,
): LaunchVector {
  return hostAgentVector(executable, [...args], host, "Claude");
}

/**
 * Serve one Claude conversation per ACP session, over this process's streams.
 *
 * `build` is the XMD release the worker belongs to; a reader of a session record
 * needs the program that actually spoke, and the title says which backend it
 * drove.
 */
export function* runClaudeBridge(build: string): Operation<void> {
  const dialect = claudeDialect();
  const sessions = new Map<string, Session>();
  const scope: Scope = yield* useScope();
  let support: ClientSupport = { form: false, url: false, terminalOutput: false };
  let acp: Peer | undefined;

  function update(session: Session, body: Json): void {
    acp?.notify("session/update", { sessionId: session.sessionId, update: body });
  }

  function sessionOf(params: Json): Session {
    const id = stringAt(params, "sessionId") ?? "";
    const session = sessions.get(id);
    if (session === undefined) {
      throw new Refusal(-32002, `Resource not found: ${id}`);
    }
    return session;
  }

  /**
   * Report that the backend dispatched the prompt this turn queued.
   *
   * Once per turn, and never for a command the CLI answers without reaching a
   * model: a client deferring durable state waits for exactly this, and a
   * local-only command materializes nothing.
   */
  function accepted(session: Session, uuid: string | undefined): void {
    const turn = session.turn;
    if (turn === undefined || turn.published || turn.localOnly) {
      return;
    }
    if (uuid !== undefined && uuid !== turn.promptUuid) {
      return;
    }
    turn.published = true;
    update(session, {
      sessionUpdate: "session_info_update",
      _meta: { [MATERIALIZATION]: { state: "accepted" } },
    });
  }

  /** Confirm one compaction, once per boundary, for the turn that saw it. */
  function compacted(session: Session, id: string): void {
    const seen = session.turn?.compactions;
    if (seen !== undefined) {
      if (seen.has(id)) {
        return;
      }
      seen.add(id);
    }
    update(session, { sessionUpdate: "compaction_update", compactionId: id, status: "completed" });
  }

  /** Report what the backend says the conversation now occupies. */
  function reportContext(session: Session): void {
    update(session, {
      sessionUpdate: "usage_update",
      used: session.contextUsed,
      size: session.contextWindow,
    });
  }

  /**
   * Ask the client to decide one thing the CLI asked about a turn.
   *
   * Nobody is asked when nobody is waiting: a turn this worker has no prompt
   * for, or one already cancelled. A client that refuses, errs or cancels
   * reaches the same answer — no decision — which every caller turns into the
   * carried adapter's own fail-safe rather than into an approval.
   */
  function* decided(
    session: Session,
    request: Json,
    options: readonly Choice[],
  ): Operation<string | undefined> {
    const peer = acp;
    const turn = session.turn;
    if (peer === undefined || turn === undefined || turn.cancelled) {
      return undefined;
    }
    try {
      const answer = yield* peer.request("session/request_permission", {
        ...request,
        sessionId: session.sessionId,
        options: options.map((option) => ({ ...option })),
      });
      const outcome = objectAt(answer, "outcome") ?? {};
      if (stringAt(outcome, "outcome") !== "selected") {
        return undefined;
      }
      const selected = stringAt(outcome, "optionId");
      return options.some((option) => option.optionId === selected) ? selected : undefined;
    } catch {
      // A client that could not be asked decided nothing, and a turn that keeps
      // running on an unanswered request is worse than one that does not.
      return undefined;
    }
  }

  /** One permission question, under the heading and content the adapter states. */
  function presentation(context: ChoiceContext, session: Session, request: Json): Json {
    const toolUseId = stringAt(request, "tool_use_id") ?? "";
    const info = toolInfoOf(
      context.toolName,
      toolUseId,
      context.input,
      session.cwd,
      support.terminalOutput,
    );
    const host =
      context.toolName === "SandboxNetworkAccess" ? plainString(context.input["host"]) : undefined;
    const computerUse = context.toolName.startsWith("mcp__computer-use__");
    const subject = host ?? (computerUse ? plainString(context.displayName) : undefined);
    const content =
      (host !== undefined || computerUse) && info.content.length === 0
        ? [textContent(`\`\`\`json\n${JSON.stringify(context.input, null, 2)}\n\`\`\``)]
        : info.content;
    const shell =
      context.toolName === "Bash" || context.toolName === "PowerShell"
        ? (plainString(context.input["description"]) ?? context.toolName)
        : undefined;
    const title = shell ?? subject ?? info.title;
    const heading = context.toolName === "EnterPlanMode" ? "Ready to code?" : title;
    const reason = plainString(stringAt(request, "decision_reason"));
    const blocked = plainString(stringAt(request, "blocked_path"));
    const locations = [...(info.locations ?? [])];
    if (blocked !== undefined && !locations.some((one) => stringAt(one, "path") === blocked)) {
      locations.push({ path: blocked });
    }
    return {
      toolCall: {
        toolCallId: toolUseId,
        name: context.toolName,
        status: "pending",
        rawInput: context.input,
        kind: info.kind,
        title,
        content,
        ...(locations.length === 0 ? {} : { locations }),
      },
      _meta: {
        permission: {
          version: 1,
          title: heading,
          ...(reason === undefined ? {} : { description: `Reason: ${reason}` }),
        },
      },
    };
  }

  /**
   * Present the question tool as a form, and answer it with what was typed.
   *
   * A client that declined answers the question with no answers at all, which
   * the tool reads as a person skipping it. Anything else — a cancelled form, a
   * client that could not present one — grants no tool use.
   */
  function* askedQuestions(
    session: Session,
    request: Json,
    input: Json,
  ): Operation<Json | undefined> {
    const peer = acp;
    const questions = arrayAt(input, "questions").filter(
      (one) => stringAt(one, "question") !== undefined && arrayAt(one, "options").length > 0,
    );
    if (peer === undefined || questions.length === 0) {
      return undefined;
    }
    const properties: Json = {};
    questions.forEach((question, index) => {
      const options = arrayAt(question, "options").flatMap((option) => {
        const label = stringAt(option, "label");
        if (label === undefined) {
          return [];
        }
        const description = stringAt(option, "description");
        return [
          {
            const: label,
            title: label,
            ...(description === undefined || description === "" ? {} : { description }),
          },
        ];
      });
      const header = stringAt(question, "header");
      const prompt = stringAt(question, "question");
      const described = questions.length === 1 ? undefined : prompt;
      properties[`question_${index}`] =
        booleanAt(question, "multiSelect") === true
          ? {
              type: "array",
              ...(header === undefined || header === "" ? {} : { title: header }),
              ...(described === undefined ? {} : { description: described }),
              items: { anyOf: options },
            }
          : {
              type: "string",
              ...(header === undefined || header === "" ? {} : { title: header }),
              ...(described === undefined ? {} : { description: described }),
              oneOf: options,
            };
      properties[`question_${index}_custom`] = {
        type: "string",
        title: "Other",
        description: "Type your own answer instead of choosing an option above (optional).",
        _meta: {
          _askUserQuestionCustomAnswer: { questionId: `question_${index}`, isCustomAnswer: true },
        },
      };
    });
    let answer: Json;
    try {
      answer = yield* peer.request("elicitation/create", {
        mode: "form",
        sessionId: session.sessionId,
        toolCallId: stringAt(request, "tool_use_id") ?? "",
        message:
          questions.length === 1
            ? (stringAt(questions[0], "question") ?? "")
            : "Please answer the following questions.",
        requestedSchema: { type: "object", properties },
      });
    } catch {
      return undefined;
    }
    const action = stringAt(answer, "action");
    if (action === "decline") {
      return { ...input, answers: {} };
    }
    if (action !== "accept") {
      return undefined;
    }
    const content = objectAt(answer, "content") ?? {};
    const answers: Json = {};
    questions.forEach((question, index) => {
      const asked = stringAt(question, "question") ?? "";
      const custom = content[`question_${index}_custom`];
      if (typeof custom === "string" && custom.trim() !== "") {
        answers[asked] = custom.trim();
        return;
      }
      const value: unknown = content[`question_${index}`];
      if (value === undefined || value === null) {
        return;
      }
      const text = Array.isArray(value) ? value.join(", ") : String(value);
      if (text !== "") {
        answers[asked] = text;
      }
    });
    return { ...input, answers };
  }

  /**
   * Decide one tool use the CLI asked permission for, and tell the CLI.
   *
   * The CLI is told the decision a client selected and nothing else. A question
   * this worker cannot route, or an option whose effect it cannot spell, is
   * refused with the carried adapter's own words — refusing grants nothing,
   * while answering with an invented allowance would grant everything.
   */
  function* permission(session: Session, requestId: string, request: Json): Operation<void> {
    const cli = session.cli;
    const toolName = stringAt(request, "tool_name") ?? "";
    const input = objectAt(request, "input") ?? {};
    const toolUseId = stringAt(request, "tool_use_id") ?? "";
    if (toolName === QUESTION_TOOL) {
      const answered = yield* askedQuestions(session, request, input);
      if (answered === undefined) {
        cli.refuse(requestId, ABORTED);
        return;
      }
      cli.answer(requestId, {
        behavior: "allow",
        updatedInput: answered,
        toolUseID: toolUseId,
        decisionClassification: "user_temporary",
      });
      return;
    }
    const context: ChoiceContext = {
      toolName,
      displayName: stringAt(request, "display_name"),
      input,
      changeSet: durableChangeSet(
        request["permission_suggestions"],
        stringAt(request, "matched_ask_rule") !== undefined,
      ),
      persistent: stringAt(request, "matched_ask_rule") === undefined,
    };
    const options = permissionChoices(context);
    const selected = yield* decided(session, presentation(context, session, request), options);
    const result =
      selected === undefined ? undefined : permissionResult(selected, context, toolUseId);
    if (result === undefined) {
      cli.refuse(requestId, ABORTED);
      return;
    }
    cli.answer(requestId, result);
  }

  /** The text blocks one streamed message already delivered, by position. */
  function deliver(session: Session, index: number, type: "text" | "thinking", text: string): void {
    const existing = session.streamed.find((block) => block.index === index && block.type === type);
    if (existing === undefined) {
      session.streamed.push({ index, type, text });
      return;
    }
    existing.text += text;
  }

  /** What one consolidated message still has to say, beyond what streamed. */
  function remaining(
    session: Session,
    index: number,
    type: "text" | "thinking",
    text: string,
  ): string {
    const streamed = session.streamed.find((block) => block.index === index && block.type === type);
    if (streamed === undefined) {
      return text;
    }
    return text.startsWith(streamed.text) ? text.slice(streamed.text.length) : text;
  }

  function reportText(session: Session, type: "text" | "thinking", text: string): void {
    if (text === "") {
      return;
    }
    const turn = session.turn;
    if (turn !== undefined && type === "text") {
      turn.deliveredText = true;
    }
    update(session, {
      sessionUpdate: type === "text" ? "agent_message_chunk" : "agent_thought_chunk",
      content: { type: "text", text },
    });
  }

  /** One assistant message the CLI consolidated, as the client's own updates. */
  function assistantMessage(session: Session, frame: Json): void {
    const message = objectAt(frame, "message") ?? {};
    const topLevel = frame["parent_tool_use_id"] == null;
    const model = stringAt(message, "model");
    if (topLevel && model !== undefined && model !== "<synthetic>") {
      session.lastModel = model;
      const usage = objectAt(message, "usage");
      if (usage !== undefined) {
        session.contextUsed =
          finiteCount(usage["input_tokens"]) +
          finiteCount(usage["output_tokens"]) +
          finiteCount(usage["cache_read_input_tokens"]) +
          finiteCount(usage["cache_creation_input_tokens"]);
      }
    }
    const turn = session.turn;
    if (topLevel && turn !== undefined) {
      const uuid = stringAt(frame, "uuid");
      if (uuid !== undefined) {
        turn.latestAssistantUuid = uuid;
      }
    }
    arrayAt(message, "content").forEach((block, index) => {
      const type = stringAt(block, "type");
      if (type === "text" || type === "thinking") {
        const text = stringAt(block, type === "text" ? "text" : "thinking") ?? "";
        reportText(session, type, remaining(session, index, type, text));
        return;
      }
      if (type !== "tool_use") {
        return;
      }
      const id = stringAt(block, "id");
      const name = stringAt(block, "name");
      if (id === undefined || name === undefined || session.emitted.has(id)) {
        return;
      }
      session.emitted.add(id);
      update(
        session,
        toolCallUpdate(
          name,
          id,
          objectAt(block, "input") ?? {},
          session.cwd,
          support.terminalOutput,
        ),
      );
    });
    session.streamed.length = 0;
  }

  /** One partial message event, as live text. */
  function streamEvent(session: Session, frame: Json): void {
    if (frame["parent_tool_use_id"] != null) {
      return;
    }
    const event = objectAt(frame, "event") ?? {};
    const type = stringAt(event, "type");
    if (type === "message_start") {
      const id = stringAt(objectAt(event, "message"), "id");
      if (id !== session.streamMessageId) {
        session.streamMessageId = id;
        session.streamed.length = 0;
      }
      return;
    }
    if (type !== "content_block_delta") {
      return;
    }
    const index = numberAt(event, "index") ?? 0;
    const delta = objectAt(event, "delta") ?? {};
    const kind = stringAt(delta, "type");
    if (kind === "text_delta") {
      const text = stringAt(delta, "text") ?? "";
      deliver(session, index, "text", text);
      reportText(session, "text", text);
      return;
    }
    if (kind === "thinking_delta") {
      const text = stringAt(delta, "thinking") ?? "";
      deliver(session, index, "thinking", text);
      reportText(session, "thinking", text);
    }
  }

  /** One user frame: the replayed echo of a prompt, or a tool's own result. */
  function userMessage(session: Session, frame: Json): void {
    accepted(session, stringAt(frame, "uuid"));
    for (const entry of arrayAt(objectAt(frame, "message"), "content")) {
      const block = recordOf(entry) ?? {};
      const id = stringAt(block, "tool_use_id");
      if (stringAt(block, "type") !== "tool_result" || id === undefined) {
        continue;
      }
      update(session, {
        sessionUpdate: "tool_call_update",
        toolCallId: id,
        status: booleanAt(block, "is_error") === true ? "failed" : "completed",
        content: resultContent(block["content"]),
      });
    }
  }

  /** One `system` frame: compaction state, and nothing else this worker reads. */
  function systemFrame(session: Session, frame: Json): void {
    const subtype = stringAt(frame, "subtype");
    if (subtype === "status") {
      const status = stringAt(frame, "status");
      const result = stringAt(frame, "compact_result");
      if (status === "compacting") {
        if (!session.compacting) {
          session.compactionSequence += 1;
          session.compactionId = `compaction:${session.compactionSequence}`;
          session.compactionHadBoundary = false;
        }
        session.compacting = true;
        return;
      }
      if (result === "success" && session.compacting) {
        session.compacting = false;
        if (session.compactionId !== undefined) {
          compacted(session, session.compactionId);
        }
        return;
      }
      if (result === "failed") {
        session.compacting = false;
        session.compactionId = undefined;
        return;
      }
      if (session.compacting) {
        session.compacting = false;
        if (!session.compactionHadBoundary) {
          session.compactionId = undefined;
        }
      }
      return;
    }
    if (subtype !== "compact_boundary") {
      return;
    }
    const stated = stringAt(frame, "uuid");
    let boundary = stated !== undefined && stated.trim() !== "" ? stated : undefined;
    if (boundary === undefined) {
      session.compactionSequence += 1;
      boundary = `compaction:${session.compactionSequence}`;
    }
    if (session.compactionId === undefined || session.compactionHadBoundary) {
      session.compactionId = boundary;
    }
    compacted(session, session.compactionId);
    session.compactionHadBoundary = true;
    // A compaction frees occupancy without changing the window, so the client
    // is told the new reading rather than left showing the pre-compaction one.
    void scope.run(function* () {
      yield* readContextUsage(session);
      reportContext(session);
    });
  }

  /** One terminal result: this turn's usage, and how it ended. */
  function resultFrame(session: Session, frame: Json): void {
    const turn = session.turn;
    if (turn === undefined) {
      return;
    }
    const usage = objectAt(frame, "usage") ?? {};
    turn.measured = true;
    turn.usage = {
      inputTokens: turn.usage.inputTokens + finiteCount(usage["input_tokens"]),
      outputTokens: turn.usage.outputTokens + finiteCount(usage["output_tokens"]),
      cachedReadTokens: turn.usage.cachedReadTokens + finiteCount(usage["cache_read_input_tokens"]),
      cachedWriteTokens:
        turn.usage.cachedWriteTokens + finiteCount(usage["cache_creation_input_tokens"]),
    };
    const reading = normalizeModelUsage(objectAt(frame, "modelUsage"));
    turn.modelUsage = addModelUsage(
      turn.modelUsage,
      modelUsageIncrement(reading, session.lastModelUsageReading),
    );
    session.lastModelUsageReading = reading;
    const window = numberAt(
      objectAt(objectAt(frame, "modelUsage"), session.lastModel ?? ""),
      "contextWindow",
    );
    if (window !== undefined && window > 0) {
      session.contextWindow = window;
    }
    const cost = numberAt(frame, "total_cost_usd");
    update(session, {
      sessionUpdate: "usage_update",
      used: session.contextUsed,
      size: session.contextWindow,
      ...(cost === undefined ? {} : { cost: { amount: cost, currency: "USD" } }),
    });
    turn.completed.resolve(frame);
  }

  function receive(session: Session, frame: Json): void {
    const type = stringAt(frame, "type");
    if (type === "system") {
      systemFrame(session, frame);
      return;
    }
    if (type === "command_lifecycle") {
      if (stringAt(frame, "state") === "started") {
        accepted(session, stringAt(frame, "command_uuid"));
      }
      return;
    }
    if (type === "assistant") {
      assistantMessage(session, frame);
      return;
    }
    if (type === "stream_event") {
      streamEvent(session, frame);
      return;
    }
    if (type === "user") {
      userMessage(session, frame);
      return;
    }
    if (type === "result") {
      resultFrame(session, frame);
    }
  }

  /** Read what the conversation occupies, as the CLI's own report states it. */
  function* readContextUsage(session: Session): Operation<void> {
    try {
      const usage = yield* session.cli.control("get_context_usage");
      const used = numberAt(usage, "usedTokens") ?? numberAt(usage, "used_tokens");
      const size = numberAt(usage, "rawMaxTokens");
      if (used !== undefined) {
        session.contextUsed = used;
      }
      if (size !== undefined && size > 0) {
        session.contextWindow = size;
      }
    } catch {
      // A reading the CLI could not answer is a reading this turn lacks, not a
      // reason to fail what asked for it.
    }
  }

  function* interrupt(session: Session): Operation<void> {
    try {
      yield* session.cli.control("interrupt");
    } catch {
      // A turn the CLI has already finished cannot be interrupted, and a
      // cancelled turn settles through its own result either way.
    }
  }

  /**
   * One conversation's CLI, started for this session and owned by this worker.
   *
   * The child belongs to the worker's own scope rather than to the request that
   * opened it, so the conversation outlives that request and nothing outlives
   * the worker. A turn still in flight when the worker ends is interrupted
   * before the child's input closes, because the CLI does not leave on its own
   * while a tool is running.
   *
   * The caller is handed what closes it, because a session that refuses to open
   * must not leave its CLI running for the rest of the worker's life.
   */
  function* startCli(
    cwd: string,
    args: readonly string[],
    environment: Readonly<Record<string, string>> | undefined,
    handlers: CliHandlers,
    quiesce: () => Operation<void>,
  ): Operation<StartedCli> {
    const ready = withResolvers<Cli>();
    const executable = process.env["CLAUDE_CODE_EXECUTABLE"] ?? "claude";
    const running = scope.run(function* () {
      try {
        const child = yield* useHostAgent(claudeVector(executable, args, currentLaunchHost()), {
          cwd,
          env: {
            ...process.env,
            ...environment,
            // The CLI reports a conversation's own idle and running state only
            // when it is asked to, and this worker reads those frames.
            CLAUDE_CODE_EMIT_SESSION_STATE_EVENTS: "1",
          },
          quiesce,
        });
        ready.resolve(yield* useCli(child, handlers));
      } catch (error) {
        ready.reject(error instanceof Error ? error : new Error(String(error)));
        return;
      }
      yield* suspend();
    });
    try {
      return { cli: yield* ready.operation, close: () => running.halt() };
    } catch (error) {
      // A CLI that never answered is still a CLI that was started.
      yield* running.halt();
      throw error;
    }
  }

  /** What the CLI reports the conversation occupies, or nothing it could read. */
  function* contextReport(cli: Cli): Operation<Json | undefined> {
    try {
      return yield* cli.control("get_context_usage");
    } catch {
      // Best effort: a report the CLI could not answer leaves every caller on
      // the reading it already had, which is what the carried adapter does.
      return undefined;
    }
  }

  /**
   * Open one conversation: start its CLI, confirm its identity, read its catalog.
   *
   * A fresh conversation names its own session, and a reopened one is the exact
   * session the client named — the CLI is asked to resume that id and nothing
   * is answered until a `SessionStart` hook reports it back. That is the one
   * confirmation the carried adapter accepts, and it is why a conversation can
   * move between this worker and the carried archive.
   */
  function* openSession(params: Json, resuming: boolean): Operation<Json> {
    const cwd = stringAt(params, "cwd") ?? process.cwd();
    const settings = yield* resolveSettings(cwd);
    if (settings.disableAllHooks) {
      throw new Refusal(-32603, "Claude SessionStart confirmation requires hooks to be enabled");
    }
    const request = sessionRequestOf(params);
    const sessionId = resuming ? (stringAt(params, "sessionId") ?? "") : randomUUID();
    if (sessionId === "") {
      throw new Refusal(-32602, "Invalid params");
    }
    const confirmed = withResolvers<void>();
    const broken = withResolvers<void>();
    const live = withResolvers<Cli>();
    let session: Session | undefined;
    let opened = false;
    let confirmedId: string | undefined;
    /** Whether the CLI's own output ended before this session opened. */
    let ended = false;
    const started = yield* startCli(
      cwd,
      claudeCliArguments(sessionId, resuming, request, support, settings.permissionMode),
      request.environment,
      {
        frame(frame) {
          const current = session;
          if (current !== undefined) {
            receive(current, frame);
            return;
          }
          if (
            stringAt(frame, "type") !== "system" ||
            stringAt(frame, "subtype") !== "hook_response" ||
            stringAt(frame, "hook_event") !== "SessionStart"
          ) {
            // A response about any other lifecycle event confirms nothing. It
            // is not a failure either, exactly as the carried adapter reads it:
            // what refuses such a session is the absence of a confirmation.
            return;
          }
          const named = stringAt(frame, "session_id");
          if (
            stringAt(frame, "outcome") !== "success" ||
            numberAt(frame, "exit_code") !== 0 ||
            named === undefined ||
            named === "" ||
            named !== sessionId ||
            (confirmedId !== undefined && named !== confirmedId)
          ) {
            // The carried adapter's own test, in its own words: a hook that
            // failed, named another conversation, or disagrees with the one
            // already confirmed ends this session rather than opening it —
            // including when the disagreement only arrives during setup, which
            // is after the first answer has already been accepted.
            const refusal = new Refusal(-32603, IDENTITY_FAILED);
            if (confirmedId === undefined) {
              confirmed.reject(refusal);
            } else {
              broken.reject(refusal);
            }
            return;
          }
          confirmedId = named;
          confirmed.resolve();
        },
        request(requestId, body) {
          const current = session;
          const turn = current?.turn;
          if (current === undefined || turn === undefined || turn.cancelled) {
            // Nobody is waiting on this turn, so nobody can be asked about it.
            void scope.run(function* () {
              (current?.cli ?? (yield* live.operation)).refuse(requestId, ABORTED);
            });
            return;
          }
          if (stringAt(body, "subtype") !== "can_use_tool") {
            current.cli.refuse(
              requestId,
              `this worker answers no ${stringAt(body, "subtype") ?? "unnamed"} request`,
            );
            return;
          }
          const task = scope.run(function* () {
            try {
              yield* permission(current, requestId, body);
            } finally {
              turn.questions.delete(requestId);
            }
          });
          turn.questions.set(requestId, { requestId, task });
        },
        cancel(requestId) {
          const pending = session?.turn?.questions.get(requestId);
          if (pending === undefined) {
            return;
          }
          session?.turn?.questions.delete(requestId);
          // A question the CLI withdrew is answered by nobody: halting the task
          // leaves the request unanswered, which is what a withdrawal means.
          void pending.task.halt();
        },
        ended(failure) {
          if (!opened) {
            ended = true;
            broken.reject(
              confirmedId === undefined ? new Refusal(-32603, IDENTITY_MISSING) : failure,
            );
            return;
          }
          const current = session;
          if (current === undefined) {
            return;
          }
          sessions.delete(current.sessionId);
          const turn = current.turn;
          if (turn === undefined) {
            return;
          }
          if (turn.cancelled) {
            turn.completed.resolve({ subtype: "success" });
            return;
          }
          turn.completed.reject(failure);
        },
      },
      // A turn the CLI accepted keeps the CLI busy past its own input, so it is
      // asked to stop before that input ends. Best effort by design: the
      // escalation that follows achieves whatever this does not.
      function* () {
        const current = session;
        if (current === undefined || current.turn === undefined) {
          return;
        }
        yield* within(interrupt(current), TURN_DRAIN_MS);
      },
    );
    const cli = started.cli;
    live.resolve(cli);
    try {
      return yield* openConfirmed();
    } catch (error) {
      // Whatever refused this session, the CLI it started does not outlive it.
      yield* started.close();
      // A CLI that left having confirmed nothing refuses in the carried
      // adapter's words, whichever wait noticed it leaving first: the request
      // in flight at the time reports its own transport failure, which says
      // nothing about identity.
      throw ended && confirmedId === undefined ? new Refusal(-32603, IDENTITY_MISSING) : error;
    }

    function* openConfirmed(): Operation<Json> {
      return yield* scoped(function* () {
        yield* spawn(function* () {
          yield* broken.operation;
        });
        return yield* openWatched();
      });
    }

    function* openWatched(): Operation<Json> {
      const initialized = yield* scoped(function* () {
        const answer = yield* cli.control("initialize", {
          hooks: {},
          ...(request.systemPrompt === undefined ? {} : { systemPrompt: [request.systemPrompt] }),
          ...(request.appendSystemPrompt === undefined
            ? {}
            : { appendSystemPrompt: request.appendSystemPrompt }),
          forwardSubagentText: false,
        });
        yield* confirmed.operation;
        return answer;
      });
      const reported = arrayAt(initialized, "models").flatMap((entry) => {
        const model = parseModel(entry);
        return model === undefined ? [] : [model];
      });
      const offered =
        settings.availableModels === undefined
          ? [...reported]
          : applyAvailableModels(reported, settings.availableModels, settings.modelOverrides);
      let model = offered[0]?.value ?? "default";
      let contextWindow = DEFAULT_CONTEXT_WINDOW;
      let contextUsed = 0;
      // The model priority the carried adapter resolves: the ambient pin, then a
      // person's own settings, then — for a conversation the CLI restored — the
      // model it is actually running, then the catalog's own first answer.
      let pinned: string | undefined;
      const ambient = process.env["ANTHROPIC_MODEL"];
      if (ambient !== undefined && ambient.trim() !== "") {
        const match = resolveModelPreference(offered, ambient);
        if (match !== undefined) {
          model = match.value;
          pinned = ambient;
        }
      } else if (settings.model !== undefined) {
        const match = resolveModelPreference(offered, settings.model);
        if (match !== undefined) {
          model = match.value;
          pinned = settings.model;
        }
      }
      if (pinned === undefined && resuming) {
        const report = yield* contextReport(cli);
        const observed = report === undefined ? undefined : stringAt(report, "model");
        if (observed !== undefined && observed !== "") {
          model = matchResumedModel(offered, observed).value;
        }
        const size = report === undefined ? undefined : numberAt(report, "rawMaxTokens");
        if (size !== undefined && size > 0) {
          contextWindow = size;
        }
        const used = report === undefined ? undefined : numberAt(report, "usedTokens");
        if (used !== undefined) {
          contextUsed = used;
        }
      }
      // Nothing is reasserted when the CLI has already landed on the same model:
      // it reads the same preference this worker just read. A reopened
      // conversation runs the model its transcript names whatever the preference
      // says, so there the pin is stated again.
      const known = reported.some((one) => one.value === model);
      if (pinned !== undefined && (resuming || model !== pinned || !known)) {
        try {
          yield* cli.control("set_model", { model });
        } catch (error) {
          if (!resuming) {
            throw error;
          }
          // A reopened conversation already runs fine on its transcript's model,
          // so it is reported as running that rather than refused outright.
          const report = yield* contextReport(cli);
          const observed = report === undefined ? undefined : stringAt(report, "model");
          if (observed !== undefined && observed !== "") {
            model = matchResumedModel(offered, observed).value;
          }
        }
      }
      const opening: Session = {
        sessionId,
        cwd,
        reported,
        offered,
        model,
        effort: settings.effortLevel ?? EFFORT_DEFAULT,
        lastModel: undefined,
        emitted: new Set<string>(),
        contextWindow,
        contextUsed,
        turn: undefined,
        lastModelUsageReading: {},
        cli,
        streamed: [],
        streamMessageId: undefined,
        compacting: false,
        compactionId: undefined,
        compactionSequence: 0,
        compactionHadBoundary: false,
      };
      const options = configOptions(opening);
      // What the selector will report is what the CLI is told, so a session whose
      // model offers no effort level states none.
      const effort = stringAt(
        options.find((option) => option["id"] === EFFORT_CONFIG_ID),
        "currentValue",
      );
      opening.effort = effort ?? EFFORT_DEFAULT;
      if (effort !== undefined && effort !== EFFORT_DEFAULT) {
        yield* cli.control("apply_flag_settings", {
          settings: { effortLevel: flagEffort(effort) },
        });
      }
      session = opening;
      opened = true;
      sessions.set(sessionId, opening);
      return {
        configOptions: configOptions(opening),
        _meta: { agentSessionId: sessionId },
      };
    }
  }

  function* newSession(params: Json): Operation<Json> {
    const opening = yield* openSession(params, false);
    return { sessionId: stringAt(objectAt(opening, "_meta"), "agentSessionId"), ...opening };
  }

  function* loadSession(params: Json): Operation<Json> {
    return yield* openSession(params, true);
  }

  /** The effort levels the session's current model offers, as it reported them. */
  function effortLevels(session: Session): readonly string[] {
    const current =
      session.reported.find((one) => one.value === session.model) ??
      session.offered.find((one) => one.value === session.model);
    return current?.supportsEffort === true ? current.supportedEffortLevels : [];
  }

  function* setConfigOption(params: Json): Operation<Json> {
    const session = sessionOf(params);
    const configId = stringAt(params, "configId");
    const value = stringAt(params, "value") ?? "";
    if (configId === MODEL_CONFIG_ID) {
      // An exact offer first, then the same resolution a retired id needs: a
      // conversation whose saved model the CLI no longer offers still reopens.
      const resolved =
        session.offered.find((one) => one.value === value) ??
        resolveModelPreference(session.reported, value) ??
        resolveModelPreference(session.offered, value);
      if (resolved === undefined) {
        throw new Refusal(-32602, "Invalid params");
      }
      yield* session.cli.control("set_model", { model: resolved.value });
      session.model = resolved.value;
      const levels = effortLevels(session);
      if (session.effort !== EFFORT_DEFAULT && !levels.includes(session.effort)) {
        session.effort = EFFORT_DEFAULT;
        yield* session.cli.control("apply_flag_settings", {
          settings: { effortLevel: flagEffort(session.effort) },
        });
      }
    } else if (configId === EFFORT_CONFIG_ID) {
      if (value !== EFFORT_DEFAULT && !effortLevels(session).includes(value)) {
        throw new Refusal(-32602, "Invalid params");
      }
      session.effort = value;
      yield* session.cli.control("apply_flag_settings", {
        settings: { effortLevel: flagEffort(value) },
      });
    } else {
      throw new Refusal(-32602, "Invalid params");
    }
    return { configOptions: configOptions(session) };
  }

  /** What one turn reports about its own usage, on every response that carries it. */
  function reportedUsage(turn: Turn): { usage: Json | null; quota: Json } {
    const count = quotaTokenCount(turn.usage);
    return {
      usage: turn.measured
        ? {
            inputTokens: turn.usage.inputTokens,
            outputTokens: turn.usage.outputTokens,
            cachedReadTokens: turn.usage.cachedReadTokens,
            cachedWriteTokens: turn.usage.cachedWriteTokens,
            totalTokens: tallyTotal(turn.usage),
          }
        : null,
      quota: {
        // Null, not absent: a turn nothing was reported for says so, which is a
        // source reporting null rather than a counter nobody mentioned.
        token_count: turn.measured ? count : null,
        model_usage: Object.entries(turn.modelUsage).map(([model, usage]) => ({
          model,
          token_count: quotaTokenCount(usage),
        })),
      },
    };
  }

  /** How a terminal result ended the turn, in the client's own words for it. */
  function stopReason(final: Json): string {
    if (stringAt(final, "stop_reason") === "refusal") {
      return "refusal";
    }
    if (stringAt(final, "stop_reason") === "max_tokens") {
      return "max_tokens";
    }
    const subtype = stringAt(final, "subtype");
    if (
      subtype === "error_max_turns" ||
      subtype === "error_max_budget_usd" ||
      subtype === "error_max_structured_output_retries"
    ) {
      return "max_turn_requests";
    }
    return "end_turn";
  }

  function* prompt(params: Json): Operation<Json> {
    const session = sessionOf(params);
    if (session.turn !== undefined) {
      throw new Refusal(-32600, "this session already has a turn in flight");
    }
    const content: Json[] = [];
    let spoken = "";
    for (const block of arrayAt(params, "prompt")) {
      const type = stringAt(block, "type");
      if (type === "text") {
        const text = stringAt(block, "text") ?? "";
        spoken += text;
        content.push({ type: "text", text });
        continue;
      }
      if (type !== "image") {
        continue;
      }
      const data = stringAt(block, "data");
      const mimeType = stringAt(block, "mimeType");
      if (data !== undefined && mimeType !== undefined) {
        content.push({ type: "image", source: { type: "base64", media_type: mimeType, data } });
      }
    }
    if (content.length === 0) {
      throw new Refusal(-32602, "Invalid params");
    }
    const promptUuid = randomUUID();
    const turn = newTurn(promptUuid, LOCAL_ONLY_COMMANDS.has(spoken.trim()));
    session.turn = turn;
    try {
      session.cli.send({
        type: "user",
        message: { role: "user", content },
        session_id: session.sessionId,
        parent_tool_use_id: null,
        origin: { kind: "human" },
        uuid: promptUuid,
      });
      const final = yield* turn.completed.operation;
      const reported = reportedUsage(turn);
      if (turn.cancelled) {
        // A cancelled turn completed nothing, so it names no checkpoint — and
        // keeps the readings it had reached, which is what a record of it
        // retains.
        return {
          stopReason: "cancelled",
          usage: reported.usage,
          _meta: { quota: reported.quota },
        };
      }
      if (final["is_error"] === true) {
        const errors = arrayAt(final, "errors")
          .filter((one): one is string => typeof one === "string")
          .join(", ");
        throw new Refusal(
          -32603,
          errors !== ""
            ? errors
            : (stringAt(final, "result") ?? stringAt(final, "subtype") ?? "the Claude turn failed"),
        );
      }
      // A command the CLI answered on its own, and a turn replayed from cache
      // that streamed nothing, are answered by the result text itself: without
      // this such a turn would end having said nothing at all.
      const answer = stringAt(final, "result");
      if (
        answer !== undefined &&
        answer !== "" &&
        (turn.localOnly ||
          (!turn.deliveredText && finiteCount(objectAt(final, "usage")?.["output_tokens"]) === 0))
      ) {
        update(session, {
          sessionUpdate: "agent_message_chunk",
          content: { type: "text", text: answer },
        });
      }
      return {
        stopReason: stopReason(final),
        usage: reported.usage,
        _meta: {
          quota: reported.quota,
          ...(turn.latestAssistantUuid === undefined
            ? {}
            : { claudeCode: { assistantMessageUuid: turn.latestAssistantUuid } }),
        },
      };
    } finally {
      session.turn = undefined;
      session.emitted.clear();
    }
  }

  const requests: Record<string, (params: Json) => Operation<Json>> = {
    *initialize(params) {
      support = clientSupportOf(objectAt(params, "clientCapabilities") ?? {});
      return {
        protocolVersion: 1,
        agentInfo: { name: "xmd-acp-bridge", title: "Claude", version: build },
        agentCapabilities: {
          loadSession: true,
          promptCapabilities: { embeddedContext: false, image: true },
          sessionCapabilities: { resume: {} },
          mcpCapabilities: { http: false, sse: false },
        },
        authMethods: [],
        _meta: { [BRIDGED]: { backend: "claude", adapter: dialect } },
      };
    },
    "session/new": newSession,
    "session/load": loadSession,
    "session/resume": loadSession,
    "session/set_config_option": setConfigOption,
    "session/prompt": prompt,
  };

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
        // Every question this turn asked is retired with it: a decision made
        // about a cancelled turn authorizes nothing. The CLI is told so in the
        // carried adapter's own words, before the interrupt — a question left
        // unanswered is one the CLI is still waiting on.
        for (const pending of turn.questions.values()) {
          void pending.task.halt();
          session.cli.refuse(pending.requestId, ABORTED);
        }
        turn.questions.clear();
        void scope.run(() => interrupt(session));
      },
    });
    yield* ended.operation;
  } finally {
    process.stdin.off("end", onEnd);
    process.stdin.off("close", onEnd);
  }
}
