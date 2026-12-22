/**
 * The program a source host's credential-helper launcher runs.
 *
 * Git starts it to answer one credential question for a run's own Git command.
 * It dispatches the internal helper mode and does nothing else.
 */

import process from "node:process";
import { main } from "effection";
import { isCredentialHelperMode, runCredentialHelper } from "@executablemd/git/credential-helper";

const invocation = process.argv.slice(2);
if (isCredentialHelperMode(invocation)) {
  await main(() => runCredentialHelper(invocation));
}
