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

const CARRIED_AGENT_LAUNCH = Symbol.for("executablemd.acp.carried-agent-launch/v1");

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

/**
 * Return a fresh two-member argv array carrying its package-private legacy
 * coordinate pairing as a non-enumerable symbol, so delegating registry
 * decorators preserve the pairing while replaced registries receive none.
 */
export function tagCarriedAgentArgv(launch: CarriedAgentLaunch): string[] {
  const argv = [launch.argv[0], launch.argv[1]];
  return Object.defineProperty(argv, CARRIED_AGENT_LAUNCH, {
    value: launch,
    enumerable: false,
    configurable: false,
    writable: false,
  });
}

function carriedLaunchOf(
  resolved: string | readonly string[],
): CarriedAgentLaunch | undefined {
  if (!Array.isArray(resolved)) {
    return undefined;
  }
  const value: unknown = Reflect.get(resolved, CARRIED_AGENT_LAUNCH);
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  const legacyCommand: unknown = Reflect.get(value, "legacyCommand");
  const renderedCommand: unknown = Reflect.get(value, "renderedCommand");
  const argv: unknown = Reflect.get(value, "argv");
  if (
    typeof legacyCommand !== "string" ||
    typeof renderedCommand !== "string" ||
    !Array.isArray(argv) ||
    argv.length !== 2 ||
    typeof argv[0] !== "string" ||
    typeof argv[1] !== "string"
  ) {
    return undefined;
  }
  const expected: readonly [string, string] = [argv[0], argv[1]];
  if (!matchesCarriedArgv(resolved, expected)) {
    return undefined;
  }
  return { legacyCommand, renderedCommand, argv: expected };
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
