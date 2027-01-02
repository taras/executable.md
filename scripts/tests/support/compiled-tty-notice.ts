import { readTextFile } from "@effectionx/fs";
import { expect } from "@executablemd/test-support/expect";
import { until } from "effection";
import type { Operation } from "effection";
import { readFile } from "node:fs/promises";
import { PREPARED_NOTICES } from "../../lib/compile.ts";
import { PRODUCER_MARKERS } from "../../lib/terminal-sample.ts";

const REPO = new URL("../../../", import.meta.url);

/** The executable carries the prepared notices and none of the terminal producer's inputs. */
export function* compiledTtyNotice(binary: string): Operation<void> {
  expect(PREPARED_NOTICES).toEqual([
    "packages/cli/generated/tty/NOTICE.txt",
    "packages/core/markdown-boundary-NOTICE.txt",
    "packages/cli/ghostty-vt-NOTICE.txt",
  ]);
  const bytes = yield* until(readFile(binary));
  for (const path of PREPARED_NOTICES) {
    const notice = yield* readTextFile(new URL(path, REPO));
    expect([path, bytes.includes(notice)]).toEqual([path, true]);
  }
  for (const marker of PRODUCER_MARKERS) {
    expect([marker, bytes.includes(marker)]).toEqual([marker, false]);
  }
}
