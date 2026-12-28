/**
 * The carried adapters' source, as the standalone Bun build compiles it.
 *
 * It is read in memory from archives whose bytes match their records, and never from an
 * unpacked copy. Codex's adapter is compiled as it is. Claude's is compiled with the
 * changes recorded here, which exist in the executable alone: the archive, its digest and
 * every other host's copy stay as they are.
 */

import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { isBuiltin } from "node:module";
import { posix } from "node:path";
import { buffer } from "node:stream/consumers";
import { gunzipSync } from "node:zlib";
import { until } from "effection";
import type { Operation } from "effection";
import tar from "tar-stream";

import { CLAUDE_SNAPSHOT } from "../../packages/acp/generated/claude-snapshot.ts";
import type { EmbeddedAdapterSnapshot } from "../../packages/acp/src/adapter-snapshot-type.ts";
import { EMBEDDED_ADAPTER_SNAPSHOTS } from "../../packages/acp/vendor/adapters/generated/snapshots.ts";
import { sha256 } from "./claude-snapshot-module.ts";

/** What Bun counts among the built-in modules and Node does not have. */
const BUN_MODULES = /^(?:node:)?(?:bun(?::.*)?|undici|ws)$/;

/** A package the Claude adapter imports, as the registry published it. */
export interface LockedArchive {
  readonly package: string;
  readonly archive: URL;
  /** What upstream's `package-lock.json` pins for it. */
  readonly integrity: string;
}

/** One replacement in one file of the adapter's archive. */
export interface CompiledChange {
  readonly file: string;
  readonly reason: string;
  readonly from: string;
  readonly to: string;
  /** The changed file's SHA-256. */
  readonly sha256: string;
}

/** Everything the compiled Claude adapter is, beside the archive with this SHA-256. */
export interface ClaudeRecord {
  readonly archive: string;
  readonly dependencies: readonly LockedArchive[];
  readonly changes: readonly CompiledChange[];
}

const CLAUDE_ARCHIVE = "e581028c65ca020e71d18e1cbe851d1236812659bdb664b5f6df5543a734926a";

export const CLAUDE_RECORD: ClaudeRecord = {
  archive: CLAUDE_ARCHIVE,
  dependencies: [
    {
      package: "@agentclientprotocol/sdk",
      archive: new URL(
        "../vendor/claude-adapter/agentclientprotocol-sdk-1.3.0.tgz",
        import.meta.url,
      ),
      integrity:
        "sha512-i3h/efaeuMUFAO1HSfo97QZQnnvMd7wWBYtBsdL6UMZg3a78sk3Ffya5Xu7C7tYsXomXoDXJBAzQF2PcFKAhIQ==",
    },
    {
      package: "zod",
      archive: new URL("../vendor/claude-adapter/zod-4.4.3.tgz", import.meta.url),
      integrity:
        "sha512-ytENFjIJFl2UwYglde2jchW2Hwm4GJFLDiSXWdTrJQBIN9Fcyp7n4DhxJEiWNAJMV1/BqWfW/kkg71UDcHJyTQ==",
    },
  ],
  changes: [
    {
      file: "dist/acp-agent.js",
      reason:
        "The adapter's CLI runs this hook as the running executable with a script path, " +
        "which `node` accepts and the standalone executable does not. The hook names the " +
        "executable's own internal mode for the same script.",
      from: 'args: [fileURLToPath(new URL("./session-start.js", import.meta.url))],',
      to: `args: ["__xmd-carried-adapter", "claude", "${CLAUDE_ARCHIVE}", "session-start"],`,
      sha256: "b1f426437e54cb6b90f8f26eafe7bbab5678b0abb3214d111fca135cfcc392bb",
    },
    {
      file: "dist/sdk/sdk.mjs",
      reason:
        "The SDK starts a Claude CLI that is a JavaScript file with `bun` when Bun runs the " +
        "SDK, and with `node` otherwise. The host's CLI needs the `node` it was installed for.",
      from: "function Ha(){return process.versions.bun!==void 0}",
      to: "function Ha(){return!1}",
      sha256: "5f63118bc14118604f1015a44d744a768d3d53b593dec7806680a028a103fa13",
    },
  ],
};

