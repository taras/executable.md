/**
 * Rerun the failed jobs of the CI attempt Main Health classified as a lost npm
 * download. The classification lives in `lib/main-health.ts` and the identity
 * check in `lib/github.ts`; this holds the process that runs `gh`.
 */
import { main } from "effection";
import type { Operation } from "effection";
import { exec } from "@effectionx/process";

import { Gh, quietPayloads, retryFailedJobs } from "./lib/github.ts";

main(function* () {
  const repo = Deno.env.get("GITHUB_REPOSITORY");
  const source = Deno.env.get("RETRY");
  if (repo === undefined || source === undefined) {
    throw new Error("GITHUB_REPOSITORY and RETRY must be set");
  }

  yield* quietPayloads();

  const gh = {
    *run(args: string[]): Operation<string> {
      return (yield* exec("gh", { arguments: args }).expect()).stdout;
    },
  };

  const outcome = yield* Gh.with(gh, () => retryFailedJobs(repo, source));
  console.log(`retry: ${outcome}`);
});
