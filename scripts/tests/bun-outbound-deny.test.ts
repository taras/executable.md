import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { until } from "effection";
import type { Operation } from "effection";

import {
  DEFAULT_WINDOWS_OUTBOUND_PROBE_URL,
  isDisposableWindowsRunner,
  MACOS_SANDBOX_PROFILE,
  OUTBOUND_PROBE_MARKER,
  resolveWindowsProbeUrl,
  withOutboundDenySession,
} from "./bun-outbound-deny.ts";
import type {
  CommandExecOptions,
  CommandExecOutcome,
  OutboundDenySession,
} from "./bun-outbound-deny.ts";

function outcome(
  call: CommandExecOptions,
  overrides: Partial<CommandExecOutcome> = {},
): CommandExecOutcome {
  return {
    command: call.command,
    argv: call.argv,
    cwd: call.cwd,
    status: 0,
    signal: null,
    stdout: "",
    stderr: "",
    timedOut: false,
    durationMs: 5,
    ...overrides,
  };
}

function* expectRejection(fn: () => Promise<unknown>): Operation<string> {
  let caught: unknown;
  try {
    yield* until(fn());
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Error);
  return caught instanceof Error ? caught.message : String(caught);
}

describe("F6 cross-platform outbound-deny orchestration", () => {
  describe("Windows disposable-runner policy and probe URL validation", () => {
    it("permits firewall rules only when an explicit disposable Windows runner signal is set", function* () {
      expect(isDisposableWindowsRunner({})).toBe(false);
      expect(isDisposableWindowsRunner({ GITHUB_ACTIONS: "false" })).toBe(false);
      expect(isDisposableWindowsRunner({ XMD_BUN_DISPOSABLE_WINDOWS_FIREWALL: "0" })).toBe(false);
      expect(isDisposableWindowsRunner({ GITHUB_ACTIONS: "true" })).toBe(true);
      expect(isDisposableWindowsRunner({ XMD_BUN_DISPOSABLE_WINDOWS_FIREWALL: "1" })).toBe(true);
    });

    it("defaults to npm registry ping and rejects loopback probe URLs on Windows", function* () {
      expect(resolveWindowsProbeUrl({})).toBe(DEFAULT_WINDOWS_OUTBOUND_PROBE_URL);
      expect(
        resolveWindowsProbeUrl({ XMD_BUN_OUTBOUND_PROBE_URL: "https://probe.internal.test/ping" }),
      ).toBe("https://probe.internal.test/ping");

      for (const bad of [
        "http://127.0.0.1:8080/",
        "http://127.0.0.2/ping",
        "http://localhost:3000/",
        "http://sub.localhost/",
        "http://[::1]:8080/",
        "http://0.0.0.0:8080/",
        "ftp://registry.npmjs.org/",
        "not-a-url",
      ]) {
        expect(() => resolveWindowsProbeUrl({ XMD_BUN_OUTBOUND_PROBE_URL: bad })).toThrow();
      }
    });
  });

  describe("Windows (win32) runner-local firewall isolation", () => {
    const sharedBun = "C:\\hostedtoolcache\\bun\\1.5.0\\bun.exe";
    const workRoot = "C:\\RunnerTemp\\xmd-bun-setup-driver-abc";
    const privateBunDir = `${workRoot}\\offline-bun`;
    const privateBunExe = `${privateBunDir}\\bun.exe`;
    const powershell = "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe";
    const ruleName = "xmd-bun-offline-deny-test-1";

    it("refuses without copying or calling PowerShell on a shared Windows host", function* () {
      const calls: CommandExecOptions[] = [];
      let copied = false;
      const message = yield* expectRejection(() =>
        withOutboundDenySession(
          {
            platform: "win32",
            hostTarget: "x86_64-pc-windows-msvc",
            bunExecutable: sharedBun,
            expectedBunVersion: "1.5.0",
            workRoot,
            cwd: "C:\\RunnerTemp\\checkout",
            probeEnv: { PATH: "C:\\Windows\\System32" },
            localLoopbackProbeUrl: "http://127.0.0.1:45123/",
            hostEnv: { SystemRoot: "C:\\Windows" },
            ruleName,
            copyPrivateBun: () => {
              copied = true;
              return Promise.resolve();
            },
            runCommand: (call) => {
              calls.push(call);
              return Promise.resolve(outcome(call));
            },
          },
          () => Promise.resolve(),
        ),
      );
      expect(message).toContain("disposable Windows runners");
      expect(message).toContain("shared host");
      expect(copied).toBe(false);
      expect(calls).toHaveLength(0);
    });

    it("scopes firewall deny to a private Bun copy, proves control+denial+loopback, and cleans up in finally", function* () {
      const calls: CommandExecOptions[] = [];
      const copiedPairs: Array<[string, string]> = [];
      const removedDirs: string[] = [];
      let hookRegistered = 0;
      let hookUnregistered = 0;
      let ruleActive = false;
      let observedSession: OutboundDenySession | undefined;
      let wrappedReplay: ReturnType<OutboundDenySession["wrapBunCommand"]> | undefined;

      yield* until(
        withOutboundDenySession(
          {
            platform: "win32",
            hostTarget: "x86_64-pc-windows-msvc",
            bunExecutable: sharedBun,
            expectedBunVersion: "1.5.0",
            workRoot,
            cwd: "C:\\RunnerTemp\\checkout",
            probeEnv: { PATH: "C:\\Windows\\System32", BUN_INSTALL_CACHE_DIR: "C:\\Temp\\cache" },
            localLoopbackProbeUrl: "http://127.0.0.1:45123/",
            hostEnv: { GITHUB_ACTIONS: "true", SystemRoot: "C:\\Windows" },
            ruleName,
            copyPrivateBun: (src, dest) => {
              copiedPairs.push([src, dest]);
              return Promise.resolve();
            },
            removePrivateBunDir: (dir) => {
              removedDirs.push(dir);
              return Promise.resolve();
            },
            registerProcessCleanup: () => {
              hookRegistered += 1;
              return () => {
                hookUnregistered += 1;
              };
            },
            runCommand: (call) => {
              calls.push(call);
              if (call.command === powershell) {
                const script = call.argv[call.argv.length - 1] ?? "";
                if (script.includes("New-NetFirewallRule")) {
                  expect(call.env.XMD_FW_RULE_NAME).toBe(ruleName);
                  expect(call.env.XMD_FW_PROGRAM).toBe(privateBunExe);
                  ruleActive = true;
                  return Promise.resolve(outcome(call));
                }
                if (script.includes("Remove-NetFirewallRule")) {
                  expect(call.env.XMD_FW_RULE_NAME).toBe(ruleName);
                  ruleActive = false;
                  return Promise.resolve(outcome(call));
                }
              }
              if (call.argv[0] === "--version") {
                return Promise.resolve(outcome(call, { stdout: "1.5.0\n" }));
              }
              const evalCode = call.argv[call.argv.length - 1] ?? "";
              if (evalCode.includes("127.0.0.1:45123")) {
                // Loopback application check runs via unblocked shared Bun while rule is active.
                expect(call.command).toBe(sharedBun);
                expect(ruleActive).toBe(true);
                return Promise.resolve(
                  outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 probe-ok\n` }),
                );
              }
              if (evalCode.includes(DEFAULT_WINDOWS_OUTBOUND_PROBE_URL)) {
                expect(call.command).toBe(privateBunExe);
                if (!ruleActive) {
                  return Promise.resolve(
                    outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 {}\n` }),
                  );
                }
                return Promise.resolve(
                  outcome(call, {
                    status: 1,
                    stderr: "error: Unable to connect (WSAEACCES)",
                  }),
                );
              }
              return Promise.resolve(outcome(call, { status: 1, stderr: "unexpected call" }));
            },
          },
          (session) => {
            observedSession = session;
            expect(ruleActive).toBe(true);
            wrappedReplay = session.wrapBunCommand(
              ["--no-install", "scripts/setup-bun-deps.ts", "--offline"],
              { BUN_INSTALL_CACHE_DIR: "C:\\Temp\\warm" },
            );
            return Promise.resolve();
          },
        ),
      );

      expect(copiedPairs).toEqual([[sharedBun, privateBunExe]]);
      expect(observedSession?.platform).toBe("win32");
      expect(observedSession?.effectiveBunExecutable).toBe(privateBunExe);
      expect(observedSession?.controlTarget).toBe(DEFAULT_WINDOWS_OUTBOUND_PROBE_URL);
      expect(observedSession?.loopbackVerified).toBe(true);
      expect(wrappedReplay).toEqual({
        command: privateBunExe,
        argv: ["--no-install", "scripts/setup-bun-deps.ts", "--offline"],
        env: { BUN_INSTALL_CACHE_DIR: "C:\\Temp\\warm" },
      });
      // Cleanup ran in finally: firewall rule removed, private Bun dir deleted, hook unregistered.
      expect(ruleActive).toBe(false);
      expect(removedDirs).toEqual([privateBunDir]);
      expect(hookRegistered).toBe(1);
      expect(hookUnregistered).toBe(1);
      expect(
        calls.some(
          (call) =>
            call.command === powershell &&
            (call.argv[call.argv.length - 1] ?? "").includes("Remove-NetFirewallRule"),
        ),
      ).toBe(true);
    });

    it("cleans up firewall rule and private copy when the offline body throws, preserving primary error", function* () {
      let ruleRemoved = false;
      let dirRemoved = false;
      let ruleActive = false;

      const msgCleanDispose = yield* expectRejection(() =>
        withOutboundDenySession(
          {
            platform: "win32",
            hostTarget: "x86_64-pc-windows-msvc",
            bunExecutable: sharedBun,
            expectedBunVersion: "1.5.0",
            workRoot,
            cwd: "C:\\RunnerTemp\\checkout",
            probeEnv: { PATH: "C:\\Windows\\System32" },
            localLoopbackProbeUrl: "http://127.0.0.1:45123/",
            hostEnv: { XMD_BUN_DISPOSABLE_WINDOWS_FIREWALL: "1", SystemRoot: "C:\\Windows" },
            ruleName,
            copyPrivateBun: () => Promise.resolve(),
            removePrivateBunDir: () => {
              dirRemoved = true;
              return Promise.resolve();
            },
            registerProcessCleanup: () => () => {},
            runCommand: (call) => {
              if (call.command === powershell) {
                const script = call.argv[call.argv.length - 1] ?? "";
                if (script.includes("New-NetFirewallRule")) {
                  ruleActive = true;
                } else if (script.includes("Remove-NetFirewallRule")) {
                  ruleActive = false;
                  ruleRemoved = true;
                }
                return Promise.resolve(outcome(call));
              }
              if (call.argv[0] === "--version") {
                return Promise.resolve(outcome(call, { stdout: "1.5.0\n" }));
              }
              const evalCode = call.argv[call.argv.length - 1] ?? "";
              if (evalCode.includes("127.0.0.1:45123")) {
                return Promise.resolve(
                  outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 probe-ok\n` }),
                );
              }
              return Promise.resolve(
                ruleActive
                  ? outcome(call, { status: 1, stderr: "blocked" })
                  : outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 {}\n` }),
              );
            },
          },
          () => Promise.reject(new Error("primary offline build error")),
        ),
      );
      expect(msgCleanDispose).toBe("primary offline build error");
      expect(ruleRemoved).toBe(true);
      expect(dirRemoved).toBe(true);

      // When cleanup ALSO fails, primary error stays first and cleanup failure is reported after it.
      ruleActive = false;
      const msgBothFailed = yield* expectRejection(() =>
        withOutboundDenySession(
          {
            platform: "win32",
            hostTarget: "x86_64-pc-windows-msvc",
            bunExecutable: sharedBun,
            expectedBunVersion: "1.5.0",
            workRoot,
            cwd: "C:\\RunnerTemp\\checkout",
            probeEnv: { PATH: "C:\\Windows\\System32" },
            localLoopbackProbeUrl: "http://127.0.0.1:45123/",
            hostEnv: { GITHUB_ACTIONS: "true", SystemRoot: "C:\\Windows" },
            ruleName,
            copyPrivateBun: () => Promise.resolve(),
            removePrivateBunDir: () => Promise.resolve(),
            registerProcessCleanup: () => () => {},
            runCommand: (call) => {
              if (call.command === powershell) {
                const script = call.argv[call.argv.length - 1] ?? "";
                if (script.includes("New-NetFirewallRule")) {
                  ruleActive = true;
                  return Promise.resolve(outcome(call));
                }
                if (script.includes("Remove-NetFirewallRule")) {
                  return Promise.resolve(
                    outcome(call, { status: 1, stderr: "Remove-NetFirewallRule denied" }),
                  );
                }
              }
              if (call.argv[0] === "--version") {
                return Promise.resolve(outcome(call, { stdout: "1.5.0\n" }));
              }
              const evalCode = call.argv[call.argv.length - 1] ?? "";
              if (evalCode.includes("127.0.0.1:45123")) {
                return Promise.resolve(
                  outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 probe-ok\n` }),
                );
              }
              return Promise.resolve(
                ruleActive
                  ? outcome(call, { status: 1, stderr: "blocked" })
                  : outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 {}\n` }),
              );
            },
          },
          () => Promise.reject(new Error("primary offline build error")),
        ),
      );
      expect(msgBothFailed).toContain("primary offline build error");
      expect(msgBothFailed).toContain("outbound-deny cleanup failed after primary error");
      expect(msgBothFailed).toContain("Remove-NetFirewallRule denied");
    });

    it("fails strictly without touching firewall when the pre-isolation control is unreachable", function* () {
      let calledPowerShell = false;
      let dirRemoved = false;

      const message = yield* expectRejection(() =>
        withOutboundDenySession(
          {
            platform: "win32",
            hostTarget: "x86_64-pc-windows-msvc",
            bunExecutable: sharedBun,
            expectedBunVersion: "1.5.0",
            workRoot,
            cwd: "C:\\RunnerTemp\\checkout",
            probeEnv: { PATH: "C:\\Windows\\System32" },
            localLoopbackProbeUrl: "http://127.0.0.1:45123/",
            hostEnv: { GITHUB_ACTIONS: "true", SystemRoot: "C:\\Windows" },
            ruleName,
            copyPrivateBun: () => Promise.resolve(),
            removePrivateBunDir: () => {
              dirRemoved = true;
              return Promise.resolve();
            },
            runCommand: (call) => {
              if (call.command === powershell) {
                calledPowerShell = true;
                return Promise.resolve(outcome(call));
              }
              if (call.argv[0] === "--version") {
                return Promise.resolve(outcome(call, { stdout: "1.5.0\n" }));
              }
              return Promise.resolve(outcome(call, { status: 1, stderr: "network unreachable" }));
            },
          },
          () => Promise.resolve(),
        ),
      );

      expect(message).toContain("pre-isolation reachable external network control failed");
      expect(calledPowerShell).toBe(false);
      expect(dirRemoved).toBe(true);
    });

    it("reports missing capability and cleans up when New-NetFirewallRule fails or denial is not enforced", function* () {
      let removeCalled = false;
      let dirRemoved = false;

      // Case A: New-NetFirewallRule fails (non-admin / MpsSvc disabled).
      const createFailMsg = yield* expectRejection(() =>
        withOutboundDenySession(
          {
            platform: "win32",
            hostTarget: "x86_64-pc-windows-msvc",
            bunExecutable: sharedBun,
            expectedBunVersion: "1.5.0",
            workRoot,
            cwd: "C:\\RunnerTemp\\checkout",
            probeEnv: { PATH: "C:\\Windows\\System32" },
            localLoopbackProbeUrl: "http://127.0.0.1:45123/",
            hostEnv: { GITHUB_ACTIONS: "true", SystemRoot: "C:\\Windows" },
            ruleName,
            copyPrivateBun: () => Promise.resolve(),
            removePrivateBunDir: () => {
              dirRemoved = true;
              return Promise.resolve();
            },
            registerProcessCleanup: () => () => {},
            runCommand: (call) => {
              if (call.command === powershell) {
                const script = call.argv[call.argv.length - 1] ?? "";
                if (script.includes("New-NetFirewallRule")) {
                  return Promise.resolve(outcome(call, { status: 1, stderr: "Access is denied." }));
                }
                if (script.includes("Remove-NetFirewallRule")) {
                  removeCalled = true;
                  return Promise.resolve(outcome(call));
                }
              }
              if (call.argv[0] === "--version") {
                return Promise.resolve(outcome(call, { stdout: "1.5.0\n" }));
              }
              return Promise.resolve(
                outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 {}\n` }),
              );
            },
          },
          () => Promise.resolve(),
        ),
      );
      expect(createFailMsg).toContain("missing OS outbound-deny capability on Windows");
      expect(createFailMsg).toContain("Access is denied.");
      expect(removeCalled).toBe(true);
      expect(dirRemoved).toBe(true);

      // Case B: New-NetFirewallRule succeeds, but Windows Firewall is disabled so denied fetch still succeeds.
      removeCalled = false;
      dirRemoved = false;
      let inspectedProfiles = false;
      const notEnforcedMsg = yield* expectRejection(() =>
        withOutboundDenySession(
          {
            platform: "win32",
            hostTarget: "x86_64-pc-windows-msvc",
            bunExecutable: sharedBun,
            expectedBunVersion: "1.5.0",
            workRoot,
            cwd: "C:\\RunnerTemp\\checkout",
            probeEnv: { PATH: "C:\\Windows\\System32" },
            localLoopbackProbeUrl: "http://127.0.0.1:45123/",
            hostEnv: { GITHUB_ACTIONS: "true", SystemRoot: "C:\\Windows" },
            ruleName,
            copyPrivateBun: () => Promise.resolve(),
            removePrivateBunDir: () => {
              dirRemoved = true;
              return Promise.resolve();
            },
            registerProcessCleanup: () => () => {},
            runCommand: (call) => {
              if (call.command === powershell) {
                const script = call.argv[call.argv.length - 1] ?? "";
                if (script.includes("Get-NetFirewallProfile")) {
                  inspectedProfiles = true;
                  return Promise.resolve(
                    outcome(call, { stdout: '[{"Name":"Public","Enabled":false}]' }),
                  );
                }
                if (script.includes("Remove-NetFirewallRule")) {
                  removeCalled = true;
                }
                return Promise.resolve(outcome(call));
              }
              if (call.argv[0] === "--version") {
                return Promise.resolve(outcome(call, { stdout: "1.5.0\n" }));
              }
              // External fetch still returns 200 even after New-NetFirewallRule!
              return Promise.resolve(
                outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 {}\n` }),
              );
            },
          },
          () => Promise.resolve(),
        ),
      );
      expect(notEnforcedMsg).toContain("missing OS outbound-deny enforcement on Windows");
      expect(notEnforcedMsg).toContain('"Enabled":false');
      expect(inspectedProfiles).toBe(true);
      expect(removeCalled).toBe(true);
      expect(dirRemoved).toBe(true);
    });
  });

  describe("Linux unshare availability and privileged host-user fallback", () => {
    const linuxBun = "/home/runner/.bun/bin/bun";

    it("uses unprivileged unshare --user --map-root-user --net when permitted", function* () {
      let wrapped: ReturnType<OutboundDenySession["wrapBunCommand"]> | undefined;
      let mechanism = "";

      yield* until(
        withOutboundDenySession(
          {
            platform: "linux",
            hostTarget: "x86_64-unknown-linux-gnu",
            bunExecutable: linuxBun,
            expectedBunVersion: "1.5.0",
            workRoot: "/tmp/xmd-driver",
            cwd: "/tmp/xmd-driver/checkout",
            probeEnv: { PATH: "/usr/bin:/bin" },
            localLoopbackProbeUrl: "http://127.0.0.1:41234/",
            uid: 1001,
            gid: 127,
            groups: [127, 999],
            runCommand: (call) => {
              if (call.command === "unshare") {
                expect(call.argv.slice(0, 4)).toEqual(["--user", "--map-root-user", "--net", "--"]);
                if (call.argv[5] === "--version") {
                  return Promise.resolve(outcome(call, { stdout: "1.5.0\n" }));
                }
                return Promise.resolve(
                  outcome(call, { status: 1, stderr: "Unable to connect (ENETUNREACH)" }),
                );
              }
              expect(call.command).toBe(linuxBun);
              return Promise.resolve(
                outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 probe-ok\n` }),
              );
            },
          },
          (session) => {
            mechanism = session.mechanism;
            wrapped = session.wrapBunCommand(["--no-install", "scripts/build-bun.ts"], {
              BUN_INSTALL_CACHE_DIR: "/tmp/empty",
            });
            return Promise.resolve();
          },
        ),
      );

      expect(mechanism).toBe("Linux unshare --user --map-root-user --net");
      expect(wrapped).toEqual({
        command: "unshare",
        argv: [
          "--user",
          "--map-root-user",
          "--net",
          "--",
          linuxBun,
          "--no-install",
          "scripts/build-bun.ts",
        ],
        env: { BUN_INSTALL_CACHE_DIR: "/tmp/empty" },
      });
    });

    it("falls back to sudo -n unshare --net with setpriv host-user restore when AppArmor blocks userns", function* () {
      let wrapped: ReturnType<OutboundDenySession["wrapBunCommand"]> | undefined;
      let mechanism = "";

      yield* until(
        withOutboundDenySession(
          {
            platform: "linux",
            hostTarget: "x86_64-unknown-linux-gnu",
            bunExecutable: linuxBun,
            expectedBunVersion: "1.5.0",
            workRoot: "/tmp/xmd-driver",
            cwd: "/tmp/xmd-driver/checkout",
            probeEnv: { PATH: "/usr/bin:/bin", HOME: "/tmp/home" },
            localLoopbackProbeUrl: "http://127.0.0.1:41234/",
            hostEnv: { PATH: "/usr/local/sbin:/usr/local/bin:/usr/sbin:/usr/bin:/sbin:/bin" },
            uid: 1001,
            gid: 127,
            groups: [127, 4],
            runCommand: (call) => {
              if (call.command === "unshare") {
                return Promise.resolve(
                  outcome(call, {
                    status: 1,
                    stderr: "unshare: write failed /proc/self/uid_map: Operation not permitted",
                  }),
                );
              }
              if (call.command === "sudo") {
                expect(call.argv.slice(0, 9)).toEqual([
                  "-n",
                  "--",
                  "unshare",
                  "--net",
                  "--",
                  "setpriv",
                  "--reuid=1001",
                  "--regid=127",
                  "--groups=127,4",
                ]);
                expect(call.argv).toContain("/usr/bin/env");
                expect(call.argv).toContain("-i");
                expect(call.argv).toContain("HOME=/tmp/home");
                const tail = call.argv[call.argv.length - 1] ?? "";
                if (tail.includes("process.getuid()")) {
                  return Promise.resolve(outcome(call, { stdout: "1.5.0 1001:127\n" }));
                }
                return Promise.resolve(
                  outcome(call, { status: 1, stderr: "Unable to connect (ENETUNREACH)" }),
                );
              }
              return Promise.resolve(
                outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 probe-ok\n` }),
              );
            },
          },
          (session) => {
            mechanism = session.mechanism;
            wrapped = session.wrapBunCommand(["--no-install", "scripts/build-bun.ts"], {
              BUN_INSTALL_CACHE_DIR: "/tmp/empty",
              PATH: "/usr/bin:/bin",
            });
            return Promise.resolve();
          },
        ),
      );

      expect(mechanism).toContain(
        "sudo -n unshare --net with setpriv host-user restore (1001:127)",
      );
      expect(wrapped?.command).toBe("sudo");
      expect(wrapped?.argv).toContain("BUN_INSTALL_CACHE_DIR=/tmp/empty");
      expect(wrapped?.argv.slice(-3)).toEqual([linuxBun, "--no-install", "scripts/build-bun.ts"]);
    });

    it("uses direct unshare --net when already running as root", function* () {
      let wrapped: ReturnType<OutboundDenySession["wrapBunCommand"]> | undefined;
      yield* until(
        withOutboundDenySession(
          {
            platform: "linux",
            hostTarget: "aarch64-unknown-linux-gnu",
            bunExecutable: linuxBun,
            expectedBunVersion: "1.5.0",
            workRoot: "/tmp/xmd-driver",
            cwd: "/tmp/xmd-driver/checkout",
            probeEnv: { PATH: "/usr/bin:/bin" },
            localLoopbackProbeUrl: "http://127.0.0.1:41234/",
            uid: 0,
            gid: 0,
            groups: [],
            runCommand: (call) => {
              if (call.command === "unshare") {
                expect(call.argv.slice(0, 2)).toEqual(["--net", "--"]);
                if (call.argv[3] === "--version") {
                  return Promise.resolve(outcome(call, { stdout: "1.5.0\n" }));
                }
                return Promise.resolve(outcome(call, { status: 1, stderr: "ENETUNREACH" }));
              }
              return Promise.resolve(
                outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 probe-ok\n` }),
              );
            },
          },
          (session) => {
            wrapped = session.wrapBunCommand(["--no-install", "scripts/build-bun.ts"], {});
            return Promise.resolve();
          },
        ),
      );
      expect(wrapped?.command).toBe("unshare");
      expect(wrapped?.argv.slice(0, 3)).toEqual(["--net", "--", linuxBun]);
    });

    it("fails strictly with both diagnostics when neither unshare path is available or uid restore fails", function* () {
      const bothFailedMsg = yield* expectRejection(() =>
        withOutboundDenySession(
          {
            platform: "linux",
            hostTarget: "x86_64-unknown-linux-gnu",
            bunExecutable: linuxBun,
            expectedBunVersion: "1.5.0",
            workRoot: "/tmp/xmd-driver",
            cwd: "/tmp/xmd-driver/checkout",
            probeEnv: { PATH: "/usr/bin:/bin" },
            localLoopbackProbeUrl: "http://127.0.0.1:41234/",
            uid: 1001,
            gid: 127,
            groups: [],
            runCommand: (call) => {
              if (call.command === "unshare") {
                return Promise.resolve(outcome(call, { status: 1, stderr: "userns restricted" }));
              }
              return Promise.resolve(
                outcome(call, { status: 1, stderr: "sudo: a password is required" }),
              );
            },
          },
          () => Promise.resolve(),
        ),
      );
      expect(bothFailedMsg).toContain("missing OS outbound-deny capability on Linux");
      expect(bothFailedMsg).toContain("userns restricted");
      expect(bothFailedMsg).toContain("sudo: a password is required");

      // Refuses if privileged fallback reports root (0:0) instead of restoring original uid:gid.
      const wrongUidMsg = yield* expectRejection(() =>
        withOutboundDenySession(
          {
            platform: "linux",
            hostTarget: "x86_64-unknown-linux-gnu",
            bunExecutable: linuxBun,
            expectedBunVersion: "1.5.0",
            workRoot: "/tmp/xmd-driver",
            cwd: "/tmp/xmd-driver/checkout",
            probeEnv: { PATH: "/usr/bin:/bin" },
            localLoopbackProbeUrl: "http://127.0.0.1:41234/",
            uid: 1001,
            gid: 127,
            groups: [],
            runCommand: (call) => {
              if (call.command === "unshare") {
                return Promise.resolve(outcome(call, { status: 1, stderr: "EPERM" }));
              }
              return Promise.resolve(outcome(call, { stdout: "1.5.0 0:0\n" }));
            },
          },
          () => Promise.resolve(),
        ),
      );
      expect(wrongUidMsg).toContain("missing OS outbound-deny capability on Linux");
      expect(wrongUidMsg).toContain("1.5.0 0:0");
    });
  });

  describe("macOS (darwin) sandbox-exec and unsupported platforms", () => {
    const macBun = "/opt/bun/bin/bun";

    it("proves sandbox-exec liveness, control and denial, and rejects broken sandbox-exec", function* () {
      let wrapped: ReturnType<OutboundDenySession["wrapBunCommand"]> | undefined;
      yield* until(
        withOutboundDenySession(
          {
            platform: "darwin",
            hostTarget: "aarch64-apple-darwin",
            bunExecutable: macBun,
            expectedBunVersion: "1.5.0",
            workRoot: "/tmp/xmd-driver",
            cwd: "/tmp/xmd-driver/checkout",
            probeEnv: { PATH: "/usr/bin:/bin" },
            localLoopbackProbeUrl: "http://127.0.0.1:41234/",
            runCommand: (call) => {
              if (call.command === "/usr/bin/sandbox-exec") {
                expect(call.argv.slice(0, 2)).toEqual(["-p", MACOS_SANDBOX_PROFILE]);
                if (call.argv[3] === "--version") {
                  return Promise.resolve(outcome(call, { stdout: "1.5.0\n" }));
                }
                return Promise.resolve(
                  outcome(call, { status: 1, stderr: "Operation not permitted" }),
                );
              }
              return Promise.resolve(
                outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 probe-ok\n` }),
              );
            },
          },
          (session) => {
            wrapped = session.wrapBunCommand(["--no-install", "scripts/build-bun.ts"], {
              PATH: "/usr/bin:/bin",
            });
            return Promise.resolve();
          },
        ),
      );
      expect(wrapped).toEqual({
        command: "/usr/bin/sandbox-exec",
        argv: ["-p", MACOS_SANDBOX_PROFILE, macBun, "--no-install", "scripts/build-bun.ts"],
        env: { PATH: "/usr/bin:/bin" },
      });

      // Broken sandbox-exec must fail liveness rather than misreporting a failed wrapper as network denial.
      const brokenSandboxMsg = yield* expectRejection(() =>
        withOutboundDenySession(
          {
            platform: "darwin",
            hostTarget: "aarch64-apple-darwin",
            bunExecutable: macBun,
            expectedBunVersion: "1.5.0",
            workRoot: "/tmp/xmd-driver",
            cwd: "/tmp/xmd-driver/checkout",
            probeEnv: { PATH: "/usr/bin:/bin" },
            localLoopbackProbeUrl: "http://127.0.0.1:41234/",
            runCommand: (call) =>
              Promise.resolve(outcome(call, { status: 71, stderr: "sandbox-exec unavailable" })),
          },
          () => Promise.resolve(),
        ),
      );
      expect(brokenSandboxMsg).toContain("missing OS outbound-deny capability");
      expect(brokenSandboxMsg).toContain("sandbox-exec unavailable");

      // Unsupported platform fails strictly.
      const unsupportedMsg = yield* expectRejection(() =>
        withOutboundDenySession(
          {
            platform: "freebsd",
            hostTarget: "x86_64-unknown-freebsd",
            bunExecutable: "/usr/local/bin/bun",
            expectedBunVersion: "1.5.0",
            workRoot: "/tmp/xmd-driver",
            cwd: "/tmp/xmd-driver/checkout",
            probeEnv: { PATH: "/usr/bin:/bin" },
            localLoopbackProbeUrl: "http://127.0.0.1:41234/",
            runCommand: (call) => Promise.resolve(outcome(call)),
          },
          () => Promise.resolve(),
        ),
      );
      expect(unsupportedMsg).toContain("unsupported platform freebsd");
    });
  });
});
