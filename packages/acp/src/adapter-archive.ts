import { Buffer } from "node:buffer";
import { gunzipSync } from "node:zlib";

/** One file an archive carries, by its path beneath the archive's own root. */
export interface ArchivedFile {
  readonly path: string;
  readonly mode: number;
  readonly bytes: Uint8Array;
}

/**
 * Whether Node could load a package's file at `path`.
 *
 * Declarations, TypeScript source and source maps are left out of the carried
 * dependencies. A package that npm installed holds them too, and they decide
 * nothing about what runs.
 */
export function isLoadable(path: string): boolean {
  return !/\.(?:[cm]?ts|map)$/.test(path);
}

const BLOCK = 512;
const PACKAGE = "package/";
/** The magic and version `npm pack` marks each header with. */
const USTAR = "ustar\u000000";

/**
 * Every file in one carried archive, in archive order.
 *
 * Reads what `npm pack` and the Claude preparation write and refuses everything
 * else: whole ustar blocks with matching checksums, holding ordinary files that
 * can all exist together beneath `package/`, then nothing but empty blocks. The
 * whole archive is read before the caller has written anything, so it is unpacked
 * whole or not at all.
 */
export function readPackageArchive(archive: Uint8Array): ArchivedFile[] {
  const tar = gunzipSync(archive);
  if (tar.length % BLOCK !== 0) {
    throw new Error("the archive is not a whole number of blocks");
  }
  const files: ArchivedFile[] = [];
  const taken = new Set<string>();
  const directories = new Set<string>();
  let at = 0;
  while (at < tar.length && !empty(tar.subarray(at, at + BLOCK))) {
    const header = tar.subarray(at, at + BLOCK);
    if (header.toString("latin1", 257, 265) !== USTAR || octal(header, 148, 156) !== sum(header)) {
      throw new Error(`the archive holds an invalid header at byte ${at}`);
    }
    const prefix = text(header, 345, 500);
    const name = prefix === "" ? text(header, 0, 100) : `${prefix}/${text(header, 0, 100)}`;
    if (text(header, 156, 157) !== "0") {
      throw new Error(`the archive member ${JSON.stringify(name)} is not an ordinary file`);
    }
    const path = name.slice(PACKAGE.length);
    const parents = parentsOf(path);
    if (
      !name.startsWith(PACKAGE) ||
      !contained(path) ||
      taken.has(path) ||
      directories.has(path) ||
      parents.some((parent) => taken.has(parent))
    ) {
      throw new Error(`the archive names an unexpected file ${JSON.stringify(name)}`);
    }
    taken.add(path);
    for (const parent of parents) {
      directories.add(parent);
    }

    const start = at + BLOCK;
    const end = start + octal(header, 124, 136);
    if (end > tar.length) {
      throw new Error(`the archive ends inside ${JSON.stringify(name)}`);
    }
    files.push({ path, mode: octal(header, 100, 108) & 0o777, bytes: tar.subarray(start, end) });
    at = start + Math.ceil((end - start) / BLOCK) * BLOCK;
  }
  if (tar.length - at < 2 * BLOCK || !empty(tar.subarray(at))) {
    throw new Error("the archive does not end after its last file");
  }
  if (files.length === 0) {
    throw new Error("the archive holds no files");
  }
  return files;
}

function empty(blocks: Buffer): boolean {
  return blocks.every((byte) => byte === 0);
}

/** A header's checksum: its bytes added up, with the checksum itself read as spaces. */
function sum(header: Buffer): number {
  return header.reduce((total, byte, at) => total + (at >= 148 && at < 156 ? 0x20 : byte), 0);
}

/** Every directory a file needs, outermost first. */
function parentsOf(path: string): string[] {
  const segments = path.split("/");
  return segments.slice(1).map((_, depth) => segments.slice(0, depth + 1).join("/"));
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
