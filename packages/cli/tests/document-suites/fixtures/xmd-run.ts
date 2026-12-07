import { registerComponents } from "@executablemd/core";
import type { ComponentRegistration } from "@executablemd/core";
import { Plugin } from "@executablemd/core/api";
import { cwd } from "@executablemd/runtime";
import { runCli } from "@executablemd/test-support/launch";
import { Stdio } from "@effectionx/process";
import { scoped } from "effection";
import { z } from "zod";

const argumentsSchema = z.array(z.string());

function cliComponent(
  name: string,
  subcommand: "run" | "syntax" | "test",
  description: string,
): ComponentRegistration {
  return {
    name,
    origin: "cli-document-suites",
    description,
    props: {
      type: "object",
      properties: {
        args: { type: "array", items: { type: "string" } },
        ...(subcommand === "run" ? { preparedDeno: { type: "boolean" } } : {}),
      },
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
    *fn({ args, preparedDeno }) {
      const { code, signal, stdout, stderr } = yield* scoped(function* () {
        // The launcher captures the child streams separately from Stdio forwarding.
        yield* Stdio.around({ *stdout() {}, *stderr() {} });
        return yield* runCli([subcommand, ...argumentsSchema.parse(args)], {
          cwd: yield* cwd(),
          preparedDeno: subcommand !== "run" || preparedDeno === true,
        }).join();
      });
      if (typeof code !== "number") {
        throw new Error(
          `xmd ${subcommand} ended without an exit code (${signal ?? "unknown signal"})\n` +
            `stdout:\n${stdout}\nstderr:\n${stderr}`,
        );
      }
      return { exitCode: code, stdout, stderr };
    },
  };
}

export default Plugin({
  name: "cli-document-suites",
  *install({ command }) {
    if (command !== "test") {
      return undefined;
    }

    yield* registerComponents([
      cliComponent(
        "XMD.Run",
        "run",
        "Run the source CLI from the current test fixture and capture its result.",
      ),
      cliComponent(
        "XMD.Syntax",
        "syntax",
        "Inspect the CLI syntax catalog from the current test fixture.",
      ),
      cliComponent(
        "XMD.Test",
        "test",
        "Run a test document in a separate CLI process from the current test fixture.",
      ),
    ]);
    return undefined;
  },
});
