import type { Operation } from "effection";
import { Plugin } from "@executablemd/core/api";
import type { PluginInstallRequest } from "@executablemd/core/api";
import type { ReplPluginInstallation } from "../../repl-api.ts";
import { editorDeclaration, editorOpenDeclaration } from "./component.ts";
import { Editor, useEditor } from "./service.ts";

export function editorPluginDeclaresFor(command: string): boolean {
  return command === "repl";
}

/** The document editor a `repl` command runs with. */
export const editorPlugin = Plugin({
  name: "repl-editor",
  // deno-lint-ignore require-yield
  *install(request: PluginInstallRequest): Operation<ReplPluginInstallation | undefined> {
    if (!editorPluginDeclaresFor(request.command)) {
      return undefined;
    }
    return {
      repl: {
        *initialize({ workspace }): Operation<void> {
          yield* useEditor(workspace);
        },
        sidekickComponents: [editorOpenDeclaration(), editorDeclaration()],
        *sidekick(): Operation<void> {
          const editor = yield* Editor.get();
          if (editor === undefined) {
            throw new Error(
              "a Sidekick conversation opened before this session's editor service was " +
                "initialized.",
            );
          }
          yield* editor.installPrompt();
        },
      },
    };
  },
});
