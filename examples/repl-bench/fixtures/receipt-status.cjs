const { randomUUID } = require("node:crypto");
const { access, readFile, writeFile } = require("node:fs");
const { createInterface } = require("node:readline");

let sessionId;
let timer;
const input = createInterface({ input: process.stdin });
input.on("line", handle);
input.once("close", () => {
  input.off("line", handle);
  clearTimeout(timer);
});

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

function answer(id, text) {
  send({
    method: "session/update",
    params: {
      sessionId,
      update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
    },
  });
  send({ id, result: { stopReason: "end_turn" } });
}

function handle(line) {
  const { id, method, params } = JSON.parse(line);
  if (method === "session/cancel") {
    clearTimeout(timer);
  }
  if (id === undefined) {
    return;
  }
  if (method === "initialize") {
    send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
  } else if (method === "session/new" || method === "session/load") {
    sessionId = method === "session/new" ? randomUUID() : params.sessionId;
    send({ id, result: { sessionId } });
  } else if (method === "session/prompt") {
    const prompt = params.prompt.map((block) => block.text ?? "").join("");
    readFile("receipt-turn", "utf8", (error, previous) => {
      if (error && error.code !== "ENOENT") {
        throw error;
      }
      const turn = Number(previous ?? 0) + 1;
      save("receipt-turn", String(turn), () => respond(id, prompt, turn));
    });
  } else {
    send({ id, error: { code: -32601, message: "Method not found" } });
  }
}

function save(path, text, written) {
  writeFile(path, text, (error) => {
    if (error) {
      throw error;
    }
    written();
  });
}

function respond(id, prompt, turn) {
  switch (turn) {
    case 1:
      save("receipt-prompt.txt", prompt, () => {
        answer(
          id,
          [
            '<Status id="receipt">I’ll compare the line items with the total.</Status>',
            '<Status id="currency">I’ll check the currency.</Status>',
            '<Let as="entry" select="code">',
            "````xmd",
            "```sh exec",
            "printf '%s\\n' 'Receipt check started.'",
            "while [ ! -f receipt-finding ]; do sleep 0.05; done",
            "printf '%s\\n' 'The line items match.'",
            "```",
            "````",
            "</Let>",
            "<REPL.EntryInput>{entry}</REPL.EntryInput>",
            "<REPL.Submit />",
          ].join("\n"),
        );
      });
      break;
    case 2:
      answer(
        id,
        [
          '<Status id="receipt">The line items match. I’ll check the tax.</Status>',
          "<REPL.Bindings />",
        ].join("\n"),
      );
      break;
    case 3:
      save("receipt-answer-waiting", "waiting", () => {
        gate("receipt-answer", () =>
          answer(id, "<Output>The difference is the tax on delivery.</Output>"),
        );
      });
      break;
    case 4:
      answer(
        id,
        [
          '<Status id="receipt">I’ll check the second receipt.</Status>',
          '<Let as="entry" select="code">',
          "```xmd",
          '<Status id="round">Round status must stay hidden.</Status>',
          "```",
          "</Let>",
          "<REPL.EntryInput>{entry}</REPL.EntryInput>",
          "<REPL.Submit />",
        ].join("\n"),
      );
      break;
    case 5:
      save("receipt-round-feedback.txt", prompt, () =>
        answer(id, "<Output>The second receipt check finished.</Output>"),
      );
      break;
    default:
      throw new Error("Unexpected prompt " + turn);
  }
}

function gate(path, release) {
  timer = setTimeout(() => {
    access(path, (error) => {
      if (error?.code === "ENOENT") {
        gate(path, release);
      } else if (error) {
        throw error;
      } else {
        release();
      }
    });
  }, 20);
}
