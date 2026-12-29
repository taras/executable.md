import { join } from "node:path";
import type { ReplPluginInstallation } from "@executablemd/cli/api";
import { Todo } from "../../../packages/cli/src/repl/todo/service.ts";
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
          // This initializer follows TODO's first read, so publish the seed before the first frame.
          const todo = yield* Todo.get();
          if (todo === undefined) {
            throw new Error("The TODO service was not initialized before the composer fixture.");
          }
          yield* todo.read();
        },
      },
    };
  },
});
