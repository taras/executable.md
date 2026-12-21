/**
 * Finish its body, then fail while releasing what it acquired.
 *
 * The body's own return is ordinary; the failure belongs to cleanup, which is
 * still part of this element's expansion and so part of its outcome.
 */

import { ensure } from "effection";
import type { Operation } from "effection";

export default function* CleanupFails(): Operation<string> {
  yield* ensure(() => {
    throw new Error("the cleanup failed");
  });
  return "Body finished.";
}
