import { readdir } from "@effectionx/fs";
import { join, sep } from "node:path";
import process from "node:process";
import { platformDataRoot } from "../../../packages/cli/src/repl-assembly.ts";
import { decodeLocation, isOpaqueExecution } from "../../../packages/cli/src/repl/route.ts";
import {
  PAIRED_DIRECTORY,
  pairedLocation,
  readPublishedPair,
} from "../../../packages/cli/src/repl/sidekick/history.ts";
import { projectSidekick } from "../../../packages/cli/src/repl/sidekick/model.ts";
import { REPL_DIRECTORY } from "../../../packages/cli/src/repl/storage.ts";
import { privateDataEnvironment } from "./protocol.ts";

export function* readSidekickMessages(home: string, reopen?: string) {
  const data = platformDataRoot(process.platform, home, privateDataEnvironment(home), sep);
  const root = join(data, ...REPL_DIRECTORY);
  let execution: string;
  if (reopen === undefined) {
    // A fresh child owns this private home. A resumed home makes no such claim.
    const ids = (yield* readdir(join(root, PAIRED_DIRECTORY))).filter(isOpaqueExecution);
    const [only] = ids;
    if (ids.length !== 1 || only === undefined) {
      throw new Error("Expected exactly one execution in the fresh REPL's private repository.");
    }
    execution = only;
  } else {
    const route = decodeLocation(reopen);
    if (!route.ok) {
      throw route.error;
    }
    execution = route.value.execution;
  }
  const { records } = yield* readPublishedPair(pairedLocation(root, execution), execution);
  const sidekick = projectSidekick(records);
  if (!sidekick.ok) {
    throw sidekick.error;
  }
  const { active, chat } = sidekick.value;
  return chat.flatMap((item) =>
    item.kind === "person" && item.conversation === active ? [item.text] : [],
  );
}
