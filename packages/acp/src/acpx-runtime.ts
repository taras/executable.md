/**
 * The ACP runtime this package executes.
 *
 * XMD patches the ACPX 0.27.0 source closure with the backend-acceptance barrier
 * used by strong-declared session creation. See `../vendor/acpx/PROVENANCE.md`.
 */
// @ts-types="../vendor/acpx/generated/runtime.d.ts"
export * from "../vendor/acpx/generated/runtime.js";

import type { AcpAgentRegistry, AcpSessionStore } from "../vendor/acpx/generated/runtime.d.ts";

/**
 * Package-private pairing of one carried embedded adapter launch: the exact
 * two-member argv ACPX executes, ACPX's rendered identity text for that vector,
 * and the released quoted XMD coordinate that owns keys, routes and selectors.
 */
export interface CarriedAgentLaunch {
  readonly legacyCommand: string;
  readonly renderedCommand: string;
  readonly argv: readonly [string, string];
}

const CARRIED_AGENT_LAUNCHES = Symbol.for("executablemd.acp.carried-agent-launches/v1");

function matchesCarriedArgv(
  actual: string | readonly string[] | undefined,
  expected: readonly [string, string],
): boolean {
  return (
    Array.isArray(actual) &&
    actual.length === 2 &&
    actual[0] === expected[0] &&
    actual[1] === expected[1]
  );
}

function isCarriedAgentLaunch(value: unknown): value is CarriedAgentLaunch {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const legacyCommand: unknown = Reflect.get(value, "legacyCommand");
  const renderedCommand: unknown = Reflect.get(value, "renderedCommand");
  const argv: unknown = Reflect.get(value, "argv");
  return (
    typeof legacyCommand === "string" &&
    typeof renderedCommand === "string" &&
    Array.isArray(argv) &&
    argv.length === 2 &&
    typeof argv[0] === "string" &&
    typeof argv[1] === "string"
  );
}

function readCarriedLaunches(
  registry: AcpAgentRegistry,
): readonly (readonly [string, CarriedAgentLaunch])[] {
  const raw: unknown = Reflect.get(registry, CARRIED_AGENT_LAUNCHES);
  if (!Array.isArray(raw)) {
    return [];
  }
  const entries: (readonly [string, CarriedAgentLaunch])[] = [];
  for (const item of raw) {
    if (
      Array.isArray(item) &&
      item.length === 2 &&
      typeof item[0] === "string" &&
      isCarriedAgentLaunch(item[1])
    ) {
      entries.push([item[0], item[1]]);
    }
  }
  return entries;
}

/**
 * Attach carried-launch pairings to an overlaid registry without exposing them
 * on the public package surface.
 */
export function withCarriedAgentLaunches(
  registry: AcpAgentRegistry,
  launches: readonly (readonly [string, CarriedAgentLaunch])[],
): AcpAgentRegistry {
  if (launches.length === 0) {
    return registry;
  }
  const frozen = Object.freeze(
    launches.map(([agent, launch]) =>
      Object.freeze([
        agent,
        Object.freeze({
          legacyCommand: launch.legacyCommand,
          renderedCommand: launch.renderedCommand,
          argv: Object.freeze([launch.argv[0], launch.argv[1]] as const),
        }),
      ] as const),
    ),
  );
  return Object.defineProperty(registry, CARRIED_AGENT_LAUNCHES, {
    value: frozen,
    enumerable: false,
    configurable: false,
    writable: false,
  });
}

function carriedLaunchFor(
  registry: AcpAgentRegistry,
  agent: string,
  resolved: string | readonly string[],
): CarriedAgentLaunch | undefined {
  for (const [name, launch] of readCarriedLaunches(registry)) {
    if (name === agent && matchesCarriedArgv(resolved, launch.argv)) {
      return launch;
    }
  }
  return undefined;
}

function activeCarriedLaunches(
  registry: AcpAgentRegistry,
  agent?: string,
): readonly CarriedAgentLaunch[] {
  const entries = readCarriedLaunches(registry);
  if (entries.length === 0) {
    return [];
  }
  const active: CarriedAgentLaunch[] = [];
  for (const [name, launch] of entries) {
    if (agent !== undefined && name !== agent) {
      continue;
    }
    try {
      const resolved = registry.resolve(name);
      if (matchesCarriedArgv(resolved, launch.argv)) {
        active.push(launch);
      }
    } catch {
      // A failing resolution is not an active carried launch; live resolve surfaces it.
    }
  }
  return active;
}

/**
 * Give ACPX a private load/save view over `store` for active unpinned carried
 * launches whose ACPX vector text differs from the released XMD coordinate.
 *
 * Host callers and placement code continue reading `store` directly, keeping
 * the released XMD coordinate on disk while preserving persisted `agentArgv`
 * and ACPX's exact equality checks.
 */
export function carriedSessionStore(
  store: AcpSessionStore,
  registry: AcpAgentRegistry,
  agent?: string,
): AcpSessionStore {
  const translated = activeCarriedLaunches(registry, agent).filter(
    (entry) => entry.legacyCommand !== entry.renderedCommand,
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
          (entry) =>
            record.agentCommand === entry.legacyCommand &&
            matchesCarriedArgv(record.agentArgv, entry.argv),
        );
        return match === undefined ? record : { ...record, agentCommand: match.renderedCommand };
      });
    },
    save(record) {
      const match = translated.find(
        (entry) =>
          record.agentCommand === entry.renderedCommand &&
          matchesCarriedArgv(record.agentArgv, entry.argv),
      );
      return store.save(
        match === undefined ? record : { ...record, agentCommand: match.legacyCommand },
      );
    },
  };
}

export function resolveAgentCommand(registry: AcpAgentRegistry, agent: string): string {
  const resolved = registry.resolve(agent);
  const carried = carriedLaunchFor(registry, agent, resolved);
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
