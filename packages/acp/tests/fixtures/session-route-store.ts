import { createBunAgentSessionHost } from "@executablemd/runtime";
import { cliRuntime } from "@executablemd/test-support/launch";
import { createBunSessionRouteStore } from "../../src/bun-session-route.ts";
import { createDenoSessionRouteStore } from "../../src/session-route.ts";
import type { AgentSessionRouteStore } from "../../src/session-route.ts";

/** The durable store assembled by the invoking runtime. */
export function durableRouteStore(root: string): AgentSessionRouteStore {
  if (cliRuntime() === "bun") {
    const host = createBunAgentSessionHost(root);
    if (!host) {
      throw new Error("this Bun host keeps no durable routes");
    }
    return createBunSessionRouteStore(root, host);
  }
  const store = createDenoSessionRouteStore(root);
  if (store === undefined) {
    throw new Error("this host keeps no durable routes");
  }
  return store;
}
