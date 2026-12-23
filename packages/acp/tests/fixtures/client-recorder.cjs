/**
 * An ACP agent that writes down who connected to it.
 *
 * `node client-recorder.cjs <file>` opens one session and does nothing else.
 */
const { writeFile } = require("node:fs");
const { createInterface } = require("node:readline");

const [, , log] = process.argv;

function result(request) {
  if (request.method === "initialize") {
    return {
      protocolVersion: 1,
      agentCapabilities: { loadSession: false, promptCapabilities: {} },
      authMethods: [],
    };
  }
  return request.method === "session/new" ? { sessionId: "recorded" } : {};
}

function reply(request) {
  process.stdout.write(
    `${JSON.stringify({ jsonrpc: "2.0", id: request.id, result: result(request) })}\n`,
  );
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const request = JSON.parse(line);
  if (request.id === undefined) {
    return;
  }
  if (request.method !== "initialize") {
    reply(request);
    return;
  }
  writeFile(log, JSON.stringify(request.params.clientInfo), (error) => {
    if (error) {
      throw error;
    }
    reply(request);
  });
});
