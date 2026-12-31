/**
 * One other process publishing one route.
 *
 * The create-once race must hold across two processes, and only two processes
 * can demonstrate it: one runtime racing itself shares a filesystem cache and a
 * scheduler, and would agree with a broken implementation as readily as a
 * working one.
 *
 * Writes the winner it observed to stdout as JSON, so the parent can prove both
 * processes adopted the same one.
 */
import { main, sleep, until } from "effection";
import { stat, writeFile } from "node:fs/promises";
import process from "node:process";
import { durableRouteStore } from "./session-route-store.ts";
import type { AgentSessionRouteV1 } from "../../src/session-route.ts";

await main(function* () {
  const [root, sessionKey, nativeSessionId, ready] = process.argv.slice(2);

  const store = durableRouteStore(root!);

  const candidate: AgentSessionRouteV1 = {
    schema: "session-route.v1",
    route: "client-native",
    provider: "acpx",
    agent: "claude-cmd",
    sessionKey: sessionKey!,
    nativeSessionId: nativeSessionId!,
    identityProvenance: "client-allocated",
    instructionsDigest: "b".repeat(64),
    launcher: "claude",
  };

  yield* until(writeFile(`${ready}.${nativeSessionId}`, "ready"));
  while (
    !(yield* until(
      stat(ready!).then(
        () => true,
        () => false,
      ),
    ))
  ) {
    yield* sleep(5);
  }

  const winner = yield* store.publish(candidate);
  console.log(JSON.stringify(winner));
});
