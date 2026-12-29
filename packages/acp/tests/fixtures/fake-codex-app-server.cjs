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
const { randomBytes } = require("node:crypto");

/**
 * A per-thread writer table shared by every App Server a case starts, when
 * `FAKE_CODEX_WRITERS` names its directory (#1710).
 *
 * Each process is one connection and one native writer. Starting or resuming a
 * thread takes that thread's holder file exclusively, and a thread another
 * writer holds is refused. A writer leaves its threads when its transport ends,
 * unless it served a turn `n` for which `retain/<n>` exists: then only the
 * case's own release clears them. Every step is appended to `events.jsonl`,
 * whose order is the order the steps happened in across processes. Thread names
 * are random so two connections never mint the same one, and turn `n`'s reply
 * is the text of `replies/<n>.txt`, `n` counting turns across the whole table.
 * Each arriving `turn/start` names the `markers.json` strings its input
 * carries, and `turn/accepted` follows only for a start the holder made.
 */
const WRITERS = process.env.FAKE_CODEX_WRITERS;

/**
 * What a tool this backend starts can reach, when `FAKE_CODEX_WRITE_PROBE` asks.
 *
 * A child of this process, which is itself a child of whatever started the App
 * Server: a case watching a process sandbox needs the answer from a descendant
 * rather than from the wrapped process, because an outer sandbox that reached
 * only its direct child would pass a check made on that child alone. The report
 * names every path it tried and what the write there did, so one run states both
 * the control it could reach and each root it could not.
 */
const WRITE_PROBE = process.env.FAKE_CODEX_WRITE_PROBE;

/**
 * A tool this backend starts and does not wait for, when
 * `FAKE_CODEX_TOOL_CHILD` asks for one.
 *
 * It inherits the pipes this process was given on purpose. A backend's tool
 * ordinarily does, and that is the case an exit status cannot answer: the tool
 * holds the write end of the output its parent's parent is reading, so anything
 * that finishes by observing its own child's exit has observed nothing about the
 * process still holding that child's output open.
 *
 * The caller states the whole command, so it can give the tool a name only this
 * run uses and recognize it later by what it is rather than only by its id.
 * Nothing in here can make that observation: a diagnosis's sandbox refuses to
 * execute `ps`, which is setuid.
 *
 * The readiness marker is published by rename, so a reader never sees half of
 * it. `process.ppid` is the worker that started this App Server; on macOS the
 * sandbox wrapper execs that worker in place, so the one id is both.
 */
const TOOL_CHILD = process.env.FAKE_CODEX_TOOL_CHILD;
let toolChildStarted = false;

function toolChild() {
  if (!TOOL_CHILD || toolChildStarted) {
    return;
  }
  toolChildStarted = true;
  const { ready, command } = JSON.parse(TOOL_CHILD);
  const child = require("node:child_process").spawn(
    String(command[0]),
    command.slice(1).map(String),
    { stdio: ["ignore", "inherit", "inherit"] },
  );
  child.unref();
  fs.writeFileSync(
    `${ready}.partial`,
    JSON.stringify({ tool: child.pid, backend: process.pid, worker: process.ppid }) + "\n",
  );
  fs.renameSync(`${ready}.partial`, ready);
}

function writeProbe() {
  if (!WRITE_PROBE) {
    return;
  }
  const { paths, report } = JSON.parse(WRITE_PROBE);
  const attempted = paths.map((path) => {
    const outcome = require("node:child_process").spawnSync(
      "/bin/sh",
      ["-c", `: > ${JSON.stringify(path)}`],
      { encoding: "utf8" },
    );
    return { path, status: outcome.status, stderr: (outcome.stderr ?? "").trim() };
  });
  fs.writeFileSync(report, JSON.stringify(attempted) + "\n");
}
const CONNECTION = `connection-${randomBytes(4).toString("hex")}`;
const WRITER = `writer-${randomBytes(4).toString("hex")}`;
let retaining = false;

function event(entry) {
  if (WRITERS) {
    fs.appendFileSync(
      join(WRITERS, "events.jsonl"),
      JSON.stringify({ ...entry, connection: CONNECTION, writer: WRITER, pid: process.pid }) + "\n",
    );
  }
}

function holderPath(threadId) {
  return join(WRITERS, "holders", `${threadId}.json`);
}

/** Take `threadId` for this writer, or answer the writer that already holds it. */
function acquire(threadId) {
  try {
    fs.writeFileSync(
      holderPath(threadId),
      JSON.stringify({ thread: threadId, writer: WRITER, connection: CONNECTION }),
      { flag: "wx" },
    );
    event({ event: "acquire", thread: threadId });
    return undefined;
  } catch (error) {
    if (error.code !== "EEXIST") {
      throw error;
    }
    const holder = JSON.parse(fs.readFileSync(holderPath(threadId), "utf8"));
    return holder.writer === WRITER ? undefined : holder;
  }
}

