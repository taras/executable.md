/**
 * Rerun the failed jobs of the CI attempt Main Health classified as a lost npm
 * download, and wait for that rerun to complete. The classification lives in
 * `lib/main-health.ts` and the identity check and wait in `lib/github.ts`;
 * this holds the process that runs `gh`. The rerun's conclusion is reported by
 * the reconciliation that runs after this job, whatever it concluded.
 */
import { main } from "effection";
import type { Operation } from "effection";
import { exec } from "@effectionx/process";
import process from "node:process";

import { awaitRerun, Gh, quietPayloads, retryFailedJobs } from "./lib/github.ts";

main(function* () {
  const repo = process.env.GITHUB_REPOSITORY;
  const source = process.env.RETRY;
  if (repo === undefined || source === undefined) {
    throw new Error("GITHUB_REPOSITORY and RETRY must be set");
  }

  yield* quietPayloads();

  const gh = {
    *run(args: string[]): Operation<string> {
      return (yield* exec("gh", { arguments: args }).expect()).stdout;
    },
  };

  yield* Gh.with(gh, function* () {
    const outcome = yield* retryFailedJobs(repo, source);
    console.log(`retry: ${outcome}`);
    const rerun = yield* awaitRerun(repo, source);
    console.log(`run ${rerun.id} attempt ${rerun.attempt} concluded ${rerun.conclusion ?? "none"}`);
  });
});
