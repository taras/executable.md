import { registerComponents } from "@executablemd/core";
import { Plugin } from "@executablemd/core/api";
import { cwd } from "@executablemd/runtime";
import { runCli } from "@executablemd/test-support/launch";
import { Stdio } from "@effectionx/process";
import { scoped } from "effection";
import { z } from "zod";

const argumentsSchema = z.array(z.string());

export default Plugin({
  name: "cli-document-suites",
  *install({ command }) {
    if (command !== "test") {
      return undefined;
    }

    yield* registerComponents([
      {
        name: "XMD.Run",
        origin: "cli-document-suites",
        description: "Run the source CLI from the current test fixture and capture its result.",
        props: {
          type: "object",
          properties: { args: { type: "array", items: { type: "string" } } },
          required: ["args"],
          additionalProperties: false,
        },
        returns: {
          type: "object",
          properties: {
            exitCode: { type: "integer" },
            stdout: { type: "string" },
            stderr: { type: "string" },
          },
          required: ["exitCode", "stdout", "stderr"],
          additionalProperties: false,
        },
        *fn({ args }) {
          const { code, signal, stdout, stderr } = yield* scoped(function* () {
            // The launcher captures the child streams separately from Stdio forwarding.
            yield* Stdio.around({ *stdout() {}, *stderr() {} });
            return yield* runCli(["run", ...argumentsSchema.parse(args)], {
              cwd: yield* cwd(),
            }).join();
          });
          if (typeof code !== "number") {
            throw new Error(
              `xmd run ended without an exit code (${signal ?? "unknown signal"})\n` +
                `stdout:\n${stdout}\nstderr:\n${stderr}`,
            );
          }
          return { exitCode: code, stdout, stderr };
        },
      },
    ]);
    return undefined;
  },
});
