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

import { Issues, mainHealth, Reads } from "./lib/main-health.ts";
import { Gh, githubIssues, githubReads, quietPayloads } from "./lib/github.ts";

main(function* () {
  const repo = Deno.env.get("GITHUB_REPOSITORY");
  if (repo === undefined) {
    throw new Error("GITHUB_REPOSITORY is not set");
  }

  // Set only by the fallback that runs when the retry job could not rerun.
  const recovery = Deno.env.get("RECOVERY") ?? "enabled";
  if (recovery !== "enabled" && recovery !== "disabled") {
    throw new Error(`RECOVERY must be "enabled" or "disabled", not ${JSON.stringify(recovery)}`);
  }

  yield* quietPayloads();

  const gh = {
    *run(args: string[]): Operation<string> {
      return (yield* exec("gh", { arguments: args }).expect()).stdout;
    },
  };

  const { decision, retry, triage } = yield* Gh.with(gh, () =>
    Reads.with(githubReads(repo), () =>
      Issues.with(githubIssues(repo), () => mainHealth(recovery)),
    ),
  );

  const output = Deno.env.get("GITHUB_OUTPUT");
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
