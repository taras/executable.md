import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { ensure, sleep, until } from "effection";
import type { Operation } from "effection";
import { lstat, mkdir, readFile, readlink, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import process from "node:process";

import { applicableTestFiles } from "../lib/test-files.ts";
import { buildPrivatePhaseEnv, runGitSync, runSubprocess } from "../test-bun-setup.ts";
import {
  findStrays,
  parseVerifyCleanArgs,
  proveConcurrently,
  TEST_FILES,
  whileDamaged,
} from "../verify-clean-bun.ts";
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

/** An empty repository and the private directories a proof gives its checks. */
function* useCheckout(): Operation<{ checkout: string; phase: string }> {
  const directory = yield* useTempDirectory("xmd-verify-clean-bun-");
  const checkout = join(directory, "checkout");
  const phase = join(directory, "offline");
  yield* until(mkdir(checkout));
  runGitSync(checkout, ["init", "--quiet"]);
  yield* until(buildPrivatePhaseEnv({ phaseRoot: phase, pathValue: "", includeProxies: false }));
  return { checkout, phase };
}

function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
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

  it("reports what a failed check left behind along with its failure", function* () {
    const { checkout, phase } = yield* useCheckout();
    const problems = yield* until(
      proveConcurrently({
        checks: [{ name: "tests", argv: [] }],
        run: async () => {
          await writeFile(join(checkout, "left-behind.txt"), "");
          await writeFile(join(phase, "home", ".npmrc"), "");
          return ["tests failed: exit 1"];
        },
        state: () => findStrays(checkout, phase),
        compare: (before, after) => [...before, ...after],
      }),
    );

    expect(problems).toEqual([
      "tests failed: exit 1",
      "prepared state moved: checkout: ?? left-behind.txt",
      `prepared state moved: private directory: ${join("home", ".npmrc")}`,
    ]);
  });

  it("lets a check use only its temporary directory and Bun's transpiler cache", function* () {
    const { checkout, phase } = yield* useCheckout();
    const place = function* (...path: string[]): Operation<void> {
      yield* until(mkdir(join(phase, ...path), { recursive: true }));
      yield* until(writeFile(join(phase, ...path, "entry"), ""));
    };
    expect(yield* until(findStrays(checkout, phase))).toEqual([]);

    yield* place("tmp", "scratch");
    yield* place("xdg-cache", "bun", "@t@");
    expect(yield* until(findStrays(checkout, phase))).toEqual([]);

    const strays = [
      ["bun-cache", "effection@4.0.0"],
      ["cargo", "registry"],
      ["home", ".bun"],
      ["rustup", "toolchains"],
      ["xdg-cache", "bun", "install"],
      ["xdg-cache", "deno"],
      ["xdg-config", "bun"],
    ];
    for (const path of strays) {
      yield* place(...path);
    }
    expect(yield* until(findStrays(checkout, phase))).toEqual(
      strays.map((path) => `private directory: ${join(...path)}`),
    );
  });

  it("takes away a dependency's own link, and notices one put back", function* () {
    const copy = join(yield* useTempDirectory("xmd-verify-clean-bun-"), "copy");
    const link = join(copy, "node_modules", "effection");
    const store = join(".bun", "effection");
    const damage = { path: "node_modules/effection", kind: "missing" } as const;
    yield* until(mkdir(join(copy, "node_modules", store), { recursive: true }));
    yield* until(symlink(store, link, "junction"));

    const refused = yield* until(
      whileDamaged(copy, damage, async () => {
        await expect(lstat(link)).rejects.toThrow("ENOENT");
        await lstat(join(copy, "node_modules", store));
      }),
    );
    expect(refused).toEqual([]);
    expect(yield* until(readlink(link))).toContain(store);

    const relinked = yield* until(
      whileDamaged(copy, damage, () => symlink("elsewhere", link, "junction")),
    );
    expect(relinked).toEqual(["a refused command replaced node_modules/effection"]);
  });

  it("notices a stale file rewritten to the same length", function* () {
    const copy = join(yield* useTempDirectory("xmd-verify-clean-bun-"), "copy");
    const lock = join(copy, "bun.lock");
    const damage = { path: "bun.lock", kind: "stale" } as const;
    yield* until(mkdir(copy));
    yield* until(writeFile(lock, "locked"));

    let seen = "";
    const refused = yield* until(
      whileDamaged(copy, damage, async () => {
        seen = await readFile(lock, "utf8");
      }),
    );
    expect({ refused, seen }).toEqual({ refused: [], seen: "locked\n" });
    expect(yield* until(readFile(lock, "utf8"))).toBe("locked");

    for (const repair of [() => writeFile(lock, "LOCKED\n"), () => rm(lock)]) {
      yield* until(writeFile(lock, "locked"));
      expect(yield* until(whileDamaged(copy, damage, repair))).toEqual([
        "a refused command rewrote bun.lock",
      ]);
    }
  });

  it("interrupts a command that is running when the proof is stopped", function* () {
    const directory = yield* useTempDirectory("xmd-verify-clean-bun-");
    const started = join(directory, "started");
    const program = `
      const fs = process.getBuiltinModule("node:fs");
      fs.writeFileSync(${JSON.stringify(`${started}.part`)}, String(process.pid));
      fs.renameSync(${JSON.stringify(`${started}.part`)}, ${JSON.stringify(started)});
      setInterval(() => {}, 1000);
    `;
    const stopped = new AbortController();
    yield* ensure(() => stopped.abort());
    let settledEarly = false;
    const running = runSubprocess({
      command: process.execPath,
      argv: ["Deno" in globalThis ? "eval" : "-e", program],
      cwd: directory,
      env: { HOME: directory },
      timeoutMs: 60_000,
      signal: stopped.signal,
    }).finally(() => {
      settledEarly = !stopped.signal.aborted;
    });

    let pid = 0;
    while (pid === 0 && !settledEarly) {
      yield* sleep(20);
      pid = yield* until(readFile(started, "utf8").then(Number, () => 0));
    }
    expect(pid).toBeGreaterThan(0);
    expect(isRunning(pid)).toBe(true);
    stopped.abort();
    const settled = yield* until(running);

    expect(settled).toMatchObject({ signal: "SIGTERM", timedOut: false });
    expect(isRunning(pid)).toBe(false);
  });
});