/** The carried modules, named as if every package were in one `node_modules`. */
export interface CarriedSource {
  /** The module that is each program the executable can be asked to run. */
  readonly programs: Readonly<Record<"codex" | "claude" | "claude-session-start", string>>;
  /** One module's source, or a refusal when the archives hold no such file. */
  source(path: string): Uint8Array;
  /**
   * The carried module an import names, or nothing when it is one of Node's own. Anything
   * else is refused, so nothing on this machine can stand in for a carried file.
   */
  resolve(specifier: string, importer: string): string | undefined;
}

function verify(name: string, actual: string, expected: string): void {
  if (actual !== expected) {
    throw new Error(`${name} hashes to ${actual}, and its record is ${expected}`);
  }
}

function snapshotArchive(snapshot: EmbeddedAdapterSnapshot, expected: string): Buffer {
  const bytes = Buffer.from(snapshot.base64, "base64");
  verify(`the carried ${snapshot.provider} adapter's archive`, sha256(bytes), expected);
  return bytes;
}

export function* readCarriedSource(
  codex: EmbeddedAdapterSnapshot | undefined = EMBEDDED_ADAPTER_SNAPSHOTS.find(
    (one) => one.provider === "codex",
  ),
  claude: EmbeddedAdapterSnapshot = CLAUDE_SNAPSHOT,
  record: ClaudeRecord = CLAUDE_RECORD,
): Operation<CarriedSource> {
  if (codex === undefined) {
    throw new Error("this checkout carries no Codex adapter to build into the executable");
  }
  const files = new Map<string, Uint8Array>();

  function* unpack(name: string, archive: Buffer): Operation<void> {
    const extract = tar.extract();
    extract.end(gunzipSync(archive));
    const entries = extract[Symbol.asyncIterator]();
    for (let next = yield* until(entries.next()); !next.done; next = yield* until(entries.next())) {
      const { type, name: member } = next.value.header;
      if (type !== "file" || !member.startsWith("package/")) {
        throw new Error(`${name}'s archive holds an unexpected ${type} ${member}`);
      }
      files.set(`${name}/${member.slice("package/".length)}`, yield* until(buffer(next.value)));
    }
  }

  function source(path: string): Uint8Array {
    const bytes = files.get(path);
    if (bytes === undefined) {
      throw new Error(`the carried adapters' archives hold no ${path}`);
    }
    return bytes;
  }

  /** What a carried package's own manifest exports to an import of `specifier`. */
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

  yield* unpack(codex.package, snapshotArchive(codex, codex.sha256));
  yield* unpack(claude.package, snapshotArchive(claude, record.archive));
  for (const { package: name, archive, integrity } of record.dependencies) {
    const bytes = yield* until(readFile(archive));
    const digest = createHash("sha512").update(bytes).digest("base64");
    verify(`the archive of ${name}`, `sha512-${digest}`, integrity);
    yield* unpack(name, bytes);
  }

  for (const { file, from, to, sha256: expected } of record.changes) {
    const path = `${claude.package}/${file}`;
    const parts = Buffer.from(source(path)).toString("utf8").split(from);
    if (parts.length !== 2) {
      throw new Error(`the change to ${path} applies ${parts.length - 1} times, not once: ${from}`);
    }
    const changed = Buffer.from(parts.join(to));
    verify(`the changed ${path}`, sha256(changed), expected);
    files.set(path, changed);
  }

  const programs = {
    codex: `${codex.package}/dist/index.js`,
    claude: `${claude.package}/dist/index.js`,
    "claude-session-start": `${claude.package}/dist/session-start.js`,
  };
  Object.values(programs).forEach(source);

  return {
    programs,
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
