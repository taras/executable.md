/**
 * The Git-host provider that publishes one branch to one remote, exactly once.
 *
 * It observes the destination, then adopts, publishes or refuses. It receives
 * the frozen push request and nothing else: the locator and the object source
 * stay in its closure, so public Git-host middleware sees no path, locator or
 * credential.
 */

import { Err, Ok, type Operation, type Result } from "effection";
import { GitOperationInfrastructureError } from "../../composition/errors.ts";
import { PUSH } from "../../composition/components/GitPush.ts";
import {
  ANCESTOR,
  GIT_PUSH,
  gitPushObservationsJson,
  gitPushPreStateJson,
  gitPushResultJson,
  parseGitPushInputs,
  refspecFor,
  type GitPushInputs,
  type GitPushResult,
} from "../../composition/git-push-records.ts";
import type { GitHostProvider } from "../../git-host/api.ts";
import { GitHostUnavailableError } from "../../git-host/errors.ts";
import type {
  CompleteGitHostEffectRequest,
  GitHostCompletion,
  GitHostObservation,
} from "../../git-host/records.ts";
import { commitPresent, observeRemoteRef, pushRefspec } from "./git.ts";
import type { PushObjectSource } from "./object-source.ts";
import type { GitAuthenticationSession } from "./authentication.ts";

import { sameRepositoryIdentity } from "../../composition/selection.ts";
function unusable(reason: string): never {
  throw new GitOperationInfrastructureError(PUSH, reason);
}

/**
 * Whether the commit the destination holds is provably behind the one being
 * published, decided entirely inside the authenticated object source.
 *
 * This is the whole of what turns an ordinary fast-forward into something this
 * operation may perform, so it is proved rather than inferred, and proved from
 * objects this run already authenticated. The control repository and its
 * read-only alternate are the only place it reads: the selected checkout is
 * configuration a document can write, and the remote has already said all it is
 * going to say.
 *
 * A commit the source does not hold is not an answer, and it is not a question
 * either. Fetching it would manufacture the very compatibility being asked
 * about — the objects would then be here because this proof went and got them,
 * not because the run had already published them — so an object that is absent
 * is an ordinary conflict.
 *
 * Git answers ancestry with an exit status and nothing else: 0 is ancestry, 1 is
 * divergence. Any other status means the proof did not run or did not decide —
 * including the case where a source commit this run cannot read makes the
 * traversal itself impossible — and a decision that was not reached is not a
 * finding about the remote.
 */
function* provenAncestor(
  source: PushObjectSource,
  directory: string,
  observed: string,
  desired: string,
): Operation<boolean> {
  if (!(yield* commitPresent(source.git, directory, observed))) {
    return false;
  }
  const outcome = yield* source.git.run(
    ["merge-base", "--is-ancestor", observed, desired],
    directory,
  );
  if (outcome.code === 0) {
    return true;
  }
  if (outcome.code === 1) {
    return false;
  }
  unusable("native Git could not decide whether the branch already holds an earlier commit");
}

/**
 * The provider that answers this exact reconciliation, and no other.
 *
 * Installed around one reconciliation and reachable only from inside it, so a
 * retaining host and a REPL entry share one Push state machine. Its closure
 * holds the retained locator and the object source; what it receives from the engine is the frozen request, which it parses and holds
 * to the inputs this invocation admitted. A request naming another Repository,
 * branch or commit is not this invocation's, and answering one would publish a
 * completion for something this operation never admitted.
 */
