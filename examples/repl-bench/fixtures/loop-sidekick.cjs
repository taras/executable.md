// A Sidekick ACP peer for the loop journeys, which answers after a reopen too.
//
// It submits one Round, held until the case writes `queue-release`, for "Start the
// held checkout round.", searches for "Search the checkout.", names a component that
// does not exist for "Use a missing component.", leaves "Wait for me." unanswered
// until it is cancelled, and answers every other prompt with "Checked.". Each prompt
// is appended to `sidekick-prompts.jsonl` in the working directory.
const { randomUUID } = require("node:crypto");
const { createInterface } = require("node:readline");
const { appendFileSync } = require("node:fs");

const ROUND = `<Let as="entry" select="code">
~~~~xmd
\`\`\`sh exec
printf '%s\\n' 'Queue gate held'
while [ ! -f queue-release ]; do sleep 0.05; done
printf '%s\\n' 'Queue gate released'
\`\`\`
~~~~
</Let>
<REPL.EntryInput>{entry}</REPL.EntryInput>
<REPL.Submit />`;

const REPLIES = {
  "Start the held checkout round.": ROUND,
  "Search the checkout.": '<REPL.Search query="Executable Markdown Agents" />',
  "Use a missing component.": "<MissingLoopStep />",
};

let waiting;

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line);
  if (id === undefined) {
    if (method === "session/cancel" && waiting !== undefined) {
      send({ id: waiting, result: { stopReason: "cancelled" } });
      waiting = undefined;
    }
    return;
  }
  switch (method) {
    case "initialize":
      send({ id, result: { protocolVersion: 1, agentCapabilities: { loadSession: true } } });
      break;
    case "session/new":
      send({ id, result: { sessionId: randomUUID() } });
      break;
    case "session/load":
      send({ id, result: { sessionId: params.sessionId } });
      break;
    case "session/prompt": {
      const prompt = params.prompt.map((block) => block.text ?? "").join("");
      appendFileSync("sidekick-prompts.jsonl", JSON.stringify({ prompt }) + "\n");
      const said = prompt.split("The person says:\n\n")[1]?.trim();
      if (said === "Wait for me.") {
        waiting = id;
        break;
      }
      const text = REPLIES[said] ?? "<Output>Checked.</Output>";
      send({
        method: "session/update",
        params: {
          sessionId: params.sessionId,
          update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text } },
        },
      });
      send({ id, result: { stopReason: "end_turn" } });
      break;
    }
    default:
      send({ id, error: { code: -32601, message: "Method not found" } });
  }
});
