import { readFile, writeFile } from "node:fs/promises";
import { join, sep } from "node:path";
import process from "node:process";
import { platformDataRoot } from "../../../packages/cli/src/repl-assembly.ts";
import { decodeLocation } from "../../../packages/cli/src/repl/route.ts";
import { pairedLocation } from "../../../packages/cli/src/repl/sidekick/history.ts";
import { REPL_DIRECTORY } from "../../../packages/cli/src/repl/storage.ts";
import { privateDataEnvironment } from "../lib/protocol.ts";

// The first two events are one empty prefix Round. The remaining events are the
// seven production admissions captured by the parcel-sessions terminal journey.
const [home, location] = process.argv.slice(2);
const route = decodeLocation(location);
if (!route.ok) {
  throw route.error;
}
const data = platformDataRoot(process.platform, home, privateDataEnvironment(home), sep);
const target = pairedLocation(join(data, ...REPL_DIRECTORY), route.value.execution);
if ((await readFile(target.entries, "utf8")) !== "") {
  throw new Error("Parcel replay requires an empty entries journal");
}
const fixture = await readFile(new URL("./parcel-rounds.jsonl", import.meta.url), "utf8");
const events = fixture.trimEnd().split("\n");
const prefix = events.slice(0, 2).join("\n") + "\n";
await writeFile(target.entries, prefix.repeat(472) + events.slice(2).join("\n") + "\n");
