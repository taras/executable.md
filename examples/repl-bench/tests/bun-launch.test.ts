import { describe, it } from "@executablemd/test-support/bdd";
import assert from "node:assert/strict";
import { join } from "node:path";
import { root } from "../lib/run.ts";
import { runOnBun } from "./fixtures/bun-run.ts";

const journeys = "examples/repl-bench/journeys";

describe("Bun source launch", () => {
  it("keeps one terminal usable after another fails", function* () {
    const { code, log, launches } = yield* runOnBun(`${journeys}/isolation.test.md`);
    assert.equal(code, 0, log);
    assert.equal(launches.length, 2);
  });

  it("runs an XMD.Build checkout on Bun", function* () {
    const { code, log, launches } = yield* runOnBun(`${journeys}/preflight.test.md`);
    assert.equal(code, 0, log);
    assert.equal(launches.length, 2);
    for (const { entry, worktree } of launches) {
      assert.equal(worktree, root);
      assert.equal(entry, join(root, "packages/cli/src/bun.ts"));
    }
  });

  it("answers a scripted Sidekick from a Bun worker", function* () {
    const { code, log, workers } = yield* runOnBun(`${journeys}/repl-scripted-sidekick.test.md`);
    assert.equal(code, 0, log);
    assert.ok(workers.length >= 3, `Expected a worker for each test, saw ${workers.length}`);
  });

  it("records provider requests from a Bun worker", function* () {
    const { code, log, workers, peers } = yield* runOnBun(`${journeys}/sidekick-messages.test.md`);
    assert.equal(code, 0, log);
    assert.ok(workers.some((command) => command.includes("/provider-requests-worker-bun.ts ")));
    assert.deepEqual([...new Set(peers)], ["reopen-sidekick.cjs"]);
  });

  for (const [journey, peer] of [
    ["model-settings", "peer.cjs"],
    ["round-permission", "permission-sidekick.cjs"],
    ["sidekick-loop", "loop-sidekick.cjs"],
    ["sidekick-loop-order", "loop-sidekick.cjs"],
    ["sidekick-spacing", "peer.cjs"],
  ]) {
    it(`runs the controlled agent peer of ${journey} on Bun`, function* () {
      const { code, log, peers } = yield* runOnBun(`${journeys}/${journey}.test.md`);
      assert.equal(code, 0, log);
      assert.deepEqual([...new Set(peers)], [peer]);
    });
  }

  const prepared: [string, string[]][] = [
    ["failing-follow", ["save-parcel-decision.ts"]],
    ["round-editor-layout", ["reopen-parcels.ts"]],
    ["older-feedback", ["seed-history.ts", "redeliver-feedback.ts"]],
    ["history-selection", ["seed-history.ts", "seed-history.ts", "seed-history.ts"]],
    ["history-round-reveal", ["reopen-parcels.ts"]],
    ["parcel-sessions", ["seed-history.ts"]],
    ["parcel-round-scenarios", Array.from({ length: 7 }, () => "reopen-parcels.ts")],
  ];
  const launched: Record<string, string[]> = {
    "older-feedback": ["agent.cjs"],
    "history-selection": ["reopen-sidekick.cjs"],
  };
  for (const [journey, expected] of prepared) {
    it(`prepares the saved history for ${journey} on Bun`, function* () {
      const { code, log, fixtures, peers } = yield* runOnBun(`${journeys}/${journey}.test.md`);
      assert.equal(code, 0, log);
      assert.deepEqual(fixtures, expected);
      assert.deepEqual([...new Set(peers)], launched[journey] ?? []);
    });
  }
});
