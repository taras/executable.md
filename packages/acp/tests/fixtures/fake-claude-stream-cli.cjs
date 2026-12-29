#!/usr/bin/env node
/**
 * A stand-in for the installed `claude` CLI in stream-json mode, for Tier CL.
 *
 * It speaks the dialect XMD's own Claude worker speaks and nothing else: the
 * `SessionStart` hook response that confirms a session's identity, the
 * `initialize` control exchange that reports the catalog, the control requests
 * a turn asks in the other direction, and the frames one turn emits.
 *
 * Everything a case needs to assert is written to `FAKE_CLAUDE_STREAM_LOG`: the exact
 * argv it was started with, every control request it answered, and every
 * permission decision it was told. A case states what the CLI was told rather
 * than what it inferred.
 */
const fs = require("node:fs");
const { randomUUID } = require("node:crypto");

const LOG = process.env.FAKE_CLAUDE_STREAM_LOG;
const APPROVAL = process.env.FAKE_CLAUDE_STREAM_APPROVAL;
const COMPACTION = process.env.FAKE_CLAUDE_STREAM_COMPACTION === "1";
const HOLD = process.env.FAKE_CLAUDE_STREAM_HOLD === "1";
const LIVE_MODEL = process.env.FAKE_CLAUDE_STREAM_LIVE_MODEL;
const USAGE = process.env.FAKE_CLAUDE_STREAM_USAGE;
const HOOK_SESSION = process.env.FAKE_CLAUDE_STREAM_HOOK_SESSION;
const CONFIRMATION = process.env.FAKE_CLAUDE_STREAM_CONFIRMATION ?? "success";

const argv = process.argv.slice(2);
const readings = USAGE ? JSON.parse(USAGE) : [];

function record(entry) {
  if (LOG) {
    fs.appendFileSync(LOG, JSON.stringify(entry) + "\n");
  }
}

function flagValue(name) {
  const prefixed = argv.find((argument) => argument.startsWith(`${name}=`));
  if (prefixed !== undefined) {
    return prefixed.slice(name.length + 1);
  }
  const index = argv.indexOf(name);
  return index === -1 ? undefined : argv[index + 1];
}

const resumed = flagValue("--resume");
const sessionId = resumed ?? flagValue("--session-id") ?? randomUUID();

function send(frame) {
  process.stdout.write(JSON.stringify(frame) + "\n");
}

function emit(frame) {
  send({ uuid: randomUUID(), ...frame, session_id: sessionId });
}

// The host's own selection of this launcher asks it for a version and waits
// for it to leave, so a stream-json session is not the only thing it answers.
if (argv.includes("--version")) {
  record({ direction: "version", argv });
  process.stdout.write("2.1.358 (Claude Code)\n");
  process.exit(0);
}

record({ direction: "spawn", argv, cwd: process.cwd(), sessionId, pid: process.pid });

/**
 * The hook response that confirms which session this process is.
 *
 * `FAKE_CLAUDE_STREAM_CONFIRMATION` scripts the answers a worker has to refuse,
 * under the same names the carried adapter's own double uses: a hook that
 * failed, one that names another conversation, one about another lifecycle
 * event, and none at all. The vocabulary is shared on purpose — the two
 * doubles answer for the same CLI in two different dialects.
 */
function confirm() {
  if (CONFIRMATION === "absent") {
    return;
  }
  const hookId = randomUUID();
  const named = CONFIRMATION === "mismatch" ? randomUUID() : (HOOK_SESSION ?? sessionId);
  const event = CONFIRMATION === "wrong-event" ? "Stop" : "SessionStart";
  emit({
    type: "system",
    subtype: "hook_started",
    hook_id: hookId,
    hook_name: `${event}:${resumed ? "resume" : "startup"}`,
    hook_event: event,
  });
  send({
    type: "system",
    subtype: "hook_response",
    hook_id: hookId,
    hook_name: `${event}:${resumed ? "resume" : "startup"}`,
    hook_event: event,
    output: "",
    stdout: "",
    stderr: "",
    exit_code: CONFIRMATION === "failed" ? 1 : 0,
    outcome: CONFIRMATION === "failed" ? "error" : "success",
    uuid: randomUUID(),
    session_id: named,
  });
  if (CONFIRMATION === "wrong-event") {
    // A response about another lifecycle event is not a confirmation, and this
    // process then leaves — which is what makes the absence observable rather
    // than indistinguishable from a slow answer.
    process.stdout.end(() => process.exit(0));
    return;
  }
  if (CONFIRMATION === "conflicting") {
    send({
      type: "system",
      subtype: "hook_response",
      hook_id: randomUUID(),
      hook_name: `SessionStart:${resumed ? "resume" : "startup"}`,
      hook_event: "SessionStart",
      output: "",
      stdout: "",
      stderr: "",
      exit_code: 0,
      outcome: "success",
      uuid: randomUUID(),
      session_id: randomUUID(),
    });
  }
}

