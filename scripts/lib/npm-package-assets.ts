import { exists, fromFileUrl, stat } from "@effectionx/fs";
import { until } from "effection";
import type { Operation } from "effection";
import { readdir } from "node:fs/promises";
import { join, sep } from "node:path";

/**
 * The documents a package ships, as package-relative paths.
 *
 * `src/documents/` and nothing else. Packages keep test documents and scenario
 * fixtures under `src/` as well, so publishing every Markdown found there would
 * ship a package full of fixtures; being in this one directory is what declares
 * a document part of the product.
 */
export function* packagedDocuments(pkgDir: URL): Operation<string[]> {
  const shipped: string[] = [];
  // Component documentation lives beside the registration boundary it
  // documents rather than in `src/documents/`, because that is where the
  // components are and moving it would separate the two things that have to
  // stay in step. One entry per boundary, named rather than swept for: `src/`
  // also holds test documents and scenario fixtures, so being listed here is
  // what declares an asset shipped.
  for (const relative of [
    "src/components/components.md",
    "src/components.md",
    "src/composition/components.md",
    // Not a document: the configuration a Bun host launches an adapter with,
    // which ships the same way because no module imports it.
    "src/adapter.bunfig.toml",
  ]) {
    if (yield* exists(new URL(relative, pkgDir))) {
      shipped.push(relative);
    }
  }
  const documents = new URL("src/documents/", pkgDir);
  if (!(yield* exists(documents))) {
    return shipped;
  }
  const root = fromFileUrl(documents);
  const names = yield* until(readdir(root, { recursive: true }));
  const found: string[] = [];
  for (const name of names) {
    // A recursive listing names the directories as well as what is in them, and
    // each entry here becomes a `copyFile`. Copying a nested directory as a file
    // fails the whole npm build with `EINVAL`.
    const info = yield* stat(join(root, name));
    if (info.isFile()) {
      found.push(`src/documents/${name.split(sep).join("/")}`);
    }
  }
  return [...shipped, ...found];
}

/** Package-relative notices of third-party code a package's module graph imports. */
export const NOTICES = [
  "generated/tty/NOTICE.txt",
  "markdown-boundary-NOTICE.txt",
  "ghostty-vt-NOTICE.txt",
];
