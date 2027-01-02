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
  deadlines: { readonly actionMs: number; readonly exitMs: number },
): Operation<void> {
  const repl = (args: readonly string[]): string =>
    `cd ${shellQuote(executable.directory)}; ${executable.line(["repl", ...args, "--deny-all"])}`;
  const first = yield* allocate(repl([]), executable.directory);
  yield* replOpened(first, 180_000);
  yield* focusPtyDraft(first, deadlines.actionMs);
  yield* first.type(`${SHORT}\n\n${LONG}`);
  yield* showing(first, "01fda4", deadlines.actionMs);
  yield* first.type("\t");
  yield* focusing(first, "Discard", deadlines.actionMs);
  yield* first.type("\t");
  yield* focusing(first, "Submit", deadlines.actionMs);
  yield* first.type("\r");
  yield* settledEntry(first, 1, "ok", deadlines.actionMs);
  yield* showing(first, "01fda4", deadlines.actionMs);
  yield* leaveRepl(first);
  expect(yield* ended(first, deadlines.exitMs)).toBe(0);
  const location = printedLocation(yield* first.finalOutput());

  const second = yield* allocate(repl([location]), executable.directory);
  yield* replOpened(second, 180_000);
  yield* showing(second, "022aa2", deadlines.actionMs);
  yield* showing(second, "01fda4", deadlines.actionMs);
  yield* leaveRepl(second);
  expect(yield* ended(second, deadlines.exitMs)).toBe(0);
}
