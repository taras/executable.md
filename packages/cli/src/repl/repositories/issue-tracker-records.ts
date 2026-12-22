/**
 * Where one REPL entry's `<Issue>` outside any `<IssueTracker>` is filed, on the
 * wire.
 *
 * The entry finds the tracker of the repository the element's place in the
 * document selects, and writes the answer here before the tracker is asked for
 * anything. An entry interrupted during the filing reads it back: the same
 * destination, and so the same idempotency key, whatever the checkout's origin
 * has become since.
 *
 * The answer may be that there is none. That is recorded as well, so a filing
 * the entry was refused stays refused when it is continued.
 *
 * What names the record is the entry and the invocation, both of which survive
 * leaving. The directory and the checkout take no part in it, because a
 * continuation that no longer has either still has to find it. The tracker's URL
 * is retained and the origin it came from is not: an origin can carry a
 * credential, and nothing reads it back.
 */

import type { Operation } from "effection";
import type { Json } from "@executablemd/durable-streams";
import { canonicalIssueTarget, members, text } from "@executablemd/git";
import { digest, REPL_REPOSITORY_VERSION } from "./records.ts";

/** The durable type one filing's destination is written down under. */
export const REPL_REPOSITORY_ISSUE_TRACKER = "repl_repository_issue_tracker";

const NAME_PREFIX = "executablemd.repl.issue-tracker";

/** One filing's destination, as a continuation reads it back. */
export interface ReplIssueTrackerRecord {
  /** The entry whose retained work this is. */
  readonly owner: string;
  /** The invocation inside that entry, as canonical core minted it. */
  readonly site: string;
  /** The canonical tracker URL, or `null` when the selected repository has none. */
  readonly tracker: string | null;
}

/** The stable name one filing's destination is written down under. */
export function replIssueTrackerName(
  filing: Pick<ReplIssueTrackerRecord, "owner" | "site">,
): Operation<string> {
  return digest([NAME_PREFIX, REPL_REPOSITORY_VERSION, filing.owner, filing.site]);
}

export function replIssueTrackerJson(record: ReplIssueTrackerRecord): Json {
  return {
    version: REPL_REPOSITORY_VERSION,
    owner: record.owner,
    site: record.site,
    tracker: record.tracker,
  };
}

/** The destination this saved value describes, or `undefined`. */
export function parseReplIssueTrackerRecord(value: unknown): ReplIssueTrackerRecord | undefined {
  const read = members(value, ["version", "owner", "site", "tracker"]);
  if (read === undefined || read["version"] !== REPL_REPOSITORY_VERSION) {
    return undefined;
  }
  const owner = text(read["owner"]);
  const site = text(read["site"]);
  const tracker = read["tracker"] === null ? null : text(read["tracker"]);
  if (owner === undefined || site === undefined || tracker === undefined) {
    return undefined;
  }
  if (tracker !== null && canonicalIssueTarget(tracker) !== tracker) {
    return undefined;
  }
  return Object.freeze({ owner, site, tracker });
}
