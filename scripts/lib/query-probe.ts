/**
 * One document that `<Query>` and `<Yaml>` have to answer in every distribution.
 *
 * The query engine is a package reached only through a dynamic import, and it
 * compiles embedded WebAssembly as it loads. A bundle can omit it, and a
 * published package can leave it undeclared, while everything else still works.
 * A failed check is thrown, because `scripts/verify-npm-bun.ts` runs where no
 * test library is loaded.
 */

import type { Operation } from "effection";
import type { ProcessResult } from "@effectionx/process";
import { writeTextFile } from "@effectionx/fs";
import { join } from "node:path";

import { useTempDirectory } from "./temp-directory.ts";

/** It decodes a file's text explicitly, and selects a list, an object, `false`, `null` and `[]`. */
export const QUERY_DOCUMENT = [
  '<File path="input.json" as="text" />',
  "",
  `<Query value={text} yq='from_json | [.checks[] | select(.ok == false) | .name]' as="failing" />`,
  "",
  '<Glob include={["input.json"]} as="paths" />',
  "",
  `<Query value={paths} yq='[.[] | {"path": .}]' as="listed" />`,
  "",
  "JSON:<Json value={failing} />",
  "",
  "YAML:<Yaml value={failing} />",
  "",
  'OBJ:<Query value={listed} yq=".[0]" />',
  "",
  'FALSE:<Query value={text} yq="from_json | .checks[0].ok | not" />',
  "",
  'NULL:<Query value={text} yq="from_json | .missing" />',
  "",
  'EMPTY:<Query value={text} yq="[from_json | .missing[]?]" />',
  "",
].join("\n");

/** Its input, with a next-page marker that nothing follows or prints. */
export const QUERY_INPUT = JSON.stringify(
  {
    service: "api",
    checks: [
      { name: "boot", ok: true },
      { name: "ping", ok: false },
    ],
    next: "cursor-2",
  },
  null,
  2,
);

/** Every selected value and both renderings, without the blank lines between them. */
export const QUERY_OUTPUT = [
  "JSON:[",
  '  "ping"',
  "]",
  "YAML:- ping",
  "OBJ:{",
  '  "path": "input.json"',
  "}",
  "FALSE:false",
  "NULL:null",
  "EMPTY:[]",
];

/** The lines a run printed, as `QUERY_OUTPUT` states them. */
export function queryLines(output: string): string[] {
  return output
    .split("\n")
    .map((line) => line.trimEnd())
    .filter((line) => line !== "");
}

/**
 * Run the document through `ask`, in a directory holding it and its input alone.
 *
 * `ask` gives the run a `PATH` with no `yq` on it, so an engine that started one
 * fails here.
 */
export function* queryProbe(
  ask: (args: string[], cwd: string) => Operation<ProcessResult>,
): Operation<void> {
  const elsewhere = yield* useTempDirectory("xmd-query-");
  yield* writeTextFile(join(elsewhere, "input.json"), QUERY_INPUT);
  // Not `query.md`, which a case-insensitive filesystem offers as `<Query />`.
  yield* writeTextFile(join(elsewhere, "doc.md"), QUERY_DOCUMENT);

  const { code, stdout, stderr } = yield* ask(["run", "doc.md"], elsewhere);
  // The exact lines leave no room for a printed error or the input's cursor.
  if (code !== 0 || JSON.stringify(queryLines(stdout)) !== JSON.stringify(QUERY_OUTPUT)) {
    throw new Error(`the query document exited ${code}:\n${stdout}${stderr}`);
  }
}
