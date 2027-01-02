import { expect } from "@executablemd/test-support/expect";
import { shellQuote } from "@executablemd/test-support/launch";
import type { Operation } from "effection";
import {
  allocate,
  focusing,
  focusPtyDraft,
  leaveRepl,
  replOpened,
  settledEntry,
  showing,
} from "../../../packages/cli/tests/support/pty.ts";
import { ended, printedLocation } from "../../../packages/cli/tests/support/repl-files-journey.ts";

export const SHORT = "synthetic sample synthetic sample synthetic sample 022aa2";
export const LONG =
  "synthetic sample synthetic sample synthetic sample synthetic sample synthetic sample 01fda4";

interface TerminalExecutable {
  readonly directory: string;
  line(args: readonly string[]): string;
}

/** The compiled executable retains exact terminal text across a settled REPL reopen. */
export function* compiledTtyReplay(
  executable: TerminalExecutable,
  timeout: number,
): Operation<void> {
  const repl = (args: readonly string[]): string =>
    `cd ${shellQuote(executable.directory)}; ${executable.line(["repl", ...args, "--deny-all"])}`;
  const first = yield* allocate(repl([]), executable.directory);
  yield* replOpened(first, 180_000);
  yield* focusPtyDraft(first, timeout);
  yield* first.type(`${SHORT}\n\n${LONG}`);
  yield* showing(first, "01fda4", timeout);
  yield* first.type("\t");
  yield* focusing(first, "Discard", timeout);
  yield* first.type("\t");
  yield* focusing(first, "Submit", timeout);
  yield* first.type("\r");
  yield* settledEntry(first, 1, "ok", timeout);
  yield* showing(first, "01fda4", timeout);
  yield* leaveRepl(first);
  expect(yield* ended(first)).toBe(0);
  const location = printedLocation(yield* first.finalOutput());

  const second = yield* allocate(repl([location]), executable.directory);
  yield* replOpened(second, 180_000);
  yield* showing(second, "022aa2", timeout);
  yield* showing(second, "01fda4", timeout);
  yield* leaveRepl(second);
  expect(yield* ended(second)).toBe(0);
}
