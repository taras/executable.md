/**
 * Cross-platform OS-level outbound network denial orchestration for F6 offline
 * Bun verification (`scripts/test-bun-setup.ts`).
 *
 * Uses only Node built-ins so `scripts/test-bun-setup.ts` remains built-in-only
 * at bootstrap and unit tests can drive every platform branch with controlled
 * command doubles.
 *
 * Mechanisms by platform:
 * - macOS (`darwin`): `/usr/bin/sandbox-exec` with `(deny network-outbound)`
 * - Linux (`linux`): `unshare --net` (as root), `unshare --user --map-root-user
 *   --net` (unprivileged userns), or `sudo -n -- unshare --net -- setpriv`
 *   restoring the exact original host uid/gid/groups when AppArmor restricts
 *   unprivileged user namespaces
 * - Windows (`win32`): runner-local Windows Defender Firewall outbound block
 *   rule (`netsh.exe advfirewall firewall add rule` / `delete rule` in
 *   `finally`) scoped exclusively to a canonical private copy of `bun.exe`,
 *   allowed only in disposable Windows runners (`GITHUB_ACTIONS=true` or
 *   `XMD_BUN_DISPOSABLE_WINDOWS_FIREWALL=1`), retaining loopback for
 *   application tests
 */

import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { realpath as realpathCallback, rmSync } from "node:fs";
import { chmod, copyFile, mkdir, realpath, rm } from "node:fs/promises";
import { dirname, posix, win32 } from "node:path";
import process from "node:process";
import { promisify } from "node:util";

export const DEFAULT_WINDOWS_OUTBOUND_PROBE_URL = "https://registry.npmjs.org/-/ping";
export const OUTBOUND_PROBE_MARKER = "XMD_OUTBOUND_PROBE_OK";
export const OUTBOUND_PROBE_NETWORK_ERROR_MARKER = "XMD_OUTBOUND_PROBE_FETCH_ERROR";
export const OUTBOUND_PROBE_NETWORK_ERROR_EXIT_CODE = 43;
export const MACOS_SANDBOX_PROFILE = "(version 1)(allow default)(deny network-outbound)";

const WINDOWS_FIREWALL_ENV_KEYS_LOWER = new Set([
  "path",
  "systemroot",
  "systemdrive",
  "windir",
  "comspec",
  "pathext",
  "temp",
  "tmp",
  "userprofile",
]);

const WINDOWS_RULE_CREATE_TIMEOUT_MS = 30_000;
const WINDOWS_RULE_CLEANUP_TIMEOUT_MS = 15_000;
const WINDOWS_EXIT_HOOK_TIMEOUT_MS = 10_000;

export interface CommandExecOptions {
  readonly command: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly env: Record<string, string>;
  readonly timeoutMs: number;
  readonly streamOutput?: boolean;
}

export interface CommandExecOutcome {
  readonly command: string;
  readonly argv: readonly string[];
  readonly cwd: string;
  readonly status: number | null;
  readonly signal: NodeJS.Signals | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly timedOut: boolean;
  readonly durationMs: number;
}

export type RunCommandFn = (options: CommandExecOptions) => Promise<CommandExecOutcome>;

export interface WrappedBunCommand {
  readonly command: string;
  readonly argv: readonly string[];
  readonly env: Record<string, string>;
}

export interface OutboundDenySession {
  readonly platform: string;
  readonly mechanism: string;
  readonly controlTarget: string;
  readonly loopbackVerified: boolean;
  readonly effectiveBunExecutable: string;
  wrapBunCommand(bunArgv: readonly string[], env: Record<string, string>): WrappedBunCommand;
  dispose(): Promise<void>;
}

export interface OutboundDenyOptions {
  readonly platform?: string;
  readonly hostTarget: string;
  readonly bunExecutable: string;
  readonly expectedBunVersion: string;
  readonly workRoot: string;
  readonly cwd: string;
  readonly probeEnv: Record<string, string>;
  readonly localLoopbackProbeUrl: string;
  readonly hostEnv?: Readonly<Record<string, string | undefined>>;
  readonly runCommand: RunCommandFn;
  readonly uid?: number;
  readonly gid?: number;
  readonly groups?: readonly number[];
  readonly ruleName?: string;
  readonly copyPrivateBun?: (source: string, destination: string) => Promise<string | void>;
  readonly removePrivateBunDir?: (dir: string) => Promise<void>;
  readonly registerProcessCleanup?: (cleanup: () => void) => () => void;
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Whether the current Windows environment explicitly identifies a disposable runner. */
export function isDisposableWindowsRunner(
  env: Readonly<Record<string, string | undefined>>,
): boolean {
  return env.GITHUB_ACTIONS === "true" || env.XMD_BUN_DISPOSABLE_WINDOWS_FIREWALL === "1";
}

function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  return (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "::1" ||
    normalized === "::" ||
    normalized === "0.0.0.0" ||
    normalized === "127.0.0.1" ||
    normalized.startsWith("127.")
  );
}

