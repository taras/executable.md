import { describe, it } from "@executablemd/test-support/bdd";
import assert from "node:assert/strict";
import { runOnBun } from "./fixtures/bun-run.ts";

describe("Bun source teardown", () => {
  it("fails the intentional failures and leaves no process or private home", function* () {
    const { code, log, launches, workers } = yield* runOnBun(
      "examples/repl-bench/journeys/timeout-controls.md",
    );
    assert.equal(code, 1, log);
    for (const reason of [
      "tests failed: 7 of 7 tests failed",
      "test timed out after 8 seconds",
      'Timed out waiting for the sidekick-composer region to be found, so "only-in-draft-1248" in sidekick-composer was never checked',
      'Timed out waiting for the history region to be found, so "false-history-drawer" in history was never checked',
      'Scripted Sidekick prompt "Unexpected prompt.": prompt did not match the active stage.',
      'Timed out waiting for "fail-with-a-pending-acp-question" in viewport',
      'Scripted Sidekick prompt "Unexpected path prompt.": prompt did not match the active stage.',
      'Timed out waiting for "fail-with-a-pending-path-question" in viewport',
    ]) {
      assert.ok(log.includes(reason), `Missing test failure: ${reason}\n${log}`);
    }
    assert.equal(launches.length, 7);
    assert.ok(workers.length >= 2, `Expected scripted workers, saw ${workers.length}`);
  });
});
