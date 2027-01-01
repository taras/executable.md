import { createBunAgentSessionHost, createDenoAgentSessionHost } from "@executablemd/runtime";
import { cliRuntime } from "@executablemd/test-support/launch";

/** The production ownership host for the runtime running this fixture. */
export function sessionCoordinatorHost(root: string) {
  const host =
    cliRuntime() === "bun" ? createBunAgentSessionHost(root) : createDenoAgentSessionHost(root);
  if (!host) {
    throw new Error("this runtime has no session ownership host");
  }
  return host;
}