/** Resolve and validate the non-loopback probe URL used to prove Windows egress blocking. */
export function resolveWindowsProbeUrl(env: Readonly<Record<string, string | undefined>>): string {
  const raw = env.XMD_BUN_OUTBOUND_PROBE_URL?.trim();
  const candidate = raw && raw.length > 0 ? raw : DEFAULT_WINDOWS_OUTBOUND_PROBE_URL;
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch (error) {
    throw new Error(`Windows outbound probe URL is invalid (${candidate}): ${why(error)}`, {
      cause: error,
    });
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(
      `Windows outbound probe URL must use http or https (got ${parsed.protocol} in ${candidate})`,
    );
  }
  if (isLoopbackHostname(parsed.hostname)) {
    throw new Error(
      `Windows outbound probe URL cannot target loopback (${candidate}): Windows Defender Firewall does not filter loopback traffic`,
    );
  }
  return parsed.href;
}

function buildFetchProbeScript(url: string, timeoutMs: number): string {
  return [
    "let response;",
    "try {",
    `  response = await fetch(${JSON.stringify(url)}, { signal: AbortSignal.timeout(${timeoutMs}) });`,
    "} catch (error) {",
    `  console.error(${JSON.stringify(OUTBOUND_PROBE_NETWORK_ERROR_MARKER)} + " " + String(error));`,
    `  process.exit(${OUTBOUND_PROBE_NETWORK_ERROR_EXIT_CODE});`,
    "}",
    "const body = await response.text();",
    "if (!response.ok) {",
    "  console.error(`HTTP ${response.status}: ${body.slice(0, 200)}`);",
    "  process.exit(2);",
    "}",
    `console.log(${JSON.stringify(OUTBOUND_PROBE_MARKER)} + " " + response.status + " " + body.slice(0, 120));`,
  ].join(" ");
}

function isFetchNetworkRejectionOutcome(outcome: CommandExecOutcome): boolean {
  return (
    !outcome.timedOut &&
    outcome.signal === null &&
    outcome.status === OUTBOUND_PROBE_NETWORK_ERROR_EXIT_CODE &&
    !outcome.stdout.includes(OUTBOUND_PROBE_MARKER) &&
    outcome.stderr.includes(OUTBOUND_PROBE_NETWORK_ERROR_MARKER)
  );
}

function formatOutcome(label: string, hostTarget: string, outcome: CommandExecOutcome): string {
  const clip = (text: string): string =>
    text.length <= 2_000 ? text : `${text.slice(0, 2_000)}... [truncated]`;
  return [
    `[outbound-deny:${label}] host=${hostTarget}`,
    `command: ${[outcome.command, ...outcome.argv].join(" ")}`,
    `exit=${String(outcome.status)} signal=${String(outcome.signal)} timedOut=${String(outcome.timedOut)}`,
    `stdout: ${clip(outcome.stdout.trim())}`,
    `stderr: ${clip(outcome.stderr.trim())}`,
  ].join("\n");
}

function lookupEnvCaseInsensitive(
  env: Readonly<Record<string, string | undefined>>,
  targetLower: string,
): string | undefined {
  for (const [key, value] of Object.entries(env)) {
    if (value !== undefined && key.toLowerCase() === targetLower) {
      return value;
    }
  }
  return undefined;
}

function buildWindowsNetshPath(env: Readonly<Record<string, string | undefined>>): string {
  const sysRoot =
    lookupEnvCaseInsensitive(env, "systemroot") ??
    lookupEnvCaseInsensitive(env, "windir") ??
    "C:\\Windows";
  return win32.join(sysRoot, "System32", "netsh.exe");
}

