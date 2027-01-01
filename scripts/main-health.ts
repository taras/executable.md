/**
 * Run one reconciliation of the `ci-main-red` report against `main`'s
 * authoritative CI state.
 *
 * What this decides lives in `lib/main-health.ts`; what it parses lives in
 * `lib/github.ts`. What is left here is the one thing neither can hold: the
 * process that actually runs `gh`.
 */
import { main } from "effection";
import type { Operation } from "effection";
import { readTextFile, writeTextFile } from "@effectionx/fs";
import { exec } from "@effectionx/process";
import process from "node:process";

import { Issues, mainHealth, Reads } from "./lib/main-health.ts";
import { Gh, githubIssues, githubReads, quietPayloads, toRetry } from "./lib/github.ts";

main(function* () {
  const repo = process.env.GITHUB_REPOSITORY;
  if (repo === undefined) {
    throw new Error("GITHUB_REPOSITORY is not set");
  }

  // Set only by the reconciliation that runs after the retry job ends.
  const recovery = process.env.RECOVERY ?? "enabled";
  if (recovery !== "enabled" && recovery !== "disabled") {
    throw new Error(`RECOVERY must be "enabled" or "disabled", not ${JSON.stringify(recovery)}`);
  }

  // Set by the same reconciliation when the retry job did not see its rerun
  // complete.
  const pending = process.env.UNOBSERVED_RETRY ?? "";
  if (pending !== "" && recovery !== "disabled") {
    throw new Error("UNOBSERVED_RETRY is reconciled only with RECOVERY=disabled");
  }
  const unobserved = pending === "" ? undefined : toRetry(pending);

  yield* quietPayloads();

  const gh = {
    *run(args: string[]): Operation<string> {
      return (yield* exec("gh", { arguments: args }).expect()).stdout;
    },
  };

  const { decision, retry, triage } = yield* Gh.with(gh, () =>
    Reads.with(githubReads(repo), () =>
      Issues.with(githubIssues(repo), () => mainHealth(recovery, unobserved)),
    ),
  );

  const output = process.env.GITHUB_OUTPUT;
  if (output !== undefined) {
    let lines = "";
    if (triage !== undefined) {
      lines += `triage=${JSON.stringify(triage)}\n`;
    }
    if (retry !== undefined) {
      lines += `retry=${JSON.stringify(retry)}\n`;
    }
    if (lines !== "") {
      yield* writeTextFile(output, `${yield* readTextFile(output)}${lines}`);
    }
  }
  const retried = retry === undefined ? "none" : `run ${retry.run} attempt ${retry.attempt}`;
  console.log(
    `report: ${decision.report}, assignment: ${decision.assignment ?? "none"}, retry: ${retried}`,
  );
});
