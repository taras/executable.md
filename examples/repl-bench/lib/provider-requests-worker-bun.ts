import { main } from "effection";
import { compileTempFile } from "@executablemd/core";
import { API } from "@executablemd/runtime";
import { useBunComponentModuleLoader } from "@executablemd/core/host/bun";
import { installBunEvalModules } from "../../../packages/cli/src/bun-eval-modules.ts";
import { recordProviderRequests } from "./provider-requests-worker.ts";

await main(function* (args) {
  installBunEvalModules();
  yield* API.Env.around(
    { compile: ([source, options]) => compileTempFile(source, options) },
    { at: "min" },
  );
  yield* useBunComponentModuleLoader();
  yield* recordProviderRequests(args);
});
