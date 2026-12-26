/**
 * Host platform, architecture, translation, libc and Bun version verification.
 *
 * Imports only built-ins and the shipped release-target table so cold entry
 * scripts can reject an unsupported or translated host before resolving any
 * third-party package.
 */

import { spawnSync } from "node:child_process";
import { cpus, release, version as osVersion } from "node:os";
import process from "node:process";

import { releaseTargetFor } from "../../packages/cli/src/release-targets.ts";
import type { ReleaseTarget } from "../../packages/cli/src/release-targets.ts";

export const PINNED_BUN_VERSION = "1.5.0";

export interface CommandOutcome {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
  readonly error?: Error;
}

export interface BunHostProbe {
  readonly platform: string;
  readonly arch: string;
  readonly bun: string | undefined;
  readonly executable: string;
  readonly runCommand?: (command: string, args: readonly string[]) => CommandOutcome;
  readonly windowsTranslates?: () => boolean;
}

export interface BunHostIdentity {
  readonly target: string;
  readonly platform: string;
  readonly architecture: string;
  readonly libc: string | undefined;
  readonly bun: string;
  readonly executable: string;
}

export interface BunHostReport {
  readonly host: ReleaseTarget | undefined;
  readonly bun: string | undefined;
  readonly executable: string;
  readonly translated: boolean;
  readonly libc: string | undefined;
  readonly system: string;
  readonly kernel: string;
  readonly cpu: string;
}

