/**
 * Exercises `useDriver` directly at its `Bun.spawn` PTY boundary so one paint
 * arrives in caller-chosen fragments after `read-round-pane` is already
 * waiting.
 */
import { action, main, type Operation, scoped, sleep, spawn } from "effection";
import process from "node:process";
import { z } from "zod";
import { useDriver } from "../../lib/driver-bun.ts";
import { launch } from "../../lib/protocol.ts";
import { useControlledPty } from "./controlled-pty.ts";

const scenarioSchema = z.object({
  text: z.string().min(1),
  head: z.array(z.string()).min(1),
  tail: z.array(z.string()).default([]),
  delayMs: z.int().nonnegative().optional(),
  timeout: z.int().positive().optional(),
  cancelAfterMs: z.int().nonnegative().optional(),
  endAfterHead: z.boolean().optional(),
});

function microtask() {
  return action<void>((resolve) => {
    let active = true;
    queueMicrotask(() => {
      if (active) {
        resolve();
      }
    });
    return () => {
      active = false;
    };
  });
}

type Outcome =
  | { readonly status: "pane"; readonly pane: unknown }
  | { readonly status: "error"; readonly message: string }
  | { readonly status: "cancelled" };

main(function* ([rawOptions, rawScenario]) {
  const options = launch.parse(JSON.parse(rawOptions ?? ""));
  const scenario = scenarioSchema.parse(JSON.parse(rawScenario ?? ""));
  let outcome: Outcome = { status: "cancelled" };

  yield* scoped(function* () {
    const pty = yield* useControlledPty();
    const driver = yield* useDriver(options);
    const reading = yield* spawn(function* (): Operation<Outcome> {
      try {
        return {
          status: "pane",
          pane: yield* driver.execute({
            action: "read-round-pane",
            text: scenario.text,
            ...(scenario.timeout === undefined ? {} : { timeout: scenario.timeout }),
          }),
        };
      } catch (error) {
        return {
          status: "error",
          message: error instanceof Error ? error.message : String(error),
        };
      }
    });
    for (const chunk of scenario.head) {
      pty.deliver(chunk);
      yield* microtask();
    }
    if (scenario.endAfterHead === true) {
      pty.eof();
      pty.exit(0);
      outcome = yield* reading;
      return;
    }
    if (scenario.cancelAfterMs !== undefined) {
      if (scenario.cancelAfterMs > 0) {
        yield* sleep(scenario.cancelAfterMs);
      }
      yield* reading.halt();
      outcome = { status: "cancelled" };
      return;
    }
    if (scenario.delayMs !== undefined && scenario.delayMs > 0) {
      yield* sleep(scenario.delayMs);
    }
    for (const chunk of scenario.tail) {
      pty.deliver(chunk);
      yield* microtask();
    }
    outcome = yield* reading;
  });

  process.stdout.write(`${JSON.stringify(outcome)}\n`);
});