const MODELS = [
  {
    value: "default",
    resolvedModel: "claude-opus-5-6",
    displayName: "Default (recommended)",
    description: "Use the default model",
    supportsEffort: true,
    supportedEffortLevels: ["low", "medium", "high"],
  },
  {
    value: "opus",
    resolvedModel: "claude-opus-5-6",
    displayName: "Opus",
    description: "Opus 5.6",
    supportsEffort: true,
    supportedEffortLevels: ["low", "medium", "high"],
  },
  {
    value: "sonnet",
    resolvedModel: "claude-sonnet-5-6",
    displayName: "Sonnet",
    description: "Sonnet 5.6",
    supportsEffort: false,
    supportedEffortLevels: [],
  },
];

let model = flagValue("--model") ?? "default";
/** The flag settings this conversation has been told to run under. */
let settings = {};
let turns = 0;

function answer(requestId, response) {
  send({
    type: "control_response",
    response: { subtype: "success", request_id: requestId, response },
  });
}

function ask(request) {
  const requestId = randomUUID();
  send({ type: "control_request", request_id: requestId, request });
  return requestId;
}

function control(requestId, request) {
  const subtype = request.subtype;
  record({ direction: "control", subtype, request });
  if (subtype === "initialize") {
    answer(requestId, {
      commands: [],
      agents: [],
      models: MODELS,
      account: {},
      pid: process.pid,
      claude_code_version: "2.1.358",
      current_permission_mode: flagValue("--permission-mode") ?? "default",
      hooks_applied: true,
      session_state: "idle",
    });
    return;
  }
  if (subtype === "set_model") {
    model = request.model;
    answer(requestId, {});
    return;
  }
  if (subtype === "apply_flag_settings") {
    // What the installed CLI requires, in its own words: the flags travel in a
    // `settings` object. A payload spelled any other way is refused here the
    // way Claude Code 2.1.358 refuses it, so a worker that sends the flags at
    // the top level fails this double exactly as it fails the real CLI.
    if (typeof request.settings !== "object" || request.settings === null) {
      send({
        type: "control_response",
        response: {
          subtype: "error",
          request_id: requestId,
          error: `apply_flag_settings requires \`settings\` to be an object, got ${typeof request.settings}`,
        },
      });
      return;
    }
    settings = { ...settings, ...request.settings };
    record({ direction: "settings", applied: request.settings, effective: settings });
    answer(requestId, {});
    return;
  }
  if (subtype === "get_context_usage") {
    answer(requestId, { model: LIVE_MODEL ?? model, rawMaxTokens: 1000, usedTokens: 120 });
    return;
  }
  if (subtype === "interrupt") {
    answer(requestId, { still_queued: [] });
    if (pending !== undefined) {
      const held = pending;
      pending = undefined;
      finish(held, "aborted_tools");
    }
    return;
  }
  send({
    type: "control_response",
    response: { subtype: "error", request_id: requestId, error: `unsupported: ${subtype}` },
  });
}

/** The turn still waiting for its terminal result, when one is held open. */
let pending;

function reading(index) {
  return (
    readings[index] ?? {
      usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
      modelUsage: {
        "claude-opus-5-6": {
          inputTokens: 10 * (index + 1),
          outputTokens: 5 * (index + 1),
          cacheReadInputTokens: 0,
          cacheCreationInputTokens: 0,
          contextWindow: 1000,
        },
      },
    }
  );
}

function finish(turn, terminal) {
  const measured = reading(turn.index);
  send({
    type: "result",
    subtype: terminal === "aborted_tools" ? "error_during_execution" : "success",
    is_error: false,
    stop_reason: terminal === "aborted_tools" ? "tool_use" : "end_turn",
    terminal_reason: terminal,
    session_id: sessionId,
    uuid: randomUUID(),
    duration_api_ms: 1,
    total_cost_usd: 0.25,
    result: terminal === "aborted_tools" ? "" : "fixture answer",
    usage: measured.usage,
    modelUsage: measured.modelUsage,
    permission_denials: [],
  });
  emit({
    type: "command_lifecycle",
    command_uuid: turn.uuid,
    state: terminal === "aborted_tools" ? "cancelled" : "completed",
  });
  emit({ type: "system", subtype: "session_state_changed", state: "idle" });
}

