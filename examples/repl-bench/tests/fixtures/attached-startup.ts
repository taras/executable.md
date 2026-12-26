/**
 * Drives `useDriver` through attached startups on a clock the fixture advances,
 * so a slow launch takes no time and a deadline passes only when it is told to.
 */
import { ensureDir, writeTextFile } from "@effectionx/fs";
import {
  createQueue,
  ensure,
  main,
  type Operation,
  race,
  scoped,
  sleep,
  spawn,
  withResolvers,
} from "effection";
import { join } from "node:path";
import process from "node:process";
import { ReplClock } from "../../../../packages/cli/src/repl/frame.ts";
import { useDriver } from "../../lib/driver-bun.ts";
import { launch } from "../../lib/protocol.ts";
import { type ControlledPty, useControlledPty } from "./controlled-pty.ts";

const OPEN = "\u001b[?1049h\u001b[?25l";
const CLOSE = "\u001b[?1049l";

interface Clock {
  /** Every deadline the driver has started, in seconds. */
  readonly deadlines: readonly number[];
  /** The next deadline the driver starts, in seconds. */
  started(): Operation<number>;
  advance(seconds: number): void;
}

function* useClock(): Operation<Clock> {
  const starts = createQueue<number, never>();
  const deadlines: number[] = [];
  const pending = new Set<{ readonly at: number; resolve(): void }>();
  let now = 0;
  yield* ReplClock.around(
    {
      *wait([seconds]) {
        const due = withResolvers<void>();
        const held = { at: now + seconds, resolve: due.resolve };
        yield* ensure(() => {
          pending.delete(held);
        });
        pending.add(held);
        deadlines.push(seconds);
        starts.add(seconds);
        yield* due.operation;
      },
    },
    { at: "min" },
  );
  return {
    deadlines,
    *started() {
      return (yield* starts.next()).value;
    },
    advance(seconds) {
      now += seconds;
      for (const held of pending) {
        if (held.at <= now) {
          held.resolve();
        }
      }
    },
  };
}

interface Startup {
  readonly pty: ControlledPty;
  readonly clock: Clock;
  publish(): Operation<void>;
}

const startups: Record<string, (startup: Startup) => Operation<void>> = {
  // A launch and an initialization slowed six times, then a quick paint.
  *slow({ pty, clock, publish }) {
    yield* clock.started();
    clock.advance(13);
    pty.deliver(OPEN);
    yield* clock.started();
    clock.advance(21);
    yield* publish();
    yield* clock.started();
    pty.deliver("XMD REPL [exit]");
  },
  *silent({ clock }) {
    clock.advance(yield* clock.started());
  },
  *noTerminalMode({ pty, clock }) {
    const deadline = yield* clock.started();
    pty.deliver("Loading");
    clock.advance(deadline);
  },
  *pendingInitialization({ pty, clock }) {
    yield* clock.started();
    pty.deliver(OPEN);
    clock.advance(yield* clock.started());
  },
  *refusalScreen({ pty, clock }) {
    yield* clock.started();
    pty.deliver(`${OPEN}This history cannot be read.`);
    clock.advance(yield* clock.started());
  },
  *unpainted({ pty, clock, publish }) {
    yield* clock.started();
    pty.deliver(OPEN);
    yield* clock.started();
    yield* publish();
    clock.advance(yield* clock.started());
  },
  *eofBeforeStatus({ pty, clock }) {
    yield* clock.started();
    pty.deliver(OPEN);
    yield* clock.started();
    pty.deliver(`${CLOSE}xmd repl: the Sidekick is unavailable.\r\n`);
    pty.eof();
  },
  *statusBeforeEof({ pty, clock }) {
    yield* clock.started();
    pty.deliver(OPEN);
    yield* clock.started();
    pty.deliver(`${CLOSE}xmd repl: the Sidekick is unavailable.\r\n`);
    pty.exit(1);
  },
};

/** The driver's answer, bounded in real time because an ended child advances no clock. */
function settled(ready: Operation<string>): Operation<string> {
  return race([
    ready,
    (function* () {
      yield* sleep(10_000);
      return "still waiting";
    })(),
  ]);
}

main(function* ([rawOptions]) {
  const options = launch.parse(JSON.parse(rawOptions ?? ""));
  const outcomes: Record<string, { answer: string; deadlines: readonly number[] }> = {};
  for (const [name, startup] of Object.entries(startups)) {
    const directory = join(options.directory, name);
    const attachment = join(directory, "sidekick.json");
    yield* ensureDir(directory);
    yield* scoped(function* () {
      const clock = yield* useClock();
      const pty = yield* useControlledPty();
      const driver = yield* useDriver({
        ...options,
        directory,
        home: join(directory, "home"),
        attachment,
      });
      const ready = yield* spawn(function* () {
        try {
          yield* driver.execute({ action: "ready" });
          return "ready";
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          return message.replace(`Evidence: ${directory}\n`, "").trim();
        }
      });
      const answer = yield* settled(
        (function* () {
          yield* startup({ pty, clock, publish: () => writeTextFile(attachment, "{}") });
          return yield* ready;
        })(),
      );
      outcomes[name] = { answer, deadlines: clock.deadlines };
      // Both ends, so the driver's teardown has nothing left to wait for.
      pty.exit(0);
      pty.eof();
    });
  }
  process.stdout.write(`${JSON.stringify(outcomes)}\n`);
});
