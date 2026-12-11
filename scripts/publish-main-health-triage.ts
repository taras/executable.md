import { main } from "effection";
import { exec, Stdio } from "@effectionx/process";
import { Gh } from "./lib/github.ts";
import { publishTriage } from "./lib/triage-publication.ts";

main(function* () {
  // Neither API payloads nor subprocess errors belong in the workflow log.
  yield* Stdio.around({ *stdout() {}, *stderr() {} });
  try {
    const disposition = yield* Gh.with(
      {
        *run(args) {
          return (yield* exec("gh", { arguments: args }).expect()).stdout;
        },
      },
      () =>
        publishTriage({
          repo: Deno.env.get("GITHUB_REPOSITORY") ?? "",
          source: Deno.env.get("SOURCE") ?? "",
          receipt: Deno.env.get("RECEIPT") ?? "",
          healthRun: Deno.env.get("GITHUB_RUN_ID") ?? "",
          artifact: Deno.env.get("ARTIFACT") ?? "",
        }),
    );
    console.log(`Triage publication: ${disposition}`);
  } catch {
    throw new Error("Triage publication failed to validate or deliver.");
  }
});
