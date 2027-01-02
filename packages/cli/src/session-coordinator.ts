/**
 * Where one machine's agent-session ownership lives, and which hosts can own.
 *
 * Ownership records and lease sidecars have to be found by every XMD process on
 * the host, or they coordinate nothing: two processes resolving different roots
 * would each hold "the" session. So the location comes from the user's home
 * directory rather than from a working directory, a document, or anything a run
 * can vary.
 *
 * A host that cannot take a kernel-released advisory lock and durably replace a
 * record builds nothing here. That is deliberate: an advertised
 * session may be open in a native UI, and a host that cannot
 * answer who owns it refuses rather than guessing.
 */
import { homedir } from "node:os";
import { join } from "node:path";
import { createBunAgentSessionHost, createDenoAgentSessionHost } from "@executablemd/runtime";
import type {
  AgentSessionCoordinator,
  AgentSessionHost,
  AgentSessionOwnershipAdministration,
} from "@executablemd/runtime";
import {
  ADVERTISED_CLIENT_NATIVE_ATTACHMENT,
  ADVERTISED_NATIVE_LAUNCH,
  createBunSessionRouteStore,
  createDenoSessionRouteStore,
} from "@executablemd/acp";
import type { AgentSessionRouteStore, PromptUsageHost } from "@executablemd/acp";
import type { AdapterArchives, AdapterBridges } from "@executablemd/acp/embedded-adapters";

export function sessionCoordinatorRoot(): string {
  return join(homedir(), ".acpx", "xmd-native-sessions", "v1");
}

/**
 * Everything a trusted host states about machine-wide agent sessions.
 *
 * The two capability sets are stated rather than inherited. They are separate
 * choices — handing a session to a native UI and later joining that same
 * conversation through ACP prove different things — and a profile whose session
 * capabilities differ from ordinary `xmd run` must not acquire either by
 * omission.
 */
export interface MachineSessionAssembly {
  coordinator?: AgentSessionCoordinator;
  ownershipAdministration?: AgentSessionOwnershipAdministration;
  routeStore?: AgentSessionRouteStore;
  advertiseNativeLaunch: readonly string[];
  advertiseClientNativeAttachment: readonly string[];
  /** What this host states about its own build, for the Prompt usage its turns retain. */
  usage?: PromptUsageHost;
  /**
   * The providers this copy answers for itself, in place of running their
   * carried archive, and the invocation that starts it again as one.
   */
  adapterBridges?: AdapterBridges;
  /** What this host installs and runs a carried archive with, when not npm and `node`. */
  adapterArchives?: AdapterArchives;
}

/** This host's session coordinator, or nothing when it cannot provide one. */
export function useSessionCoordinator(): AgentSessionCoordinator | undefined {
  return createDenoAgentSessionHost(sessionCoordinatorRoot())?.coordinator;
}

/**
 * Where this host keeps construction routes, beside its leases and ownership
 * records. One session names one lease, one ownership record and one route.
 */
export function useSessionRouteStore(): AgentSessionRouteStore | undefined {
  return createDenoSessionRouteStore(sessionCoordinatorRoot());
}

/**
 * The ordinary `xmd run` profile: this machine's sessions, and the adapters
 * proven against the installed CLI.
 */
export function useMachineSessions(): MachineSessionAssembly {
  return assembled(createDenoAgentSessionHost(sessionCoordinatorRoot()), useSessionRouteStore());
}

/**
 * The same profile on Bun, over the same namespace, so a session one runtime
 * owns is busy to the other and one it created is continued by the other.
 *
 * Bun before 1.5, Windows on another processor than x64, and a Linux whose C
 * library is not glibc have no lock to own one with, and refuse as
 * {@link unassembledMachineSessions} does.
 */
export function useBunMachineSessions(): MachineSessionAssembly {
  const root = sessionCoordinatorRoot();
  const host = createBunAgentSessionHost(root);
  return host === undefined
    ? unassembledMachineSessions()
    : assembled(host, createBunSessionRouteStore(root, host));
}

function assembled(
  host: AgentSessionHost | undefined,
  routeStore: AgentSessionRouteStore | undefined,
): MachineSessionAssembly {
  return {
    ...(host
      ? { coordinator: host.coordinator, ownershipAdministration: host.ownershipAdministration }
      : {}),
    ...(routeStore ? { routeStore } : {}),
    advertiseNativeLaunch: ADVERTISED_NATIVE_LAUNCH,
    advertiseClientNativeAttachment: ADVERTISED_CLIENT_NATIVE_ATTACHMENT,
  };
}

/**
 * The same advertised names on a host that assembles none of the answers.
 *
 * Node runs the same commands and offers the same agents, and cannot take a
 * kernel-released advisory lock; neither can Bun where it has none. Keeping the
 * names is what makes the refusal say so: every advertised operation stops
 * before provider work rather than acting while a native UI may be in the
 * conversation.
 */
export function unassembledMachineSessions(): MachineSessionAssembly {
  return {
    advertiseNativeLaunch: ADVERTISED_NATIVE_LAUNCH,
    advertiseClientNativeAttachment: ADVERTISED_CLIENT_NATIVE_ATTACHMENT,
  };
}
