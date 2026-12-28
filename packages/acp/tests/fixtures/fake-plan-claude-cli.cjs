#!/usr/bin/env node
/**
 * A stand-in for the Claude Code CLI that proposes a plan, for Tier EA.
 *
 * It asks to leave plan mode on the first prompt. Approving with a cleared
 * context makes the adapter start a second conversation and send it the plan;
 * that conversation compacts, is stopped by a hook and says nothing else.
 */
const crypto = require("node:crypto");
const { ranHooks } = require("./claude-session-start.cjs");

const flag = (name) =>
  process.argv.find((argument) => argument.startsWith(`--${name}=`))?.slice(name.length + 3);
const SESSION = flag("session-id") ?? flag("resume") ?? "fake-session";
const REASON = "Stop hook blocked: run the linter first";
// How the CLI reports a turn whose last tool was refused with an interrupt.
const INTERRUPTED = "[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=tool_use";
const PLAN = { plan: "Touch the file" };

function emit(message) {
  process.stdout.write(
    JSON.stringify({ uuid: crypto.randomUUID(), session_id: SESSION, ...message }) + "\n",
  );
}

function system(subtype, fields) {
  emit({ type: "system", subtype, ...fields });
}

function usage() {
  return {
    input_tokens: 1,
    output_tokens: 1,
    cache_read_input_tokens: 0,
    cache_creation_input_tokens: 0,
  };
}

function finish(result, fields) {
  emit({
    type: "result",
    subtype: "success",
    stop_reason: null,
    is_error: false,
    result,
    errors: [],
    duration_ms: 1,
    duration_api_ms: 1,
    num_turns: 1,
    total_cost_usd: 0,
    usage: usage(),
    modelUsage: {},
    permission_denials: [],
    ...fields,
  });
  system("session_state_changed", { state: "idle" });
}

function answer(message, response) {
  emit({
    type: "control_response",
    response: { subtype: "success", request_id: message.request_id, response },
  });
}

function propose() {
  emit({
    type: "assistant",
    parent_tool_use_id: null,
    error: null,
    message: {
      id: "msg_plan",
      type: "message",
      role: "assistant",
      model: "fake-model",
      content: [{ type: "tool_use", id: "toolu_plan", name: "ExitPlanMode", input: PLAN }],
      stop_reason: "tool_use",
      stop_sequence: null,
      container: null,
      usage: usage(),
    },
  });
  emit({
    type: "control_request",
    request_id: "plan",
    request: {
      subtype: "can_use_tool",
      tool_name: "ExitPlanMode",
      input: PLAN,
      tool_use_id: "toolu_plan",
    },
  });
}

function stopAfterPlan() {
  system("status", { status: "compacting" });
  system("status", { status: null, compact_result: "success" });
  system("compact_boundary", { compact_metadata: { trigger: "auto", pre_tokens: 9 } });
  system("informational", { level: "warning", content: REASON });
  finish(REASON);
}

function receive(message) {
  if (message.type === "control_request") {
    answer(message, {
      commands: [],
      agents: [],
      output_style: "default",
      available_output_styles: ["default"],
      models: [
        {
          value: "fake-model",
          resolvedModel: "fake-model",
          displayName: "Fake",
          description: "",
          isDefault: true,
        },
      ],
      account: { email: "fake@example.test", organization: null, subscription: null },
      hooks_applied: true,
    });
  } else if (message.type === "control_response") {
    // The adapter ends this conversation by refusing the tool it is replacing.
    emit({
      type: "user",
      parent_tool_use_id: null,
      message: {
        role: "user",
        content: [
          { type: "tool_result", tool_use_id: "toolu_plan", content: "refused", is_error: true },
        ],
      },
    });
    finish("", { subtype: "error_during_execution", is_error: true, errors: [INTERRUPTED] });
  } else if (message.type === "user") {
    emit({ ...message, session_id: SESSION, isReplay: true, parent_tool_use_id: null });
    if (JSON.stringify(message.message).includes(PLAN.plan)) {
      stopAfterPlan();
    } else {
      propose();
    }
  }
}

if (process.argv.includes("--version")) {
  console.log("Fake Claude Code 0.0.0");
  return;
}
system("init", {
  tools: [],
  mcp_servers: [],
  model: "fake-model",
  permissionMode: "default",
  slash_commands: [],
  apiKeySource: "none",
  cwd: process.cwd(),
  output_style: "default",
});
for (const ran of ranHooks(SESSION, flag("resume") === undefined ? "startup" : "resume")) {
  system("hook_response", {
    hook_id: "internal",
    hook_name: "opaque lifecycle label",
    hook_event: "SessionStart",
    ...ran,
  });
}
let buffer = "";
process.stdin.on("end", () => process.exit(0));
process.stdin.on("data", (chunk) => {
  const lines = (buffer + chunk).split("\n");
  buffer = lines.pop();
  for (const line of lines) {
    if (line.trim()) {
      receive(JSON.parse(line));
    }
  }
});
