import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";

import { elapsedTime } from "../src/repl/elapsed-time.ts";

const M = 60;
const H = 60 * M;
const D = 24 * H;

describe("REPL elapsed time", () => {
  it("writes a running time in whole units that keep their width", function* () {
    for (const [seconds, text] of [
      [-3, "0s"],
      [0, "0s"],
      [0.999, "0s"],
      [9.999, "9s"],
      [42, "42s"],
      [59.999, "59s"],
      [M, "1m 00s"],
      [M + 5, "1m 05s"],
      [22 * M + 12, "22m 12s"],
      [H - 0.001, "59m 59s"],
      [H, "1h 00m"],
      [H + 59, "1h 00m"],
      [H + 5 * M, "1h 05m"],
      [23 * H + 40 * M, "23h 40m"],
      [D - 0.001, "23h 59m"],
      [D, "1d 00h"],
      [D + 3 * H + 59 * M, "1d 03h"],
      [2 * D + 11 * H, "2d 11h"],
      [100 * D, "100d 00h"],
    ] as const) {
      expect([seconds, elapsedTime(seconds, "running")]).toEqual([seconds, text]);
    }
  });

  it("drops a zero at the end of a finished time", function* () {
    for (const [seconds, text] of [
      [0, "<1s"],
      [0.999, "<1s"],
      [1, "1s"],
      [42.9, "42s"],
      [M, "1m"],
      [3 * M + 14, "3m 14s"],
      [3 * M + 5, "3m 05s"],
      [30 * M, "30m"],
      [H + 59, "1h"],
      [H + 5 * M, "1h 05m"],
      [D + 59 * M, "1d"],
      [D + 3 * H, "1d 03h"],
    ] as const) {
      expect([seconds, elapsedTime(seconds, "finished")]).toEqual([seconds, text]);
    }
  });
});
