/**
 * The modules this `xmd` gives an eval block on Bun.
 *
 * Every generated block imports Effection and the executable.md APIs. Those
 * must be the instances the document is running on: a second copy of Effection
 * schedules nothing here, and a second copy of the APIs reaches none of this
 * run's providers. Left to its own resolution Bun answers from the document's
 * directory instead — a standalone executable finds nothing there, and a source
 * run with no `node_modules` nearby installs published packages from npm.
 *
 * Only a block's own imports are answered. Everything else, a selected Plugin
 * included, keeps the copies its own installation resolves.
 */

import * as converge from "@effectionx/converge";
import * as effection from "effection";
import * as core from "@executablemd/core";
import * as runtime from "@executablemd/runtime";
import { sep } from "node:path";

const NAMESPACE = "xmd-eval-host";

const MODULES = new Map<string, object>([
  ["effection", effection],
  ["@effectionx/converge", converge],
  ["@executablemd/core", core],
  ["@executablemd/runtime", runtime],
]);

interface Resolution {
  readonly path: string;
  readonly importer: string;
}

/** Register the block modules with this process's Bun module loader. */
export function installBunEvalModules(): void {
  const bun: unknown = Reflect.get(globalThis, "Bun");
  if (
    typeof bun !== "object" ||
    bun === null ||
    !("plugin" in bun) ||
    typeof bun.plugin !== "function"
  ) {
    throw new Error("The Bun eval modules require Bun.plugin");
  }
  bun.plugin({
    name: "xmd eval modules",
    setup(build: {
      onResolve(
        match: { filter: RegExp },
        resolve: (request: Resolution) => { path: string; namespace: string } | undefined,
      ): void;
      onLoad(
        match: { filter: RegExp; namespace: string },
        load: (request: { path: string }) => { exports: object | undefined; loader: "object" },
      ): void;
    }) {
      build.onResolve({ filter: /^(?:effection|@effectionx\/|@executablemd\/)/ }, (request) =>
        MODULES.has(request.path) && request.importer.includes(`${sep}.xmd-eval${sep}`)
          ? { path: request.path, namespace: NAMESPACE }
          : undefined,
      );
      build.onLoad({ filter: /.*/, namespace: NAMESPACE }, ({ path }) => ({
        exports: MODULES.get(path),
        loader: "object",
      }));
    },
  });
}
