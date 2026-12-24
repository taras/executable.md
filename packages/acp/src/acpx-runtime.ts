/**
 * The ACP runtime this package executes.
 *
 * XMD patches the ACPX 0.27.0 source closure with the backend-acceptance barrier
 * used by strong-declared session creation. See `../vendor/acpx/PROVENANCE.md`.
 */
// @ts-types="../vendor/acpx/generated/runtime.d.ts"
export * from "../vendor/acpx/generated/runtime.js";

import type { AcpAgentRegistry } from "../vendor/acpx/generated/runtime.d.ts";

export function resolveAgentCommand(registry: AcpAgentRegistry, agent: string): string {
  return agentCommandIdentity(registry.resolve(agent));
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
