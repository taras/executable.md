import { appendFileSync } from "node:fs";
import { join } from "node:path";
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
    choices: [
      { optionId: "allow-A", name: "Allow audit once", kind: "allow_once" },
      { optionId: "deny-A", name: "Deny audit once", kind: "reject_once" },
    ],
    reply: "audit A complete",
  },
  {
    turn: "audit-B",
    command: "git log -1 --oneline",
    choices: [
      { optionId: "allow-B", name: "Allow log once", kind: "allow_once" },
      { optionId: "deny-B", name: "Deny log once", kind: "reject_once" },
    ],
    reply: "audit B complete",
  },
] as const;

/**
 * A controlled ACP peer that asks one native permission per Prompt.
 *
 * Each Prompt's text names its turn. The peer records that turn and the raw
 * option ID it received, one JSON line per decision, in `permission-peer.log`
 * in the REPL's working directory. The adapter reports a decision by kind, and
 * every turn offers exactly one option of each kind, so the kind names the
 * option ID unambiguously.
 */
export default Plugin({
  name: "audit-permission-fixture",
  *install({ command }) {
    if (command !== "repl") {
      return undefined;
    }
    const log = join(Deno.cwd(), "permission-peer.log");
    const fixture = createFakeAcp();
    for (const audit of AUDITS) {
      fixture.script({
        requestsTool: audit.command,
        permissionChoices: audit.choices,
        reply: audit.reply,
      });
    }
    yield* registerAgentProvider(
      "audit-permission-fixture",
      createAcpxProvider({
        createRuntime(options) {
          const runtime = fixture.create(options);
          return {
            ...runtime,
            startTurn(input) {
              const audit = AUDITS.find((one) => input.text.includes(one.turn));
              const before = fixture.decisions.length;
              const turn = runtime.startTurn(input);
              // The decision is recorded once it reaches the peer, whatever the
              // turn's later outcome.
              const recorded = (): void => {
                if (audit === undefined || fixture.decisions.length === before) {
                  return;
                }
                const kind = fixture.decisions[before];
                const option = audit.choices.find((one) => one.kind === kind);
                appendFileSync(
                  log,
                  JSON.stringify({ turn: audit.turn, optionId: option?.optionId ?? kind }) + "\n",
                );
              };
              return {
                ...turn,
                result: turn.result.then(
                  (outcome) => {
                    recorded();
                    return outcome;
                  },
                  (error: unknown) => {
                    recorded();
                    throw error;
                  },
                ),
              };
            },
          };
        },
        agentRegistry: makeRegistry({ fixture: "audit-permission" }),
        sessionStore: makeStore(),
      }),
    );
    return undefined;
  },
});
