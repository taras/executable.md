import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { all, race, scoped, sleep, spawn, suspend, until } from "effection";
import type { Operation } from "effection";
import { ensureDir, readdir, readTextFile, rm, writeTextFile } from "@effectionx/fs";
import { chmod, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { fileURLToPath, pathToFileURL } from "node:url";

import { BunCompileBuilds, compileBunStaged } from "../lib/compile-bun.ts";
import type { BunBuildInvoker } from "../lib/compile-bun.ts";
import {
  FileRenames,
  FileWrites,
  StagedCleanupReports,
  replaceDirectoryThroughStaging,
  replaceThroughStaging,
} from "../lib/staged-write.ts";
import type { WriteFile } from "../lib/staged-write.ts";

function* target(contents: string): Operation<URL> {
  const base = yield* useTempDirectory("staged-write-");

  const file = new URL("package.json", pathToFileURL(`${base}/`));
  yield* writeTextFile(file, contents);
  return file;
}

function* directoryOf(file: URL): Operation<string[]> {
  return (yield* readdir(new URL(".", file))).sort();
}

interface Gate {
  promise: Promise<void>;
  open(): void;
}

/** A promise the test opens by hand, so a write can be started and left unsettled. */
function gate(): Gate {
  let open = (): void => {};
  const promise = new Promise<void>((resolve) => {
    open = () => resolve();
  });
  return { promise, open };
}

describe("replaceThroughStaging", () => {
  it("keeps a full-space write failure when staging cleanup also fails", function* () {
    const file = yield* target("before");
    const fullSpace = Object.assign(new Error("controlled full-space write"), {
      code: "ENOSPC",
    });
    let observed: unknown;
    yield* FileWrites.with(
      (staged) => mkdir(staged).then(() => Promise.reject(fullSpace)),
      function* () {
        try {
          yield* replaceThroughStaging(file, "after");
        } catch (error) {
          observed = error;
        }
      },
    );
    expect(observed).toBe(fullSpace);
    expect(yield* readTextFile(file)).toBe("before");
    expect((yield* directoryOf(file)).filter((name) => name !== "package.json")).toHaveLength(1);
  });

  it("keeps the publication failure when cleanup reporting throws", function* () {
    const file = yield* target("before");
    const publication = new Error("controlled publication failure");
    const reporting = new Error("controlled reporting failure");
    let observed: unknown;
    yield* StagedCleanupReports.with(
      () => {
        throw reporting;
      },
      () =>
        FileWrites.with(
          (staged) => mkdir(staged).then(() => Promise.reject(publication)),
          function* () {
            try {
              yield* replaceThroughStaging(file, "after");
            } catch (error) {
              observed = error;
            }
          },
        ),
    );
    expect(observed).toBe(publication);
    expect(yield* readTextFile(file)).toBe("before");
  });

  it("propagates cleanup failure after publication succeeds", function* () {
    const file = yield* target("before");
    let observed: unknown;
    try {
      yield* FileRenames.with(
        (from, to) => rename(from, to).then(() => mkdir(from)),
        () => scoped(() => replaceThroughStaging(file, "after")),
      );
    } catch (error) {
      observed = error;
    }
    const staged = (yield* directoryOf(file)).find((name) => name !== "package.json");
    if (staged === undefined) {
      throw new Error("expected a staging directory after cleanup failed");
    }
    yield* rm(new URL(staged, file), { recursive: true });
    expect(observed).toBeInstanceOf(Error);
    expect(yield* readTextFile(file)).toBe("after");
  });

  it("replaces the file and leaves no staging behind", function* () {
    const file = yield* target("before");

    yield* replaceThroughStaging(file, "after");

    expect(yield* readTextFile(file)).toEqual("after");
    expect(yield* directoryOf(file)).toEqual(["package.json"]);
  });

  /**
   * Preparation is not serialized by anything: two worktrees, or two terminals,
   * can normalize the same manifest at once. A fixed staging name would have
   * them writing and deleting one another's file, which reproduced as `ENOENT`
   * during rename.
   */
  it("survives many concurrent replacements of the same file", function* () {
    const file = yield* target("before");

    const candidates = Array.from({ length: 32 }, (_, index) => `after ${index}`);
    yield* all(candidates.map((contents) => replaceThroughStaging(file, contents)));

    expect(candidates).toContain(yield* readTextFile(file));
    expect(yield* directoryOf(file)).toEqual(["package.json"]);
  });

  /**
   * Halting stops Effection observing the staging write; it does not stop the
   * write. Cleanup must wait for it before removing the staged file, or the
   * write lands after the removal and the file stays on disk forever.
   */
  it("removes its own staging when halted before the write settles", function* () {
    const file = yield* target("before");
    const order: string[] = [];
    const started = gate();
    const held = gate();

    const writes: WriteFile = (staged, contents) => {
      order.push("write:start");
      started.open();
      return held.promise
        .then(() => writeFile(staged, contents))
        .then(() => {
          order.push("write:settle");
        });
    };

    yield* FileWrites.with(writes, function* () {
      const task = yield* spawn(function* () {
        yield* scoped(function* () {
          yield* replaceThroughStaging(file, "after");
          yield* suspend();
        });
      });

      yield* until(started.promise);
      const halting = yield* spawn(() => task.halt());
      held.open();
      yield* halting;
    });

    expect(order).toEqual(["write:start", "write:settle"]);
    expect(yield* directoryOf(file)).toEqual(["package.json"]);
    expect(yield* readTextFile(file)).toEqual("before");
  });

  /**
   * A rename that has started can still replace the target, so a halt that
   * returned first would hand back a file about to change.
   */
  it("waits for a rename that has started when halted, and leaves it complete", function* () {
    const file = yield* target("before");
    const order: string[] = [];
    const started = gate();
    const held = gate();

    yield* FileRenames.with(
      (from, to) => {
        order.push("rename:start");
        started.open();
        return held.promise
          .then(() => rename(from, to))
          .then(() => {
            order.push("rename:settle");
          });
      },
      function* () {
        try {
          const task = yield* spawn(() => scoped(() => replaceThroughStaging(file, "after")));
          yield* until(started.promise);
          const halting = yield* spawn(function* () {
            yield* task.halt();
            order.push("halt:return");
          });
          yield* race([halting, sleep(250)]);
          expect(order).toEqual(["rename:start"]);
          held.open();
          yield* halting;
        } finally {
          held.open();
        }
      },
    );

    expect(order).toEqual(["rename:start", "rename:settle", "halt:return"]);
    expect(yield* readTextFile(file)).toEqual("after");
    expect(yield* directoryOf(file)).toEqual(["package.json"]);
  });

  /**
   * The unique name and the waiting cleanup have to hold together: a cancelled
   * invocation must remove its own staging and nothing else, while a
   * concurrent one completes untouched.
   */
  it("leaves a concurrent replacement intact when one is cancelled", function* () {
    const file = yield* target("before");
    const held = gate();
    const cancelledStarted = gate();

    const writes: WriteFile = (staged, contents) => {
      if (contents === "cancelled") {
        cancelledStarted.open();
        return held.promise.then(() => writeFile(staged, contents));
      }
      return writeFile(staged, contents);
    };

    yield* FileWrites.with(writes, function* () {
      const cancelled = yield* spawn(function* () {
        yield* scoped(function* () {
          yield* replaceThroughStaging(file, "cancelled");
          yield* suspend();
        });
      });

      yield* until(cancelledStarted.promise);
      yield* replaceThroughStaging(file, "survivor");

      const halting = yield* spawn(() => cancelled.halt());
      held.open();
      yield* halting;
    });

    expect(yield* readTextFile(file)).toEqual("survivor");
    expect(yield* directoryOf(file)).toEqual(["package.json"]);
  });
});

describe("replaceDirectoryThroughStaging", () => {
  const PREVIOUS = { "a.js": "old a", "b.js": "old b" };
  const COMPLETE = { "a.js": "new a", "c.js": "new c" };
  /** What another preparation, or one that was killed, may have beside the directory. */
  const PEERS = ["runtime.peer.previous", "runtime.peer.staged"];

  function* prior(files: Record<string, string> | undefined): Operation<URL> {
    const base = pathToFileURL(`${yield* useTempDirectory("staged-directory-")}/`);
    for (const [name, contents] of [
      ...PEERS.map((peer) => [peer, { "peer.js": peer }] as const),
      ...(files ? [["runtime", files] as const] : []),
    ]) {
      yield* ensureDir(new URL(`${name}/`, base));
      for (const [file, text] of Object.entries(contents)) {
        yield* writeTextFile(new URL(`${name}/${file}`, base), text);
      }
    }
    return new URL("runtime", base);
  }

  /** The directory's files, once everything beside it is shown to be untouched. */
  function* contents(path: URL): Operation<Record<string, string> | undefined> {
    const read = function* (name: string): Operation<Record<string, string>> {
      const files: Record<string, string> = {};
      for (const file of (yield* readdir(new URL(`${name}/`, path))).sort()) {
        files[file] = yield* readTextFile(new URL(`${name}/${file}`, path));
      }
      return files;
    };
    const names = yield* directoryOf(path);
    expect(names.filter((name) => name !== "runtime")).toEqual(PEERS);
    for (const peer of PEERS) {
      expect(yield* read(peer)).toEqual({ "peer.js": peer });
    }
    return names.includes("runtime") ? yield* read("runtime") : undefined;
  }

  it("replaces the complete directory, or puts one where there was none", function* () {
    for (const files of [PREVIOUS, undefined]) {
      const path = yield* prior(files);
      yield* replaceDirectoryThroughStaging(path, COMPLETE);
      expect(yield* contents(path)).toEqual(COMPLETE);
    }
  });

  /** Each host call in the order it is made, with whether a previous directory exists. */
  const CALLS = [
    ["the first write", 0, PREVIOUS],
    ["the last write", 1, PREVIOUS],
    ["moving the previous directory aside", 2, PREVIOUS],
    ["moving the new directory in", 3, PREVIOUS],
    ["the first write", 0, undefined],
    ["moving the new directory in", 2, undefined],
  ] as const;

  /** Do `body` with one host call held until `release`, which then fails or is made. */
  function* holding(
    at: number,
    refuse: boolean,
    body: (gates: { started: Gate; release: Gate; order: string[] }) => Operation<void>,
  ): Operation<void> {
    const started = gate();
    const release = gate();
    const order: string[] = [];
    let made = 0;
    const held = (call: () => Promise<void>): Promise<void> => {
      if (made++ !== at) {
        return call();
      }
      order.push("start");
      started.open();
      return release.promise
        .then(() => (refuse ? Promise.reject(new Error("refused")) : call()))
        .finally(() => {
          order.push("settle");
        });
    };
    yield* FileWrites.with(
      (path, text) => held(() => writeFile(path, text)),
      () =>
        FileRenames.with(
          (from, to) => held(() => rename(from, to)),
          function* () {
            try {
              yield* body({ started, release, order });
            } finally {
              release.open();
            }
          },
        ),
    );
  }

  for (const [call, at, files] of CALLS) {
    const before = files ? "the previous directory" : "none";

    it(`keeps ${before} when ${call} fails`, function* () {
      const path = yield* prior(files);
      yield* holding(at, true, function* ({ release }) {
        release.open();
        let failure: unknown;
        try {
          yield* replaceDirectoryThroughStaging(path, COMPLETE);
        } catch (error) {
          failure = error;
        }
        expect(String(failure)).toBe("Error: refused");
      });
      expect(yield* contents(path)).toEqual(files);
    });

    for (const refuse of [false, true]) {
      const outcome = refuse ? "fails" : "succeeds";
      it(`waits for ${call} over ${before} when halted, and then it ${outcome}`, function* () {
        const path = yield* prior(files);
        yield* holding(at, refuse, function* ({ started, release, order }) {
          const task = yield* spawn(() => replaceDirectoryThroughStaging(path, COMPLETE));
          yield* until(started.promise);
          const halting = yield* spawn(function* () {
            yield* task.halt();
            order.push("return");
          });
          yield* sleep(50);
          expect(order).toEqual(["start"]);
          release.open();
          yield* halting;
          expect(order).toEqual(["start", "settle", "return"]);
        });
        // Only the last rename commits, and one that lands late has still landed.
        const committed = call === "moving the new directory in" && !refuse;
        expect(yield* contents(path)).toEqual(committed ? COMPLETE : files);
      });
    }
  }

  it("says where the previous files are when they cannot be put back", function* () {
    const path = yield* prior(PREVIOUS);
    const parent = new URL(".", path);
    let failure: unknown;
    let renames = 0;
    try {
      yield* FileRenames.with(
        (from, to) =>
          renames++ === 0
            ? rename(from, to)
            : // Nothing beside the directory can be renamed from here on.
              chmod(parent, 0o555).then(() => Promise.reject(new Error("refused"))),
        () => replaceDirectoryThroughStaging(path, COMPLETE),
      );
    } catch (error) {
      failure = error;
    }
    yield* until(chmod(parent, 0o755));
    const [first, second] = (failure instanceof Error ? failure.message : "").split("\n");
    expect(first).toBe("refused");
    const kept = /its previous files are still in (.+?\.previous): /.exec(second ?? "")?.[1];
    if (kept === undefined) {
      throw new Error(`No recoverable path in: ${second}`);
    }
    expect((yield* readdir(kept)).sort()).toEqual(Object.keys(PREVIOUS));
  });
});

describe("compileBunStaged", () => {
  const SIBLING = ".xmd-bun.other-invocation.staged";

  function* priorExecutable(): Operation<URL> {
    const base = yield* useTempDirectory("compile-bun-staged-");
    const file = new URL("xmd-bun", pathToFileURL(`${base}/`));
    yield* until(writeFile(file, "prior", { mode: 0o755 }));
    yield* writeTextFile(new URL(SIBLING, file), "another invocation's");
    return file;
  }

  /** `Bun.build` standing in as a compiler that writes `contents` where it is told to. */
  function compiler(contents: string, success = true, ready?: Promise<void>): BunBuildInvoker {
    return (options) => {
      const outfile: unknown = Reflect.get(Object(Reflect.get(options, "compile")), "outfile");
      if (typeof outfile !== "string") {
        throw new Error("the build names no compile.outfile");
      }
      return Promise.resolve(ready)
        .then(() => writeFile(outfile, contents, { mode: 0o755 }))
        .then(() => ({ success, logs: success ? [] : ["compile refused"] }));
    };
  }

  function compile(file: URL): Operation<string> {
    return compileBunStaged({ output: fileURLToPath(file), assets: [] });
  }

  function* expectPublished(file: URL, contents: string): Operation<void> {
    expect(yield* until(readFile(file, "utf8"))).toEqual(contents);
    expect(yield* directoryOf(file)).toEqual([SIBLING, "xmd-bun"]);
    expect(yield* readTextFile(new URL(SIBLING, file))).toEqual("another invocation's");
  }

  function* failure(operation: () => Operation<unknown>): Operation<string> {
    try {
      yield* operation();
    } catch (error) {
      return error instanceof Error ? error.message : String(error);
    }
    throw new Error("the compile published");
  }

  it("keeps the prior executable when the compiler fails after writing part of one", function* () {
    const file = yield* priorExecutable();
    const message = yield* BunCompileBuilds.with(compiler("partial", false), () =>
      failure(() => compile(file)),
    );
    expect(message).toContain("compile refused");
    yield* expectPublished(file, "prior");
  });

  it("keeps the prior executable when the system refuses the rename", function* () {
    const file = yield* priorExecutable();
    const message = yield* BunCompileBuilds.with(compiler("new"), () =>
      FileRenames.with(
        () => Promise.reject(new Error("EPERM: operation not permitted, rename")),
        () => failure(() => compile(file)),
      ),
    );
    expect(message).toContain("EPERM");
    yield* expectPublished(file, "prior");
  });

  /** Halts a compile once `started` opens, and returns only after proving the halt waited for `held`. */
  function* haltWhileHeld(file: URL, started: Gate, held: Gate): Operation<void> {
    try {
      const task = yield* spawn(() => scoped(() => compile(file)));
      yield* until(started.promise);
      let returned = false;
      const halting = yield* spawn(function* () {
        yield* task.halt();
        returned = true;
      });
      yield* race([halting, sleep(250)]);
      expect(returned).toBe(false);
      held.open();
      yield* halting;
    } finally {
      held.open();
    }
  }

  it("waits for a running compiler when halted, then removes what it wrote", function* () {
    const file = yield* priorExecutable();
    const started = gate();
    const held = gate();
    const build = compiler("halted", true, held.promise);
    yield* BunCompileBuilds.with(
      (options) => {
        started.open();
        return build(options);
      },
      () => haltWhileHeld(file, started, held),
    );
    yield* expectPublished(file, "prior");
  });

  it("waits for a rename that has started when halted, and leaves it complete", function* () {
    const file = yield* priorExecutable();
    const started = gate();
    const held = gate();
    yield* BunCompileBuilds.with(compiler("new"), () =>
      FileRenames.with(
        (from, to) => {
          started.open();
          return held.promise.then(() => rename(from, to));
        },
        () => haltWhileHeld(file, started, held),
      ),
    );
    yield* expectPublished(file, "new");
  });
});
