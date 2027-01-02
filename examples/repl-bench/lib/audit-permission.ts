import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import process from "node:process";
import { clearInterval, setInterval } from "node:timers";
import { createAcpxProvider } from "@executablemd/acp";
import { registerAgentProvider } from "@executablemd/agent/api";
import { Plugin } from "@executablemd/core/api";
import {
  createFakeAcp,
  makeRegistry,
  makeStore,
} from "../../../packages/cli/tests/support/fake-acp.ts";

/** One controlled native request: its turn, command and offered options. */
const AUDITS = [
  {
    turn: "audit-A",
    command: "git rev-parse HEAD && git status --short",
    description: "Read the current Git revision and working-tree status?",
    choices: [
      { optionId: "allow-A", name: "Allow once", kind: "allow_once" },
      { optionId: "deny-A", name: "Deny once", kind: "reject_once" },
    ],
    reply: "audit A complete",
  },
  {
    turn: "audit-B",
    command: "git log -1 --oneline",
    description: "",
    choices: [
      { optionId: "allow-B", name: "Allow log once", kind: "allow_once" },
      { optionId: "deny-B", name: "Deny log once", kind: "reject_once" },
    ],
    reply: "audit B complete",
  },
] as const;

/**
 * The peer's own withdrawal of request A, once the case writes `withdraw-A`.
 *
 * Logged as `{turn, withdrawn: true}` before the request is aborted, apart from
 * the `cancelled` response that withdrawal then produces. The poll is unref'd,
 * so a case that never withdraws keeps no process alive.
 */
function withdrawal(log: string): Promise<void> {
  return new Promise((resolve) => {
    const poll = setInterval(() => {
      if (existsSync(join(process.cwd(), "withdraw-A"))) {
        clearInterval(poll);
        appendFileSync(log, JSON.stringify({ turn: "audit-A", withdrawn: true }) + "\n");
        resolve();
      }
    }, 50);
    poll.unref();
  });
}

/**
 * A controlled ACP peer that asks one native permission per Prompt.
 *
 * Each Prompt's text names its turn. The peer appends the exact
 * `session/request_permission` response it receives — the turn that asked and
 * the raw `outcome.optionId`, or `cancelled` — to `permission-peer.log` in the
 * REPL's working directory, the moment the response arrives and before the
 * turn completes. The log starts empty when the REPL installs this peer.
 */
export default Plugin({
  name: "audit-permission-fixture",
  *install({ command }) {
    if (command !== "repl") {
      return undefined;
    }
    const log = join(process.cwd(), "permission-peer.log");
    writeFileSync(log, "");
    const fixture = createFakeAcp();
    for (const audit of AUDITS) {
      fixture.script({
        requestsTool: { command: audit.command, description: audit.description },
        permissionChoices: existsSync(join(process.cwd(), "three-choices"))
          ? [
              audit.choices[0],
              { optionId: "deny-with-note", name: "Decline with a note", kind: "reject_once" },
              audit.choices[1],
            ]
          : audit.choices,
        reply: audit.reply,
        ...(audit.turn === "audit-A" ? { withdraw: withdrawal(log) } : {}),
      });
    }
    fixture.onResponse = (response) => {
      const turn = AUDITS.find((one) => response.prompt.includes(one.turn))?.turn ?? "unknown";
      appendFileSync(log, JSON.stringify({ turn, optionId: response.optionId }) + "\n");
    };
    yield* registerAgentProvider(
      "audit-permission-fixture",
      createAcpxProvider({
        createRuntime: (options) => fixture.create(options),
        agentRegistry: makeRegistry({ fixture: "audit-permission" }),
        sessionStore: makeStore(),
      }),
    );
    return undefined;
  },
});
