/**
 * The program a source host's credential-helper launcher runs.
 *
 * Git starts it to answer one credential question for a run's own Git command.
 * It dispatches the internal helper mode and does nothing else.
 *
 * The host imports it for its own location. That import is also what puts this
 * file in the published package, because an npm build ships only the modules
 * something imports, and names them `.js`.
 */

import process from "node:process";
import { fileURLToPath } from "node:url";
import { main } from "effection";
import { isCredentialHelperMode, runCredentialHelper } from "@executablemd/git/credential-helper";

/** Where this program is, as the launcher names it to Deno. */
export const CREDENTIAL_HELPER_MODULE: string = fileURLToPath(import.meta.url);

const invocation = process.argv.slice(2);
if (isCredentialHelperMode(invocation)) {
  await main(() => runCredentialHelper(invocation));
}