function buildWindowsFirewallEnv(
  hostEnv: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  const env: Record<string, string> = {};
  const seen = new Set<string>();
  for (const [key, value] of Object.entries(hostEnv)) {
    if (value === undefined) {
      continue;
    }
    const lower = key.toLowerCase();
    if (!WINDOWS_FIREWALL_ENV_KEYS_LOWER.has(lower) || seen.has(lower)) {
      continue;
    }
    env[key] = value;
    seen.add(lower);
  }
  return env;
}

function normalizeWindowsProgramPath(path: string): string {
  if (/^\\\\\?\\[A-Za-z]:\\/.test(path)) {
    return path.slice(4);
  }
  return path;
}

function buildWindowsFirewallRuleName(customName: string | undefined): string {
  const name =
    customName ?? `xmd-bun-offline-deny-${process.pid}-${randomBytes(4).toString("hex")}`;
  if (!/^[A-Za-z0-9-]+$/.test(name)) {
    throw new Error(`Windows firewall rule name must be alphanumeric/hyphenated (got ${name})`);
  }
  return name;
}

function buildWindowsNetshAddRuleArgs(ruleName: string, programPath: string): readonly string[] {
  return [
    "advfirewall",
    "firewall",
    "add",
    "rule",
    `name=${ruleName}`,
    "dir=out",
    "action=block",
    `program=${programPath}`,
    "profile=any",
    "enable=yes",
  ];
}

function buildWindowsNetshDeleteRuleArgs(ruleName: string): readonly string[] {
  return ["advfirewall", "firewall", "delete", "rule", `name=${ruleName}`];
}

const WINDOWS_NETSH_INSPECT_PROFILES_ARGS = [
  "advfirewall",
  "show",
  "allprofiles",
  "state",
] as const;

function isWindowsFirewallRuleAbsentOutcome(outcome: CommandExecOutcome): boolean {
  if (outcome.timedOut || outcome.signal !== null || outcome.status !== 1) {
    return false;
  }
  return /\bno rules match\b/i.test(`${outcome.stdout}\n${outcome.stderr}`);
}

const realpathNativeAsync: (path: string) => Promise<string> =
  typeof realpathCallback.native === "function" ? promisify(realpathCallback.native) : realpath;

async function defaultCopyPrivateBun(source: string, destination: string): Promise<string> {
  const resolvedSource = await realpathNativeAsync(source);
  await mkdir(dirname(destination), { recursive: true });
  await copyFile(resolvedSource, destination);
  if (process.platform !== "win32") {
    await chmod(destination, 0o755);
  }
  return normalizeWindowsProgramPath(await realpathNativeAsync(destination));
}

async function defaultRemovePrivateBunDir(dir: string): Promise<void> {
  await rm(dir, { recursive: true, force: true });
}

function defaultRegisterProcessCleanup(cleanup: () => void): () => void {
  const handler = (): void => {
    cleanup();
  };
  process.once("exit", handler);
  return () => {
    process.off("exit", handler);
  };
}

function buildSudoHostEnv(
  hostEnv: Readonly<Record<string, string | undefined>>,
): Record<string, string> {
  return {
    PATH: hostEnv.PATH ?? "/usr/bin:/bin:/usr/sbin:/sbin",
    LC_ALL: "C",
  };
}

function encodeEnvEntries(env: Record<string, string>): string[] {
  const entries: string[] = [];
  for (const [key, value] of Object.entries(env)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) {
      throw new Error(`invalid environment variable name for namespace handoff: ${key}`);
    }
    entries.push(`${key}=${value}`);
  }
  return entries;
}

