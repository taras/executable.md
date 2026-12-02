#!/usr/bin/env node
/**
 * A stand-in for `codex app-server`, for Tier EA.
 *
 * It answers the minimum an ACP adapter needs to reach a completed turn, and
 * names each turn `turn:<threadId>:<n>`. The name is the point: a test can state
 * the exact identity the App Server emitted and compare it with what the
 * adapter put on its ACP prompt response, rather than checking that something
 * arrived.
 *
 * Deriving the name from the thread is what makes interleaved sessions
 * separable — two threads produce two identities, and an adapter reading
 * anything session-global crosses them.
 */
const fs = require("node:fs");

const LOG = process.env.FAKE_CODEX_LOG;
const ACTIVITY = process.env.FAKE_CODEX_ACTIVITY;
const { join } = require("node:path");

if (process.argv.includes("--version")) {
  console.log("codex-cli 0.120.0");
  process.exit(0);
}

function log(entry) {
  if (LOG) {
    fs.appendFileSync(LOG, JSON.stringify(entry) + "\n");
  }
}

function send(message) {
  process.stdout.write(JSON.stringify(message) + "\n");
}

function reply(id, result) {
  send({ jsonrpc: "2.0", id, result });
}

/**
 * The model catalog and thread configuration this host advertises.
 *
 * `FAKE_CODEX_CATALOG=sol` stands for a host CLI whose catalog carries the
 * configured model with its own effort choices. `no-selector` stands for one
 * whose catalog omits the model a thread reports, which leaves the adapter no
 * effort metadata to forward. Unset keeps the single effortless fake model.
 */
function model(id, efforts, defaultReasoningEffort, isDefault) {
  return {
    id,
    model: id,
    upgrade: null,
    upgradeInfo: null,
    availabilityNux: null,
    displayName: id,
    description: `${id} from the selected host`,
    modelSpecialty: null,
    hidden: false,
    supportedReasoningEfforts: efforts.map((reasoningEffort) => ({
      reasoningEffort,
      description: `${reasoningEffort} reasoning`,
    })),
    defaultReasoningEffort,
    inputModalities: ["text"],
    supportsPersonality: false,
    multiAgentVersion: null,
    additionalSpeedTiers: [],
    serviceTiers: [],
    defaultServiceTier: null,
    isDefault,
  };
}
const CATALOGS = {
  sol: {
    data: [
      model("gpt-6.1-sol", ["low", "medium", "high", "xhigh"], "medium", true),
      model("gpt-5.6-sol", ["low", "medium"], "medium", false),
    ],
    thread: { model: "gpt-6.1-sol", reasoningEffort: "medium" },
  },
  "no-selector": {
    data: [model("gpt-5.6-sol", ["low", "medium"], "medium", true)],
    thread: { model: "gpt-6.1-sol", reasoningEffort: null },
  },
};
const CATALOG = CATALOGS[process.env.FAKE_CODEX_CATALOG ?? ""] ?? {
  data: [
    {
      id: "fake-model",
      model: "fake-model",
      displayName: "Fake",
      description: null,
      supportedReasoningEfforts: [],
      isDefault: true,
      defaultReasoningEffort: null,
      defaultServiceTier: null,
    },
  ],
  thread: { model: "fake-model", reasoningEffort: null },
};

let threads = 0;

/** How many turns each thread has had. One process, one test, one counter. */
const turns = Object.create(null);

/** The identity this fake emits for one thread's next turn. */
function nextTurn(threadId) {
  const count = (turns[threadId] ?? 0) + 1;
  turns[threadId] = count;
  return `turn:${threadId}:${count}`;
}

let buffer = "";
process.stdin.on("data", (chunk) => {
  buffer += chunk.toString("utf8");
  let index = buffer.indexOf("\n");
  while (index >= 0) {
    const line = buffer.slice(0, index);
    buffer = buffer.slice(index + 1);
    index = buffer.indexOf("\n");
    if (line.trim().length === 0) {
      continue;
    }
    let message;
    try {
      message = JSON.parse(line);
    } catch {
      continue;
    }
    handle(message);
  }
});

