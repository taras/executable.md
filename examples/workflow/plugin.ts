/**
 * Durable workflow runs, as an XMD Plugin.
 *
 * ```sh
 * xmd --plugin=./examples/workflow run document.md
 * ```
 *
 * Selecting it installs the run lifecycle and answer delivery as the providers
 * of their contextual Apis, for the command that selected it. It adds nothing a
 * document can write, and opens no run store and creates no directory until one
 * of those Apis is asked for something.
 */

import { until } from "effection";
import type { Operation } from "effection";
import { Plugin } from "@executablemd/core/api";
import type { PluginInstallation, PluginInstallRequest } from "@executablemd/core/api";

export default Plugin({
  name: "executablemd-workflow-example",
  *install(request: PluginInstallRequest): Operation<PluginInstallation | undefined> {
    if (request.command !== "run") {
      return undefined;
    }
    if (!Reflect.has(globalThis, "Deno")) {
      throw new Error(
        "the workflow example keeps its runs with Deno's SQLite and file locks. Run it with the " +
          "compiled xmd binary, or with the Deno entrypoint.",
      );
    }
    // Loaded after that refusal, because the run store imports `node:sqlite`
    // and a runtime without it would fail on the import instead.
    const { useDenoWorkflowHost } = yield* until(import("./src/host/deno-workflow.ts"));
    const host = yield* useDenoWorkflowHost();
    yield* host.useLifecycle();
    yield* host.useDelivery();
    return undefined;
  },
});
