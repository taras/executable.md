const { randomUUID } = require("node:crypto");
const { appendFile } = require("node:fs");
const { join } = require("node:path");
const { createInterface } = require("node:readline");

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

let sessionId;
let loaded = false;
let held;
const queueJourney = process.argv[2] === "queue-retention";
const events = join(__dirname, "calls.jsonl");

function record(kind, message, session, next) {
  appendFile(events, JSON.stringify([kind, message, session]) + "\n", (error) => {
    if (error) {
      throw error;
    }
    next();
  });
}
const input = createInterface({ input: process.stdin });
input.on("line", handle);
input.once("close", () => input.off("line", handle));

function handle(line) {
  const { id, method, params } = JSON.parse(line);
  if (method === "session/cancel" && params.sessionId === sessionId && held !== undefined) {
    send({ id: held, result: { stopReason: "cancelled" } });
    held = undefined;
  }
  if (id === undefined) {
    return;
  }
  function reply(result) {
    send({ id, result });
  }
  switch (method) {
    case "initialize":
      reply({ protocolVersion: 1, agentCapabilities: { loadSession: true } });
      break;
    case "session/new":
      sessionId = randomUUID();
      loaded = false;
      reply({ sessionId });
      break;
    case "session/load":
      sessionId = params.sessionId;
      loaded = true;
      reply({ sessionId });
      break;
    case "session/prompt": {
      if (sessionId === undefined || params.sessionId !== sessionId) {
        send({ id, error: { code: -32602, message: "Session has not been opened" } });
        break;
      }
      const text = params.prompt.map((block) => block.text ?? "").join("");
      const message = text.split("The person says:\n\n").at(-1);
      if (message === "Hold this exchange.") {
        break;
      }
      const response =
        message === "Check saved exchange."
          ? "Saved reply confirmed."
          : loaded && message === "  Local draft A &?=\n\nLocal draft B #%+  "
            ? "Draft received."
            : "Unexpected message.";
      function answer(output) {
        send({
          method: "session/update",
          params: {
            sessionId: params.sessionId,
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: `<Output>${output}</Output>` },
            },
          },
        });
        reply({ stopReason: "end_turn" });
      }
      if (queueJourney) {
        record("received", message, sessionId, () => {
          if (message === "Hello World!") {
            held = id;
            return;
          }
          const output = loaded ? "Received " + message : "Expected the saved session.";
          record("answered", message, sessionId, () => answer(output));
        });
      } else {
        answer(response);
      }
      break;
    }
    default:
      send({ id, error: { code: -32601, message: "Method not found" } });
  }
}
