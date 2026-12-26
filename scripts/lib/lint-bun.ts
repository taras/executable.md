import { ProcessApi } from "@effectionx/process";
import { scoped, until } from "effection";
import type { Operation } from "effection";
import { lstat } from "node:fs/promises";
import { join } from "node:path";
import process from "node:process";

export const BUN_OXLINT_ENTRY = "node_modules/oxlint/bin/oxlint";

const OXFMT_ENTRY = "node_modules/oxfmt/bin/oxfmt";
const KNIP_ENTRY = "node_modules/knip/bin/knip.js";
const DEAD_CODE_ARGS = [
  "--config",
  "knip.json",
  "--no-progress",
  "--no-config-hints",
  "--include",
  "files,exports,types",
];

const LINT_COMMANDS: readonly (readonly [string, ...string[]])[] = [
  [
    BUN_OXLINT_ENTRY,
    "-c",
    ".oxlintrc.json",
    "--ignore-pattern",
    "scripts/tests/fixtures/**",
    "--ignore-pattern",
    "**/npm/**",
    "--ignore-pattern",
    "packages/workflow/vendor/cloudflare-computer-dofs/**",
    "--ignore-pattern",
    "packages/acp/vendor/acpx/**",
    "--ignore-pattern",
    "packages/cli/src/repl/vendor/freedom/**",
    "--ignore-pattern",
    "packages/cli/generated/**",
    "packages",
    "scripts",
  ],
  [BUN_OXLINT_ENTRY, "-c", ".oxlint-prose.json", "site", "smoke-test"],
  ["scripts/lint-architecture.js"],
  [OXFMT_ENTRY, "--check", "packages", "scripts"],
  [KNIP_ENTRY, ...DEAD_CODE_ARGS],
];

export function* lintWithBun(
  root: string,
  mode: "--dead-code" | "--fmt-write" | undefined,
): Operation<number> {
  const commands =
    mode === "--dead-code"
      ? [[KNIP_ENTRY, ...DEAD_CODE_ARGS]]
      : mode === "--fmt-write"
        ? [[OXFMT_ENTRY, "--write", "packages", "scripts"]]
        : LINT_COMMANDS;

  for (const [entry] of commands) {
    if (!(yield* until(lstat(join(root, entry)))).isFile()) {
      throw new Error(`${entry} must be a regular file`);
    }
  }
  for (const [entry, ...args] of commands) {
    const status = yield* scoped(function* () {
      const child = yield* ProcessApi.operations.exec(process.execPath, {
        arguments: ["--no-install", "--no-env-file", join(root, entry), ...args],
        cwd: root,
      });
      return yield* child.join();
    });
    if (status.code !== 0) {
      return status.code ?? 1;
    }
  }
  return 0;
}
