/**
 * Install the Plugin from the origin this program was loaded from, then open an
 * ACP session with the agent named on the command line.
 *
 * It installs the Plugin itself: `--plugin` refuses a remote URL, so a package
 * from JSR reaches a host through a program that imports it. It opens the
 * session because the ACP client asks where it is only when it connects.
 */

import process from "node:process";
import { ensure, main, until } from "effection";
import { createAcpRuntime, createAcpxSessionStore } from "@executablemd/acp";
import { API } from "@executablemd/runtime";
import workflowPlugin from "../../../plugin.ts";
import { CREDENTIAL_HELPER_MODULE } from "../../../src/git/credential-helper-entry.ts";

await main(function* ([directory, ...agent]) {
  yield* API.Env.around(
    {
      // deno-lint-ignore require-yield
      *command([args = []]) {
        return [process.execPath, "run", "--allow-all", import.meta.url, ...args];
      },
    },
    { at: "min" },
  );
  if (workflowPlugin.install === undefined) {
    throw new Error("the Plugin has nothing to install");
  }
  yield* workflowPlugin.install({ command: "run", args: [] });

  const runtime = createAcpRuntime({
    cwd: directory,
    sessionStore: createAcpxSessionStore(directory),
    agentRegistry: { resolve: () => agent, list: () => ["recorder"] },
    permissionMode: "deny-all",
    nonInteractivePermissions: "deny",
  });
  yield* ensure(() => until(runtime.shutdown()));
  yield* until(
    runtime.ensureSession({ sessionKey: "remote", agent: "recorder", mode: "persistent" }),
  );
  console.log(CREDENTIAL_HELPER_MODULE);
});
