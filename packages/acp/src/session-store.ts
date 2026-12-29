/**
 * ACPX's persistent session store, and the one question a host asks it.
 *
 * A host arranging its own session retention needs two things from ACPX that
 * are not the provider: a store rooted where that host keeps state, and a way to
 * ask what the store already holds for a key. `ensureSession()` answers neither
 * — it creates the session it is asked about — so this is where the read lives.
 *
 * Published from this package because this package is the one that names ACPX. A
 * host reaching `acpx/runtime` itself would be a second place the runtime
 * version is pinned.
 */

import { until } from "effection";
import type { Operation } from "effection";
import { createRuntimeStore } from "./acpx-runtime.ts";
import type { AcpSessionStore } from "./acpx-runtime.ts";
import { AdapterSnapshotError, namesAdapterBridgeMode } from "./adapter-snapshots.ts";

/** Where ACPX keeps the sessions one host owns. */
export type AcpxSessionStore = AcpSessionStore;

/**
 * The store a host owns, refusing one launch a record may not carry.
 *
 * ACPX launches what a record holds, so a record is the second way a launch
 * reaches this host without being resolved from an agent — and a record is a
 * file, which anything with the state directory can write. A retained launch
 * that names this program's own worker is refused here, before the runtime can
 * start one: nothing this host saves names it, because what a diagnosis saves is
 * the sandboxed archive coordinate its worker stands in for, and that names an
 * archive and a sandbox rather than a worker. Reading is where the refusal
 * belongs; a record nothing will act on is left as the evidence it is.
 */
function ownedStore(store: AcpxSessionStore): AcpxSessionStore {
  return {
    save: (record) => store.save(record),
    load: (sessionId: string) =>
      store.load(sessionId).then((record) => {
        if (
          record !== undefined &&
          namesAdapterBridgeMode(record.agentArgv ?? record.agentCommand)
        ) {
          throw new AdapterSnapshotError(
            "a retained session names this program's own worker launch, which only a diagnosis " +
              "this host starts may run",
          );
        }
        return record;
      }),
  };
}

export function createAcpxSessionStore(stateDir: string): AcpxSessionStore {
  return ownedStore(createRuntimeStore({ stateDir }));
}

/** What a store still holds for one session key. */
export interface AcpxRetainedSession {
  readonly agentCommand: string;
  /** The retained ACP loading target, never a native handoff identity. */
  readonly acpSessionId?: string;
  /** The provider-native session identity, when the adapter asserted one. */
  readonly agentSessionId?: string;
}

/** The session this store retains under `sessionKey`, creating nothing. */
export function* retainedSession(
  store: AcpxSessionStore,
  sessionKey: string,
): Operation<AcpxRetainedSession | undefined> {
  const record = yield* until(store.load(sessionKey));
  if (!record) {
    return undefined;
  }
  if (record.sessionMaterialization?.state === "pending") {
    return { agentCommand: record.agentCommand };
  }
  const retained: AcpxRetainedSession = {
    agentCommand: record.agentCommand,
    acpSessionId: record.acpSessionId,
  };
  return record.agentSessionId === undefined
    ? retained
    : { ...retained, agentSessionId: record.agentSessionId };
}
