import { appendFile } from "node:fs/promises";
import { main, until } from "effection";
import { join, sep } from "node:path";
import process from "node:process";
import { platformDataRoot } from "../../../packages/cli/src/repl-assembly.ts";
import { decodeLocation } from "../../../packages/cli/src/repl/route.ts";
import {
  pairedLocation,
  readSidekickRecords,
  serializeSidekickRecord,
} from "../../../packages/cli/src/repl/sidekick/history.ts";
import { REPL_DIRECTORY } from "../../../packages/cli/src/repl/storage.ts";
import { privateDataEnvironment } from "../lib/protocol.ts";

// Duplicate the exact receipt intent in the closed Bench execution before cold projection.
await main(function* () {
  const [home, location, entry] = process.argv.slice(2);
  const route = decodeLocation(location);
  if (!route.ok) {
    throw route.error;
  }
  const data = platformDataRoot(process.platform, home, privateDataEnvironment(home), sep);
  const files = pairedLocation(join(data, ...REPL_DIRECTORY), route.value.execution);
  const records = yield* readSidekickRecords(files.sidekick);
  const submit = records.find(
    (record) => record.kind === "control" && record.submit?.entry === entry,
  );
  if (submit?.kind !== "control") {
    throw new Error("The fixture Round has no submitting response.");
  }
  const intent = records.find(
    (record) =>
      record.kind === "feedback" &&
      record.turn === null &&
      record.conversation === submit.conversation &&
      record.response === submit.response,
  );
  if (intent?.kind !== "feedback") {
    throw new Error("The submitting response has no receipt intent.");
  }
  yield* until(appendFile(files.sidekick, serializeSidekickRecord(intent)));
});