export function pushProvider(
  source: PushObjectSource,
  locator: string,
  admitted: GitPushInputs,
  session: () => Operation<GitAuthenticationSession>,
): GitHostProvider {
  function admit(request: CompleteGitHostEffectRequest): GitPushInputs {
    const inputs = parseGitPushInputs(request.inputs);
    if (
      request.kind !== GIT_PUSH ||
      inputs === undefined ||
      !sameRepositoryIdentity(inputs.repository, admitted.repository) ||
      inputs.branch !== admitted.branch ||
      inputs.destinationRef !== admitted.destinationRef ||
      inputs.sourceCommit !== admitted.sourceCommit
    ) {
      unusable("the Git host asked this provider about a push this invocation did not describe");
    }
    return inputs;
  }

  function completion(observedRemoteCommit: string): GitHostCompletion {
    return {
      observations: gitPushObservationsJson({ remoteCommit: observedRemoteCommit }),
      result: gitPushResultJson(resultOf(admitted, observedRemoteCommit)),
    };
  }

  return {
    *observe(request): Operation<Result<GitHostObservation>> {
      const inputs = admit(request);
      // The source proves its own containment on this first call, before any
      // remote is contacted and before anything could have been published.
      const directory = yield* source.ready();
      const observed = yield* observeRemoteRef(
        source.git,
        directory,
        locator,
        inputs.destinationRef,
        inputs.repository.objectFormat,
        yield* session(),
      );

      if (observed.state === "unreachable") {
        // Not absence. A host that could not answer has proven nothing, and
        // offering silence as absence is what would admit a duplicate push.
        return Err(new GitHostUnavailableError());
      }
      if (observed.state === "ambiguous") {
        return Ok({ state: "ambiguous", preState: gitPushPreStateJson({ remoteCommit: null }) });
      }
      if (observed.state === "absent") {
        return Ok({ state: "absent", preState: gitPushPreStateJson({ remoteCommit: null }) });
      }
      if (observed.commit !== inputs.sourceCommit) {
        // The branch already exists somewhere behind this commit, which is what
        // a second iteration on the same branch leaves. The completion is
        // absent — the destination does not hold this commit — and the
        // predecessor travels with the proof that publishing over it advances
        // the branch rather than replacing it, so the shared state machine
        // performs the same exact non-force push it performs against absence.
        if (yield* provenAncestor(source, directory, observed.commit, inputs.sourceCommit)) {
          return Ok({
            state: "absent",
            preState: gitPushPreStateJson({
              remoteCommit: observed.commit,
              relation: ANCESTOR,
            }),
          });
        }
        return Ok({
          state: "conflict",
          preState: gitPushPreStateJson({ remoteCommit: observed.commit }),
        });
      }
      // The destination already names exactly this commit, which is what an
      // interrupted attempt that reached the remote leaves behind. Adopting it
      // is how a push happens once rather than twice.
      const adopted = completion(observed.commit);
      return Ok({
        state: "compatible",
        preState: gitPushPreStateJson({ remoteCommit: observed.commit }),
        observations: adopted.observations,
        result: adopted.result,
      });
    },

    *perform(request): Operation<Result<GitHostCompletion>> {
      const inputs = admit(request);
      const directory = yield* source.ready();
      const refspec = refspecFor(inputs.sourceCommit, inputs.destinationRef);

      const authenticated = yield* session();
      if (yield* pushRefspec(source.git, directory, locator, refspec, authenticated)) {
        return Ok(completion(inputs.sourceCommit));
      }

      // What Git printed is not evidence: a remote writes into that stream, and
      // reading a rejection out of a sentence would let it decide what this run
      // believes happened. One more exact observation is the whole of what a
      // refused push earns, and nothing here retries or forces.
      const observed = yield* observeRemoteRef(
        source.git,
        directory,
        locator,
        inputs.destinationRef,
        inputs.repository.objectFormat,
        authenticated,
      );
      if (observed.state === "present" && observed.commit === inputs.sourceCommit) {
        return Ok(completion(observed.commit));
      }
      // Anything else fails at this boundary rather than becoming an outcome.
      // A completion nobody proved would retire the effect as published, and a
      // temporary unavailability would say the host merely could not answer.
      unusable("native Git did not publish the branch, and the remote does not hold it");
    },
  };
}

function resultOf(inputs: GitPushInputs, observedRemoteCommit: string): GitPushResult {
  return {
    repository: inputs.repository,
    remote: inputs.remote,
    branch: inputs.branch,
    destinationRef: inputs.destinationRef,
    refspec: refspecFor(inputs.sourceCommit, inputs.destinationRef),
    sourceCommit: inputs.sourceCommit,
    observedRemoteCommit,
  };
}
