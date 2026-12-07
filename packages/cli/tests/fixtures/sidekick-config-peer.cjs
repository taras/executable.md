#!/usr/bin/env node
const { readFile } = require("node:fs/promises");
const { createInterface } = require("node:readline");

const choices = [
  { value: "fixture-balanced", name: "Balanced" },
  { value: "fixture-fast", name: "Fast" },
  { value: "fixture-plain", name: "Plain" },
];
const efforts = {
  "fixture-balanced": [{ value: "medium", name: "Medium" }],
  "fixture-fast": [
    { value: "low", name: "Low" },
    { value: "high", name: "High" },
  ],
};
let model = choices[0].value;
let effort = efforts[model][0].value;
let mode;
let directory;

function configOptions() {
  if (mode === "no-models") {
    return [];
  }
  const models = choices;
  const options = [
    {
      id: "model",
      name: "Model",
      type: "select",
      category: "model",
      currentValue: model,
      options: models,
    },
  ];
  if (efforts[model]) {
    options.push({
      id: "effort",
      name: "Effort",
      type: "select",
      category: "thought_level",
      currentValue: effort,
      options: efforts[model],
    });
  }
  return options;
}

function send(message) {
  process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
}

function handle({ id, method, params }) {
  if (id === undefined) {
    return;
  }
  const reply = (result) => send({ id, result });
  switch (method) {
    case "initialize":
      reply({ protocolVersion: 1, agentCapabilities: { loadSession: true }, authMethods: [] });
      break;
    case "session/new":
    case "session/load":
      mode = undefined;
      directory = params.cwd;
      readFile(require("node:path").join(params.cwd, "provider-mode"), "utf8")
        .then(
          (text) => {
            mode = text.trim();
          },
          () => {},
        )
        .finally(() =>
          reply({
            sessionId: params.sessionId ?? "fixture-session",
            configOptions: configOptions(),
          }),
        );
      break;
    case "session/set_config_option":
      readFile(require("node:path").join(directory, "provider-mode"), "utf8").then(
        (text) => apply(text.trim()),
        () => apply(""),
      );
      function apply(mode) {
        if (
          params.configId === "model" &&
          choices.some((choice) => choice.value === params.value)
        ) {
          if (params.value !== "fixture-fast" || mode !== "refuse") {
            model = params.value;
            effort = efforts[model]?.[0]?.value;
          }
        } else if (params.configId === "effort") {
          effort = params.value;
        }
        reply({ configOptions: configOptions() });
      }
      break;
    case "session/prompt":
      send({
        method: "session/update",
        params: {
          sessionId: params.sessionId,
          update: {
            sessionUpdate: "agent_message_chunk",
            content: { type: "text", text: "<Output>Fixture confirmed.</Output>" },
          },
        },
      });
      reply({ stopReason: "end_turn" });
      break;
    default:
      send({ id, error: { code: -32601, message: "Unsupported fixture method" } });
  }
}

createInterface({ input: process.stdin }).on("line", (line) => handle(JSON.parse(line)));
