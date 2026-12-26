#!/usr/bin/env node
// An ACP agent that answers every prompt with one file, and records the prompt in another.
const { appendFileSync, readFileSync } = require("node:fs");
const { createInterface } = require("node:readline");

const [, , reply, prompts] = process.argv;

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

function answer({ method, params }) {
  switch (method) {
    case "initialize":
      return { protocolVersion: 1, agentCapabilities: {}, authMethods: [] };
    case "session/new":
      return { sessionId: "plan-peer" };
    case "session/prompt":
      appendFileSync(prompts, JSON.stringify(params.prompt) + "\n");
      send({
        method: "session/update",
        params: {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: readFileSync(reply, "utf8") },
          },
        },
      });
      return { stopReason: "end_turn" };
    default:
      return {};
  }
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const message = JSON.parse(line);
  if (message.id !== undefined && message.method !== undefined) {
    send({ id: message.id, result: answer(message) });
  }
});
