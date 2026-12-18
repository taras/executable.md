const { randomUUID } = require("node:crypto");
const { createInterface } = require("node:readline");

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

let sessionId;
let loaded = false;
let held;
const sessionPeer = process.argv[2] === "session-peer";
const { appendFile, readFile } = require("node:fs");
const { join } = require("node:path");

function record(event, next) {
  appendFile(
    join(process.env.HOME, "bench-sidekick-provider-requests.jsonl"),
    JSON.stringify(event) + "\n",
    (error) => {
      if (error) {
        throw error;
      }
      next();
    },
  );
}
const input = createInterface({ input: process.stdin });
input.on("line", handle);
input.once("close", () => input.off("line", handle));

function handle(line) {
  const { id, method, params } = JSON.parse(line);
  if (method === "session/cancel" && held && params.sessionId === sessionId) {
    const call = held;
    held = undefined;
    record({ id: call.key, status: "cancelled" }, () => {
      send({ id: call.id, result: { stopReason: "cancelled" } });
    });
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
      if (sessionPeer) {
        record({ method, session: sessionId }, () => reply({ sessionId }));
      } else {
        reply({ sessionId });
      }
      break;
    case "session/load":
      sessionId = params.sessionId;
      loaded = true;
      if (sessionPeer) {
        record({ method, session: sessionId }, () => reply({ sessionId }));
      } else {
        reply({ sessionId });
      }
      break;
    case "session/prompt": {
      if (sessionId === undefined || params.sessionId !== sessionId) {
        send({ id, error: { code: -32602, message: "Session has not been opened" } });
        break;
      }
      const text = params.prompt.map((block) => block.text ?? "").join("");
      const message = text.split("The person says:\n\n").at(-1);
      function answerWith(answer) {
        send({
          method: "session/update",
          params: {
            sessionId: params.sessionId,
            update: {
              sessionUpdate: "agent_message_chunk",
              content: { type: "text", text: answer },
            },
          },
        });
        reply({ stopReason: "end_turn" });
      }
      if (process.argv[2] === "older-feedback") {
        if (message.trim().startsWith("Save the label colour.")) {
          answerWith(
            '<Output>Choose the parcel label.</Output><Elicit as="answer" schema={{type:"object",properties:{colour:{type:"string",enum:["amber"]}},required:["colour"],additionalProperties:false}}>Label colour?</Elicit>',
          );
        } else if (message.trim().startsWith("Inspect the next run separately.")) {
          answerWith(
            [
              "<Output>Inspecting the next parcel.</Output>",
              '<Let as="source" select="code">',
              "```xmd",
              '<Sleep duration="90s" />',
              "```",
              "</Let>",
              "<REPL.EntryInput>{source}</REPL.EntryInput>",
              "<REPL.Submit />",
            ].join("\n"),
          );
        } else if (message.trim().startsWith("Inspect the earlier run.")) {
          answerWith(
            [
              "<Output>Checking the earlier parcel.</Output>",
              '<Let as="source" select="code">',
              "````xmd",
              "```js eval",
              'throw new Error("Parcel scan failed.");',
              "```",
              "````",
              "</Let>",
              "<REPL.EntryInput>{source}</REPL.EntryInput>",
              "<REPL.Submit />",
            ].join("\n"),
          );
        } else if (text.includes("## REPL.Submit")) {
          held = { id, key: randomUUID() };
        } else {
          answerWith("<Output>The saved label is amber.</Output>");
        }
        return;
      }
      if (sessionPeer) {
        const key = randomUUID();
        record({ id: key, session: sessionId, prompt: text }, () => {
          if (message === "Hello World!") {
            held = { id, key };
            return;
          }
          function complete(answer) {
            record({ id: key, status: "completed", answer }, () => answerWith(answer));
          }
          const question = message.split("\n\nCurrent TODO checklist (fresh recovery state):")[0];
          if (question === "Review the invoice.") {
            function checkInvoice() {
              readFile("invoice-outcome.md", "utf8", (error, decision) => {
                if (error?.code === "ENOENT") {
                  setTimeout(checkInvoice, 50);
                } else if (error) {
                  throw error;
                } else if (decision.trim() === "fail") {
                  record({ id: key, status: "failed" }, () => {
                    send({ id, error: { code: -32603, message: "Invoice provider failure." } });
                  });
                } else {
                  complete("<Output>Invoice acknowledged.</Output>");
                }
              });
            }
            checkInvoice();
            return;
          }
          if (
            question ===
            "Suggest an answer for this field.\nReturn only the wording in Output.\nWhich empty-cart message should I use?\nField: headline"
          ) {
            complete("<Output>Your cart is empty.</Output>");
            return;
          }
          if (question === "Check the subtotal." || question === "What is the shipping date?") {
            complete(
              question === "Check the subtotal."
                ? "<Output>Subtotal acknowledged.</Output>"
                : "<Output>Shipping acknowledged.</Output>",
            );
            return;
          }
          complete(
            `<Output>${loaded ? "Received " + message : "Expected the saved session."}</Output>`,
          );
        });
        break;
      }
      if (message === "Hold this exchange.") {
        break;
      }
      const response =
        message === "Check saved exchange."
          ? "Saved reply confirmed."
          : loaded && message === "  Local draft A &?=\n\nLocal draft B #%+  "
            ? "Draft received."
            : "Unexpected message.";
      answerWith(`<Output>${response}</Output>`);
      break;
    }
    default:
      send({ id, error: { code: -32601, message: "Method not found" } });
  }
}
