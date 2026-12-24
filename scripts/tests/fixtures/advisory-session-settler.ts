/**
 * A process that takes one agent session, says how it was constructed, and
 * leaves it cleanly, under its own runtime.
 *
 * It prints the route it found or published, or the name of its refusal.
 */
import { main } from "effection";
import process from "node:process";
import { createBunSessionRouteStore, createDenoSessionRouteStore } from "@executablemd/acp";
import { createBunAgentSessionHost, createDenoAgentSessionHost } from "@executablemd/runtime";
import { SESSION } from "../advisory-lock-hosts.ts";

const root = process.argv[2]!;
const bun = createBunAgentSessionHost(root);
const host = bun ?? createDenoAgentSessionHost(root);
const routes = bun ? createBunSessionRouteStore(root, bun) : createDenoSessionRouteStore(root);
if (!host || !routes) {
  throw new Error("this host owns no agent session");
}

await main(function* () {
  const outcome = yield* host.coordinator.coordinate(
    SESSION,
    { kind: "session", operationId: "settler" },
    function* (ownership) {
      // Each runtime offers another account, so the answer names the first one.
      const route = yield* routes.publish(
        bun
          ? { schema: "session-route.v1", route: "acp-first", ...SESSION }
          : {
              schema: "session-route.v1",
              route: "client-native",
              ...SESSION,
              nativeSessionId: "11111111-2222-3333-4444-555555555555",
              identityProvenance: "client-allocated",
              instructionsDigest: "a".repeat(64),
              launcher: "claude",
            },
      );
      ownership.quiesced();
      return route.route;
    },
  );
  console.log(outcome.ok ? outcome.value : outcome.error.name);
});
