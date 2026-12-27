import { Buffer } from "node:buffer";
import { gunzipSync } from "node:zlib";

/** One file an adapter archive carries, by its path inside the package. */
export interface ArchivedFile {
  readonly path: string;
  readonly mode: number;
  readonly bytes: Uint8Array;
}

const BLOCK = 512;
const PACKAGE = "package/";

/**
 * Every file in one `npm pack` archive, in archive order.
 *
 * Reads what `npm pack` writes for an adapter and refuses everything else:
 * ordinary files, each once, each beneath `package/`. A link, an extended
 * header or a name that could land outside the package raises before the caller
 * has written anything, so an archive is unpacked whole or not at all.
 */
export function readPackageArchive(archive: Uint8Array): ArchivedFile[] {
  const tar = gunzipSync(archive);
  const files: ArchivedFile[] = [];
  const seen = new Set<string>();
  let at = 0;
  while (at + BLOCK <= tar.length && tar[at] !== 0) {
    const header = tar.subarray(at, at + BLOCK);
    const prefix = text(header, 345, 500);
    const name = prefix === "" ? text(header, 0, 100) : `${prefix}/${text(header, 0, 100)}`;
    const type = text(header, 156, 157);
    if (type !== "0" && type !== "") {
      throw new Error(`the archive member ${JSON.stringify(name)} is not an ordinary file`);
    }
    const path = name.slice(PACKAGE.length);
    if (!name.startsWith(PACKAGE) || !contained(path) || seen.has(path)) {
      throw new Error(`the archive names an unexpected file ${JSON.stringify(name)}`);
    }
    seen.add(path);

    const start = at + BLOCK;
    const end = start + octal(header, 124, 136);
    if (end > tar.length) {
      throw new Error(`the archive ends inside ${JSON.stringify(name)}`);
    }
    files.push({ path, mode: octal(header, 100, 108) & 0o777, bytes: tar.subarray(start, end) });
    at = start + Math.ceil((end - start) / BLOCK) * BLOCK;
  }
  return files;
}

/** Whether every segment names something below its parent on any host. */
function contained(path: string): boolean {
  return path
    .split("/")
    .every((segment) => /^[^\\:]+$/.test(segment) && segment !== "." && segment !== "..");
}

function text(header: Buffer, start: number, end: number): string {
  const field = header.toString("utf8", start, end);
  const terminator = field.indexOf("\0");
  return terminator === -1 ? field : field.slice(0, terminator);
}

/** A numeric field, which `npm pack` always writes as octal digits. */
function octal(header: Buffer, start: number, end: number): number {
  const digits = text(header, start, end).trim();
  if (!/^[0-7]+$/.test(digits)) {
    throw new Error(`the archive holds an unreadable number ${JSON.stringify(digits)}`);
  }
  return Number.parseInt(digits, 8);
}
