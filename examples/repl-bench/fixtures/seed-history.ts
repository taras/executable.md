import { readTextFile, writeTextFile } from "@effectionx/fs";
import { useHostFiles } from "@executablemd/runtime";
import { cliRuntime } from "@executablemd/test-support/launch";
import { nativeReplEntry } from "../../../packages/cli/src/deno-repositories.ts";
import { testManagedGitLockOptions } from "../../../packages/git/tests/support/managed-lock.ts";
import { main } from "effection";
import { join, sep } from "node:path";
import process from "node:process";
import { platformDataRoot } from "../../../packages/cli/src/repl-assembly.ts";
import { decodeLocation } from "../../../packages/cli/src/repl/route.ts";
import { pairedLocation } from "../../../packages/cli/src/repl/sidekick/history.ts";
import { REPL_DIRECTORY } from "../../../packages/cli/src/repl/storage.ts";
import { useHarness } from "../../../packages/cli/tests/fixtures/repl/issue-883/sidekick-harness.ts";
import { privateDataEnvironment } from "../lib/protocol.ts";

// Prepare the completed prefix before reopening the private production terminal.
await main(function* () {
  const [home, location, count] = process.argv.slice(2);
  const route = decodeLocation(location);
  if (!route.ok) {
    throw route.error;
  }
  const data = platformDataRoot(process.platform, home, privateDataEnvironment(home), sep);
  const target = pairedLocation(join(data, ...REPL_DIRECTORY), route.value.execution);
  if ((yield* readTextFile(target.entries)) !== "") {
    throw new Error("History preparation needs a fresh execution");
  }
  const rounds = Number(count);
  const reviewSource =
    "<Output>Requested changes:</Output>\n" +
    Array.from({ length: 45 }, (_, i) => "Review case " + (i + 1) + ": verify cart totals.").join(
      "\n",
    );
  const documents = new Map<number, string>();
  if (rounds === 155) {
    documents.set(143, "<Output>M cart.md</Output>");
    documents.set(
      145,
      '<File path="cart.md" as="cart" />\n<Output>Enclosing cart receipt.</Output>',
    );
    // Rounds 148 and 149 read differently as Source and as Output: each has
    // text only its document holds and text only its run produced. 148 reads a
    // file the journey changes afterwards, so a reopened step that shows the
    // saved value cannot have read it again.
    documents.set(
      148,
      '<File path="ledger-148.md" as="ledger" />\n<Output>Ledger 148 seal: {ledger}</Output>',
    );
    documents.set(
      149,
      "```js eval\nconst weight = 40 + 2;\n```\n<Output>Parcel 149 weighs {weight} kg</Output>",
    );
    documents.set(155, reviewSource);
  } else if (rounds === 8) {
    documents.set(7, reviewSource);
  }
  yield* useHostFiles();
  const { session, execution } = yield* useHarness(undefined, {
    entryHost: nativeReplEntry(
      {
        runtime: cliRuntime() === "bun" ? "bun-source" : "source",
        platform: process.platform === "win32" ? "windows" : "unix",
        execPath: process.execPath,
      },
      join(home, "repositories"),
      testManagedGitLockOptions().lockOpener,
    ),
  });
  for (let number = 1; number <= rounds; number++) {
    const started = yield* session.submit(
      documents.get(number) ?? "<Output>Cart review " + number + "</Output>",
    );
    if (!started.ok) {
      throw started.error;
    }
    const finished = yield* started.value.join();
    if (!finished.ok) {
      throw finished.error;
    }
  }
  if (execution.chat.form !== "paired") {
    throw new Error("Expected a paired execution");
  }
  yield* writeTextFile(target.entries, yield* readTextFile(execution.chat.location.entries));
});
