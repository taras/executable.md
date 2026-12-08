import { call, ensure, run, spawn, suspend, withResolvers } from "effection";
import assert from "node:assert/strict";
import { observeEntry } from "../lib/entry.ts";

const first = { entry: 1, status: "unfinished" };
const second = { entry: 2, status: "running" };

Deno.test("Entry observes the initial reading by number, status, or both", () =>
  run(function* () {
    for (const [wanted, matched] of [
      [{ entry: 1 }, first],
      [{ status: "running" as const }, second],
      [{ entry: 2, status: "running" as const }, second],
    ] as const) {
      let reads = 0;
      const entry = yield* observeEntry(function* () {
        reads += 1;
        if (reads > 1) {
          throw new Error("initial reading was missed");
        }
        return yield* reading({ entries: [first, second] });
      }, wanted);
      assert.deepEqual(entry, matched);
      assert.equal(reads, 1);
    }
  }));

Deno.test("Entry converges after a later reading without treating idle Sidekick as completion", () =>
  run(function* () {
    const before = withResolvers<void>();
    const admitted = withResolvers<void>();
    const observation = yield* spawn(function* () {
      let read = false;
      return yield* observeEntry(
        function* () {
          if (!read) {
            read = true;
            before.resolve();
            return { entries: [], exchange: null };
          }
          yield* admitted.operation;
          return { entries: [first, second], exchange: null };
        },
        { entry: 2, status: "running" },
      );
    });
    yield* before.operation;
    admitted.resolve();
    assert.deepEqual(yield* observation, second);
  }));

Deno.test("Entry times out if number and status match different entries", () =>
  run(function* () {
    try {
      yield* observeEntry(
        () => reading({ entries: [first, second] }),
        {
          entry: 1,
          status: "running",
        },
        100,
      );
      assert.fail("matched properties on different entries");
    } catch (error) {
      assert.match(
        String(error),
        /No REPL entry matches \{"entry":1,"status":"running"\}.*unfinished.*"entry":2,"status":"running"/,
      );
    }
  }));

Deno.test("Entry reports the concrete terminal mismatch or lost observation without retrying", () =>
  run(function* () {
    let reads = 0;
    try {
      yield* observeEntry(
        () => {
          reads += 1;
          return reading({ entries: [{ entry: 1, status: "completed" }, second] });
        },
        { entry: 1, status: "running" },
      );
      assert.fail("matched a settled entry");
    } catch (error) {
      assert.match(String(error), /Entry 1 has settled.*completed/);
    }
    assert.equal(reads, 1);

    try {
      yield* observeEntry(
        function* () {
          yield* reading(null);
          throw new Error("attachment closed");
        },
        { entry: 1 },
      );
      assert.fail("matched without an attachment");
    } catch (error) {
      assert.match(String(error), /Cannot observe REPL entry.*attachment closed/);
    }
  }));

Deno.test("Entry takes a final reading when its caller's work completes", () =>
  run(function* () {
    for (const matched of [true, false]) {
      const entered = withResolvers<void>();
      const completed = withResolvers<void>();
      const released = withResolvers<void>();
      let reads = 0;
      const task = yield* spawn(function* () {
        try {
          return yield* observeEntry(
            function* () {
              reads += 1;
              if (reads === 1) {
                entered.resolve();
                yield* released.operation;
                return { entries: [] };
              }
              return { entries: matched ? [second] : [] };
            },
            { entry: 2, status: "running" },
            2000,
            completed.operation,
          );
        } catch (error) {
          return error;
        }
      });
      yield* entered.operation;
      completed.resolve();
      released.resolve();
      const result = yield* task;
      if (matched) {
        assert.deepEqual(result, second);
      } else {
        assert.match(String(result), /observed operation completed.*No REPL entry matches/);
      }
      assert.equal(reads, 2);
    }
  }));

Deno.test("Cancelling Entry releases a pending observation", () =>
  run(function* () {
    const started = withResolvers<void>();
    let released = false;
    const task = yield* spawn(() =>
      observeEntry(
        function* () {
          yield* ensure(() => {
            released = true;
          });
          started.resolve();
          yield* suspend();
        },
        { entry: 1 },
      ),
    );
    yield* started.operation;
    yield* task.halt();
    assert.equal(released, true);
  }));

function reading<T>(value: T) {
  return call(() => value);
}