async function createMacOsSession(options: OutboundDenyOptions): Promise<OutboundDenySession> {
  const mechanism = `macOS sandbox-exec ${MACOS_SANDBOX_PROFILE}`;
  const wrapBunCommand = (
    bunArgv: readonly string[],
    env: Record<string, string>,
  ): WrappedBunCommand => ({
    command: "/usr/bin/sandbox-exec",
    argv: ["-p", MACOS_SANDBOX_PROFILE, options.bunExecutable, ...bunArgv],
    env,
  });

  // 1. Verify sandbox-exec can actually execute Bun cleanly before testing denial.
  const livenessCmd = wrapBunCommand(["--version"], options.probeEnv);
  const liveness = await options.runCommand({
    command: livenessCmd.command,
    argv: livenessCmd.argv,
    cwd: options.cwd,
    env: livenessCmd.env,
    timeoutMs: 15_000,
  });
  if (
    liveness.status !== 0 ||
    liveness.timedOut ||
    liveness.stdout.trim() !== options.expectedBunVersion
  ) {
    throw new Error(
      `missing OS outbound-deny capability: ${mechanism} could not execute Bun ${options.expectedBunVersion}\n` +
        formatOutcome("macos-liveness", options.hostTarget, liveness),
    );
  }

  // 2. Positive reachable network control BEFORE isolation.
  const probeScript = buildFetchProbeScript(options.localLoopbackProbeUrl, 10_000);
  const control = await options.runCommand({
    command: options.bunExecutable,
    argv: ["--no-install", "--no-env-file", "-e", probeScript],
    cwd: options.cwd,
    env: options.probeEnv,
    timeoutMs: 15_000,
  });
  if (
    control.status !== 0 ||
    control.timedOut ||
    !control.stdout.includes(OUTBOUND_PROBE_MARKER) ||
    !control.stdout.includes("probe-ok")
  ) {
    throw new Error(
      `pre-isolation reachable network control failed on macOS\n` +
        formatOutcome("macos-control", options.hostTarget, control),
    );
  }

  // 3. Independent proof that denial is in force INSIDE sandbox-exec.
  const deniedCmd = wrapBunCommand(
    ["--no-install", "--no-env-file", "-e", probeScript],
    options.probeEnv,
  );
  const denied = await options.runCommand({
    command: deniedCmd.command,
    argv: deniedCmd.argv,
    cwd: options.cwd,
    env: deniedCmd.env,
    timeoutMs: 15_000,
  });
  if (denied.status === 0 || denied.stdout.includes(OUTBOUND_PROBE_MARKER)) {
    throw new Error(
      `outbound fetch succeeded inside ${mechanism}; denial is not in force\n` +
        formatOutcome("macos-denied", options.hostTarget, denied),
    );
  }

  return {
    platform: "darwin",
    mechanism,
    controlTarget: options.localLoopbackProbeUrl,
    loopbackVerified: true,
    effectiveBunExecutable: options.bunExecutable,
    wrapBunCommand,
    dispose: () => Promise.resolve(),
  };
}

