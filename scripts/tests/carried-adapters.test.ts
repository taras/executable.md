/**
 * What the standalone Bun build accepts as the carried adapters' source.
 *
 * The executable itself is `carried-adapter-parity.test.ts`'s subject.
 */
import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { writeTextFile } from "@effectionx/fs";
import { until } from "effection";
import type { Operation } from "effection";
import { Buffer } from "node:buffer";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { pathToFileURL } from "node:url";
import { gunzipSync, gzipSync } from "node:zlib";
import tar from "tar-stream";
import { embeddedAdapterIdentities } from "@executablemd/acp/embedded-adapters";
import type { EmbeddedAdapterSnapshot } from "@executablemd/acp/embedded-adapters";
import { CLAUDE_RECORD, readCarriedSource } from "../lib/carried-adapters.ts";
import type { ClaudeRecord } from "../lib/carried-adapters.ts";
import { sha256 } from "../lib/claude-snapshot-module.ts";

function snapshotOf(provider: string): EmbeddedAdapterSnapshot {
  const snapshot = embeddedAdapterIdentities().find((one) => one.provider === provider);
  if (snapshot === undefined) {
    throw new Error(`this build carries no ${provider} adapter`);
  }
  return snapshot;
}

/** The refusal that reading the source ends with. */
function* refusal(...read: Parameters<typeof readCarriedSource>): Operation<string> {
  try {
    yield* readCarriedSource(...read);
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  return "nothing was refused";
}

/** The same archive with one byte changed, under the digest it had. */
function damaged(snapshot: EmbeddedAdapterSnapshot): EmbeddedAdapterSnapshot {
  const bytes = Buffer.from(snapshot.base64, "base64");
  bytes[bytes.length >> 1]! ^= 1;
  return { ...snapshot, base64: bytes.toString("base64") };
}

describe("the carried adapters' source in the standalone build", () => {
  it("is read only from archives that match their records", function* () {
    const codex = snapshotOf("codex");
    const claude = snapshotOf("claude");
    expect(yield* refusal(damaged(codex))).toContain("codex adapter's archive hashes to");
    expect(yield* refusal({ ...codex, sha256: "0".repeat(64) })).toContain("its record is 000");
    expect(yield* refusal(codex, damaged(claude))).toContain("claude adapter's archive hashes to");

    // Another adapter that matches its own digest is still not the recorded one.
    expect(yield* refusal(codex, { ...codex, provider: "claude" })).toContain(
      `its record is ${CLAUDE_RECORD.archive}`,
    );

    const replaced = join(yield* useTempDirectory("xmd-carried-"), "package.tgz");
    yield* writeTextFile(replaced, "another archive");
    for (const { package: name } of CLAUDE_RECORD.dependencies) {
      const dependencies = CLAUDE_RECORD.dependencies.map((one) =>
        one.package === name ? { ...one, archive: pathToFileURL(replaced) } : one,
      );
      expect(yield* refusal(codex, claude, { ...CLAUDE_RECORD, dependencies })).toContain(
        `the archive of ${name} hashes to`,
      );
    }
  });

  it("refuses an archive that is not a whole package of files, whatever its digest", function* () {
    const codex = snapshotOf("codex");
    const whole = gunzipSync(Buffer.from(codex.base64, "base64"));
    const linked = tar.pack();
    linked.entry({ name: "package/dist/index.js", type: "symlink", linkname: "/etc/hosts" });
    linked.finalize();
    for (const [bytes, why] of [
      [Buffer.from("not an archive"), "incorrect header check"],
      [gzipSync(whole.subarray(0, whole.length >> 1)), "Unexpected end of data"],
      [gzipSync(yield* until(buffer(linked))), "an unexpected symlink package/dist/index.js"],
      [gzipSync(Buffer.alloc(1024)), "hold no @agentclientprotocol/codex-acp/dist/index.js"],
    ] as const) {
      const snapshot = { ...codex, sha256: sha256(bytes), base64: bytes.toString("base64") };
      expect(yield* refusal(snapshot)).toContain(why);
    }
  });

  it("applies each recorded change to Claude's adapter exactly once", function* () {
    const [hook, runtime] = CLAUDE_RECORD.changes;
    const altered = (change: Partial<typeof hook>): ClaudeRecord => ({
      ...CLAUDE_RECORD,
      changes: [{ ...hook!, ...change }, runtime!],
    });
    for (const [change, why] of [
      [{ from: "a line the adapter no longer has" }, "applies 0 times"],
      [{ from: "process.execPath" }, /applies [2-9] times/],
      [{ to: "args: []," }, "and its record is"],
      [{ file: "dist/gone.js" }, "hold no"],
    ] as const) {
      const message = yield* refusal(undefined, undefined, altered(change));
      expect(message).toMatch(why);
    }

    const { source, programs } = yield* readCarriedSource();
    for (const { file, from, to } of CLAUDE_RECORD.changes) {
      const text = Buffer.from(source(`${snapshotOf("claude").package}/${file}`)).toString("utf8");
      expect([text.includes(from), text.split(to).length]).toEqual([false, 2]);
    }
    const plain = yield* readCarriedSource(undefined, undefined, { ...CLAUDE_RECORD, changes: [] });
    for (const program of Object.values(programs)) {
      expect(Buffer.from(source(program)).equals(plain.source(program))).toBe(true);
    }
  });

  it("resolves an import to a carried file or one of Node's modules, and to nothing else", function* () {
    const { programs, resolve } = yield* readCarriedSource();
    const importer = programs.claude;
    expect(resolve("./acp-agent.js", importer)).toBe(importer.replace("index.js", "acp-agent.js"));
    expect(resolve("zod/v4", importer)).toBe("zod/v4/index.js");
    expect(resolve("@agentclientprotocol/sdk", importer)).toMatch(/^@agentclientprotocol\/sdk\//);
    expect([resolve("fs", importer), resolve("node:fs", importer)]).toEqual([undefined, undefined]);
    const alone = yield* readCarriedSource(undefined, undefined, {
      ...CLAUDE_RECORD,
      dependencies: [],
    });
    expect(() => alone.resolve("zod/v4", importer)).toThrow("which this build does not carry");
    for (const absent of [
      "ws",
      "node:ws",
      "undici",
      "bun",
      "bun:ffi",
      "effection",
      "./gone.js",
      "../../../../outside.js",
      "zod/gone",
      "/etc/hosts",
    ]) {
      expect(() => resolve(absent, importer)).toThrow();
    }
  });
});
