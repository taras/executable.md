import { describe, it } from "@executablemd/test-support/bdd";
import assert from "node:assert/strict";
import { wheelSteps } from "../lib/wheel-pattern.ts";

describe("wheel pattern", () => {
  it("a wheel pattern plays each run as one step", function* () {
    assert.deepEqual(wheelSteps("...ddddd....uuuu"), [
      { kind: "pause", ticks: 3 },
      { kind: "wheel", delta: 5 },
      { kind: "pause", ticks: 4 },
      { kind: "wheel", delta: -4 },
    ]);
  });

  it("a wheel pattern keeps a change of direction as two bursts", function* () {
    assert.deepEqual(wheelSteps("ddu"), [
      { kind: "wheel", delta: 2 },
      { kind: "wheel", delta: -1 },
    ]);
  });

  it("a wheel pattern refuses an unknown mark and an empty pattern", function* () {
    assert.throws(() => wheelSteps("dd x"), /not " "/);
    assert.throws(() => wheelSteps(""), /at least one step/);
  });
});
