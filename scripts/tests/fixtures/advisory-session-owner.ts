/** A process that owns one agent session until it is killed, under its own runtime. */
import { main, suspend } from "effection";
import process from "node:process";
import type { AgentSessionKey } from "@executablemd/runtime";
import { advisorySessionHost, SESSION } from "../advisory-lock-hosts.ts";

// A pending timer: with nothing on the event loop the runtime exits by itself,
// which would release the lock without the kill this process exists for.
setInterval(() => {}, 60_000);

function parseSessionKey(raw: string | undefined): AgentSessionKey {
  if (raw === undefined) {
    return SESSION;
  }
  const parsed: unknown = JSON.parse(raw);
  if (typeof parsed !== "object" || parsed === null) {
    throw new Error("session key argument must be a JSON object");
  }
  const provider: unknown = Reflect.get(parsed, "provider");
  const agent: unknown = Reflect.get(parsed, "agent");
  const sessionKey: unknown = Reflect.get(parsed, "sessionKey");
  if (typeof provider !== "string" || typeof agent !== "string" || typeof sessionKey !== "string") {
    throw new Error("session key argument requires string provider, agent and sessionKey");
  }
  return { provider, agent, sessionKey };
}

await main(function* () {
  const outcome = yield* advisorySessionHost(process.argv[2]!).coordinator.coordinate(
    parseSessionKey(process.argv[3]),
    { kind: "native-launch", operationId: "killed-owner" },
    function* () {
      console.log("held");
      yield* suspend();
    },
  );
  console.log(outcome.ok ? "ended" : outcome.error.name);
});
