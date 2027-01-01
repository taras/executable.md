import { checkoutOf, repositorySlot } from "@executablemd/git/deno";
import { expect } from "@executablemd/test-support/expect";
import { shellQuote } from "@executablemd/test-support/launch";
import { readTextFile, writeTextFile } from "@effectionx/fs";
import type { Operation } from "effection";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { allocate, focusPtyDraftOnVisibleOpener, leaveRepl, readyFor, showing } from "./pty.ts";
import { click, ended, holding, printedLocation } from "./repl-files-journey.ts";
import type { ReplCommand } from "./repl-files-journey.ts";
import { useFixture, useOrigin } from "./repl-repository-fixture.ts";

export function* replManagedReplayJourney(
  repl: ReplCommand,
  resume: ReplCommand = repl,
): Operation<void> {
  const fixture = yield* useFixture();
  const locator = pathToFileURL(yield* useOrigin(fixture)).href;
  const checkout = checkoutOf(
    repositorySlot(join(fixture.root, ".xmd", "repositories"), locator, "replay"),
  );
  const command = (launch: ReplCommand, location: readonly string[]) =>
    "cd " + shellQuote(fixture.checkout) + " && " + launch(["repl", ...location, "--deny-all"]);
  const first = yield* allocate(command(repl, []), fixture.root);
  yield* readyFor(first, 1, 180_000);
  yield* focusPtyDraftOnVisibleOpener(first, 30_000);
  yield* first.type(
    [
      '<Repository name="replay" url=' + JSON.stringify(locator) + ">",
      '<File path="before.md">initial write</File>',
      '<File path="before.md" as="saved" />',
      '<Elicit as="answer"><Form.Select1 name="decision" label="decision" required><Form.Item label="continue" value="continue" /></Form.Select1>Continue managed replay?</Elicit>',
      '<File path="after.md">{saved}</File>',
      "</Repository>",
    ].join("\n"),
  );
  yield* showing(first, "</Repository>", 30_000);
  yield* first.type("\t\t\r");
  yield* showing(first, "Waiting for you", 30_000);
  expect((yield* readTextFile(join(checkout, "before.md"))).trim()).toBe("initial write");
  yield* leaveRepl(first);
  expect(yield* ended(first)).toBe(0);
  const location = printedLocation(yield* first.finalOutput());

  yield* writeTextFile(join(checkout, "before.md"), "edited offline");
  const second = yield* allocate(command(resume, [location]), fixture.root);
  yield* showing(second, "Waiting for you", 180_000);
  yield* click(second, "Answer");
  yield* showing(second, "Continue managed replay?", 30_000);
  yield* click(second, "○ continue");
  yield* click(second, "Submit");
  yield* holding(join(checkout, "after.md"), "initial write");
  expect(yield* readTextFile(join(checkout, "before.md"))).toBe("edited offline");
  yield* readyFor(second, 2, 30_000);
  yield* leaveRepl(second);
  expect(yield* ended(second)).toBe(0);
}
