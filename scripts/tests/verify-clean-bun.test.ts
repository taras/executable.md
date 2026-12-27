import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { until } from "effection";
import { resolve } from "node:path";
import process from "node:process";

import { applicableTestFiles } from "../lib/test-files.ts";
import { runSubprocess } from "../test-bun-setup.ts";
import { parseVerifyCleanArgs, proveConcurrently, TEST_FILES } from "../verify-clean-bun.ts";
import type { Check } from "../verify-clean-bun.ts";

const CHECKS: Check[] = ["lint", "tests", "build"].map((name) => ({ name, argv: [name] }));

/** Run the checks as `settle` decides, over the state `before` and `after` them. */
function* prove(
  settle: (check: Check) => string[],
  [before, after]: [string, string] = ["prepared", "prepared"],
) {
  const events: string[] = [];
  let state = before;
  const problems = yield* until(
    proveConcurrently({
      checks: CHECKS,
      run: (check) => {
        events.push(`start ${check.name}`);
        return new Promise((done, fail) => {
          setTimeout(() => {
            events.push(`settle ${check.name}`);
            state = after;
            try {
              done(settle(check));
            } catch (error) {
              fail(error);
            }
          }, 1);
        });
      },
      state: () => {
        events.push("read");
        return Promise.resolve(state);
      },
      compare: (was, is) => (was === is ? [] : [`${was} -> ${is}`]),
    }),
  );
  return { events, problems };
}

describe("clean Bun verification", () => {
  it("starts every check before any settles, between two readings of the state", function* () {
    const { events, problems } = yield* prove(() => []);

    expect(problems).toEqual([]);
    expect(events).toEqual([
      "read",
      "start lint",
      "start tests",
      "start build",
      "settle lint",
      "settle tests",
      "settle build",
      "read",
    ]);
  });

  it("names moved state when every check passed", function* () {
    const { problems } = yield* prove(() => [], ["prepared", "relinked"]);

    expect(problems).toEqual(["prepared state moved: prepared -> relinked"]);
  });

  it("settles every check and still compares after failures", function* () {
    const { events, problems } = yield* prove(
      ({ name }) => {
        if (name === "tests") {
          throw new Error("no such program");
        }
        return name === "lint" ? ["lint failed"] : [];
      },
      ["prepared", "relinked"],
    );

    expect(events.at(-1)).toBe("read");
    expect(problems).toEqual([
      "lint failed",
      "tests did not run: no such program",
      "prepared state moved: prepared -> relinked",
    ]);
  });

  it("runs only tests Bun's own corpus includes", function* () {
    const corpus = yield* applicableTestFiles("bun", new URL("../../", import.meta.url));

    expect(TEST_FILES.filter((file) => !corpus.includes(file))).toEqual([]);
  });

  it("accepts one transfer directory and nothing else", function* () {
    expect(parseVerifyCleanArgs([])).toEqual({});
    expect(parseVerifyCleanArgs(["--from", "packet"])).toEqual({ fromDir: resolve("packet") });
    for (const args of [["--from"], ["--from", ""], ["--from", "--x"], ["--to", "x"], ["x"]]) {
      expect(() => parseVerifyCleanArgs(args)).toThrow("usage:");
    }
    expect(() => parseVerifyCleanArgs(["--from", "a", "b"])).toThrow("usage:");
  });

  it("stops a running command when the proof is stopped", function* () {
    const stopped = new AbortController();
    const running = runSubprocess({
      command: process.execPath,
      argv: ["-e", "setInterval(() => {}, 1000)"],
      cwd: process.cwd(),
      env: {},
      timeoutMs: 60_000,
      signal: stopped.signal,
    });
    stopped.abort();
    const settled = yield* until(running);

    expect(settled.status).not.toBe(0);
    expect(settled.timedOut).toBe(false);
    expect(settled.durationMs).toBeLessThan(30_000);
  });
});
