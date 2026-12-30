/** The Deno distribution's form dispatch across independently loaded copies. */
import { describe } from "@executablemd/test-support/bdd";
import { shellQuote } from "@executablemd/test-support/launch";
import { exec } from "@effectionx/process";
import { exists } from "@effectionx/fs";
import { fileURLToPath } from "node:url";
import { useTempDirectory } from "../lib/temp-directory.ts";
import { compiledFormDispatchCases } from "./component-form-dispatch-cases.ts";

const BINARY = fileURLToPath(new URL("../../dist/xmd", import.meta.url));

describe("compiled form dispatch across loaded copies", () => {
  compiledFormDispatchCases(function* () {
    if (!(yield* exists(BINARY))) {
      throw new Error("Build dist/xmd with deno task build before running this suite");
    }
    const directory = yield* useTempDirectory("xmd-form-dispatch-");
    return {
      directory,
      *run(args, withoutRuntime) {
        const result = yield* exec(shellQuote(BINARY), {
          arguments: args,
          cwd: directory,
          ...(withoutRuntime ? { env: { PATH: directory } } : {}),
        }).join();
        return { code: result.code ?? 1, output: result.stdout + result.stderr };
      },
    };
  });
});
