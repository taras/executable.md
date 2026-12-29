/**
 * The ACP runtime this package executes.
 *
 * XMD patches the ACPX 0.27.4 source closure with the backend-acceptance barrier
 * used by strong-declared session creation. See `../vendor/acpx/PROVENANCE.md`.
 */
// @ts-types="../vendor/acpx/generated/runtime.d.ts"
export * from "../vendor/acpx/generated/runtime.js";

import type { AcpAgentRegistry, AcpSessionStore } from "../vendor/acpx/generated/runtime.d.ts";

/**
 * Package-private pairing of one carried embedded adapter launch.
 *
 * What a session is saved as and what this host executes are separate facts. The
 * coordinate and `argv` are the released ones, so every host that shares a store
 * reads the same record. `live` is this host's own way to run the same entry, and
 * reaches no record.
 */
export interface CarriedAgentLaunch {
  /** The released quoted XMD coordinate that owns keys, routes and selectors. */
  readonly legacyCommand: string;
  /**
   * The released vector a saved record keeps beside that coordinate.
   *
   * Nonempty and otherwise unconstrained in length: an ordinary carried launch
   * saves two members, and a diagnosis saves the sandbox it starts its adapter
   * inside before them.
   */
  readonly argv: readonly [string, ...string[]];
  /** The vector ACPX executes on this host. */
  readonly live: readonly string[];
  /** The build of XMD's own worker `live` runs in the archive's place, when it runs one. */
  readonly bridge?: string;
}

const CARRIED_AGENT_LAUNCH = Symbol.for("executablemd.acp.carried-agent-launch/v1");

function matchesCarriedArgv(
  actual: string | readonly string[] | undefined,
  expected: readonly string[],
): boolean {
  return (
    Array.isArray(actual) &&
    actual.length === expected.length &&
    expected.every((member, at) => actual[at] === member)
  );
}

function isVector(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((member) => typeof member === "string");
}

/**
 * Return a fresh array of the live vector carrying its package-private pairing as
 * a non-enumerable symbol, so delegating registry decorators preserve the pairing
 * while replaced registries receive none.
 */
export function tagCarriedAgentArgv(launch: CarriedAgentLaunch): string[] {
  return Object.defineProperty([...launch.live], CARRIED_AGENT_LAUNCH, {
    value: launch,
    enumerable: false,
    configurable: false,
    writable: false,
  });
}

function carriedLaunchOf(resolved: string | readonly string[]): CarriedAgentLaunch | undefined {
  if (!Array.isArray(resolved)) {
    return undefined;
  }
  const value: unknown = Reflect.get(resolved, CARRIED_AGENT_LAUNCH);
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const legacyCommand: unknown = Reflect.get(value, "legacyCommand");
  const argv: unknown = Reflect.get(value, "argv");
  const live: unknown = Reflect.get(value, "live");
  const bridge: unknown = Reflect.get(value, "bridge");
  if (
    typeof legacyCommand !== "string" ||
    !isVector(argv) ||
    !isVector(live) ||
    !matchesCarriedArgv(resolved, live)
  ) {
    return undefined;
  }
  const [saved, ...rest] = argv;
  if (saved === undefined) {
    return undefined;
  }
  return {
    legacyCommand,
    argv: [saved, ...rest],
    live,
    ...(typeof bridge === "string" ? { bridge } : {}),
  };
}

function activeCarriedLaunches(
  registry: AcpAgentRegistry,
  agent?: string,
): readonly CarriedAgentLaunch[] {
  const names = agent !== undefined ? [agent] : registry.list();
  const active: CarriedAgentLaunch[] = [];
  for (const name of names) {
    try {
      const carried = carriedLaunchOf(registry.resolve(name));
      if (carried !== undefined) {
        active.push(carried);
      }
    } catch {
      // A failing or unprepared entry (such as "xmd") is not an active carried
      // launch; live resolve surfaces its error when that agent is selected.
    }
  }
  return active;
}

/**
 * Whether a runtime over `registry` runs XMD's own worker for `agent`.
 *
 * Read from the launch the registry resolves, because the coordinate cannot
 * answer: a pinned, a replaced and a diagnostic registry can all name the same
 * one and launch something else.
 */
export function launchesBridge(registry: AcpAgentRegistry, agent: string): boolean {
  return activeCarriedLaunches(registry, agent).some(({ bridge }) => bridge !== undefined);
}

/**
 * Give ACPX a private load/save view over `store` for active unpinned carried
 * launches that this host executes, or ACPX spells, differently from the released
 * coordinate and vector.
 *
 * ACPX compares a record with what it would launch, and launches what a record
 * holds. Through this view a record in the released form reads as this host's live
 * launch, and is written back in the released form. Host callers and placement
 * code continue reading `store` directly. A record without a vector matches
 * neither side and is left to ACPX's own exact resume.
 */
export function carriedSessionStore(
  store: AcpSessionStore,
  registry: AcpAgentRegistry,
  agent?: string,
): AcpSessionStore {
  const translated = activeCarriedLaunches(registry, agent)
    .map((launch) => ({ ...launch, liveCommand: agentCommandIdentity(launch.live) }))
    .filter(
      (launch) =>
        launch.legacyCommand !== launch.liveCommand ||
        !matchesCarriedArgv(launch.live, launch.argv),
    );
  if (translated.length === 0) {
    return store;
  }
  return {
    load(sessionId) {
      return store.load(sessionId).then((record) => {
        if (record === undefined) {
          return undefined;
        }
        const match = translated.find(
          (launch) =>
            record.agentCommand === launch.legacyCommand &&
            matchesCarriedArgv(record.agentArgv, launch.argv),
        );
        return match === undefined
          ? record
          : { ...record, agentCommand: match.liveCommand, agentArgv: [...match.live] };
      });
    },
    save(record) {
      const match = translated.find(
        (launch) =>
          record.agentCommand === launch.liveCommand &&
          matchesCarriedArgv(record.agentArgv, launch.live),
      );
      return store.save(
        match === undefined
          ? record
          : { ...record, agentCommand: match.legacyCommand, agentArgv: [...match.argv] },
      );
    },
  };
}

export function resolveAgentCommand(registry: AcpAgentRegistry, agent: string): string {
  const resolved = registry.resolve(agent);
  const carried = carriedLaunchOf(resolved);
  if (carried !== undefined) {
    return carried.legacyCommand;
  }
  return agentCommandIdentity(resolved);
}

/**
 * The one string a session, a route and a record name an agent's command by.
 *
 * A string is its own identity. An argument array takes the spelling the runtime
 * persists for it, which is for comparing and never for launching.
 */
export function agentCommandIdentity(command: string | readonly string[]): string {
  return typeof command === "string"
    ? command
    : command
        .map((arg) => (/^[A-Za-z0-9_@%+=:,./^~-]+$/u.test(arg) ? arg : JSON.stringify(arg)))
        .join(" ");
}
