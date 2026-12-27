import { Buffer } from "node:buffer";
import { createHash } from "node:crypto";
import type { EmbeddedArchive } from "./adapter-snapshot-type.ts";

/** A snapshot this host will not run, and why. */
export class AdapterSnapshotError extends Error {
  override name = "AdapterSnapshotError";
}

/**
 * The bytes an archive carries, once they have proven they are the ones recorded.
 *
 * Both the length and the digest, because a truncated decode with a colliding
 * prefix is the failure a length check alone reads as success.
 */
export function verifiedBytes(name: string, archive: EmbeddedArchive): Uint8Array {
  // `node:buffer` rather than a JSR encoding module: this is production code and
  // has to decode identically under Deno, the dnt npm artifact and Bun.
  const bytes = new Uint8Array(Buffer.from(archive.base64, "base64"));
  if (bytes.byteLength !== archive.byteLength) {
    throw new AdapterSnapshotError(
      `the embedded ${name} is ${bytes.byteLength} bytes, and this build records ` +
        `${archive.byteLength}`,
    );
  }
  const digest = createHash("sha256").update(bytes).digest("hex");
  if (digest !== archive.sha256) {
    throw new AdapterSnapshotError(
      `the embedded ${name} hashes to ${digest}, and this build records ${archive.sha256}`,
    );
  }
  return bytes;
}
