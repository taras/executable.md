import { exists, writeTextFile } from "@effectionx/fs";
import { cwd } from "@executablemd/runtime";
import { sleep } from "effection";
import { join } from "node:path";

export const props = { type: "object", properties: {}, additionalProperties: false };

export default function* B() {
  const release = join(yield* cwd(), "release-b");
  yield* writeTextFile(join(yield* cwd(), "at-b"), "ready");
  while (!(yield* exists(release))) {
    yield* sleep(25);
  }
  return "Parcel counted.";
}
