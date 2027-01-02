import { main } from "effection";
import { compileDataUri } from "@executablemd/core";
import { API } from "@executablemd/runtime";
import { useDenoComponentModuleLoader } from "@executablemd/core/host/deno";
import { recordProviderRequests } from "./provider-requests-worker.ts";

await main(function* (args) {
  yield* API.Env.around(
    { compile: ([source, options]) => compileDataUri(source, options) },
    { at: "min" },
  );
  yield* useDenoComponentModuleLoader();
  yield* recordProviderRequests(args);
});