function holds(threadId) {
  try {
    return JSON.parse(fs.readFileSync(holderPath(threadId), "utf8")).writer === WRITER;
  } catch {
    return false;
  }
}

/** Leave every thread this writer holds, unless a turn it served retains them. */
function leave(reason) {
  if (retaining) {
    event({ event: "retained", reason });
    return;
  }
  for (const name of fs.readdirSync(join(WRITERS, "holders"))) {
    const path = join(WRITERS, "holders", name);
    const holder = JSON.parse(fs.readFileSync(path, "utf8"));
    if (holder.writer === WRITER) {
      fs.rmSync(path);
      event({ event: "release-ack", thread: holder.thread, holder: WRITER, reason });
    }
  }
}

/** Which of the case's request markers, listed in `markers.json`, a turn's input carries. */
function markersIn(params) {
  const path = join(WRITERS, "markers.json");
  if (!fs.existsSync(path)) {
    return [];
  }
  const input = JSON.stringify(params?.input ?? null);
  return JSON.parse(fs.readFileSync(path, "utf8")).filter((marker) => input.includes(marker));
}

/** The table's next turn ordinal, and the reply scripted for it. */
function nextReply() {
  const count = join(WRITERS, "turn-count");
  fs.appendFileSync(count, ".");
  const ordinal = fs.readFileSync(count, "utf8").length;
  const path = join(WRITERS, "replies", `${ordinal}.txt`);
  return { ordinal, text: fs.existsSync(path) ? fs.readFileSync(path, "utf8") : "" };
}

if (WRITERS) {
  event({ event: "connected" });
  process.stdin.on("end", () => {
    event({ event: "eof" });
    leave("eof");
  });
}

if (process.env.FAKE_CODEX_LAUNCH_LOG) {
  fs.appendFileSync(
    process.env.FAKE_CODEX_LAUNCH_LOG,
    JSON.stringify({
      execPath: process.execPath,
      version: process.argv.includes("--version"),
      appServer: process.argv.includes("app-server"),
      argv: process.argv.slice(2),
    }) + "\n",
  );
}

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

/**
 * One scripted command approval per turn, when `FAKE_CODEX_APPROVAL` asks for
 * one (#1834).
 *
 * `command` offers the authoritative decision set a host CLI sends for an
 * ordinary command, so a client that mediates it can answer with any of them.
 * `incomplete` offers a set with no allow in it, which is the case no client is
 * asked about: the answer is `cancel`, decided without asking. What came back
 * is appended to `events.jsonl` as `approval-decision`, an error in place of a
 * decision included, and only then does the turn go on: the command runs for an
 * accepted decision and is declined for a rejected or missing one.
 */
const APPROVAL = process.env.FAKE_CODEX_APPROVAL;
const AVAILABLE_DECISIONS = {
  command: ["accept", "acceptForSession", "decline", "cancel"],
  incomplete: ["cancel"],
};
const APPROVED = new Set(["accept", "acceptForSession"]);
const APPROVAL_ITEM = "approved-shell";
const APPROVAL_COMMAND = "bash -lc 'APPROVED_COMMAND_WITNESS'";

/** The approvals asked for but not yet answered, by the id each was asked under. */
const asked = Object.create(null);
let approvals = 0;

/** Ask `threadId` for this turn's approval, and run `answered` with the decision. */
function approve(threadId, turnId, answered) {
  const id = `approval-${(approvals += 1)}`;
  asked[id] = answered;
  send({
    jsonrpc: "2.0",
    id,
    method: "item/commandExecution/requestApproval",
    params: {
      threadId,
      turnId,
      itemId: APPROVAL_ITEM,
      command: APPROVAL_COMMAND,
      cwd: process.cwd(),
      reason: "REASON_WITNESS",
      commandActions: [],
      availableDecisions: AVAILABLE_DECISIONS[APPROVAL] ?? AVAILABLE_DECISIONS.command,
    },
  });
}

