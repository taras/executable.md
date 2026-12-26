import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { until } from "effection";
import type { Operation } from "effection";

import {
  DEFAULT_WINDOWS_OUTBOUND_PROBE_URL,
  isDisposableWindowsRunner,
  MACOS_SANDBOX_PROFILE,
  OUTBOUND_PROBE_MARKER,
  OUTBOUND_PROBE_NETWORK_ERROR_EXIT_CODE,
  OUTBOUND_PROBE_NETWORK_ERROR_MARKER,
  resolveWindowsProbeUrl,
  withOutboundDenySession,
} from "./bun-outbound-deny.ts";
import type {
  CommandExecOptions,
  CommandExecOutcome,
  OutboundDenyOptions,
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
    const defaultPrivateBunDir = `${workRoot}\\offline-bun`;
    const netsh = "C:\\Windows\\System32\\netsh.exe";
    const ruleName = "xmd-bun-offline-deny-test-1";

    interface WindowsFixtureOverrides {
      readonly workRoot?: string;
      readonly hostEnv?: Readonly<Record<string, string | undefined>>;
      readonly probeEnv?: Record<string, string>;
      readonly copyPrivateBun?: (source: string, destination: string) => Promise<string | void>;
      readonly removePrivateBunDir?: (dir: string) => Promise<void>;
      readonly onCall?: (call: CommandExecOptions) => void;
      readonly onNetshAdd?: (call: CommandExecOptions) => Promise<CommandExecOutcome>;
      readonly onNetshDelete?: (call: CommandExecOptions) => Promise<CommandExecOutcome>;
      readonly onNetshShow?: (call: CommandExecOptions) => Promise<CommandExecOutcome>;
      readonly onPreControl?: (call: CommandExecOptions) => Promise<CommandExecOutcome>;
      readonly onDeniedProbe?: (call: CommandExecOptions) => Promise<CommandExecOutcome>;
      readonly onActiveControl?: (call: CommandExecOptions) => Promise<CommandExecOutcome>;
      readonly onLoopback?: (call: CommandExecOptions) => Promise<CommandExecOutcome>;
    }

    function deniedNetworkOutcome(
      call: CommandExecOptions,
      stderr = `${OUTBOUND_PROBE_NETWORK_ERROR_MARKER} TypeError: Unable to connect (WSAEACCES)`,
    ): CommandExecOutcome {
      return outcome(call, {
        status: OUTBOUND_PROBE_NETWORK_ERROR_EXIT_CODE,
        stderr,
      });
    }

    function makeWindowsFixture(overrides: WindowsFixtureOverrides = {}) {
      const calls: CommandExecOptions[] = [];
      const copiedPairs: Array<[string, string]> = [];
      const removedDirs: string[] = [];
      const state = {
        ruleActive: false,
        ruleRemoved: false,
        inspectedProfiles: false,
        hookRegistered: 0,
        hookUnregistered: 0,
        activeControlChecks: 0,
      };

      const options: OutboundDenyOptions = {
        platform: "win32",
        hostTarget: "x86_64-pc-windows-msvc",
        bunExecutable: sharedBun,
        expectedBunVersion: "1.5.0",
        workRoot: overrides.workRoot ?? workRoot,
        cwd: "C:\\RunnerTemp\\checkout",
        probeEnv: overrides.probeEnv ?? { PATH: "C:\\Windows\\System32" },
        localLoopbackProbeUrl: "http://127.0.0.1:45123/",
        hostEnv: overrides.hostEnv ?? { GITHUB_ACTIONS: "true", SystemRoot: "C:\\Windows" },
        ruleName,
        copyPrivateBun: (src, dest) => {
          copiedPairs.push([src, dest]);
          return overrides.copyPrivateBun ? overrides.copyPrivateBun(src, dest) : Promise.resolve();
        },
        removePrivateBunDir: (dir) => {
          removedDirs.push(dir);
          return overrides.removePrivateBunDir
            ? overrides.removePrivateBunDir(dir)
            : Promise.resolve();
        },
        registerProcessCleanup: () => {
          state.hookRegistered += 1;
          return () => {
            state.hookUnregistered += 1;
          };
        },
        runCommand: (call) => {
          calls.push(call);
          overrides.onCall?.(call);
          if (call.command === netsh) {
            if (call.argv[2] === "add") {
              const result = overrides.onNetshAdd
                ? overrides.onNetshAdd(call)
                : Promise.resolve(outcome(call, { stdout: "Ok.\r\n" }));
              return result.then((res) => {
                if (res.status === 0 && res.signal === null && !res.timedOut) {
                  state.ruleActive = true;
                }
                return res;
              });
            }
            if (call.argv[2] === "delete") {
              state.ruleActive = false;
              state.ruleRemoved = true;
              return overrides.onNetshDelete
                ? overrides.onNetshDelete(call)
                : Promise.resolve(outcome(call, { stdout: "Deleted 1 rule(s).\r\nOk.\r\n" }));
            }
            if (call.argv[1] === "show") {
              state.inspectedProfiles = true;
              return overrides.onNetshShow
                ? overrides.onNetshShow(call)
                : Promise.resolve(
                    outcome(call, { stdout: "Public Profile Settings:\r\nState OFF\r\n" }),
                  );
            }
          }
          if (call.argv[0] === "--version") {
            return Promise.resolve(outcome(call, { stdout: "1.5.0\n" }));
          }
          const evalCode = call.argv[call.argv.length - 1] ?? "";
          if (evalCode.includes("127.0.0.1:45123")) {
            return overrides.onLoopback
              ? overrides.onLoopback(call)
              : Promise.resolve(
                  outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 probe-ok\n` }),
                );
          }
          if (evalCode.includes(DEFAULT_WINDOWS_OUTBOUND_PROBE_URL)) {
            if (!state.ruleActive) {
              return overrides.onPreControl
                ? overrides.onPreControl(call)
                : Promise.resolve(outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 {}\n` }));
            }
            if (call.command === sharedBun) {
              state.activeControlChecks += 1;
              return overrides.onActiveControl
                ? overrides.onActiveControl(call)
                : Promise.resolve(outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 {}\n` }));
            }
            return overrides.onDeniedProbe
              ? overrides.onDeniedProbe(call)
              : Promise.resolve(deniedNetworkOutcome(call));
          }
          return Promise.resolve(outcome(call, { status: 1, stderr: "unexpected call" }));
        },
      };

      return { options, calls, copiedPairs, removedDirs, state };
    }

    it("refuses without copying or calling netsh on a shared Windows host", function* () {
      const fixture = makeWindowsFixture({ hostEnv: { SystemRoot: "C:\\Windows" } });
      const message = yield* expectRejection(() =>
        withOutboundDenySession(fixture.options, () => Promise.resolve()),
      );
      expect(message).toContain("disposable Windows runners");
      expect(message).toContain("shared host");
      expect(fixture.copiedPairs).toHaveLength(0);
      expect(fixture.removedDirs).toHaveLength(0);
      expect(fixture.calls).toHaveLength(0);
    });

    it("scopes firewall deny via netsh to a canonical private Bun copy, preserves minimal netsh env without leaking secrets, proves control+denial+active-control+loopback, and cleans up in finally", function* () {
      const shortWorkRoot = "C:\\Users\\RUNNER~1\\AppData\\Local\\Temp\\xmd-bun-setup-driver-abc";
      const canonicalPrivateBunDir =
        "C:\\Users\\runneradmin\\AppData\\Local\\Temp\\xmd-bun-setup-driver-abc\\offline-bun";
      const canonicalPrivateBunExe = `${canonicalPrivateBunDir}\\bun.exe`;
      let observedSession: OutboundDenySession | undefined;
      let wrappedReplay: ReturnType<OutboundDenySession["wrapBunCommand"]> | undefined;

      const fixture = makeWindowsFixture({
        workRoot: shortWorkRoot,
        probeEnv: { PATH: "C:\\Windows\\System32", BUN_INSTALL_CACHE_DIR: "C:\\Temp\\cache" },
        hostEnv: {
          GITHUB_ACTIONS: "true",
          GITHUB_TOKEN: "ghs_must_not_leak",
          HTTP_PROXY: "http://proxy.invalid:8080",
          BUN_INSTALL_CACHE_DIR: "C:\\host\\bun-cache",
          LOCALAPPDATA: "C:\\Users\\runneradmin\\AppData\\Local",
          ProgramFiles: "C:\\Program Files",
          Path: "C:\\Windows\\System32;C:\\Windows",
          SystemRoot: "C:\\Windows",
          SystemDrive: "C:",
          windir: "C:\\Windows",
          ComSpec: "C:\\Windows\\System32\\cmd.exe",
          PATHEXT: ".COM;.EXE;.BAT;.CMD",
          TEMP: "C:\\Users\\runneradmin\\AppData\\Local\\Temp",
          TMP: "C:\\Users\\runneradmin\\AppData\\Local\\Temp",
          USERPROFILE: "C:\\Users\\runneradmin",
        },
        copyPrivateBun: () => Promise.resolve(`\\\\?\\${canonicalPrivateBunExe}`),
        onCall: (call) => {
          if (call.command === netsh) {
            expect(call.env).toEqual({
              Path: "C:\\Windows\\System32;C:\\Windows",
              SystemRoot: "C:\\Windows",
              SystemDrive: "C:",
              windir: "C:\\Windows",
              ComSpec: "C:\\Windows\\System32\\cmd.exe",
              PATHEXT: ".COM;.EXE;.BAT;.CMD",
              TEMP: "C:\\Users\\runneradmin\\AppData\\Local\\Temp",
              TMP: "C:\\Users\\runneradmin\\AppData\\Local\\Temp",
              USERPROFILE: "C:\\Users\\runneradmin",
            });
            if (call.argv[2] === "add") {
              expect(call.argv).toEqual([
                "advfirewall",
                "firewall",
                "add",
                "rule",
                `name=${ruleName}`,
                "dir=out",
                "action=block",
                `program=${canonicalPrivateBunExe}`,
                "profile=any",
                "enable=yes",
              ]);
              expect(call.timeoutMs).toBeLessThanOrEqual(30_000);
            } else if (call.argv[2] === "delete") {
              expect(call.argv).toEqual([
                "advfirewall",
                "firewall",
                "delete",
                "rule",
                `name=${ruleName}`,
              ]);
              expect(call.timeoutMs).toBeLessThanOrEqual(15_000);
            }
          } else if (call.argv[0] === "--version") {
            expect(call.command).toBe(canonicalPrivateBunExe);
          }
        },
        onDeniedProbe: (call) => {
          expect(call.command).toBe(canonicalPrivateBunExe);
          const script = call.argv[call.argv.length - 1] ?? "";
          expect(script).toContain(OUTBOUND_PROBE_NETWORK_ERROR_MARKER);
          expect(script).toContain(`process.exit(${OUTBOUND_PROBE_NETWORK_ERROR_EXIT_CODE})`);
          return Promise.resolve(deniedNetworkOutcome(call));
        },
        onActiveControl: (call) => {
          expect(call.command).toBe(sharedBun);
          expect(fixture.state.ruleActive).toBe(true);
          return Promise.resolve(outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 {}\n` }));
        },
        onLoopback: (call) => {
          expect(call.command).toBe(sharedBun);
          expect(fixture.state.ruleActive).toBe(true);
          return Promise.resolve(
            outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 probe-ok\n` }),
          );
        },
      });

      yield* until(
        withOutboundDenySession(fixture.options, (session) => {
          observedSession = session;
          expect(fixture.state.ruleActive).toBe(true);
          wrappedReplay = session.wrapBunCommand(
            ["--no-install", "scripts/setup-bun-deps.ts", "--offline"],
            { BUN_INSTALL_CACHE_DIR: "C:\\Temp\\warm" },
          );
          return Promise.resolve();
        }),
      );

      expect(fixture.copiedPairs).toEqual([[sharedBun, `${shortWorkRoot}\\offline-bun\\bun.exe`]]);
      expect(observedSession?.platform).toBe("win32");
      expect(observedSession?.effectiveBunExecutable).toBe(canonicalPrivateBunExe);
      expect(observedSession?.controlTarget).toBe(DEFAULT_WINDOWS_OUTBOUND_PROBE_URL);
      expect(observedSession?.loopbackVerified).toBe(true);
      expect(fixture.state.activeControlChecks).toBe(1);
      expect(wrappedReplay).toEqual({
        command: canonicalPrivateBunExe,
        argv: ["--no-install", "scripts/setup-bun-deps.ts", "--offline"],
        env: { BUN_INSTALL_CACHE_DIR: "C:\\Temp\\warm" },
      });
      // Cleanup ran in finally: firewall rule removed, private Bun dir deleted, hook unregistered.
      expect(fixture.state.ruleActive).toBe(false);
      expect(fixture.state.ruleRemoved).toBe(true);
      expect(fixture.removedDirs).toEqual([canonicalPrivateBunDir]);
      expect(fixture.state.hookRegistered).toBe(1);
      expect(fixture.state.hookUnregistered).toBe(1);
      expect(fixture.calls.some((call) => call.command.toLowerCase().includes("powershell"))).toBe(
        false,
      );
    });

    it("cleans up firewall rule and private copy independently when the offline body throws, preserving primary error", function* () {
      const clean = makeWindowsFixture({
        hostEnv: { XMD_BUN_DISPOSABLE_WINDOWS_FIREWALL: "1", SystemRoot: "C:\\Windows" },
      });
      const msgCleanDispose = yield* expectRejection(() =>
        withOutboundDenySession(clean.options, () =>
          Promise.reject(new Error("primary offline build error")),
        ),
      );
      expect(msgCleanDispose).toBe("primary offline build error");
      expect(clean.state.ruleRemoved).toBe(true);
      expect(clean.removedDirs).toEqual([defaultPrivateBunDir]);

      // Nonzero netsh delete still removes private dir and appends cleanup failure after primary error.
      const deleteFailed = makeWindowsFixture({
        onNetshDelete: (call) =>
          Promise.resolve(
            outcome(call, {
              status: 1,
              stdout: "The requested operation requires elevation (Run as administrator).",
            }),
          ),
      });
      const msgDeleteFailed = yield* expectRejection(() =>
        withOutboundDenySession(deleteFailed.options, () =>
          Promise.reject(new Error("primary offline build error")),
        ),
      );
      expect(msgDeleteFailed).toContain("primary offline build error");
      expect(msgDeleteFailed).toContain("outbound-deny cleanup failed after primary error");
      expect(msgDeleteFailed).toContain("requires elevation");
      expect(deleteFailed.removedDirs).toEqual([defaultPrivateBunDir]);

      // Rejecting runCommand during rule removal still removes private dir and reports both cleanup failures.
      const deleteRejected = makeWindowsFixture({
        onNetshDelete: () => Promise.reject(new Error("spawn netsh ENOENT")),
        removePrivateBunDir: () => Promise.reject(new Error("EACCES unlink private dir")),
      });
      const msgDeleteRejected = yield* expectRejection(() =>
        withOutboundDenySession(deleteRejected.options, () =>
          Promise.reject(new Error("primary offline build error")),
        ),
      );
      expect(msgDeleteRejected).toContain("primary offline build error");
      expect(msgDeleteRejected).toContain("outbound-deny cleanup failed after primary error");
      expect(msgDeleteRejected).toContain("spawn netsh ENOENT");
      expect(msgDeleteRejected).toContain("EACCES unlink private dir");
      expect(deleteRejected.removedDirs).toEqual([defaultPrivateBunDir]);
    });

    it("cleans up owned scratch without touching firewall on copy/canonicalization or pre-isolation control failure", function* () {
      const preControlFail = makeWindowsFixture({
        onPreControl: (call) =>
          Promise.resolve(outcome(call, { status: 1, stderr: "network unreachable" })),
      });
      const preControlMsg = yield* expectRejection(() =>
        withOutboundDenySession(preControlFail.options, () => Promise.resolve()),
      );
      expect(preControlMsg).toContain("pre-isolation reachable external network control failed");
      expect(preControlFail.calls.some((call) => call.command === netsh)).toBe(false);
      expect(preControlFail.removedDirs).toEqual([defaultPrivateBunDir]);

      // Copy succeeds then canonicalization (realpath) fails: owned scratch is still removed and cleanup errors are not swallowed.
      const copyFail = makeWindowsFixture({
        copyPrivateBun: () => Promise.reject(new Error("ENOENT realpath after copy")),
      });
      const copyFailMsg = yield* expectRejection(() =>
        withOutboundDenySession(copyFail.options, () => Promise.resolve()),
      );
      expect(copyFailMsg).toBe("ENOENT realpath after copy");
      expect(copyFail.calls.some((call) => call.command === netsh)).toBe(false);
      expect(copyFail.removedDirs).toEqual([defaultPrivateBunDir]);

      const copyAndCleanupFail = makeWindowsFixture({
        copyPrivateBun: () => Promise.reject(new Error("ENOENT realpath after copy")),
        removePrivateBunDir: () => Promise.reject(new Error("EBUSY scratch dir")),
      });
      const copyAndCleanupMsg = yield* expectRejection(() =>
        withOutboundDenySession(copyAndCleanupFail.options, () => Promise.resolve()),
      );
      expect(copyAndCleanupMsg).toContain("ENOENT realpath after copy");
      expect(copyAndCleanupMsg).toContain("outbound-deny cleanup failed after primary error");
      expect(copyAndCleanupMsg).toContain("EBUSY scratch dir");
      expect(copyAndCleanupFail.removedDirs).toEqual([defaultPrivateBunDir]);
    });

    it("reports missing capability or enforcement failure and cleans up across ambiguous denied-probe outcomes and active-rule outages", function* () {
      // Case A: netsh add rule fails and defensive delete confirms the rule was never created.
      const createFail = makeWindowsFixture({
        onNetshAdd: (call) =>
          Promise.resolve(outcome(call, { status: 1, stdout: "Access is denied.\r\n" })),
        onNetshDelete: (call) =>
          Promise.resolve(
            outcome(call, { status: 1, stdout: "No rules match the specified criteria.\r\n" }),
          ),
      });
      const createFailMsg = yield* expectRejection(() =>
        withOutboundDenySession(createFail.options, () => Promise.resolve()),
      );
      expect(createFailMsg).toContain("missing OS outbound-deny capability on Windows");
      expect(createFailMsg).toContain("Access is denied.");
      expect(createFailMsg).not.toContain("outbound-deny cleanup failed after primary error");
      expect(createFail.state.ruleRemoved).toBe(true);
      expect(createFail.removedDirs).toEqual([defaultPrivateBunDir]);

      // Case B: netsh add rule succeeds, but Windows Firewall is disabled so denied fetch still succeeds.
      const notEnforced = makeWindowsFixture({
        onNetshShow: (call) => {
          expect(call.argv).toEqual(["advfirewall", "show", "allprofiles", "state"]);
          return Promise.resolve(
            outcome(call, { stdout: "Public Profile Settings:\r\nState OFF\r\n" }),
          );
        },
        onDeniedProbe: (call) =>
          Promise.resolve(outcome(call, { stdout: `${OUTBOUND_PROBE_MARKER} 200 {}\n` })),
      });
      const notEnforcedMsg = yield* expectRejection(() =>
        withOutboundDenySession(notEnforced.options, () => Promise.resolve()),
      );
      expect(notEnforcedMsg).toContain("missing OS outbound-deny enforcement on Windows");
      expect(notEnforcedMsg).toContain("State OFF");
      expect(notEnforced.state.inspectedProfiles).toBe(true);
      expect(notEnforced.state.ruleRemoved).toBe(true);
      expect(notEnforced.removedDirs).toEqual([defaultPrivateBunDir]);

      // Case C: watchdog, signal, opaque child crash/syntax failure, wrong exit code, and HTTP non-OK
      // must NOT be accepted as proof of firewall denial.
      const ambiguousCases: ReadonlyArray<{
        readonly label: string;
        readonly overrides: Partial<CommandExecOutcome>;
        readonly expectedFragment: string;
      }> = [
        {
          label: "process watchdog expiration",
          overrides: {
            status: OUTBOUND_PROBE_NETWORK_ERROR_EXIT_CODE,
            timedOut: true,
            stderr: `${OUTBOUND_PROBE_NETWORK_ERROR_MARKER} timed out`,
          },
          expectedFragment: "timedOut=true",
        },
        {
          label: "signal termination",
          overrides: {
            status: null,
            signal: "SIGKILL",
            stderr: `${OUTBOUND_PROBE_NETWORK_ERROR_MARKER} killed`,
          },
          expectedFragment: "signal=SIGKILL",
        },
        {
          label: "opaque child crash or syntax error",
          overrides: {
            status: 1,
            stderr: "SyntaxError: Unexpected token",
          },
          expectedFragment: "SyntaxError: Unexpected token",
        },
        {
          label: "marker without dedicated exit code",
          overrides: {
            status: 1,
            stderr: `${OUTBOUND_PROBE_NETWORK_ERROR_MARKER} wrong exit`,
          },
          expectedFragment: "exit=1",
        },
        {
          label: "reachable HTTP non-OK response",
          overrides: {
            status: 2,
            stderr: "HTTP 503: Service Unavailable",
          },
          expectedFragment: "HTTP 503: Service Unavailable",
        },
      ];
      for (const ambiguous of ambiguousCases) {
        const probeFixture = makeWindowsFixture({
          onDeniedProbe: (call) => Promise.resolve(outcome(call, ambiguous.overrides)),
        });
        const msg = yield* expectRejection(() =>
          withOutboundDenySession(probeFixture.options, () => Promise.resolve()),
        );
        expect(msg).toContain("missing OS outbound-deny enforcement on Windows");
        expect(msg).toContain(ambiguous.expectedFragment);
        expect(probeFixture.state.ruleRemoved).toBe(true);
        expect(probeFixture.removedDirs).toEqual([defaultPrivateBunDir]);
      }

      // Case D: denied probe fails cleanly, but original Bun also cannot reach the external URL
      // while the rule is active — cannot distinguish firewall denial from a transient external outage.
      const outageFixture = makeWindowsFixture({
        onActiveControl: (call) => Promise.resolve(deniedNetworkOutcome(call)),
      });
      const outageMsg = yield* expectRejection(() =>
        withOutboundDenySession(outageFixture.options, () => Promise.resolve()),
      );
      expect(outageMsg).toContain(
        "active-rule reachable external network control failed via original Bun",
      );
      expect(outageMsg).toContain("transient external outage");
      expect(outageFixture.state.ruleRemoved).toBe(true);
      expect(outageFixture.removedDirs).toEqual([defaultPrivateBunDir]);
    });

    it("discriminates absent-rule cleanup from opaque exit-1, permission, timeout, and post-create cleanup failures", function* () {
      // Positive control: create times out, defensive delete confirms absent rule within bounded timeout.
      let removeTimeoutMs = 0;
      const timedOutAbsent = makeWindowsFixture({
        hostEnv: { GITHUB_ACTIONS: "true", windir: "C:\\Windows" },
        onNetshAdd: (call) => Promise.resolve(outcome(call, { status: 1, timedOut: true })),
        onNetshDelete: (call) => {
          removeTimeoutMs = call.timeoutMs;
          return Promise.resolve(
            outcome(call, { status: 1, stdout: "No rules match the specified criteria.\r\n" }),
          );
        },
      });
      const timedOutAbsentMsg = yield* expectRejection(() =>
        withOutboundDenySession(timedOutAbsent.options, () => Promise.resolve()),
      );
      expect(timedOutAbsentMsg).toContain("windows-rule-create");
      expect(timedOutAbsentMsg).toContain("timedOut=true");
      expect(timedOutAbsentMsg).not.toContain("outbound-deny cleanup failed after primary error");
      expect(removeTimeoutMs).toBeGreaterThan(0);
      expect(removeTimeoutMs).toBeLessThanOrEqual(15_000);
      expect(timedOutAbsent.removedDirs).toEqual([defaultPrivateBunDir]);

      // Negative control 1: create times out AND defensive delete exits 1 with empty diagnostics.
      const silentExit1 = makeWindowsFixture({
        onNetshAdd: (call) => Promise.resolve(outcome(call, { status: 1, timedOut: true })),
        onNetshDelete: (call) =>
          Promise.resolve(outcome(call, { status: 1, stdout: "", stderr: "" })),
      });
      const silentExit1Msg = yield* expectRejection(() =>
        withOutboundDenySession(silentExit1.options, () => Promise.resolve()),
      );
      expect(silentExit1Msg).toContain("windows-rule-create");
      expect(silentExit1Msg).toContain("outbound-deny cleanup failed after primary error");
      expect(silentExit1Msg).toContain("windows-rule-remove");
      expect(silentExit1.removedDirs).toEqual([defaultPrivateBunDir]);

      // Negative control 2: create times out AND defensive delete times out on stripped hostEnv.
      const timedOutCleanup = makeWindowsFixture({
        hostEnv: { GITHUB_ACTIONS: "true" },
        onNetshAdd: (call) => Promise.resolve(outcome(call, { status: 1, timedOut: true })),
        onNetshDelete: (call) =>
          Promise.resolve(
            outcome(call, {
              status: 1,
              timedOut: true,
              stdout: "No rules match the specified criteria.\r\n",
            }),
          ),
      });
      const timedOutCleanupMsg = yield* expectRejection(() =>
        withOutboundDenySession(timedOutCleanup.options, () => Promise.resolve()),
      );
      expect(timedOutCleanupMsg).toContain("windows-rule-create");
      expect(timedOutCleanupMsg).toContain("outbound-deny cleanup failed after primary error");
      expect(timedOutCleanupMsg).toContain("windows-rule-remove");
      expect(timedOutCleanupMsg).toContain("timedOut=true");
      expect(timedOutCleanup.removedDirs).toEqual([defaultPrivateBunDir]);

      // Negative control 3: rule creation SUCCEEDED, then teardown reports "No rules match".
      const vanishedAfterCreate = makeWindowsFixture({
        onNetshDelete: (call) =>
          Promise.resolve(
            outcome(call, { status: 1, stdout: "No rules match the specified criteria.\r\n" }),
          ),
      });
      const vanishedAfterCreateMsg = yield* expectRejection(() =>
        withOutboundDenySession(vanishedAfterCreate.options, () => Promise.resolve()),
      );
      expect(vanishedAfterCreateMsg).toContain(
        `failed to remove Windows firewall rule ${ruleName}`,
      );
      expect(vanishedAfterCreateMsg).toContain("No rules match the specified criteria.");
      expect(vanishedAfterCreate.removedDirs).toEqual([defaultPrivateBunDir]);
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
