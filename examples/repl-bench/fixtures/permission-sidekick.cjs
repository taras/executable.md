// A controlled Sidekick ACP peer for Round permission delegation.
//
// Every prompt is appended to `sidekick-prompts.jsonl` in the working
// directory as `{id, session, prompt, status: "pending"}` before it is
// answered, and again with its final status. A permission decision prompt is
// held until the case writes `release-<n>`, where n counts decision prompts
// from 1; its reply is that file's exact contents. Cancelling a held decision
// records `cancel-received` and acknowledges nothing yet: the release still
// delivers that reply late, recorded as `late-delivered`, and that delivery
// is the cancelled prompt's only response. Round B is submitted only after the
// case writes `submit-B`. The concurrent Round waits for `submit-A`, and its
// second session waits for `ask-B` before requesting its permission.
const { randomUUID } = require("node:crypto");
const { createInterface } = require("node:readline");
const { appendFileSync, existsSync, readFileSync } = require("node:fs");

const LOG = "sidekick-prompts.jsonl";
const HEADING = "Permission decision request from the XMD REPL.";

const submitSessions = (sessions) =>
  '<Let as="entry" select="code">\n~~~~xmd\n' +
  '<AgentProvider name="audit-permission-fixture" defaultAgent="fixture">' +
  sessions +
  "</AgentProvider>" +
  "\n~~~~\n</Let>\n<REPL.EntryInput>{entry}</REPL.EntryInput>\n<REPL.Submit />";

const submit = (prompt) => submitSessions(`<Session name="audit">${prompt}</Session>`);

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}
function record(event) {
  appendFileSync(LOG, JSON.stringify(event) + "\n");
}
function decisions() {
  return history().filter((one) => one.status === "pending" && one.prompt.startsWith(HEADING))
    .length;
}

let sessionId;
let late;
const held = new Map();

/** Everything this peer recorded, across every process that served a session. */
function history() {
  if (!existsSync(LOG)) {
    return [];
  }
  return readFileSync(LOG, "utf8")
    .split("\n")
    .filter((line) => line.length > 0)
    .map((line) => JSON.parse(line));
}

function answer(id, key, sessionFor, text, status = "completed") {
  record({ id: key, status, answer: text });
  send({
    method: "session/update",
    params: {
      sessionId: sessionFor,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
    },
  });
  send({ id, result: { stopReason: "end_turn" } });
}

function reply(text) {
  if (text.startsWith(HEADING)) {
    return undefined;
  }
  if (text.includes("Initialize this Sidekick")) {
    return "<Output>Audit fixture ready.</Output>";
  }
  const said = text.includes("The person says:\n\n")
    ? text.split("The person says:\n\n").at(-1)
    : undefined;
  if (said === "Say hello first.") {
    return "<Output>Earlier exchange complete.</Output>";
  }
  if (said === "Run the two audit checks together.") {
    return submitSessions(
      '<All><Spawn><Session name="first"><Prompt text="audit-A" /></Session></Spawn>' +
        "<Spawn>\n```sh exec\nwhile [ ! -f ask-B ]; do sleep 0.05; done\n```\n" +
        '<Session name="second"><Prompt text="audit-B" /></Session></Spawn></All>',
    );
  }
  if (said !== undefined) {
    return submit(
      said.includes("timed")
        ? '<Prompt text="audit-A" timeout="8s" />'
        : '<Prompt text="audit-A" />',
    );
  }
  // The Round instruction and how many Rounds were submitted, read from the
  // log, because ACPX may serve a later turn from a new process.
  const records = history();
  const asked = records
    .filter((one) => one.status === "pending" && one.prompt.includes("The person says:\n\nRun "))
    .map((one) => one.prompt.split("The person says:\n\n").at(-1))
    .at(-1);
  const submitted = records.filter(
    (one) => one.status === "completed" && one.answer.includes("<REPL.Submit />"),
  ).length;
  if (asked?.endsWith("rounds.") && submitted === 1) {
    return submit('<Prompt text="audit-B" />');
  }
  return "<Output>Audit rounds reviewed.</Output>";
}

function handle(line) {
  const { id, method, params, result } = JSON.parse(line);
  if (late && id === late && result?.outcome) {
    record({ id: late, status: "reply-processed" });
    return;
  }
  if (method === "session/cancel") {
    for (const [key, call] of held) {
      if (call.session === params.sessionId && !call.cancelled) {
        call.cancelled = true;
        record({ id: key, status: "cancel-received" });
      }
    }
  }
  if (id === undefined) {
    return;
  }
  switch (method) {
    case "initialize":
      send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
      break;
    case "session/new":
      sessionId = randomUUID();
      send({ id, result: { sessionId } });
      break;
    case "session/load":
      sessionId = params.sessionId;
      send({ id, result: { sessionId } });
      break;
    case "session/prompt": {
      const text = params.prompt.map((block) => block.text ?? "").join("");
      const key = randomUUID();
      const session = params.sessionId;
      record({ id: key, session, prompt: text, status: "pending" });
      const text_ = reply(text);
      const gateFile =
        text_?.includes('"audit-B"') && !text_.includes('"audit-A"')
          ? "submit-B"
          : text_?.includes('name="first"') || text.endsWith("Run the held audit round.")
            ? "submit-A"
            : undefined;
      if (gateFile !== undefined) {
        record({ id: key, status: "waiting", gate: gateFile });
        const gate = setInterval(() => {
          if (existsSync(gateFile)) {
            clearInterval(gate);
            answer(id, key, session, text_);
          }
        }, 50);
        break;
      }
      if (text_ !== undefined) {
        answer(id, key, session, text_);
        break;
      }
      const release = `release-${decisions()}`;
      const timer = setInterval(() => {
        if (!existsSync(release)) {
          return;
        }
        const choice = readFileSync(release, "utf8");
        if (choice.trim() === "") {
          return;
        }
        clearInterval(timer);
        const call = held.get(key);
        held.delete(key);
        if (call?.cancelled) {
          answer(id, key, session, choice.trim(), "late-delivered");
          // The strict consultation client answers this next request on the same
          // ACP stream only after consuming the preceding prompt result.
          late = key;
          send({
            id: key,
            method: "session/request_permission",
            params: {
              sessionId: session,
              toolCall: { toolCallId: "receipt", title: "Receipt" },
              options: [{ optionId: "reject", name: "Reject", kind: "reject_once" }],
            },
          });
          return;
        }
        answer(id, key, session, choice.trim());
      }, 50);
      held.set(key, { id, session, timer, cancelled: false });
      break;
    }
    default:
      send({ id, error: { code: -32601, message: "Method not found" } });
  }
}

const input = createInterface({ input: process.stdin });
input.on("line", handle);
