const { randomUUID } = require("node:crypto");
const { access, writeFile } = require("node:fs");
const { createInterface } = require("node:readline");

const sessionId = randomUUID();
let active;
const input = createInterface({ input: process.stdin });
input.on("line", handle);
input.once("close", () => {
  input.off("line", handle);
  clearTimeout(active?.timer);
});

function send(message, written) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n", written);
}

function update(text, written) {
  send(
    {
      method: "session/update",
      params: {
        sessionId,
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
      },
    },
    written,
  );
}

function rows(from, to) {
  return Array.from(
    { length: to - from },
    (_, index) => "Log row " + String(from + index).padStart(2, "0"),
  ).join("\n");
}

function handle(line) {
  const { id, method, params } = JSON.parse(line);
  if (method === "session/cancel" && active !== undefined) {
    clearTimeout(active.timer);
    send({ id: active.id, result: { stopReason: "cancelled" } });
    active = undefined;
  }
  if (id === undefined) {
    return;
  }
  if (method === "initialize") {
    send({ id, result: { protocolVersion: 1, agentCapabilities: {} } });
  } else if (method === "session/new") {
    send({ id, result: { sessionId } });
  } else if (method === "session/prompt") {
    const prompt = params.prompt.map((block) => block.text ?? "").join("");
    const turn = { id };
    active = turn;
    if (prompt.includes("Read the live log.")) {
      update("<Output>" + rows(0, 40));
      gate(turn, "live-next", () => {
        update("\n" + rows(40, 60), () => {
          writeFile("live-next-sent", "sent", (error) => {
            if (error) {
              throw error;
            }
          });
        });
        gate(turn, "live-finish", () => {
          update("\nLog row 60</Output>");
          gate(turn, "live-complete", () => settle(turn, "end_turn"));
        });
      });
    } else {
      gate(turn, "live-fail", () => settle(turn, "max_tokens"));
    }
  } else {
    send({ id, error: { code: -32601, message: "Method not found" } });
  }
}

function settle(turn, stopReason) {
  active = undefined;
  send({ id: turn.id, result: { stopReason } });
}

function gate(turn, path, release) {
  turn.timer = setTimeout(() => {
    access(path, (error) => {
      if (active !== turn) {
        return;
      }
      if (error?.code === "ENOENT") {
        gate(turn, path, release);
      } else if (error) {
        throw error;
      } else {
        release();
      }
    });
  }, 20);
}
