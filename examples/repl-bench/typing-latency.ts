import { main } from "effection";
import { resolve } from "node:path";
import { pairedTypingTables } from "./lib/typing-latency-report.ts";
import { measurePairedTyping } from "./lib/typing-latency-run.ts";

if (import.meta.main) {
  main(function* ([baselinePath, candidatePath, reportPath]) {
    if (baselinePath === undefined || candidatePath === undefined || reportPath === undefined) {
      throw new Error(
        "Usage: typing-latency.ts <baseline worktree> <candidate worktree> <report.json>",
      );
    }
    const report = yield* measurePairedTyping(
      { checkout: baselinePath },
      { checkout: candidatePath },
      resolve(reportPath),
      (path) => console.log(`ReplBench result: ${path}`),
    );
    console.log(pairedTypingTables(report).join("\n"));
  });
}
