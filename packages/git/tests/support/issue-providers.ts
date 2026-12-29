/**
 * The issue-provider fixtures a scenario builds its own boundary from.
 *
 * Each of these is one dependency, named for what it provides, and each states
 * its own configuration where the scenario uses it. There is deliberately no
 * helper that installs "the usual setup": a ceiling, a credential and an
 * endpoint are the consequential facts of an issue scenario, and a reader who
 * cannot see them at the call site cannot check the scenario proves what it says.
 */

import type { Operation } from "effection";
import { denoGitHubAccess } from "../../src/deno/composition/github-host.ts";
import type { GitHubAccess, GitHubHttpResponse } from "../../src/deno/composition/github.ts";
import { credentialFor } from "./issue-tracker-server.ts";
import type { CredentialCondition } from "./issue-tracker-server.ts";
import { gitHubSource } from "../../src/deno/composition/github.ts";
import { issueIdempotencyKey } from "../../src/issue/records.ts";
import type { IssueEffectIdentity } from "../../src/issue/records.ts";
import type { IssueOperation } from "../../src/issue/api.ts";
import { issueOriginMarker } from "../../src/deno/issue/github.ts";

/**
 * The shipped GitHub transport, over the endpoint a scenario declared.
 *
 * The credential is the only thing substituted, because a test cannot own the
 * process environment the production reader looks at. The two faults are the
 * states a caller cannot arrange for itself: a transport that never connects,
 * and a create the tracker accepted and this end never learned of.
 */
function gitHubAccessFor(
  endpoint: string,
  conditions: {
    credential: CredentialCondition;
    failsTransport?: boolean;
    interruptsAfterCreate?: boolean;
  },
): GitHubAccess {
  const shipped = denoGitHubAccess(endpoint);
  const carried = credentialFor(conditions.credential);
  return {
    endpoint,
    // deno-lint-ignore require-yield
    *token(): Operation<string | undefined> {
      // The token the named condition stands for. The name travels through the
      // scenario; the value never does. A document holding one would be refused
      // by this repository's secret gate before it ran, and a rendered one does
      // not settle at all (taras/executable.md#524), so a scenario states the
      // condition and asserts the outcome.
      return carried;
    },
    *send(request): Operation<GitHubHttpResponse> {
      if (conditions.failsTransport === true) {
        throw new Error("the declared transport fault refused the connection");
      }
      const answer = yield* shipped.send(request);
      if (
        conditions.interruptsAfterCreate === true &&
        request.method === "POST" &&
        answer.status === 201
      ) {
        // The tracker filed it and this end never learns that it did.
        throw new Error("the declared interruption ended this attempt after the create");
      }
      return answer;
    },
  };
}

/**
 * One fixture transport, as a host supplies one to the issue installer.
 *
 * Here rather than at the caller: `gitHubSource` is this package's private
 * implementation, and a consumer that reached it to build a fixture would make
 * the package boundary untrue in a test. A caller states the endpoint and the
 * credential condition; what wraps them stays on this side.
 */
export function gitHubFixtureSource(
  endpoint: string,
  conditions: {
    credential: CredentialCondition;
    failsTransport?: boolean;
    interruptsAfterCreate?: boolean;
  },
): ReturnType<typeof gitHubSource> {
  return gitHubSource(gitHubAccessFor(endpoint, conditions));
}

/**
 * The mark one request's own identity and target produce.
 *
 * A caller asserting that the provider carried *its* mark rather than one the
 * middleware supplied needs the value, not the two private functions that
 * compute it.
 */
export function expectedOriginMarker(
  identity: IssueEffectIdentity,
  operation: IssueOperation,
  target: string,
): string {
  return issueOriginMarker(issueIdempotencyKey(identity, operation, target));
}
