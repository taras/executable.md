import { describe, it } from "../bdd.ts";
import { expect } from "../expect.ts";
import { hostShellPath, shellQuote } from "../launch.ts";
import { exec, ProcessApi } from "@effectionx/process";
import { scoped } from "effection";

describe("process command quoting", () => {
  it("preserves Windows executable paths through the shell:false parser", function* () {
    const paths = [String.raw`\\server\share\bun.exe`, String.raw`C:\Users\$runner\bun.exe`];
    const actual = yield* scoped(function* () {
      const commands: string[] = [];
      yield* ProcessApi.around({
        *exec([command]) {
          commands.push(command);
          throw new Error("recorded command");
        },
      });
      for (const path of paths) {
        try {
          yield* exec(shellQuote(path));
          throw new Error("process double did not record the command");
        } catch (error) {
          if (!(error instanceof Error) || error.message !== "recorded command") {
            throw error;
          }
        }
      }
      return commands;
    });
    expect(actual).toEqual(paths);
  });

  // deno-lint-ignore require-yield
  it("quotes service paths for the shell of each host", function* () {
    const path = String.raw`C:\Program Files\Bun\bun.exe`;
    expect(hostShellPath(path, "win32")).toBe(`"${path}"`);
    expect(hostShellPath("a'b", "darwin")).toBe(shellQuote("a'b"));
  });
});