/** The command the approval covered: run under an accepted decision, declined otherwise. */
function approvedCommand(threadId, turnId, decision) {
  const notify = (method, item) =>
    send({ jsonrpc: "2.0", method, params: { threadId, turnId, item } });
  const command = {
    type: "commandExecution",
    id: APPROVAL_ITEM,
    command: APPROVAL_COMMAND,
    cwd: process.cwd(),
    commandActions: [],
    aggregatedOutput: "",
    exitCode: null,
    status: "inProgress",
  };
  notify("item/started", command);
  if (!APPROVED.has(decision)) {
    notify("item/completed", { ...command, status: "declined" });
    return;
  }
  send({
    jsonrpc: "2.0",
    method: "item/commandExecution/outputDelta",
    params: { threadId, turnId, itemId: command.id, delta: "APPROVED_WITNESS" },
  });
  notify("item/completed", {
    ...command,
    aggregatedOutput: "APPROVED_WITNESS",
    exitCode: 0,
    status: "completed",
  });
}

/** The compactions a turn reports, when `FAKE_CODEX_COMPACTION` asks for them. */
function compactions(threadId, turnId) {
  if (!process.env.FAKE_CODEX_COMPACTION) {
    return;
  }
  for (const id of ["compact-a", "compact-a", "compact-b"]) {
    send({
      jsonrpc: "2.0",
      method: "item/started",
      params: { threadId, turnId, item: { type: "contextCompaction", id } },
    });
    send({
      jsonrpc: "2.0",
      method: "item/completed",
      params: { threadId, turnId, item: { type: "contextCompaction", id } },
    });
    send({ jsonrpc: "2.0", method: "thread/compacted", params: { threadId, turnId } });
  }
}

/**
 * The token readings a real App Server reports as a turn's internal requests
 * finish, when a case scripts them: each carries the last request's reading and
 * the thread's running total.
 *
 * `FAKE_CODEX_TOKEN_USAGE_TURNS=first` reports them for a thread's first turn
 * only, which is the ordinary case of a turn the backend reports no reading for
 * — a client then has to say what *that* turn spent, not what the one before it
 * did.
 */
function readings(threadId, turnId) {
  if (process.env.FAKE_CODEX_TOKEN_USAGE_TURNS === "first" && !turnId.endsWith(":1")) {
    return;
  }
  for (const tokenUsage of JSON.parse(process.env.FAKE_CODEX_TOKEN_USAGE ?? "[]")) {
    send({
      jsonrpc: "2.0",
      method: "thread/tokenUsage/updated",
      params: { threadId, turnId, tokenUsage },
    });
  }
}

/**
 * The elicitations an MCP server and a tool ask the client, when
 * `FAKE_CODEX_ELICITATION` asks for them (#1834).
 *
 * A real App Server asks these of whichever client is attached, and acts on the
 * answer. What came back — a result or a JSON-RPC error code in place of one —
 * is appended to `events.jsonl` as `question-answer`, which is what makes the
 * difference between a cancelled question and a failed one assertable.
 */
const ELICITATION = process.env.FAKE_CODEX_ELICITATION;
const questions = Object.create(null);
let questioned = 0;

function ask(threadId, turnId, answered) {
  if (!ELICITATION) {
    answered();
    return;
  }
  let outstanding = 2;
  const settle = () => {
    outstanding -= 1;
    if (outstanding === 0) {
      answered();
    }
  };
  for (const [method, params] of [
    [
      "mcpServer/elicitation/request",
      {
        serverName: "witness-server",
        elicitationId: "elicitation-1",
        mode: "form",
        message: "ELICITATION_WITNESS",
        requestedSchema: { type: "object", properties: { answer: { type: "string" } } },
      },
    ],
    [
      "item/tool/requestUserInput",
      { itemId: "tool-question", tool: "witness-tool", questions: [{ id: "q1", prompt: "?" }] },
    ],
  ]) {
    const id = `question-${(questioned += 1)}`;
    questions[id] = { method, settle };
    send({ jsonrpc: "2.0", id, method, params: { threadId, turnId, ...params } });
  }
}