function why(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function defaultRunCommand(command: string, args: readonly string[]): CommandOutcome {
  const result = spawnSync(command, [...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  return {
    status: result.status,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    error: result.error,
  };
}

/** An x64 Bun on Windows for Arm reports x64 for itself, so the machine is asked. */
export function detectWindowsTranslation(): boolean {
  const ffi: unknown = process.getBuiltinModule("bun:ffi");
  const dlopen: unknown = Reflect.get(Object(ffi), "dlopen");
  if (typeof dlopen !== "function") {
    return true;
  }
  const { symbols } = dlopen("kernel32.dll", {
    GetCurrentProcess: { args: [], returns: "i64" },
    IsWow64Process2: { args: ["i64", "ptr", "ptr"], returns: "i32" },
  });
  const emulated = new Uint16Array(4);
  const machine = new Uint16Array(4);
  const IMAGE_FILE_MACHINE_AMD64 = 0x8664;
  return (
    symbols.IsWow64Process2(symbols.GetCurrentProcess(), emulated, machine) === 0 ||
    machine[0] !== IMAGE_FILE_MACHINE_AMD64
  );
}

/**
 * Determine whether the running process is translated on its host OS.
 *
 * On Intel macOS, `sysctl -n sysctl.proc_translated` exits nonzero with an
 * unknown-oid message because that key exists only on Apple silicon. Failure
 * to launch `sysctl` at all is never treated as "native".
 */
export function detectHostTranslation(probe: BunHostProbe): boolean {
  if (probe.platform === "win32") {
    return (probe.windowsTranslates ?? detectWindowsTranslation)();
  }
  if (probe.platform !== "darwin") {
    return false;
  }
  const run = probe.runCommand ?? defaultRunCommand;
  const result = run("sysctl", ["-n", "sysctl.proc_translated"]);
  if (result.error !== undefined) {
    throw new Error(
      `could not confirm macOS translation state: failed to run sysctl (${why(result.error)})`,
      { cause: result.error },
    );
  }
  if (result.status === 0) {
    const value = result.stdout.trim();
    if (value === "1") {
      return true;
    }
    if (value === "0") {
      return false;
    }
    throw new Error(
      `could not confirm macOS translation state: unexpected sysctl.proc_translated output ${JSON.stringify(value)}`,
    );
  }
  // An Intel Mac has no `sysctl.proc_translated` setting; sysctl runs and exits nonzero for it.
  if (
    probe.arch === "x64" &&
    result.stdout.trim() === "" &&
    (result.stderr.trim() === "" || /unknown oid/i.test(result.stderr))
  ) {
    return false;
  }
  throw new Error(
    `could not confirm macOS translation state: sysctl exited ${String(result.status)}` +
      (result.stderr.trim() ? ` (${result.stderr.trim()})` : ""),
  );
}

/** Verify Linux runs glibc and return its reported version string. */
export function detectLinuxLibc(probe: BunHostProbe): string {
  const run = probe.runCommand ?? defaultRunCommand;
  const result = run("getconf", ["GNU_LIBC_VERSION"]);
  if (result.error !== undefined) {
    throw new Error(
      `could not confirm Linux C library: failed to run getconf (${why(result.error)})`,
      { cause: result.error },
    );
  }
  const value = result.stdout.trim();
  if (result.status !== 0 || !/^glibc\s+\S+/.test(value)) {
    throw new Error(
      `Linux host requires glibc; getconf GNU_LIBC_VERSION exited ${String(result.status)} with ${JSON.stringify(value)}`,
    );
  }
  return value;
}

function detectSystemLabel(probe: BunHostProbe, libc: string | undefined): string {
  if (probe.platform === "win32") {
    return osVersion();
  }
  if (probe.platform === "darwin") {
    const run = probe.runCommand ?? defaultRunCommand;
    const result = run("sw_vers", ["-productVersion"]);
    if (result.error !== undefined || result.status !== 0 || result.stdout.trim() === "") {
      throw new Error(
        `could not confirm macOS version: sw_vers failed (${result.error ? why(result.error) : `status ${String(result.status)}`})`,
      );
    }
    return `macOS ${result.stdout.trim()}`;
  }
  if (libc === undefined) {
    throw new Error(`could not confirm system version on ${probe.platform}`);
  }
  return libc;
}

export function defaultHostProbe(): BunHostProbe {
  return {
    platform: process.platform,
    arch: process.arch,
    bun: process.versions.bun,
    executable: process.execPath,
  };
}

/** Inspect host identity and diagnostics for `record-bun-host.ts`. */
export function inspectBunHost(probe: BunHostProbe = defaultHostProbe()): BunHostReport {
  const host = releaseTargetFor(probe.platform, probe.arch);
  const translated = detectHostTranslation(probe);
  const libc = probe.platform === "linux" ? detectLinuxLibc(probe) : undefined;
  const system = detectSystemLabel(probe, libc);
  return {
    host,
    bun: probe.bun,
    executable: probe.executable,
    translated,
    libc,
    system,
    kernel: release(),
    cpu: cpus()[0]?.model ?? "unknown",
  };
}

export interface VerifyBunHostOptions {
  readonly expectedTarget?: string;
  readonly expectedBun?: string;
  readonly probe?: BunHostProbe;
}

/**
 * Confirm the running host is an exact supported native target running the
 * required Bun version without translation and on glibc when on Linux.
 */
export function verifyBunHost(options: VerifyBunHostOptions = {}): BunHostIdentity {
  const probe = options.probe ?? defaultHostProbe();
  const expectedBun = options.expectedBun ?? PINNED_BUN_VERSION;
  if (probe.bun !== expectedBun) {
    throw new Error(
      `host check: requires Bun ${expectedBun}, not ${probe.bun ?? "another runtime"}`,
    );
  }
  const host = releaseTargetFor(probe.platform, probe.arch);
  if (host === undefined) {
    throw new Error(`host check: unsupported platform/architecture ${probe.platform} ${probe.arch}`);
  }
  if (options.expectedTarget !== undefined && host.target !== options.expectedTarget) {
    throw new Error(
      `host check: this machine is ${host.target}, not ${options.expectedTarget}`,
    );
  }
  if (detectHostTranslation(probe)) {
    throw new Error(
      `host check: ${host.target} is running under translation, not natively`,
    );
  }
  const libc = probe.platform === "linux" ? detectLinuxLibc(probe) : undefined;
  return {
    target: host.target,
    platform: host.platform,
    architecture: host.architecture,
    libc,
    bun: probe.bun,
    executable: probe.executable,
  };
}
