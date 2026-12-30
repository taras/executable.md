import { describe, it } from "@executablemd/test-support/bdd";
import { shellQuote } from "@executablemd/test-support/launch";
import process from "node:process";
import { replManagedReplayJourney } from "../../packages/cli/tests/support/repl-managed-replay-journey.ts";

describe("Bun release retained repository compatibility", () => {
  it("continues managed work entered with the previous release", function* () {
    const previous = process.env.XMD_REHEARSAL_PREVIOUS;
    const candidate = process.env.XMD_REHEARSAL_CANDIDATE;
    if (!previous || !candidate) {
      throw new Error(
        "Set XMD_REHEARSAL_PREVIOUS and XMD_REHEARSAL_CANDIDATE to the rehearsal executables",
      );
    }
    yield* replManagedReplayJourney(
      (args) => [previous, ...args].map(shellQuote).join(" "),
      (args) => [candidate, ...args].map(shellQuote).join(" "),
    );
  });
});
