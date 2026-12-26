/**
 * Exercises `useDriver` directly at its `Bun.spawn` PTY boundary so one paint
 * arrives in caller-chosen fragments after `read-round-pane` is already
 * waiting.
 */
import { action, main, scoped, spawn } from "effection";
import process from "node:process";
import { z } from "zod";
import { useDriver } from "../../lib/driver-bun.ts";
import { launch } from "../../lib/protocol.ts";
import { useControlledPty } from "./controlled-pty.ts";

const scenarioSchema = z.object({
  text: z.string().min(1),
  head: z.array(z.string()).min(1),
  tail: z.array(z.string()).min(1),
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

main(function* ([rawOptions, rawScenario]) {
  const options = launch.parse(JSON.parse(rawOptions ?? ""));
  const scenario = scenarioSchema.parse(JSON.parse(rawScenario ?? ""));
  let pane: unknown;

  yield* scoped(function* () {
    const pty = yield* useControlledPty();
    const driver = yield* useDriver(options);
    const reading = yield* spawn(() =>
      driver.execute({ action: "read-round-pane", text: scenario.text }),
    );
    for (const chunk of scenario.head) {
      pty.deliver(chunk);
      yield* microtask();
    }
    for (const chunk of scenario.tail) {
      pty.deliver(chunk);
      yield* microtask();
    }
    pane = yield* reading;
  });

  process.stdout.write(`${JSON.stringify(pane)}\n`);
});