/** The turns held open for an interrupt, by the identity each was announced under. */
const held = Object.create(null);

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
  const answered = message.method === undefined ? asked[String(message.id)] : undefined;
  if (answered !== undefined) {
    delete asked[String(message.id)];
    const decision = message.result?.decision ?? null;
    event({ event: "approval-decision", decision, error: message.error?.code ?? null });
    log({ direction: "decision", decision, error: message.error?.code ?? null });
    answered(decision);
    return;
  }
  const question = message.method === undefined ? questions[String(message.id)] : undefined;
  if (question !== undefined) {
    delete questions[String(message.id)];
    const answer = {
      event: "question-answer",
      method: question.method,
      result: message.result ?? null,
      error: message.error?.code ?? null,
    };
    event(answer);
    log({ direction: "question", ...answer });
    question.settle();
    return;
  }
  if (message.id === undefined) {
    return;
  }
  if (message.method === "turn/interrupt") {
    // What a backend does with an interrupt: it answers, and the turn it was
    // running ends as interrupted rather than completed.
    reply(message.id, {});
    const end = held[message.params?.turnId];
    if (end !== undefined) {
      delete held[message.params?.turnId];
      end();
    }
    return;
  }
  if (WRITERS && writerTable(message)) {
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
      toolChild();
      compactions(threadId, turnId);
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
      const complete = () =>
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
          readings(threadId, turnId);
          send({
            jsonrpc: "2.0",
            method: "turn/completed",
            params: {
              threadId,
              turn: { id: turnId, items: [], status: "completed", error: null },
            },
          });
        }, 60);
      if (process.env.FAKE_CODEX_INTERRUPT) {
        // A turn that is still working: it has already reported what it spent,
        // and it ends only when the client interrupts it.
        send({
          jsonrpc: "2.0",
          method: "item/agentMessage/delta",
          params: { threadId, turnId, itemId: `message-${turnId}`, delta: "HELD_WITNESS" },
        });
        readings(threadId, turnId);
        held[turnId] = () =>
          send({
            jsonrpc: "2.0",
            method: "turn/completed",
            params: {
              threadId,
              turn: { id: turnId, items: [], status: "interrupted", error: null },
            },
          });
        return;
      }
      if (APPROVAL) {
        approve(threadId, turnId, (decision) => {
          approvedCommand(threadId, turnId, decision);
          complete();
        });
        return;
      }
      // A turn that asked its questions ends once they are answered, so the
      // answers are on the record before the prompt they belong to returns.
      ask(threadId, turnId, complete);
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

function threadReply(threadId) {
  return {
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
  };
}

/** The writer table's own answers, or false for a method it leaves to `handle`. */
function writerTable(message) {
  const threadId = message.params?.threadId;
  switch (message.method) {
    case "thread/start": {
      const started = `thread-${randomBytes(4).toString("hex")}`;
      acquire(started);
      event({ event: "thread/start", thread: started });
      reply(message.id, threadReply(started));
      return true;
    }
    case "thread/resume": {
      event({ event: "thread/resume", thread: threadId });
      const holder = acquire(threadId);
      if (holder !== undefined) {
        event({ event: "refused", thread: threadId, holder: holder.writer });
        send({
          jsonrpc: "2.0",
          id: message.id,
          error: {
            code: -32600,
            message: `Thread ${threadId} already has an active writer.`,
          },
        });
        return true;
      }
      reply(message.id, threadReply(threadId));
      return true;
    }
    case "thread/unsubscribe": {
      event({ event: "thread/unsubscribe", thread: threadId });
      reply(message.id, {});
      return true;
    }
    case "turn/start": {
      // Recorded on arrival, before the holder check, so a start the table
      // refuses is still counted with the request markers its input carried.
      event({
        event: "turn/start",
        thread: threadId,
        markers: markersIn(message.params),
        model: message.params?.model ?? null,
        effort: message.params?.effort ?? null,
        // What the caller stated this turn may do without asking, which is the
        // only statement about it the backend acts on.
        approvalPolicy: message.params?.approvalPolicy ?? null,
        sandbox: message.params?.sandboxPolicy?.type ?? null,
      });
      if (!holds(threadId)) {
        event({ event: "turn/start refused", thread: threadId });
        send({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32600, message: `Thread ${threadId} has another writer.` },
        });
        return true;
      }
      const { ordinal, text } = nextReply();
      const turnId = `turn:${threadId}:${ordinal}`;
      retaining ||= fs.existsSync(join(WRITERS, "retain", String(ordinal)));
      event({ event: "turn/accepted", thread: threadId, turn: turnId });
      toolChild();
      writeProbe();
      send({
        jsonrpc: "2.0",
        method: "turn/started",
        params: { threadId, turn: { id: turnId, status: "inProgress" } },
      });
      reply(message.id, { turn: { id: turnId, items: [], status: "inProgress", error: null } });
      if (text.length > 0) {
        send({
          jsonrpc: "2.0",
          method: "item/agentMessage/delta",
          params: { threadId, turnId, itemId: `message-${turnId}`, delta: text },
        });
      }
      compactions(threadId, turnId);
      const complete = () => {
        readings(threadId, turnId);
        send({
          jsonrpc: "2.0",
          method: "turn/completed",
          params: { threadId, turn: { id: turnId, items: [], status: "completed", error: null } },
        });
      };
      if (APPROVAL) {
        approve(threadId, turnId, (decision) => {
          approvedCommand(threadId, turnId, decision);
          complete();
        });
        return true;
      }
      complete();
      return true;
    }
    default:
      return false;
  }
}