function handle(message) {
  log({ direction: "in", method: message.method, id: message.id, params: message.params });
  if (message.id === undefined) {
    return;
  }

  switch (message.method) {
    case "initialize":
      reply(message.id, { userAgent: { name: "fake-codex", version: "0.0.0" } });
      return;
    case "account/read":
      reply(message.id, { account: null, requiresOpenaiAuth: false });
      return;
    case "skills/list":
      reply(message.id, { data: [] });
      return;
    case "model/list":
      reply(message.id, { data: CATALOG.data });
      return;
    case "mcpServerStatus/list":
      reply(message.id, { data: [] });
      return;
    case "config/read":
      reply(message.id, { config: {} });
      return;
    case "thread/start": {
      threads += 1;
      const threadId = `thread-${threads}`;
      reply(message.id, {
        thread: { id: threadId },
        model: CATALOG.thread.model,
        modelProvider: "fake",
        serviceTier: null,
        cwd: process.cwd(),
        instructionSources: [],
        approvalPolicy: "never",
        approvalsReviewer: "user",
        sandboxPolicy: { mode: "danger-full-access" },
        reasoningEffort: CATALOG.thread.reasoningEffort,
        skills: [],
      });
      return;
    }
    case "thread/resume": {
      // Reopening answers with the thread the App Server settled on. That
      // answer, not the id the request carried, is what names the conversation
      // a client would go on to address directly.
      const threadId = message.params?.threadId ?? "thread-1";
      reply(message.id, {
        thread: { id: threadId },
        model: CATALOG.thread.model,
        modelProvider: "fake",
        serviceTier: null,
        cwd: process.cwd(),
        instructionSources: [],
        approvalPolicy: "never",
        approvalsReviewer: "user",
        sandboxPolicy: { mode: "danger-full-access" },
        reasoningEffort: CATALOG.thread.reasoningEffort,
        skills: [],
      });
      return;
    }
    case "thread/read": {
      const threadId = message.params?.threadId ?? "thread-1";
      reply(message.id, { thread: { id: threadId, title: null, turns: [] } });
      return;
    }
    case "turn/start": {
      const threadId = message.params?.threadId ?? "thread-1";
      const turnId = nextTurn(threadId);
      // Announce the turn, then complete it. This id is what the adapter must
      // report back on the ACP prompt response, unchanged.
      send({
        jsonrpc: "2.0",
        method: "turn/started",
        params: { threadId, turn: { id: turnId, status: "inProgress" } },
      });
      reply(message.id, { turn: { id: turnId, items: [], status: "inProgress", error: null } });
      if (ACTIVITY) {
        const notify = (method, item) =>
          send({ jsonrpc: "2.0", method, params: { threadId, turnId, item } });
        const command = {
          type: "commandExecution",
          id: "observed-shell",
          command: "COMMAND_WITNESS ARGUMENT_WITNESS",
          cwd: process.cwd(),
          commandActions: [],
          aggregatedOutput: "",
          exitCode: null,
          status: "inProgress",
        };
        const stages = [
          [
            "generic",
            () =>
              notify("item/started", {
                type: "dynamicToolCall",
                id: "generic",
                tool: "Shell title witness",
                arguments: { command: "arbitrary" },
                status: "inProgress",
              }),
          ],
          [
            "provider-shell",
            () => {
              notify("item/started", command);
              send({
                jsonrpc: "2.0",
                method: "item/commandExecution/outputDelta",
                params: { threadId, turnId, itemId: command.id, delta: "OUTPUT_WITNESS" },
              });
            },
          ],
          [
            "provider-exit",
            () =>
              notify("item/completed", {
                ...command,
                aggregatedOutput: "OUTPUT_WITNESS",
                exitCode: 0,
                status: "completed",
              }),
          ],
        ];
        function advance() {
          fs.access(join(ACTIVITY, "prompt-exit"), (waiting) => {
            if (!waiting) {
              send({
                jsonrpc: "2.0",
                method: "turn/completed",
                params: {
                  threadId,
                  turn: { id: turnId, items: [], status: "completed", error: null },
                },
              });
              return;
            }
            const stage = stages[0];
            if (!stage) {
              setTimeout(advance, 15);
              return;
            }
            fs.access(join(ACTIVITY, stage[0]), (error) => {
              if (!error) {
                stages.shift();
                stage[1]();
              }
              setTimeout(advance, 15);
            });
          });
        }
        advance();
        return;
      }
      // Held briefly so two prompts can be in flight at once, which is what
      // makes the interleaved case an actual overlap.
      setTimeout(() => {
        if (process.env.FAKE_CODEX_SUBAGENT_ACTIVITY === "1") {
          for (const [method, id, kind] of [
            ["item/started", "paired", "interacted"],
            ["item/completed", "paired", "interacted"],
            ["item/completed", "completion-only", "completed"],
          ]) {
            send({
              jsonrpc: "2.0",
              method,
              params: {
                threadId,
                turnId,
                item: {
                  type: "subAgentActivity",
                  id,
                  agentThreadId: "child-thread",
                  agentPath: "/root/scout",
                  kind,
                },
              },
            });
          }
        }
        // The token readings a real App Server reports as a turn's internal
        // requests finish, when a case scripts them: each carries the last
        // request's reading and the thread's running total.
        for (const tokenUsage of JSON.parse(process.env.FAKE_CODEX_TOKEN_USAGE ?? "[]")) {
          send({
            jsonrpc: "2.0",
            method: "thread/tokenUsage/updated",
            params: { threadId, turnId, tokenUsage },
          });
        }
        send({
          jsonrpc: "2.0",
          method: "turn/completed",
          params: {
            threadId,
            turn: { id: turnId, items: [], status: "completed", error: null },
          },
        });
      }, 60);
      return;
    }
    case "review/start": {
      // A review is a turn the App Server accepted, reached by its own request
      // rather than by `turn/start`. It answers with a turn on a review thread
      // of its own, which is what makes it a separate acceptance path.
      const threadId = message.params?.threadId ?? "thread-1";
      const reviewThreadId = `${threadId}-review`;
      const turnId = nextTurn(reviewThreadId);
      send({
        jsonrpc: "2.0",
        method: "turn/started",
        params: { threadId: reviewThreadId, turn: { id: turnId, status: "inProgress" } },
      });
      reply(message.id, {
        reviewThreadId,
        turn: { id: turnId, items: [], status: "inProgress", error: null },
      });
      setTimeout(() => {
        send({
          jsonrpc: "2.0",
          method: "turn/completed",
          params: {
            threadId: reviewThreadId,
            turn: { id: turnId, items: [], status: "completed", error: null },
          },
        });
      }, 60);
      return;
    }
    default:
      reply(message.id, {});
      return;
  }
}