function user(frame) {
  const index = turns++;
  const turn = { uuid: frame.uuid, index };
  const messageId = `msg_fixture_${index + 1}`;
  record({ direction: "prompt", uuid: frame.uuid, content: frame.message.content });
  emit({ type: "system", subtype: "session_state_changed", state: "running" });
  emit({ type: "command_lifecycle", command_uuid: frame.uuid, state: "queued" });
  emit({ type: "command_lifecycle", command_uuid: frame.uuid, state: "started" });
  emit({ type: "system", subtype: "init", cwd: process.cwd(), tools: ["Bash", "Read"] });
  send({
    type: "stream_event",
    event: {
      type: "message_start",
      message: { id: messageId, role: "assistant", model: "claude-opus-5-6", content: [] },
    },
    session_id: sessionId,
    parent_tool_use_id: null,
    uuid: randomUUID(),
    api_message_id: messageId,
  });
  if (COMPACTION) {
    emit({ type: "system", subtype: "status", status: "compacting" });
    emit({ type: "system", subtype: "compact_boundary", uuid: "compact-a" });
    emit({ type: "system", subtype: "status", compact_result: "success" });
  }
  if (APPROVAL === "tool") {
    const input = { command: "echo witness", description: "fixture command" };
    send({
      type: "assistant",
      message: {
        id: messageId,
        role: "assistant",
        model: "claude-opus-5-6",
        content: [{ type: "tool_use", id: "fixture-tool", name: "Bash", input }],
      },
      session_id: sessionId,
      parent_tool_use_id: null,
      uuid: randomUUID(),
    });
    const asked = ask({
      subtype: "can_use_tool",
      tool_name: "Bash",
      display_name: "Bash",
      input,
      description: "fixture command",
      permission_suggestions: [],
      decision_reason: "A variable in this command can't be checked before it runs",
      tool_use_id: "fixture-tool",
    });
    decisions[asked] = turn;
    if (HOLD) {
      pending = turn;
    }
    return;
  }
  deliver(turn, messageId);
}

/** The permission questions this process is waiting on an answer to. */
const decisions = Object.create(null);

function deliver(turn, messageId) {
  send({
    type: "stream_event",
    event: {
      type: "content_block_delta",
      index: 0,
      delta: { type: "text_delta", text: "fixture " },
    },
    session_id: sessionId,
    parent_tool_use_id: null,
    uuid: randomUUID(),
    api_message_id: messageId,
  });
  send({
    type: "assistant",
    message: {
      id: messageId,
      role: "assistant",
      model: "claude-opus-5-6",
      content: [{ type: "text", text: "fixture answer" }],
      usage: {
        input_tokens: 10,
        output_tokens: 5,
        cache_read_input_tokens: 0,
        cache_creation_input_tokens: 0,
      },
    },
    session_id: sessionId,
    parent_tool_use_id: null,
    uuid: randomUUID(),
  });
  if (HOLD) {
    pending = turn;
    return;
  }
  finish(turn, "completed");
}

function decided(requestId, response) {
  const turn = decisions[requestId];
  delete decisions[requestId];
  record({
    direction: "decision",
    toolUseId: response?.toolUseID,
    behavior: response?.behavior ?? null,
    response,
  });
  if (turn === undefined) {
    return;
  }
  const allowed = response?.behavior === "allow";
  send({
    type: "user",
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: "fixture-tool",
          is_error: !allowed,
          content: allowed ? "witness" : "The user doesn't want to proceed with this tool use.",
        },
      ],
    },
    session_id: sessionId,
    parent_tool_use_id: null,
    uuid: randomUUID(),
  });
  if (pending !== undefined) {
    return;
  }
  deliver(turn, `msg_fixture_${turn.index + 1}`);
}

function refused(requestId, error) {
  const turn = decisions[requestId];
  delete decisions[requestId];
  record({ direction: "refusal", error });
  if (turn === undefined || pending !== undefined) {
    return;
  }
  deliver(turn, `msg_fixture_${turn.index + 1}`);
}

let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk;
  let index = buffer.indexOf("\n");
  while (index >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    index = buffer.indexOf("\n");
    if (line.trim() === "") {
      continue;
    }
    const frame = JSON.parse(line);
    if (frame.type === "control_request") {
      control(frame.request_id, frame.request);
    } else if (frame.type === "control_response") {
      const response = frame.response ?? {};
      if (response.subtype === "success") {
        decided(response.request_id, response.response);
      } else {
        refused(response.request_id, response.error);
      }
    } else if (frame.type === "user") {
      user(frame);
    }
  }
});
process.stdin.on("end", () => {
  record({ direction: "input_end", holding: pending !== undefined });
  // The installed CLI does not leave while a tool it started is still running,
  // and a worker that only closed its input would wait forever. Holding here is
  // what makes a case's teardown assertion mean something.
  if (pending === undefined) {
    process.exit(0);
  }
});

confirm();
