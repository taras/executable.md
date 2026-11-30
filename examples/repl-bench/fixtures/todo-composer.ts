import { join } from "node:path";
import type { ReplPluginInstallation } from "@executablemd/cli/api";
import { Plugin } from "@executablemd/core/api";
import { writeTextFile } from "@executablemd/runtime";
import type { Operation } from "effection";

export default Plugin({
  name: "todo-composer-fixture",
  *install({ command }): Operation<ReplPluginInstallation | undefined> {
    if (command !== "repl") {
      return undefined;
    }
    return {
      repl: {
        *initialize({ workspace }) {
          yield* writeTextFile(join(workspace, "todo.md"), "- [ ] Run the checkout tests\n");
        },
      },
    };
  },
});
