import { readTextFile } from "@effectionx/fs";
import { main } from "effection";
import { delimiter, resolve } from "node:path";
import process from "node:process";

import { bunProcessHost } from "../../lib/bun-producer-process.ts";
import { prepareMarkdownWithBun } from "../../prepare-markdown-bun.ts";

interface DriverState {
  readonly root: string;
  readonly args?: readonly string[];
  readonly limit?: number;
  readonly tmpdir: string;
  readonly binDir: string;
}

main(function* (args) {
  const [stateFile] = args;
  if (!stateFile) {
    throw new Error("usage: markdown-preparation-driver.ts <state.json>");
  }
  const state: DriverState = JSON.parse(yield* readTextFile(resolve(stateFile)));
  const base = bunProcessHost();
  yield* prepareMarkdownWithBun({
    root: new URL(state.root),
    args: state.args ?? [],
    bun: "1.5.0",
    limit: state.limit,
    host: {
      ...base,
      environment: {
        ...base.environment,
        PATH: [state.binDir, process.env.PATH ?? ""].join(delimiter),
        TMPDIR: state.tmpdir,
      },
    },
  });
});
