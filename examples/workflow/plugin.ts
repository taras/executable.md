/**
 * Durable workflow runs, as an XMD Plugin.
 *
 * ```sh
 * xmd --plugin=./examples/workflow examples/workflow/start.md
 * ```
 *
 * Selecting it registers the `<Workflow.*>` components and nothing else. No run
 * store is opened, and no directory created, until a document invokes one.
 */

import { until } from "effection";
import type { Operation } from "effection";
import { activePlugins, Plugin } from "@executablemd/core/api";
import type { PluginInstallation, PluginInstallRequest } from "@executablemd/core/api";

const NAME = "executablemd-workflow-example";
const BUNDLED_GIT = "@executablemd/git";

/** The commands that run a document, or describe what one may write. */
const DOCUMENT_COMMANDS: ReadonlySet<string> = new Set(["run", "plan", "syntax"]);

export default Plugin({
  name: NAME,
  *install(request: PluginInstallRequest): Operation<PluginInstallation | undefined> {
    if (!DOCUMENT_COMMANDS.has(request.command)) {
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
    const { useWorkflowComponents } = yield* until(import("./src/components.ts"));
    yield* useWorkflowComponents({
      // A run brings its own Git vocabulary, whose checkouts live in the run's
      // Workspace, and starting a run from inside one is not supported.
      plugins: (yield* activePlugins).filter(({ name }) => name !== NAME && name !== BUNDLED_GIT),
      args: request.args,
    });
    return undefined;
  },
});