async function createLinuxSession(options: OutboundDenyOptions): Promise<OutboundDenySession> {
  const hostEnv = options.hostEnv ?? process.env;
  const uid = options.uid ?? process.getuid?.();
  const gid = options.gid ?? process.getgid?.();
  if (uid === undefined || gid === undefined) {
    throw new Error("missing POSIX uid/gid on Linux host");
  }
  const groups = options.groups ?? process.getgroups?.() ?? [];

  let mechanism: string | undefined;
  let wrapBunCommand:
    | ((bunArgv: readonly string[], env: Record<string, string>) => WrappedBunCommand)
    | undefined;
  const probeErrors: string[] = [];

  if (uid === 0) {
    const candidateWrap = (
      bunArgv: readonly string[],
      env: Record<string, string>,
    ): WrappedBunCommand => ({
      command: "unshare",
      argv: ["--net", "--", options.bunExecutable, ...bunArgv],
      env,
    });
    const probeCmd = candidateWrap(["--version"], options.probeEnv);
    const probe = await options.runCommand({
      command: probeCmd.command,
      argv: probeCmd.argv,
      cwd: options.cwd,
      env: probeCmd.env,
      timeoutMs: 15_000,
    });
    if (
      probe.status === 0 &&
      !probe.timedOut &&
      probe.stdout.trim() === options.expectedBunVersion
    ) {
      mechanism = "Linux unshare --net (root namespace)";
      wrapBunCommand = candidateWrap;
    } else {
      probeErrors.push(formatOutcome("linux-root-unshare", options.hostTarget, probe));
    }
  } else {
    // 1. Prefer unprivileged user + network namespace when host kernel/AppArmor permits it.
    const unprivWrap = (
      bunArgv: readonly string[],
      env: Record<string, string>,
    ): WrappedBunCommand => ({
      command: "unshare",
      argv: ["--user", "--map-root-user", "--net", "--", options.bunExecutable, ...bunArgv],
      env,
    });
    const unprivProbeCmd = unprivWrap(["--version"], options.probeEnv);
    const unprivProbe = await options.runCommand({
      command: unprivProbeCmd.command,
      argv: unprivProbeCmd.argv,
      cwd: options.cwd,
      env: unprivProbeCmd.env,
      timeoutMs: 15_000,
    });
    if (
      unprivProbe.status === 0 &&
      !unprivProbe.timedOut &&
      unprivProbe.stdout.trim() === options.expectedBunVersion
    ) {
      mechanism = "Linux unshare --user --map-root-user --net";
      wrapBunCommand = unprivWrap;
    } else {
      probeErrors.push(formatOutcome("linux-unpriv-unshare", options.hostTarget, unprivProbe));

      // 2. Fallback on hosted Linux runners (e.g. Ubuntu 24.04 with AppArmor userns restriction):
      //    privileged `sudo -n unshare --net` with `setpriv` restoring exact host uid/gid/groups
      //    and `/usr/bin/env -i` restoring the exact isolated offline environment.
      const setprivGroupArgs =
        groups.length > 0 ? [`--groups=${groups.join(",")}`] : ["--clear-groups"];
      const sudoHostEnv = buildSudoHostEnv(hostEnv);
      const privWrap = (
        bunArgv: readonly string[],
        env: Record<string, string>,
      ): WrappedBunCommand => ({
        command: "sudo",
        argv: [
          "-n",
          "--",
          "unshare",
          "--net",
          "--",
          "setpriv",
          `--reuid=${uid}`,
          `--regid=${gid}`,
          ...setprivGroupArgs,
          "--",
          "/usr/bin/env",
          "-i",
          ...encodeEnvEntries(env),
          options.bunExecutable,
          ...bunArgv,
        ],
        env: sudoHostEnv,
      });
      const identityScript =
        "console.log(`${process.versions.bun} ${process.getuid()}:${process.getgid()}`);";
      const privProbeCmd = privWrap(
        ["--no-install", "--no-env-file", "-e", identityScript],
        options.probeEnv,
      );
      const privProbe = await options.runCommand({
        command: privProbeCmd.command,
        argv: privProbeCmd.argv,
        cwd: options.cwd,
        env: privProbeCmd.env,
        timeoutMs: 15_000,
      });
      const expectedIdentity = `${options.expectedBunVersion} ${uid}:${gid}`;
      if (
        privProbe.status === 0 &&
        !privProbe.timedOut &&
        privProbe.stdout.trim() === expectedIdentity
      ) {
        mechanism = `Linux sudo -n unshare --net with setpriv host-user restore (${uid}:${gid})`;
        wrapBunCommand = privWrap;
      } else {
        probeErrors.push(
          formatOutcome("linux-sudo-unshare-setpriv", options.hostTarget, privProbe),
        );
      }
    }
  }

  if (mechanism === undefined || wrapBunCommand === undefined) {
    throw new Error(
      "missing OS outbound-deny capability on Linux: neither unprivileged `unshare --user --map-root-user --net` " +
        "nor privileged `sudo -n unshare --net` with host-user restoration succeeded\n" +
        probeErrors.join("\n"),
    );
  }

  // Positive reachable network control in the host namespace BEFORE entering the isolated namespace.
  const probeScript = buildFetchProbeScript(options.localLoopbackProbeUrl, 10_000);
  const control = await options.runCommand({
    command: options.bunExecutable,
    argv: ["--no-install", "--no-env-file", "-e", probeScript],
    cwd: options.cwd,
    env: options.probeEnv,
    timeoutMs: 15_000,
  });
  if (
    control.status !== 0 ||
    control.timedOut ||
    !control.stdout.includes(OUTBOUND_PROBE_MARKER) ||
    !control.stdout.includes("probe-ok")
  ) {
    throw new Error(
      `pre-isolation reachable network control failed on Linux\n` +
        formatOutcome("linux-control", options.hostTarget, control),
    );
  }

  // Independent proof that denial is in force inside the isolated network namespace.
  const deniedCmd = wrapBunCommand(
    ["--no-install", "--no-env-file", "-e", probeScript],
    options.probeEnv,
  );
  const denied = await options.runCommand({
    command: deniedCmd.command,
    argv: deniedCmd.argv,
    cwd: options.cwd,
    env: deniedCmd.env,
    timeoutMs: 15_000,
  });
  if (denied.status === 0 || denied.stdout.includes(OUTBOUND_PROBE_MARKER)) {
    throw new Error(
      `outbound fetch succeeded inside ${mechanism}; denial is not in force\n` +
        formatOutcome("linux-denied", options.hostTarget, denied),
    );
  }

  return {
    platform: "linux",
    mechanism,
    controlTarget: options.localLoopbackProbeUrl,
    loopbackVerified: true,
    effectiveBunExecutable: options.bunExecutable,
    wrapBunCommand,
    dispose: () => Promise.resolve(),
  };
}

