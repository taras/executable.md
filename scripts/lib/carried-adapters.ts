/**
 * The carried adapters' source, as the standalone Bun build compiles it.
 *
 * It is read from the archives this build carries, once their bytes match their records,
 * and never from an unpacked copy. Codex's adapter is compiled as it is. Claude's is
 * compiled with the changes `packages/acp/vendor/adapters/claude/standalone.json` records,
 * which exist in the executable alone: the archive, its digest and every other host's copy
 * stay as they are.
 */

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { isBuiltin } from "node:module";
import { posix } from "node:path";

import { CLAUDE_SNAPSHOT } from "../../packages/acp/generated/claude-snapshot.ts";
import { readPackageArchive } from "../../packages/acp/src/adapter-archive.ts";
import type { EmbeddedAdapterSnapshot } from "../../packages/acp/src/adapter-snapshot-type.ts";
import { verifiedBytes } from "../../packages/acp/src/verified-archive.ts";
import CLAUDE_CHANGES from "../../packages/acp/vendor/adapters/claude/standalone.json" with { type: "json" };
import { EMBEDDED_ADAPTER_SNAPSHOTS } from "../../packages/acp/vendor/adapters/generated/snapshots.ts";

/**
 * The Codex adapter's source. It imports only Node's own modules, so this one file is all
 * of it.
 */
export function codexAdapterSource(
  snapshot: EmbeddedAdapterSnapshot | undefined = EMBEDDED_ADAPTER_SNAPSHOTS.find(
    (one) => one.provider === "codex",
  ),
): Uint8Array {
  if (snapshot === undefined) {
    throw new Error("this checkout carries no Codex adapter to build into the executable");
  }
  const entry = readPackageArchive(verifiedBytes("codex adapter", snapshot)).find(
    (file) => file.path === "dist/index.js",
  );
  if (entry === undefined) {
    throw new Error("the carried Codex adapter's archive holds no dist/index.js");
  }
  return entry.bytes;
}

/** What Bun counts among the built-in modules and Node does not have. */
const BUN_MODULES = /^(?:bun(?::.*)?|undici|ws)$/;

/** The Claude adapter and the packages it imports, named as inside one `node_modules`. */
export interface ClaudeAdapterModules {
  /** The module to run as the adapter. */
  readonly entry: string;
  /** The module to run as the hook the adapter gives its CLI. */
  readonly sessionStart: string;
  /** The files whose changes are compiled in. */
  readonly changed: readonly string[];
  /** One module's source, or a refusal when the archives hold no such file. */
  source(path: string): Uint8Array;
  /**
   * The carried module an import names, or nothing when it is one of Node's own. Anything
   * else is refused, so nothing on this machine can stand in for a carried file.
   */
  resolve(specifier: string, importer: string): string | undefined;
}

/** What the adapter cannot run in the executable without. */
const REQUIRED_CHANGES = ["startup-hook", "cli-runtime"] as const;

interface ClaudeAdapterChange {
  readonly file: string;
  readonly from: string;
  readonly to: string;
  /** The changed file's digest. */
  readonly sha256: string;
}

/** The changes to compile into the adapter whose archive has this digest. */
export interface ClaudeAdapterChanges {
  readonly archive: string;
  readonly changes: Readonly<
    Partial<Record<(typeof REQUIRED_CHANGES)[number], ClaudeAdapterChange>>
  >;
}

export function claudeAdapterModules(
  snapshot: EmbeddedAdapterSnapshot = CLAUDE_SNAPSHOT,
  { archive, changes }: ClaudeAdapterChanges = CLAUDE_CHANGES,
): ClaudeAdapterModules {
  if (snapshot.dependencies === undefined) {
    throw new Error("the carried Claude adapter comes without the packages it imports");
  }
  const files = new Map<string, Uint8Array>();
  for (const file of readPackageArchive(verifiedBytes("claude adapter", snapshot))) {
    files.set(`${snapshot.package}/${file.path}`, file.bytes);
  }
  for (const file of readPackageArchive(
    verifiedBytes("claude adapter's dependency archive", snapshot.dependencies),
  )) {
    files.set(file.path, file.bytes);
  }

  function source(path: string): Uint8Array {
    const bytes = files.get(path);
    if (bytes === undefined) {
      throw new Error(`the carried Claude adapter's archives hold no ${path}`);
    }
    return bytes;
  }

  if (snapshot.sha256 !== archive) {
    throw new Error(
      `the Claude adapter's compiled changes are recorded for ${archive}, and this build ` +
        `carries ${snapshot.sha256}`,
    );
  }
  const changed = REQUIRED_CHANGES.map((name) => {
    const change = changes[name];
    if (change === undefined) {
      throw new Error(`the Claude adapter's ${name} change is not recorded`);
    }
    const { file, from, to, sha256 } = change;
    const path = `${snapshot.package}/${file}`;
    const parts = Buffer.from(source(path)).toString("utf8").split(from);
    if (parts.length !== 2) {
      throw new Error(
        `a compiled change to Claude's ${file} applies ${parts.length - 1} times, not once: ${from}`,
      );
    }
    const result = Buffer.from(parts.join(to));
    const digest = createHash("sha256").update(result).digest("hex");
    if (digest !== sha256) {
      throw new Error(`Claude's changed ${file} hashes to ${digest}, and its record is ${sha256}`);
    }
    files.set(path, result);
    return path;
  });

  /** What a package's own manifest exports to an import of `specifier`. */
  function exported(specifier: string): string | undefined {
    const segments = specifier.split("/");
    const name = segments.splice(0, specifier.startsWith("@") ? 2 : 1).join("/");
    const manifest = files.get(`${name}/package.json`);
    if (manifest === undefined) {
      return undefined;
    }
    const { exports } = JSON.parse(Buffer.from(manifest).toString("utf8"));
    const target = Object(exports)[["."].concat(segments).join("/")]?.import;
    if (typeof target !== "string") {
      throw new Error(`the carried ${name} exports nothing to an import of ${specifier}`);
    }
    return posix.join(name, target);
  }

  const entry = `${snapshot.package}/dist/index.js`;
  const sessionStart = `${snapshot.package}/dist/session-start.js`;
  source(entry);
  source(sessionStart);
  return {
    entry,
    sessionStart,
    changed,
    source,
    resolve(specifier, importer) {
      const path = specifier.startsWith(".")
        ? posix.join(posix.dirname(importer), specifier)
        : exported(specifier);
      if (path !== undefined) {
        source(path);
        return path;
      }
      if (isBuiltin(specifier) && !BUN_MODULES.test(specifier)) {
        return undefined;
      }
      throw new Error(`${importer} imports ${specifier}, which this build does not carry`);
    },
  };
}
