import { appendFile } from "node:fs/promises";
import { main, until } from "effection";
import { join, sep } from "node:path";
import process from "node:process";
import { platformDataRoot } from "../../../packages/cli/src/repl-assembly.ts";
import { decodeLocation } from "../../../packages/cli/src/repl/route.ts";
import {
  bindRetainedPrefix,
  pairedLocation,
  readSidekickRecords,
  serializeSidekickRecord,
} from "../../../packages/cli/src/repl/sidekick/history.ts";
import { REPL_DIRECTORY } from "../../../packages/cli/src/repl/storage.ts";
import { privateDataEnvironment } from "../lib/protocol.ts";

await main(function* () {
  const [home, location] = process.argv.slice(2);
  const route = decodeLocation(location);
  if (!route.ok) {
    throw route.error;
  }
  const data = platformDataRoot(process.platform, home, privateDataEnvironment(home), sep);
  const { sidekick } = pairedLocation(join(data, ...REPL_DIRECTORY), route.value.execution);
  const records = yield* readSidekickRecords(sidekick);
  const requests = records.flatMap((record, index) =>
    record.kind === "feedback" && record.turn === null ? [index] : [],
  );
  const request = records[requests[0]];
  if (requests.length !== 1 || request?.kind !== "feedback") {
    throw new Error("Expected the parcel fixture's single feedback request.");
  }
  const decision = serializeSidekickRecord({
    kind: "recovery-decision",
    id: "parcel-decision",
    conversation: request.conversation,
    retained: yield* bindRetainedPrefix(sidekick),
    requests,
    controls: [],
    message: "parcel-confirmation",
    text: "Confirm the parcel inventory.",
    origin: { kind: "ui" },
    action: "continue-original",
    basis: "retained-clean-ownership",
    target: request.conversation,
  });
  yield* until(appendFile(sidekick, decision));
});