async function createWindowsSession(options: OutboundDenyOptions): Promise<OutboundDenySession> {
  const hostEnv = options.hostEnv ?? process.env;
  if (!isDisposableWindowsRunner(hostEnv)) {
    throw new Error(
      "missing OS outbound-deny capability on Windows: runner-local firewall rules may only be applied " +
        "in disposable Windows runners (GITHUB_ACTIONS=true or XMD_BUN_DISPOSABLE_WINDOWS_FIREWALL=1); " +
        "refusing to modify firewall rules on a shared host",
    );
  }

  const probeUrl = resolveWindowsProbeUrl(hostEnv);
  const ruleName = buildWindowsFirewallRuleName(options.ruleName);
  const netsh = buildWindowsNetshPath(hostEnv);
  const firewallEnv = buildWindowsFirewallEnv(hostEnv);
  const initialPrivateBunDir = win32.join(options.workRoot, "offline-bun");
  const initialPrivateBunExe = win32.join(initialPrivateBunDir, "bun.exe");
  const copyPrivateBun = options.copyPrivateBun ?? defaultCopyPrivateBun;
  const removePrivateBunDir = options.removePrivateBunDir ?? defaultRemovePrivateBunDir;
  const registerProcessCleanup = options.registerProcessCleanup ?? defaultRegisterProcessCleanup;

  let privateBunDir = initialPrivateBunDir;
  let privateBunExe = initialPrivateBunExe;
  let ruleAttempted = false;
  let ruleCreated = false;
  let disposed = false;
  let unregisterExitHook: (() => void) | undefined;

  const removeRuleAndPrivateCopy = async (): Promise<void> => {
    if (disposed) {
      return;
    }
    disposed = true;
    unregisterExitHook?.();
    unregisterExitHook = undefined;

    const errors: string[] = [];
    if (ruleAttempted) {
      try {
        const removeOutcome = await options.runCommand({
          command: netsh,
          argv: buildWindowsNetshDeleteRuleArgs(ruleName),
          cwd: options.cwd,
          env: firewallEnv,
          timeoutMs: WINDOWS_RULE_CLEANUP_TIMEOUT_MS,
        });
        const cleanRemoval =
          (removeOutcome.status === 0 &&
            removeOutcome.signal === null &&
            !removeOutcome.timedOut) ||
          (!ruleCreated && isWindowsFirewallRuleAbsentOutcome(removeOutcome));
        if (!cleanRemoval) {
          errors.push(
            `failed to remove Windows firewall rule ${ruleName}\n` +
              formatOutcome("windows-rule-remove", options.hostTarget, removeOutcome),
          );
        }
      } catch (error) {
        errors.push(`failed to remove Windows firewall rule ${ruleName}: ${why(error)}`);
      }
    }
    try {
      await removePrivateBunDir(privateBunDir);
    } catch (error) {
      errors.push(`failed to remove private Bun directory ${privateBunDir}: ${why(error)}`);
    }
    if (errors.length > 0) {
      throw new Error(errors.join("\n"));
    }
  };

  try {
    const copiedPath = await copyPrivateBun(options.bunExecutable, initialPrivateBunExe);
    if (typeof copiedPath === "string" && copiedPath.length > 0) {
      privateBunExe = normalizeWindowsProgramPath(copiedPath);
      privateBunDir = win32.dirname(privateBunExe);
    }

    if (/["\r\n]/.test(privateBunExe)) {
      throw new Error(
        `Windows private Bun executable path contains unsupported characters (${privateBunExe})`,
      );
    }

    // 1. Confirm the private Bun copy executes cleanly before touching firewall rules.
    const preLiveness = await options.runCommand({
      command: privateBunExe,
      argv: ["--version"],
      cwd: options.cwd,
      env: options.probeEnv,
      timeoutMs: 15_000,
    });
    if (
      preLiveness.status !== 0 ||
      preLiveness.signal !== null ||
      preLiveness.timedOut ||
      preLiveness.stdout.trim() !== options.expectedBunVersion
    ) {
      throw new Error(
        `private Windows Bun executable failed liveness check (${privateBunExe})\n` +
          formatOutcome("windows-pre-liveness", options.hostTarget, preLiveness),
      );
    }

    // 2. Positive reachable external network control BEFORE installing the firewall rule.
    const externalProbeScript = buildFetchProbeScript(probeUrl, 10_000);
    const control = await options.runCommand({
      command: privateBunExe,
      argv: ["--no-install", "--no-env-file", "-e", externalProbeScript],
      cwd: options.cwd,
      env: options.probeEnv,
      timeoutMs: 20_000,
    });
    if (
      control.status !== 0 ||
      control.signal !== null ||
      control.timedOut ||
      !control.stdout.includes(OUTBOUND_PROBE_MARKER)
    ) {
      throw new Error(
        `pre-isolation reachable external network control failed on Windows (${probeUrl}); ` +
          "cannot prove firewall denial without a reachable control\n" +
          formatOutcome("windows-control", options.hostTarget, control),
      );
    }

    // 3. Install runner-local outbound deny rule scoped strictly to the private Bun executable.
    ruleAttempted = true;
    unregisterExitHook = registerProcessCleanup(() => {
      if (disposed) {
        return;
      }
      spawnSync(netsh, buildWindowsNetshDeleteRuleArgs(ruleName), {
        cwd: options.cwd,
        env: firewallEnv,
        stdio: "ignore",
        timeout: WINDOWS_EXIT_HOOK_TIMEOUT_MS,
        windowsHide: true,
      });
      try {
        // Synchronous exit safety net cleans private Bun copy if teardown was bypassed.
        // oxlint-disable-next-line local/no-sync-filesystem
        rmSync(privateBunDir, { recursive: true, force: true });
      } catch {
        // Best-effort exit cleanup.
      }
    });

    const createOutcome = await options.runCommand({
      command: netsh,
      argv: buildWindowsNetshAddRuleArgs(ruleName, privateBunExe),
      cwd: options.cwd,
      env: firewallEnv,
      timeoutMs: WINDOWS_RULE_CREATE_TIMEOUT_MS,
    });
    if (createOutcome.status !== 0 || createOutcome.signal !== null || createOutcome.timedOut) {
      throw new Error(
        `missing OS outbound-deny capability on Windows: netsh advfirewall firewall add rule failed for ${privateBunExe}\n` +
          formatOutcome("windows-rule-create", options.hostTarget, createOutcome),
      );
    }
    ruleCreated = true;

    // 4. Verify the private Bun executable still launches under the firewall rule.
    const postLiveness = await options.runCommand({
      command: privateBunExe,
      argv: ["--version"],
      cwd: options.cwd,
      env: options.probeEnv,
      timeoutMs: 15_000,
    });
    if (
      postLiveness.status !== 0 ||
      postLiveness.signal !== null ||
      postLiveness.timedOut ||
      postLiveness.stdout.trim() !== options.expectedBunVersion
    ) {
      throw new Error(
        `private Windows Bun executable failed liveness check after firewall rule creation\n` +
          formatOutcome("windows-post-liveness", options.hostTarget, postLiveness),
      );
    }

    // 5. Independent proof that denial is in force for the exact same external probe URL.
    const deniedProbeScript = buildFetchProbeScript(probeUrl, 8_000);
    const denied = await options.runCommand({
      command: privateBunExe,
      argv: ["--no-install", "--no-env-file", "-e", deniedProbeScript],
      cwd: options.cwd,
      env: options.probeEnv,
      timeoutMs: 15_000,
    });
    if (denied.status === 0 || denied.stdout.includes(OUTBOUND_PROBE_MARKER)) {
      const profileOutcome = await options.runCommand({
        command: netsh,
        argv: WINDOWS_NETSH_INSPECT_PROFILES_ARGS,
        cwd: options.cwd,
        env: firewallEnv,
        timeoutMs: WINDOWS_RULE_CLEANUP_TIMEOUT_MS,
      });
      throw new Error(
        `missing OS outbound-deny enforcement on Windows: fetch to ${probeUrl} succeeded despite ` +
          `Windows Defender Firewall rule (${ruleName}) for ${privateBunExe}\n` +
          `firewall profiles: ${profileOutcome.stdout.trim() || profileOutcome.stderr.trim() || "<unavailable>"}\n` +
          formatOutcome("windows-denied", options.hostTarget, denied),
      );
    }
    if (!isFetchNetworkRejectionOutcome(denied)) {
      throw new Error(
        `missing OS outbound-deny enforcement on Windows: denied probe to ${probeUrl} did not fail ` +
          `with a fetch network rejection (expected exit=${OUTBOUND_PROBE_NETWORK_ERROR_EXIT_CODE}, ` +
          `signal=null, timedOut=false, marker=${OUTBOUND_PROBE_NETWORK_ERROR_MARKER})\n` +
          formatOutcome("windows-denied", options.hostTarget, denied),
      );
    }

    // 6. Confirm the same external URL remains reachable through original Bun while the rule is active.
    const activeControl = await options.runCommand({
      command: options.bunExecutable,
      argv: ["--no-install", "--no-env-file", "-e", externalProbeScript],
      cwd: options.cwd,
      env: options.probeEnv,
      timeoutMs: 20_000,
    });
    if (
      activeControl.status !== 0 ||
      activeControl.signal !== null ||
      activeControl.timedOut ||
      !activeControl.stdout.includes(OUTBOUND_PROBE_MARKER)
    ) {
      throw new Error(
        `active-rule reachable external network control failed via original Bun on Windows (${probeUrl}); ` +
          "cannot distinguish firewall denial from a transient external outage\n" +
          formatOutcome("windows-active-control", options.hostTarget, activeControl),
      );
    }

    // 7. Verify loopback remains available for application tests outside the blocked executable.
    const loopbackScript = buildFetchProbeScript(options.localLoopbackProbeUrl, 10_000);
    const loopback = await options.runCommand({
      command: options.bunExecutable,
      argv: ["--no-install", "--no-env-file", "-e", loopbackScript],
      cwd: options.cwd,
      env: options.probeEnv,
      timeoutMs: 15_000,
    });
    if (
      loopback.status !== 0 ||
      loopback.signal !== null ||
      loopback.timedOut ||
      !loopback.stdout.includes(OUTBOUND_PROBE_MARKER) ||
      !loopback.stdout.includes("probe-ok")
    ) {
      throw new Error(
        `loopback application probe failed while Windows outbound rule ${ruleName} was active\n` +
          formatOutcome("windows-loopback", options.hostTarget, loopback),
      );
    }

    const mechanism = `Windows Defender Firewall outbound block rule (${ruleName}) scoped to ${privateBunExe}`;
    return {
      platform: "win32",
      mechanism,
      controlTarget: probeUrl,
      loopbackVerified: true,
      effectiveBunExecutable: privateBunExe,
      wrapBunCommand: (bunArgv, env) => ({
        command: privateBunExe,
        argv: [...bunArgv],
        env,
      }),
      dispose: removeRuleAndPrivateCopy,
    };
  } catch (primaryError) {
    try {
      await removeRuleAndPrivateCopy();
    } catch (cleanupError) {
      throw new Error(
        `${why(primaryError)}\n[outbound-deny cleanup failed after primary error: ${why(cleanupError)}]`,
        { cause: primaryError },
      );
    }
    throw primaryError;
  }
}

/**
 * Establish and prove OS-level outbound network denial for the active host.
 * Always pair with `dispose()` in a `finally` block (or use `withOutboundDenySession`).
 */
export async function createOutboundDenySession(
  options: OutboundDenyOptions,
): Promise<OutboundDenySession> {
  const platform = options.platform ?? process.platform;
  if (platform === "darwin") {
    return await createMacOsSession(options);
  }
  if (platform === "linux") {
    return await createLinuxSession(options);
  }
  if (platform === "win32") {
    return await createWindowsSession(options);
  }
  throw new Error(
    `missing OS outbound-deny capability: unsupported platform ${platform} (host=${options.hostTarget}, path=${posix.basename(options.bunExecutable)})`,
  );
}

/**
 * Run `fn` inside a proved OS outbound-deny session and guarantee teardown in
 * `finally`, preserving any primary failure ahead of cleanup errors.
 */
export async function withOutboundDenySession<T>(
  options: OutboundDenyOptions,
  fn: (session: OutboundDenySession) => Promise<T>,
): Promise<T> {
  const session = await createOutboundDenySession(options);
  let value: T;
  try {
    value = await fn(session);
  } catch (primaryError) {
    try {
      await session.dispose();
    } catch (cleanupError) {
      throw new Error(
        `${why(primaryError)}\n[outbound-deny cleanup failed after primary error: ${why(cleanupError)}]`,
        { cause: primaryError },
      );
    }
    throw primaryError;
  }
  await session.dispose();
  return value;
}
