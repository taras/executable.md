import { L as readWindowsEnvValue, R as resolveInstalledExecutable, _ as PROCESS_HELPER_MAX_BUFFER_BYTES, k as runTimedExecFile, v as PROCESS_HELPER_TIMEOUT_MS, x as isChildProcessRunning } from "./agent-registry-a37d3da6.js";
import fs from "node:fs";
import path from "node:path";
import fs$1 from "node:fs/promises";
import os from "node:os";
import { withTempFile } from "@openclaw/fs-safe/advanced";
import { setTimeout as setTimeout$1 } from "node:timers/promises";
import { createHash, randomInt } from "node:crypto";
import { isHardlinkFallbackError } from "@openclaw/fs-safe/durability";
import { acquireFileLock } from "@openclaw/fs-safe/file-lock";
import { Worker } from "node:worker_threads";
// src/errors.ts
var AcpxOperationalError = class extends Error {
	outputCode;
	detailCode;
	origin;
	retryable;
	acp;
	outputAlreadyEmitted;
	constructor(message, options) {
		super(message, options);
		this.name = new.target.name;
		this.outputCode = options?.outputCode;
		this.detailCode = options?.detailCode;
		this.origin = options?.origin;
		this.retryable = options?.retryable;
		this.acp = options?.acp;
		this.outputAlreadyEmitted = options?.outputAlreadyEmitted;
	}
};
var SessionNotFoundError = class extends AcpxOperationalError {
	sessionId;
	constructor(sessionId) {
		super(`Session not found: ${sessionId}`);
		this.sessionId = sessionId;
	}
};
var SessionResolutionError = class extends AcpxOperationalError {};
/** Best-effort description of which launch path was missing when spawn failed with ENOENT. */
function spawnEnoentHint(context) {
	try {
		if (!fs.statSync(context.cwd, { throwIfNoEntry: false })?.isDirectory()) return `Working directory is unavailable: ${context.cwd}. `;
		if (resolveInstalledExecutable(context.command, context)) return "";
		if (path.parse(context.command).dir.length > 0) return `Executable path could not be resolved: ${path.resolve(context.cwd, context.command)}. `;
		return (process.platform === "win32" ? readWindowsEnvValue(context.env, "PATH") : context.env.PATH) === void 0 ? "" : `No runnable executable named ${JSON.stringify(context.command)} was found on the child PATH. `;
	} catch {
		return "";
	}
}
/**
* Prefixes a spawn ENOENT or ENOTDIR with the launch path that was missing.
* Other errors pass through unchanged.
*/
function describeSpawnEnoent(error, prefix, context) {
	const spawnError = error;
	if (!(error instanceof Error) || spawnError.code !== "ENOENT" && spawnError.code !== "ENOTDIR" || !spawnError.syscall?.startsWith("spawn")) return error;
	const hint = spawnEnoentHint({
		...context,
		command: spawnError.path ?? context.command
	});
	const described = new Error(`${prefix}${hint}${error.message}`, { cause: error });
	return Object.assign(described, {
		code: spawnError.code,
		errno: spawnError.errno,
		syscall: spawnError.syscall,
		path: spawnError.path
	});
}
var AgentSpawnError = class extends AcpxOperationalError {
	agentCommand;
	constructor(agentCommand, cause, context) {
		const spawnCode = cause instanceof Error ? cause.code : void 0;
		const spawnEnoent = spawnCode === "ENOENT";
		const missingLaunchPath = spawnEnoent || spawnCode === "ENOTDIR";
		const hint = missingLaunchPath && context ? spawnEnoentHint(context) : "";
		const message = missingLaunchPath ? `Failed to spawn agent command: ${agentCommand}. ${hint}The agent process could not start because a required executable, interpreter, working directory, or other launch path was not found. Check the command, effective PATH, and working directory, or verify the custom agent's configured argv.` : `Failed to spawn agent command: ${agentCommand}`;
		super(message, {
			cause: cause instanceof Error ? cause : void 0,
			...spawnEnoent ? { detailCode: "AGENT_SPAWN_ENOENT" } : {}
		});
		this.agentCommand = agentCommand;
	}
};
var AgentStartupError = class extends AcpxOperationalError {
	agentCommand;
	exitCode;
	signal;
	stderrSummary;
	constructor(params) {
		const exitSummary = `exit=${params.exitCode ?? "null"}, signal=${params.signal ?? "null"}`;
		const stderrSuffix = typeof params.stderrSummary === "string" && params.stderrSummary.trim().length > 0 ? `: ${params.stderrSummary.trim()}` : "";
		super(`ACP agent exited before initialize completed (${exitSummary})${stderrSuffix}`, {
			cause: params.cause instanceof Error ? params.cause : void 0,
			outputCode: "RUNTIME",
			detailCode: "AGENT_STARTUP_FAILED",
			origin: "acp"
		});
		this.agentCommand = params.agentCommand;
		this.exitCode = params.exitCode;
		this.signal = params.signal;
		this.stderrSummary = params.stderrSummary?.trim() || void 0;
	}
};
var AgentDisconnectedError = class extends AcpxOperationalError {
	reason;
	exitCode;
	signal;
	constructor(reason, exitCode, signal, options) {
		super(`ACP agent disconnected during request (${reason}, exit=${exitCode ?? "null"}, signal=${signal ?? "null"})`, {
			outputCode: "RUNTIME",
			detailCode: "AGENT_DISCONNECTED",
			origin: "acp",
			...options
		});
		this.reason = reason;
		this.exitCode = exitCode;
		this.signal = signal;
	}
};
var UnsupportedPromptContentError = class extends AcpxOperationalError {
	constructor(message) {
		super(message, {
			outputCode: "USAGE",
			detailCode: "UNSUPPORTED_PROMPT_CONTENT",
			origin: "acp"
		});
	}
};
var SessionResumeRequiredError = class extends AcpxOperationalError {
	constructor(message, options) {
		super(message, {
			outputCode: "RUNTIME",
			detailCode: "SESSION_RESUME_REQUIRED",
			origin: "acp",
			retryable: true,
			...options
		});
	}
};
var GeminiAcpStartupTimeoutError = class extends AcpxOperationalError {
	constructor(message, options) {
		super(message, {
			outputCode: "TIMEOUT",
			detailCode: "GEMINI_ACP_STARTUP_TIMEOUT",
			origin: "acp",
			...options
		});
	}
};
var SessionModeReplayError = class extends AcpxOperationalError {
	constructor(message, options) {
		super(message, {
			outputCode: "RUNTIME",
			detailCode: "SESSION_MODE_REPLAY_FAILED",
			origin: "acp",
			...options
		});
	}
};
var SessionModelReplayError = class extends AcpxOperationalError {
	constructor(message, options) {
		super(message, {
			outputCode: "RUNTIME",
			detailCode: "SESSION_MODEL_REPLAY_FAILED",
			origin: "acp",
			...options
		});
	}
};
var SessionConfigOptionReplayError = class extends AcpxOperationalError {
	constructor(message, options) {
		super(message, {
			outputCode: "RUNTIME",
			detailCode: "SESSION_CONFIG_OPTION_REPLAY_FAILED",
			origin: "acp",
			...options
		});
	}
};
var ClaudeAcpSessionCreateTimeoutError = class extends AcpxOperationalError {
	constructor(message, options) {
		super(message, {
			outputCode: "TIMEOUT",
			detailCode: "CLAUDE_ACP_SESSION_CREATE_TIMEOUT",
			origin: "acp",
			...options
		});
	}
};
var CopilotAcpUnsupportedError = class extends AcpxOperationalError {
	constructor(message, options) {
		super(message, {
			outputCode: "RUNTIME",
			detailCode: "COPILOT_ACP_UNSUPPORTED",
			origin: "acp",
			...options
		});
	}
};
var AuthPolicyError = class extends AcpxOperationalError {
	constructor(message, options) {
		super(message, {
			outputCode: "RUNTIME",
			detailCode: "AUTH_REQUIRED",
			origin: "acp",
			...options
		});
	}
};
var QueueConnectionError = class extends AcpxOperationalError {};
var QueueProtocolError = class extends AcpxOperationalError {};
var PermissionDeniedError = class extends AcpxOperationalError {};
var PermissionPromptUnavailableError = class extends AcpxOperationalError {
	constructor(message = "Permission prompt unavailable in non-interactive mode") {
		super(message);
	}
};
// src/types.ts
const EXIT_CODES = {
	SUCCESS: 0,
	ERROR: 1,
	USAGE: 2,
	TIMEOUT: 3,
	NO_SESSION: 4,
	PERMISSION_DENIED: 5,
	INTERRUPTED: 130
};
const OUTPUT_FORMATS = [
	"text",
	"json",
	"quiet"
];
const PERMISSION_MODES = [
	"approve-all",
	"approve-reads",
	"deny-all"
];
const AUTH_POLICIES = ["skip", "fail"];
const NON_INTERACTIVE_PERMISSION_POLICIES = ["deny", "fail"];
const PERMISSION_POLICY_ACTIONS = [
	"approve",
	"deny",
	"escalate"
];
const OUTPUT_ERROR_CODES = [
	"NO_SESSION",
	"TIMEOUT",
	"PERMISSION_DENIED",
	"PERMISSION_PROMPT_UNAVAILABLE",
	"EXEC_DISABLED",
	"RUNTIME",
	"USAGE"
];
const OUTPUT_ERROR_ORIGINS = [
	"cli",
	"runtime",
	"queue",
	"acp"
];
const SESSION_RECORD_SCHEMA = "acpx.session.v1";
// src/process-liveness.ts
function isProcessAlive(pid) {
	if (!pid || !Number.isInteger(pid) || pid <= 0 || pid === process.pid) return false;
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
}
function isProcessDefinitelyDead(pid) {
	if (!pid || !Number.isSafeInteger(pid) || pid <= 0 || pid === process.pid) return false;
	try {
		process.kill(pid, 0);
		return false;
	} catch (error) {
		return error.code === "ESRCH";
	}
}
// src/perf-metrics.ts
const counters = /* @__PURE__ */ new Map();
const gauges = /* @__PURE__ */ new Map();
const timings = /* @__PURE__ */ new Map();
function hrNow() {
	return process.hrtime.bigint();
}
function durationMs(start) {
	return Number(process.hrtime.bigint() - start) / 1e6;
}
function roundMetric(value) {
	return Number(value.toFixed(3));
}
function incrementPerfCounter(name, delta = 1) {
	counters.set(name, (counters.get(name) ?? 0) + delta);
}
function setPerfGauge(name, value) {
	gauges.set(name, value);
}
function recordPerfDuration(name, durationMsValue) {
	const next = timings.get(name) ?? {
		count: 0,
		totalMs: 0,
		maxMs: 0
	};
	next.count += 1;
	next.totalMs += durationMsValue;
	next.maxMs = Math.max(next.maxMs, durationMsValue);
	timings.set(name, next);
}
async function measurePerf(name, run) {
	const startedAt = hrNow();
	try {
		return await run();
	} finally {
		recordPerfDuration(name, durationMs(startedAt));
	}
}
function startPerfTimer(name) {
	const startedAt = hrNow();
	return () => {
		const elapsedMs = durationMs(startedAt);
		recordPerfDuration(name, elapsedMs);
		return elapsedMs;
	};
}
function getPerfMetricsSnapshot() {
	return {
		counters: Object.fromEntries(counters.entries()),
		gauges: Object.fromEntries(gauges.entries()),
		timings: Object.fromEntries([...timings.entries()].map(([name, bucket]) => [name, {
			count: bucket.count,
			totalMs: roundMetric(bucket.totalMs),
			maxMs: roundMetric(bucket.maxMs)
		}]))
	};
}
function resetPerfMetrics() {
	counters.clear();
	gauges.clear();
	timings.clear();
}
function formatPerfMetric(name, durationMsValue) {
	return `${name}=${roundMetric(durationMsValue)}ms`;
}
// src/process-identity.ts
const IDENTITY_QUERY_TIMEOUT_MS$1 = 2e3;
const LINUX_PROCESS_QUERY = `
  const fs = require('node:fs');
  const { parentPort, workerData } = require('node:worker_threads');
  const [targetPid, observerPid, requiredPids] = parentPort ? workerData :
    [process.argv[1], process.argv[2], JSON.parse(process.argv[3] || '[]')];
  if (!parentPort && process.ppid !== Number(observerPid)) process.exit(1);
  const timeNamespace = (pid) => {
    try { return fs.readlinkSync('/proc/' + pid + '/ns/time'); }
    catch (error) {
      if (error.code === 'ENOENT') return 'unsupported';
      throw error;
    }
  };
  const prefix = (name, size) => {
    const file = fs.openSync(name, 'r');
    try {
      const buffer = Buffer.alloc(size);
      const bytesRead = fs.readSync(file, buffer, 0, size, 0);
      return buffer.subarray(0, bytesRead).toString('base64');
    } finally { fs.closeSync(file); }
  };
  const targets = () => {
    if (targetPid !== 'all') {
      try { return { targetStat: fs.readFileSync('/proc/' + targetPid + '/stat', 'utf8') }; }
      catch { return { targetStat: null }; }
    }
    const required = new Set(requiredPids);
    const pids = new Set(fs.readdirSync('/proc').filter(pid => /^[1-9][0-9]*$/.test(pid)));
    for (const pid of required) pids.add(String(pid));
    const processStats = [];
    let bytes = 0;
    for (const pid of [...pids].sort((a, b) => Number(a) - Number(b))) {
      let stat;
      try { stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8'); }
      catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ESRCH') continue;
        if (!required.has(Number(pid)) && (error.code === 'EACCES' || error.code === 'EPERM')) continue;
        throw error;
      }
      bytes += Buffer.byteLength(JSON.stringify(stat)) + 1;
      if (bytes > ${PROCESS_HELPER_MAX_BUFFER_BYTES} - 8192) throw new Error('Process table exceeds its byte limit');
      processStats.push(stat);
    }
    return { processStats, auxv: prefix('/proc/self/auxv', 4096), elf: prefix('/proc/self/exe', 6) };
  };
  try {
    const output = JSON.stringify({
      bootId: fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(),
      pidNamespace: fs.readlinkSync('/proc/self/ns/pid'),
      timeNamespace: timeNamespace('self'),
      observerPidNamespace: fs.readlinkSync('/proc/' + observerPid + '/ns/pid'),
      observerTimeNamespace: timeNamespace(observerPid),
      helperPid: process.pid, selfStat: fs.readFileSync('/proc/self/stat', 'utf8'), ...targets(),
    });
    if (parentPort) parentPort.postMessage(output);
    else process.stdout.write(output);
  } catch { process.exitCode = 1; }
`;
const POSIX_MONTHS = [
	"Jan",
	"Feb",
	"Mar",
	"Apr",
	"May",
	"Jun",
	"Jul",
	"Aug",
	"Sep",
	"Oct",
	"Nov",
	"Dec"
];
let ownIdentity;
let ownIdentityPending;
function parseProcessBirthIdentity(raw) {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return;
	const identity = raw;
	if (identity.kind === "linux-proc") return parseLinuxIdentity(identity);
	if (identity.kind !== "posix-lstart" && identity.kind !== "windows-creation") return;
	if (!isCanonicalBirth(identity.value, identity.kind)) return;
	return {
		kind: identity.kind,
		value: identity.value
	};
}
function isCanonicalBirth(value, kind) {
	if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3,7}Z$/.test(value) || !Number.isFinite(Date.parse(value))) return false;
	const canonical = new Date(value).toISOString();
	return canonical.slice(0, 19) === value.slice(0, 19) && (kind === "posix-lstart" ? value === canonical && value.endsWith(".000Z") : /\.\d{7}Z$/.test(value));
}
function parseLinuxScope(raw) {
	const { bootId, pidNamespace, timeNamespace } = raw;
	if (typeof bootId !== "string" || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(bootId) || typeof pidNamespace !== "string" || !/^pid:\[[1-9]\d*\]$/.test(pidNamespace) || !isTimeNamespace(timeNamespace)) return;
	return {
		bootId,
		pidNamespace,
		timeNamespace
	};
}
function isTimeNamespace(value) {
	return typeof value === "string" && (value === "unsupported" || /^time:\[[1-9]\d*\]$/.test(value));
}
function isStartTicks(value) {
	return typeof value === "string" && /^(?:0|[1-9]\d*)$/.test(value);
}
function parseLinuxIdentity(raw) {
	const scope = parseLinuxScope(raw);
	if (!scope || !isStartTicks(raw.startTicks)) return;
	return {
		kind: "linux-proc",
		...scope,
		startTicks: raw.startTicks
	};
}
function compareLinuxScope(expected, observed) {
	if (expected.bootId !== observed.bootId) return "different";
	if (expected.pidNamespace !== observed.pidNamespace || expected.timeNamespace !== observed.timeNamespace) return "unknown";
	return "matching";
}
function compareLinuxIdentity(expected, observed) {
	const scope = compareLinuxScope(expected, observed);
	return scope === "matching" ? expected.startTicks === observed.startTicks ? "matching" : "different" : scope;
}
function compareProcessBirthIdentity(expected, observed) {
	if (!expected || expected.kind !== observed.kind) return "unknown";
	if (expected.kind === "linux-proc" && observed.kind === "linux-proc") return compareLinuxIdentity(expected, observed);
	if ("value" in expected && "value" in observed) return expected.value === observed.value ? "matching" : "different";
	return "unknown";
}
function parseLinuxStat(raw) {
	if (typeof raw !== "string") return;
	const prefix = /^(\d+) \(/.exec(raw);
	const close = raw.lastIndexOf(")");
	if (!prefix || close < 0) return;
	const pid = Number(prefix[1]);
	const fields = raw.slice(close + 2).trim().split(/\s+/u);
	const startTicks = fields[19];
	if (!isPositivePid(pid) || !isStartTicks(startTicks) || !/^[RSDTtKWPI]$/.test(fields[0])) return;
	const parentPid = Number(fields[1]);
	const groupPid = Number(fields[2]);
	return validProcessLinks(parentPid, groupPid) ? {
		pid,
		parentPid,
		groupPid,
		startTicks
	} : void 0;
}
function validProcessLinks(parentPid, groupPid) {
	return Number.isSafeInteger(parentPid) && parentPid >= 0 && Number.isSafeInteger(groupPid) && groupPid >= 0;
}
async function readLinuxQuery(pid, timeoutMs, requiredPids = []) {
	if (process.permission) {
		const output = await runTimedExecFile(process.execPath, [
			"--input-type=commonjs",
			"-e",
			LINUX_PROCESS_QUERY,
			String(pid),
			String(process.pid),
			JSON.stringify(requiredPids)
		], {
			timeoutMs,
			maxBufferBytes: pid === "all" ? PROCESS_HELPER_MAX_BUFFER_BYTES : 8192,
			env: {
				...process.env,
				NODE_OPTIONS: ""
			}
		});
		return JSON.parse(output);
	}
	const worker = new Worker(LINUX_PROCESS_QUERY, {
		eval: true,
		workerData: [
			String(pid),
			String(process.pid),
			requiredPids
		],
		execArgv: [],
		env: {
			...process.env,
			NODE_OPTIONS: ""
		}
	});
	let timer;
	const output = await new Promise((resolve, reject) => {
		timer = setTimeout(() => reject(/* @__PURE__ */ new Error("Linux process query timed out")), Math.max(1, Math.round(timeoutMs)));
		worker.once("message", (value) => {
			const maxBytes = pid === "all" ? PROCESS_HELPER_MAX_BUFFER_BYTES : 8192;
			if (typeof value !== "string" || Buffer.byteLength(value) > maxBytes) {
				reject(/* @__PURE__ */ new Error("Linux process query exceeds its byte limit"));
				return;
			}
			resolve(value);
		});
		worker.once("error", reject);
		worker.once("exit", () => reject(/* @__PURE__ */ new Error("Linux process query exited without a result")));
	}).finally(() => {
		clearTimeout(timer);
		worker.terminate();
		worker.unref();
	});
	return JSON.parse(output);
}
function verifiedLinuxScope(raw) {
	const scope = parseLinuxScope(raw);
	const self = parseLinuxStat(raw.selfStat);
	if (!scope || !self || self.pid !== raw.helperPid || scope.pidNamespace !== raw.observerPidNamespace || scope.timeNamespace !== raw.observerTimeNamespace) return;
	return scope;
}
async function readLinuxObservation(pid, timeoutMs) {
	const raw = await readLinuxQuery(pid, timeoutMs);
	const scope = verifiedLinuxScope(raw);
	if (!scope) return;
	const target = parseLinuxStat(raw.targetStat);
	return {
		scope,
		...target?.pid === pid ? { identity: {
			kind: "linux-proc",
			...scope,
			startTicks: target.startTicks
		} } : {}
	};
}
function linuxAuxv(raw) {
	if (typeof raw.elf !== "string" || typeof raw.auxv !== "string") throw new Error("Linux process clock is unavailable");
	const elf = Buffer.from(raw.elf, "base64");
	const auxv = Buffer.from(raw.auxv, "base64");
	if (elf.subarray(0, 4).toString("hex") !== "7f454c46" || ![1, 2].includes(elf[4]) || ![1, 2].includes(elf[5])) throw new Error("Linux process clock has an invalid ELF format");
	return {
		auxv,
		size: elf[4] === 1 ? 4 : 8,
		littleEndian: elf[5] === 1
	};
}
function linuxClockTicks(raw) {
	const { auxv, size, littleEndian } = linuxAuxv(raw);
	const word = (offset) => readAuxvWord(auxv, offset, size, littleEndian);
	for (let offset = 0; offset + size * 2 <= auxv.length; offset += size * 2) {
		const key = word(offset);
		if (key === 0n) break;
		if (key === 17n && word(offset + size) > 0n) return word(offset + size);
	}
	throw new Error("Linux process clock has no AT_CLKTCK");
}
function readAuxvWord(buffer, offset, size, littleEndian) {
	if (size === 8) return littleEndian ? buffer.readBigUInt64LE(offset) : buffer.readBigUInt64BE(offset);
	return BigInt(littleEndian ? buffer.readUInt32LE(offset) : buffer.readUInt32BE(offset));
}
async function readLinuxProcessTable(timeoutMs, requiredPids, pid) {
	const raw = await readLinuxQuery("all", timeoutMs, requiredPids);
	const scope = verifiedLinuxScope(raw);
	if (!scope || !Array.isArray(raw.processStats)) throw new Error("Linux process table scope is unverified");
	const clockTicksPerSecond = linuxClockTicks(raw);
	const table = /* @__PURE__ */ new Map();
	for (const value of raw.processStats) {
		const stat = parseLinuxStat(value);
		if (stat && (pid === void 0 || stat.pid === pid)) table.set(stat.pid, {
			pid: stat.pid,
			parentPid: stat.parentPid,
			groupPid: stat.groupPid,
			birth: {
				kind: "linux-proc",
				...scope,
				startTicks: stat.startTicks
			},
			clockTicksPerSecond
		});
	}
	return table;
}
function readLinuxExitClock() {
	let descriptor;
	try {
		descriptor = fs.openSync("/proc/uptime", "r");
		const buffer = Buffer.alloc(64);
		const bytes = fs.readSync(descriptor, buffer, 0, buffer.length, 0);
		const match = /^(\d+)\.(\d{2})\s/u.exec(buffer.toString("ascii", 0, bytes));
		return match ? {
			centiseconds: BigInt(match[1]) * 100n + BigInt(match[2]),
			timeNamespace: readOwnTimeNamespace()
		} : void 0;
	} catch {
		return;
	} finally {
		if (descriptor !== void 0) try {
			fs.closeSync(descriptor);
		} catch {}
	}
}
function readOwnTimeNamespace() {
	try {
		return fs.readlinkSync("/proc/self/ns/time");
	} catch (error) {
		if (error.code === "ENOENT") return "unsupported";
		throw error;
	}
}
function isPositivePid(pid) {
	return Number.isSafeInteger(pid) && pid > 0;
}
function windowsPowerShellPath() {
	const systemRoot = process.env.SystemRoot;
	if (!systemRoot || !path.win32.isAbsolute(systemRoot)) throw new Error("Windows system directory is unavailable");
	return path.win32.join(systemRoot, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
}
function windowsProcessQuery(pid) {
	return [
		"$ErrorActionPreference = 'Stop'",
		`Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId,CreationDate${pid === void 0 ? "" : ` -Filter 'ProcessId = ${pid}'`} | ForEach-Object {`,
		"if ($null -ne $_.CreationDate) {",
		"'{0} {1} 0 S {2}' -f $_.ProcessId,$_.ParentProcessId,$_.CreationDate.ToUniversalTime().ToString('o')",
		"}",
		"}"
	].join("\n");
}
function posixBirth(value) {
	const match = /^\w{3}\s+(\w{3})\s+(\d{1,2})\s+(\d{2}):(\d{2}):(\d{2})\s+(\d{4})$/.exec(value);
	if (!match) return;
	const month = POSIX_MONTHS.indexOf(match[1]);
	if (month < 0) return;
	const valueUtc = `${match[6]}-${String(month + 1).padStart(2, "0")}-${match[2].padStart(2, "0")}T${match[3]}:${match[4]}:${match[5]}.000Z`;
	return isCanonicalBirth(valueUtc, "posix-lstart") ? valueUtc : void 0;
}
function parseProcessTable(output) {
	const table = /* @__PURE__ */ new Map();
	for (const line of output.split("\n")) {
		const match = /^\s*(\d+)\s+(\d+)\s+(\d+)\s+(\S+)\s+(.+?)\s*$/.exec(line);
		if (!match || match[4].startsWith("Z")) continue;
		const pid = Number(match[1]);
		const birth = processTableBirth(match[5]);
		if (Number.isSafeInteger(pid) && pid > 0 && birth) table.set(pid, {
			pid,
			parentPid: Number(match[2]),
			groupPid: Number(match[3]),
			birth: processBirthIdentity(birth)
		});
	}
	return table;
}
function processTableBirth(value) {
	if (process.platform !== "win32") return posixBirth(value);
	return isCanonicalBirth(value, "windows-creation") ? value : void 0;
}
async function readProcessTable(timeoutMs, pid, requiredPids = []) {
	if (pid !== void 0 && (!Number.isSafeInteger(pid) || pid <= 0)) throw new Error("Process identity requires a positive PID");
	if (process.platform === "win32") return parseProcessTable(await runTimedExecFile(windowsPowerShellPath(), [
		"-NoLogo",
		"-NoProfile",
		"-NonInteractive",
		"-Command",
		windowsProcessQuery(pid)
	], {
		timeoutMs,
		windowsHide: true
	}));
	if (process.platform === "linux") return await readLinuxProcessTable(timeoutMs, requiredPids, pid);
	return parseProcessTable(await runTimedExecFile("ps", [
		...pid === void 0 ? ["-e"] : ["-p", String(pid)],
		"-o",
		"pid=,ppid=,pgid=,stat=,lstart="
	], {
		timeoutMs,
		env: {
			...process.env,
			LC_ALL: "C",
			TZ: "UTC"
		}
	}));
}
async function probeProcessIdentity(pid, timeoutMs = IDENTITY_QUERY_TIMEOUT_MS$1) {
	if (!isPositivePid(pid)) return { state: "unknown" };
	if (isProcessDefinitelyDead(pid)) return { state: "dead" };
	try {
		const identity = await readNativeIdentity(pid, timeoutMs);
		if (identity) return {
			state: "alive",
			identity
		};
	} catch {}
	return { state: isProcessDefinitelyDead(pid) ? "dead" : "unknown" };
}
async function readNativeIdentity(pid, timeoutMs) {
	if (process.platform === "linux") return (await readLinuxObservation(pid, timeoutMs))?.identity;
	return (await readProcessTable(timeoutMs, pid)).get(pid)?.birth;
}
function processBirthIdentity(value) {
	return {
		kind: process.platform === "win32" ? "windows-creation" : "posix-lstart",
		value
	};
}
function nativeIdentityKind() {
	if (process.platform === "linux") return "linux-proc";
	return process.platform === "win32" ? "windows-creation" : "posix-lstart";
}
function comparisonToIncarnation(comparison) {
	return comparison === "different" ? "gone" : comparison;
}
async function observeLinuxIncarnation(pid, expected, timeoutMs) {
	const observed = await readLinuxObservation(pid, timeoutMs).catch(() => void 0);
	if (!observed) return "unknown";
	const scope = compareLinuxScope(expected, observed.scope);
	if (scope !== "matching") return comparisonToIncarnation(scope);
	if (isProcessDefinitelyDead(pid)) return "gone";
	return observed.identity ? comparisonToIncarnation(compareProcessBirthIdentity(expected, observed.identity)) : "unknown";
}
async function observeProcessIncarnation(pid, expected, timeoutMs = IDENTITY_QUERY_TIMEOUT_MS$1) {
	if (!isPositivePid(pid)) return "unknown";
	if (expected?.kind === "linux-proc") return process.platform === "linux" ? await observeLinuxIncarnation(pid, expected, timeoutMs) : "unknown";
	if (expected && expected.kind !== nativeIdentityKind()) return "unknown";
	return await observeTimestampIncarnation(pid, expected, timeoutMs);
}
async function observeTimestampIncarnation(pid, expected, timeoutMs) {
	if (isProcessDefinitelyDead(pid)) return "gone";
	if (!expected) return "unknown";
	const observed = await probeProcessIdentity(pid, timeoutMs);
	if (observed.state === "dead") return "gone";
	return observed.state === "alive" ? comparisonToIncarnation(compareProcessBirthIdentity(expected, observed.identity)) : "unknown";
}
async function getOwnProcessIdentity() {
	if (ownIdentity) return ownIdentity;
	ownIdentityPending ??= probeProcessIdentity(process.pid).then((probe) => {
		if (probe.state === "alive") ownIdentity = probe.identity;
		return ownIdentity;
	}).finally(() => {
		ownIdentityPending = void 0;
	});
	return await ownIdentityPending;
}
// src/session/lock-owner.ts
const OBSERVATION_REUSE_MS = 1e3;
const IDENTITY_QUERY_TIMEOUT_MS = 1e3;
function lockOwnerPid(value) {
	if (!value || typeof value !== "object" || !("pid" in value)) return;
	const pid = value.pid;
	return typeof pid === "number" && Number.isSafeInteger(pid) && pid > 0 ? pid : void 0;
}
function canReuseObservation(preserved, pid, identity, fresh) {
	return !fresh && preserved?.pid === pid && compareProcessBirthIdentity(preserved.identity, identity) === "matching" && performance.now() - preserved.checkedAt < OBSERVATION_REUSE_MS;
}
async function createLockOwner(options = {}) {
	const { signal, capturedIdentity } = options;
	signal?.throwIfAborted();
	const processIdentity = capturedIdentity === void 0 ? await getOwnProcessIdentity() : capturedIdentity.processIdentity;
	signal?.throwIfAborted();
	let preserved;
	return {
		payload: {
			pid: process.pid,
			processIdentity
		},
		async hasExited(payload, fresh, signal) {
			signal?.throwIfAborted();
			const pid = lockOwnerPid(payload);
			if (!pid) return false;
			const identity = parseProcessBirthIdentity(payload.processIdentity);
			if (identity && canReuseObservation(preserved, pid, identity, fresh)) return false;
			const incarnation = await observeProcessIncarnation(pid, identity, IDENTITY_QUERY_TIMEOUT_MS);
			signal?.throwIfAborted();
			if (identity && incarnation !== "gone") preserved = {
				pid,
				identity,
				checkedAt: performance.now()
			};
			return incarnation === "gone";
		}
	};
}
// src/acp/process-descendants.ts
function hasStaleWindowsParent(identity, parent) {
	return identity.birth.kind === "windows-creation" && (parent?.birth.kind !== "windows-creation" || parent.birth.value > identity.birth.value);
}
function includeProcessDescendants(table, owned) {
	let expanded;
	do {
		expanded = false;
		for (const identity of table.values()) {
			if (hasStaleWindowsParent(identity, table.get(identity.parentPid))) continue;
			if (owned.has(identity.parentPid) && !owned.has(identity.pid)) {
				owned.add(identity.pid);
				expanded = true;
			}
		}
	} while (expanded);
}
/** Best-effort cleanup for descendants witnessed during this child launch. */
var ProcessDescendants = class {
	child;
	identities = /* @__PURE__ */ new Map();
	rootBirth;
	pending;
	retired = false;
	failedRootObservation = false;
	unresolvedOwnership = false;
	ownProcessGroup;
	captureGroupAfterExit;
	groupExitedAt;
	onRootExit = () => {
		this.groupExitedAt = process.platform === "linux" ? readLinuxExitClock() ?? null : Date.now();
	};
	constructor(child, options = {}) {
		this.child = child;
		this.ownProcessGroup = process.platform !== "win32" && Boolean(options.ownProcessGroup);
		this.captureGroupAfterExit = this.ownProcessGroup && isChildProcessRunning(child);
		if (this.ownProcessGroup) child.once("exit", this.onRootExit);
	}
	capture(timeoutMs = PROCESS_HELPER_TIMEOUT_MS) {
		if (this.retired) return Promise.resolve(true);
		this.pending ??= this.readSnapshot(timeoutMs).finally(() => {
			this.pending = void 0;
		});
		return this.pending;
	}
	async readSnapshot(timeoutMs) {
		const deadline = performance.now() + timeoutMs;
		const rootWasRunning = isChildProcessRunning(this.child);
		const captureRootGroup = rootWasRunning || this.captureGroupAfterExit;
		if (!rootWasRunning) this.captureGroupAfterExit = false;
		try {
			const table = await readProcessTable(timeoutMs, void 0, this.requiredSnapshotPids(rootWasRunning));
			if (!this.retired) {
				table.delete(1);
				table.delete(process.pid);
				this.refresh(table, captureRootGroup);
				if (this.captureGroupAfterExit && !isChildProcessRunning(this.child)) return await this.readSnapshot(Math.max(1, deadline - performance.now()));
			}
			return true;
		} catch {
			this.recordSnapshotFailure(captureRootGroup);
			return false;
		}
	}
	recordSnapshotFailure(captureRootGroup) {
		if (isChildProcessRunning(this.child)) {
			this.failedRootObservation = true;
			return;
		}
		if (captureRootGroup) this.unresolvedOwnership = true;
		this.captureGroupAfterExit = false;
	}
	requiredSnapshotPids(rootWasRunning) {
		return [...this.identities.keys(), ...rootWasRunning && this.child.pid ? [this.child.pid] : []];
	}
	refresh(table, rootWasRunning) {
		this.verifyScope(table);
		const owned = /* @__PURE__ */ new Set();
		for (const [pid, identity] of this.identities) {
			const observed = table.get(pid);
			if (observed && compareProcessBirthIdentity(identity.birth, observed.birth) === "matching") owned.add(pid);
		}
		this.includeRoot(table, owned);
		if (owned.has(this.child.pid ?? 0)) {
			this.failedRootObservation = false;
			this.unresolvedOwnership = false;
		}
		if (this.ownProcessGroup) this.includeProcessGroup(table, owned, rootWasRunning);
		includeProcessDescendants(table, owned);
		owned.delete(this.child.pid ?? 0);
		this.identities = new Map([...table].filter(([pid]) => owned.has(pid)));
	}
	verifyScope(table) {
		const expected = this.rootBirth ?? this.identities.values().next().value?.birth;
		const observation = table.values().next().value?.birth;
		if (expected && observation && compareProcessBirthIdentity(expected, observation) === "unknown") throw new Error("Descendant process scope changed");
	}
	includeRoot(table, owned) {
		const root = this.child.pid;
		const rootIdentity = root && table.get(root);
		if (rootIdentity && isChildProcessRunning(this.child)) {
			this.rootBirth ??= rootIdentity.birth;
			if (compareProcessBirthIdentity(this.rootBirth, rootIdentity.birth) === "matching") owned.add(rootIdentity.pid);
		}
	}
	includeProcessGroup(table, owned, rootWasRunning) {
		const root = this.child.pid;
		if (!root || !(rootWasRunning || [...owned].some((pid) => table.get(pid)?.groupPid === root))) return;
		this.unresolvedOwnership = !this.admitGroupMembers(table, owned, root);
		if (!this.unresolvedOwnership) this.failedRootObservation = false;
	}
	admitGroupMembers(table, owned, groupPid) {
		let verified = true;
		for (const identity of table.values()) {
			if (identity.groupPid !== groupPid) continue;
			const beforeExit = this.startedBeforeRootExit(identity);
			if (beforeExit === void 0) verified = false;
			else if (beforeExit) owned.add(identity.pid);
		}
		return verified;
	}
	startedBeforeRootExit(identity) {
		const cutoff = this.groupExitedAt;
		if (cutoff === void 0) return true;
		if (cutoff === null) return;
		if (identity.birth.kind !== "linux-proc") return typeof cutoff === "number" ? Date.parse(identity.birth.value) <= cutoff : void 0;
		if (typeof cutoff === "number" || identity.birth.timeNamespace !== cutoff.timeNamespace || !identity.clockTicksPerSecond) return;
		return BigInt(identity.birth.startTicks) * 100n < (cutoff.centiseconds + 1n) * identity.clockTicksPerSecond;
	}
	async signal(signal, timeoutMs) {
		if (!await this.capture(timeoutMs) || this.retired) return;
		for (const pid of this.identities.keys()) try {
			process.kill(pid, signal);
		} catch {}
	}
	hasTrackedProcesses() {
		return this.identities.size > 0;
	}
	hasUnresolvedOwnership() {
		return this.unresolvedOwnership || !this.ownProcessGroup && this.failedRootObservation && !isChildProcessRunning(this.child);
	}
	async waitForExit(timeoutMs) {
		const deadline = performance.now() + timeoutMs;
		do {
			if (!await this.capture(Math.max(1, deadline - performance.now()))) return false;
			if (this.identities.size === 0) return true;
			await setTimeout$1(Math.min(100, Math.max(0, deadline - performance.now())));
		} while (performance.now() < deadline);
		return false;
	}
	retire() {
		this.retired = true;
		this.child.off("exit", this.onRootExit);
		this.identities.clear();
	}
};
// src/session/queue/paths.ts
function shortHash(value, length) {
	return createHash("sha256").update(value).digest("hex").slice(0, length);
}
function queueKeyForSession(sessionId) {
	return shortHash(sessionId, 24);
}
function queueBaseDir(homeDir = os.homedir()) {
	return path.join(homeDir, ".acpx", "queues");
}
function queueSocketBaseDir(homeDir = os.homedir()) {
	if (process.platform === "win32") return;
	return path.join("/tmp", `acpx-${shortHash(homeDir, 10)}`);
}
function queueLockFilePath(sessionId, homeDir = os.homedir()) {
	return path.join(queueBaseDir(homeDir), `${queueKeyForSession(sessionId)}.lock`);
}
function queueSocketPath(sessionId, homeDir = os.homedir()) {
	const key = queueKeyForSession(sessionId);
	if (process.platform === "win32") return `\\\\.\\pipe\\acpx-${key}`;
	return path.join(queueSocketBaseDir(homeDir) ?? "/tmp", `${key}.sock`);
}
// src/session/queue/retirement-receipt.ts
const MAX_RETIREMENT_MEMBERS = 4096;
const MAX_RETIREMENT_BYTES = 1048576;
function hasQueueRetirementReceipt(value) {
	return value !== null && typeof value === "object" && Object.hasOwn(value, "retirement");
}
function parseWitness(raw) {
	if (!raw || typeof raw !== "object") return;
	const value = raw;
	const processIdentity = parseProcessBirthIdentity(value.processIdentity);
	if (typeof value.pid !== "number" || !Number.isSafeInteger(value.pid) || value.pid <= 1 || processIdentity?.kind !== "windows-creation") return;
	return {
		pid: value.pid,
		processIdentity
	};
}
function parseQueueRetirementReceipt(raw, owner) {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
	const value = raw;
	const root = parseReceiptRoot(value, owner);
	if (!root) return null;
	const descendants = parseDescendants(value.descendants, root.pid);
	if (!descendants) return null;
	try {
		if (Buffer.byteLength(JSON.stringify(raw)) > MAX_RETIREMENT_BYTES) return null;
	} catch {
		return null;
	}
	return {
		ownerGeneration: owner.ownerGeneration,
		root,
		descendants
	};
}
function parseReceiptRoot(value, owner) {
	const root = parseWitness(value.root);
	if (!root || root.pid !== owner.pid || value.ownerGeneration !== owner.ownerGeneration || compareProcessBirthIdentity(owner.processIdentity, root.processIdentity) !== "matching") return;
	return root;
}
function parseDescendants(raw, rootPid) {
	if (!Array.isArray(raw) || raw.length >= MAX_RETIREMENT_MEMBERS) return;
	const pids = /* @__PURE__ */ new Set([rootPid]);
	const witnesses = [];
	for (const value of raw) {
		const witness = parseWitness(value);
		if (!witness || pids.has(witness.pid)) return;
		pids.add(witness.pid);
		witnesses.push(witness);
	}
	return witnesses;
}
function queueRetirementIncomplete() {
	return new QueueConnectionError("Queue-owner descendant cleanup is incomplete or unverified. Its lease was retained. Retry cleanup with updated clients and process-query access; do not remove the lease while recorded processes may remain.", {
		detailCode: "QUEUE_OWNER_RETIREMENT_INCOMPLETE",
		origin: "queue",
		retryable: true
	});
}
function retirementTimeRemaining(deadline, maximumMs = 2e3) {
	const remaining = deadline - performance.now();
	if (remaining <= 0) throw queueRetirementIncomplete();
	return Math.min(maximumMs, remaining);
}
async function readRetirementSnapshot(deadline) {
	if (process.platform !== "win32") throw queueRetirementIncomplete();
	return await readProcessTable(retirementTimeRemaining(deadline)).catch(() => {
		throw queueRetirementIncomplete();
	});
}
function observeRetirementSnapshot(witness, table) {
	if (process.platform !== "win32" || !isWindowsRetirementIdentity(witness.processIdentity)) return "unknown";
	const observed = table?.get(witness.pid);
	const comparison = observed ? compareProcessBirthIdentity(witness.processIdentity, observed.birth) : "unknown";
	if (comparison === "different" || isProcessDefinitelyDead(witness.pid)) return "gone";
	return witness.pid === process.pid ? "unknown" : comparison;
}
function isWindowsRetirementIdentity(identity) {
	return identity === void 0 || identity.kind === "windows-creation";
}
function captureQueueRetirementReceipt(owner, previous, rootRunning, snapshot) {
	const root = parseWitness({
		pid: owner.pid,
		processIdentity: owner.processIdentity
	});
	if (!root || process.platform !== "win32") throw queueRetirementIncomplete();
	const saved = previous ? previous.descendants : [];
	const table = new Map(snapshot);
	const owned = matchingSnapshotPids(table, rootRunning ? [root, ...saved] : saved);
	if (rootRunning && !owned.has(root.pid)) throw queueRetirementIncomplete();
	table.delete(1);
	table.delete(process.pid);
	includeProcessDescendants(table, owned);
	owned.delete(root.pid);
	const receipt = {
		ownerGeneration: owner.ownerGeneration,
		root,
		descendants: unsettledSnapshotWitnesses(snapshot, mergeSnapshotDescendants(table, owned, saved))
	};
	if (!parseQueueRetirementReceipt(receipt, owner)) throw queueRetirementIncomplete();
	return receipt;
}
function unsettledSnapshotWitnesses(table, witnesses) {
	return witnesses.filter((witness) => {
		const observed = table.get(witness.pid);
		return !observed || compareProcessBirthIdentity(witness.processIdentity, observed.birth) !== "different";
	});
}
function matchingSnapshotPids(table, witnesses) {
	const owned = /* @__PURE__ */ new Set();
	for (const witness of witnesses) {
		const observed = table.get(witness.pid);
		if (observed && compareProcessBirthIdentity(witness.processIdentity, observed.birth) === "matching") owned.add(witness.pid);
	}
	return owned;
}
function mergeSnapshotDescendants(table, owned, saved) {
	const descendants = new Map(saved.map((witness) => [witness.pid, witness]));
	for (const pid of owned) {
		const observed = table.get(pid);
		if (observed) descendants.set(pid, {
			pid,
			processIdentity: observed.birth
		});
	}
	return [...descendants.values()];
}
async function observeRetirementWitness(witness, deadline) {
	if (witness.pid === process.pid) throw queueRetirementIncomplete();
	return await observeProcessIncarnation(witness.pid, witness.processIdentity, retirementTimeRemaining(deadline));
}
async function assertQueueRetirementComplete(receipt, deadline) {
	if (receipt === null) throw queueRetirementIncomplete();
	const witnesses = receipt?.descendants ?? [];
	if (witnesses.length === 0) return;
	const live = witnesses.filter((witness) => observeRetirementSnapshot(witness, void 0) !== "gone");
	const table = live.length > 0 ? await readRetirementSnapshot(deadline) : void 0;
	for (const witness of live) if (observeRetirementSnapshot(witness, table) !== "gone") throw queueRetirementIncomplete();
}
// src/session/queue/lease-mutation.ts
const GUARD_WAIT_MS = 2e3;
const localMutations = /* @__PURE__ */ new Map();
var QueueLeaseGuardSettlementError = class extends QueueConnectionError {
	constructor(errors) {
		super("Queue lease guard settlement failed; cleanup remains retryable", {
			detailCode: "QUEUE_LEASE_GUARD_SETTLEMENT_FAILED",
			origin: "queue",
			retryable: false,
			cause: new AggregateError(errors, "Queue lease mutation and settlement errors")
		});
	}
};
async function canonicalLeasePath(sessionId) {
	const requested = queueLockFilePath(sessionId);
	try {
		return path.join(await fs$1.realpath(path.dirname(requested)), path.basename(requested));
	} catch (error) {
		if (error.code === "ENOENT") return path.resolve(requested);
		throw error;
	}
}
async function acquireGuard(lockPath, owner) {
	return await acquireFileLock(lockPath, {
		managerKey: "acpx.queue-lease-mutation",
		lockPath: `${lockPath}.guard`,
		staleMs: 1e400,
		timeoutMs: GUARD_WAIT_MS,
		retry: {
			minTimeout: 5,
			maxTimeout: 15,
			factor: 1,
			randomize: false
		},
		staleRecovery: "remove-if-unchanged",
		payload: () => owner.payload,
		shouldReclaim: ({ payload }) => owner.hasExited(payload),
		shouldRemoveStaleLock: ({ payload }) => owner.hasExited(payload, true)
	});
}
function matchesReservation(value, expected) {
	if (!value || typeof value !== "object") return false;
	const record = value;
	return record.pid === expected.pid && record.sessionId === expected.sessionId && record.ownerGeneration === expected.ownerGeneration;
}
async function rollbackReservation(lockPath, expected) {
	try {
		if (!(await fs$1.lstat(lockPath)).isFile()) return;
		const raw = await fs$1.readFile(lockPath, "utf8");
		let value;
		try {
			value = JSON.parse(raw);
		} catch {
			return;
		}
		if (matchesReservation(value, expected) && !hasQueueRetirementReceipt(value)) await fs$1.unlink(lockPath);
	} catch (error) {
		if (error.code !== "ENOENT") throw error;
	}
}
async function settleReceipt(lockPath, receipt) {
	if (receipt.reservation) {
		if (!await receipt.guard.verifyStillHeld()) {
			await receipt.guard.release();
			receipt.guard = await acquireGuard(lockPath, receipt.owner);
		}
		await rollbackReservation(lockPath, receipt.reservation);
		receipt.reservation = void 0;
	}
	await receipt.guard.release();
}
async function settleFailedGuard(lockPath, state) {
	const failed = state.failed;
	if (!failed) return;
	try {
		await settleReceipt(lockPath, failed);
		if (state.failed === failed) state.failed = void 0;
	} catch (error) {
		throw new QueueLeaseGuardSettlementError([error]);
	}
}
async function locallySerialized(lockPath, run) {
	let state = localMutations.get(lockPath);
	if (!state) {
		state = { tail: Promise.resolve() };
		localMutations.set(lockPath, state);
	}
	const current = state;
	const operation = current.tail.then(async () => await run(current));
	const tail = operation.then(() => {}, () => {});
	current.tail = tail;
	try {
		return await operation;
	} finally {
		if (current.tail === tail && !current.failed && localMutations.get(lockPath) === current) localMutations.delete(lockPath);
	}
}
async function settlePendingQueueLeaseGuard(sessionId) {
	if (localMutations.size === 0) return;
	const lockPath = await canonicalLeasePath(sessionId);
	if (!localMutations.has(lockPath)) return;
	await locallySerialized(lockPath, async (state) => await settleFailedGuard(lockPath, state));
}
async function withQueueLeaseMutation(sessionId, mutate, options = {}) {
	const { reservation, capturedIdentity } = options;
	await fs$1.mkdir(path.dirname(queueLockFilePath(sessionId)), {
		recursive: true,
		mode: 448
	});
	const lockPath = await canonicalLeasePath(sessionId);
	const expected = reservation ? {
		pid: reservation.pid,
		sessionId: reservation.sessionId,
		ownerGeneration: reservation.ownerGeneration
	} : void 0;
	const publishedReservation = () => reservation?.published ? expected : void 0;
	return await locallySerialized(lockPath, async (state) => {
		await settleFailedGuard(lockPath, state);
		const owner = await createLockOwner({ capturedIdentity });
		const guard = await acquireGuard(lockPath, owner);
		let outcome;
		try {
			outcome = {
				ok: true,
				value: await mutate()
			};
		} catch (error) {
			outcome = {
				ok: false,
				error
			};
		}
		const published = publishedReservation();
		const receipt = {
			guard,
			owner,
			reservation: outcome.ok ? void 0 : published
		};
		try {
			await settleReceipt(lockPath, receipt);
		} catch (error) {
			if (outcome.ok) receipt.reservation = published;
			state.failed = receipt;
			throw new QueueLeaseGuardSettlementError(outcome.ok ? [error] : [outcome.error, error]);
		}
		if (!outcome.ok) throw outcome.error;
		return outcome.value;
	});
}
// src/session/queue/lease-store.ts
const PROCESS_SIGTERM_GRACE_MS = process.platform === "win32" ? 4e3 : 12e3;
const PROCESS_SIGKILL_GRACE_MS = 1500;
const PROCESS_POLL_MS = 50;
const QUEUE_OWNER_STALE_HEARTBEAT_MS = 15e3;
function parseQueueOwnerRecord(raw) {
	if (!raw || typeof raw !== "object") return null;
	const record = raw;
	if (!hasValidQueueOwnerRecordFields(record)) return null;
	const processIdentity = parseProcessBirthIdentity(record.processIdentity);
	const owner = {
		pid: record.pid,
		sessionId: record.sessionId,
		socketPath: record.socketPath,
		createdAt: record.createdAt,
		heartbeatAt: record.heartbeatAt,
		ownerGeneration: record.ownerGeneration,
		queueDepth: record.queueDepth,
		...processIdentity ? { processIdentity } : {},
		...parseQueueOwnerCapabilities(record),
		...typeof record.mcpConfigPath === "string" ? { mcpConfigPath: record.mcpConfigPath } : {},
		...typeof record.mcpConfigFingerprint === "string" ? { mcpConfigFingerprint: record.mcpConfigFingerprint } : {}
	};
	if (hasQueueRetirementReceipt(record)) owner.retirement = parseQueueRetirementReceipt(record.retirement, owner);
	return owner;
}
function parseQueueOwnerCapabilities(record) {
	return {
		...record.sharedRuntime === true ? { sharedRuntime: true } : {},
		...record.sessionWatch === true ? { sessionWatch: true } : {},
		...record.persistsControlState === true ? { persistsControlState: true } : {}
	};
}
function hasValidQueueOwnerRecordFields(record) {
	return !Array.isArray(record) && isPositiveInteger(record.pid) && typeof record.sessionId === "string" && typeof record.socketPath === "string" && typeof record.createdAt === "string" && typeof record.heartbeatAt === "string" && isPositiveInteger(record.ownerGeneration) && isNonNegativeInteger(record.queueDepth);
}
function isPositiveInteger(value) {
	return Number.isInteger(value) && value > 0;
}
function isNonNegativeInteger(value) {
	return Number.isInteger(value) && value >= 0;
}
function createOwnerGeneration() {
	return randomInt(1, 2 ** 48);
}
function nowIso() {
	return (/* @__PURE__ */ new Date()).toISOString();
}
function isQueueOwnerHeartbeatStale(owner) {
	const heartbeatMs = Date.parse(owner.heartbeatAt);
	if (!Number.isFinite(heartbeatMs)) return true;
	return Date.now() - heartbeatMs > QUEUE_OWNER_STALE_HEARTBEAT_MS;
}
async function ensureQueueDir() {
	const baseDir = queueBaseDir();
	try {
		await fs$1.mkdir(baseDir, {
			recursive: true,
			mode: 448
		});
		await fs$1.chmod(baseDir, 448);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`Failed to prepare queue directory ${baseDir}: ${message}`, { cause: error });
	}
	const socketDir = queueSocketBaseDir();
	if (socketDir) try {
		await fs$1.mkdir(socketDir, {
			recursive: true,
			mode: 448
		});
		await fs$1.chmod(socketDir, 448);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(`Failed to prepare queue socket directory ${socketDir}: ${message}`, { cause: error });
	}
}
async function removeSocketFile(socketPath) {
	if (process.platform === "win32") return;
	try {
		await fs$1.unlink(socketPath);
	} catch (error) {
		if (error.code !== "ENOENT") throw error;
	}
}
async function waitForProcessExit(pid, timeoutMs, hasExited) {
	const deadline = performance.now() + Math.max(0, timeoutMs);
	while (performance.now() <= deadline) {
		if (hasExited(pid)) return true;
		await waitMs(PROCESS_POLL_MS);
	}
	return hasExited(pid);
}
async function cleanupQueueOwnerFiles(sessionId, socketPath, isCurrent, capturedIdentity, deadline = retirementDeadline()) {
	await withQueueLeaseMutation(sessionId, async () => {
		await cleanupGuardedQueueOwnerFiles(sessionId, socketPath, isCurrent, deadline);
	}, { capturedIdentity });
}
async function cleanupGuardedQueueOwnerFiles(sessionId, socketPath, isCurrent, deadline = retirementDeadline()) {
	if (!await isCurrent()) return;
	await assertQueueRetirementComplete((await readQueueOwnerRecord(sessionId))?.retirement, deadline);
	await removeSocketFile(socketPath).catch(() => {});
	if (!await isCurrent()) return;
	await fs$1.unlink(queueLockFilePath(sessionId)).catch((error) => {
		if (error.code !== "ENOENT") throw error;
	});
}
async function ownsQueueLease(owner) {
	return matchesQueueOwner(await readQueueOwnerRecord(owner.sessionId), owner);
}
function matchesQueueOwner(current, expected) {
	return current?.sessionId === expected.sessionId && current.pid === expected.pid && current.ownerGeneration === expected.ownerGeneration;
}
function ownerIsAlive(owner) {
	return owner.pid === process.pid || isProcessAlive(owner.pid);
}
function ownerAcceptsWork(owner) {
	return owner.retirement === void 0 && ownerIsAlive(owner) && !isQueueOwnerHeartbeatStale(owner);
}
async function readQueueOwnerRecord(sessionId) {
	const lockPath = queueLockFilePath(sessionId);
	try {
		const payload = await fs$1.readFile(lockPath, "utf8");
		const parsed = parseQueueOwnerRecord(JSON.parse(payload));
		return parsed?.sessionId === sessionId ? parsed : void 0;
	} catch {
		return;
	}
}
async function terminateProcess(pid, beforeSignal) {
	if (!isProcessAlive(pid)) return false;
	return await terminateWithDispatch(pid, async (signal) => {
		if (beforeSignal && !await beforeSignal(signal)) return false;
		return dispatchSignal(pid, signal);
	}, (target) => !isProcessAlive(target));
}
function dispatchSignal(pid, signal) {
	try {
		process.kill(pid, signal);
		return true;
	} catch {
		return false;
	}
}
async function dispatchQueueOwnerSignal(pid, signal, deadline) {
	if (process.platform !== "win32") return dispatchSignal(pid, signal);
	const systemRoot = process.env.SystemRoot;
	if (!systemRoot || !path.win32.isAbsolute(systemRoot)) throw new Error("Windows queue-owner cleanup requires an absolute SystemRoot directory");
	const taskkill = path.win32.join(systemRoot, "System32", "taskkill.exe");
	await runTimedExecFile(taskkill, [
		"/pid",
		String(pid),
		"/T",
		"/F"
	], {
		timeoutMs: retirementTimeRemaining(deadline, PROCESS_SIGTERM_GRACE_MS),
		windowsHide: true
	});
	return true;
}
async function terminateWithDispatch(pid, dispatch, hasExited, deadline = 1e400) {
	for (const [signal, graceMs] of [["SIGTERM", PROCESS_SIGTERM_GRACE_MS], ["SIGKILL", PROCESS_SIGKILL_GRACE_MS]]) {
		if (!await dispatch(signal)) return false;
		if (await waitForProcessExit(pid, Math.min(graceMs, deadline - performance.now()), hasExited)) return true;
	}
	return false;
}
async function resolveUsableQueueOwner(sessionId, owner) {
	await settlePendingQueueLeaseGuard(sessionId);
	const observed = await readQueueOwnerRecord(sessionId);
	if (!matchesQueueOwner(observed, owner)) return;
	if (ownerAcceptsWork(observed)) return observed;
	await terminateQueueOwnerForSession(sessionId, observed, true);
	const current = await readQueueOwnerRecord(sessionId);
	return matchesQueueOwner(current, observed) && ownerAcceptsWork(current) ? current : void 0;
}
async function tryAcquireQueueOwnerLease(sessionId, mcpConfigOrNowIsoFactory, nowIsoFactory = nowIso) {
	const { mcpConfigPath, clock } = resolveLeaseArguments(mcpConfigOrNowIsoFactory, nowIsoFactory);
	const mcpConfigMetadata = createMcpConfigMetadata(mcpConfigPath, readMcpConfigFingerprint(mcpConfigOrNowIsoFactory));
	const processIdentity = await getOwnProcessIdentity();
	await ensureQueueDir();
	const lockPath = queueLockFilePath(sessionId);
	const socketPath = queueSocketPath(sessionId);
	const createdAt = clock();
	const ownerGeneration = createOwnerGeneration();
	const lease = {
		pid: process.pid,
		sessionId,
		lockPath,
		socketPath,
		createdAt,
		ownerGeneration,
		...processIdentity ? { processIdentity } : {},
		...mcpConfigMetadata,
		updates: Promise.resolve(),
		released: false
	};
	const reservation = {
		pid: lease.pid,
		sessionId,
		ownerGeneration,
		published: false
	};
	try {
		return await withQueueLeaseMutation(sessionId, async () => {
			await stageQueueOwnerRecord(lease, 0, clock, async (tempPath, payload) => {
				try {
					await fs$1.link(tempPath, lockPath);
				} catch (error) {
					if (!isHardlinkFallbackError(error)) throw error;
					await fs$1.writeFile(lockPath, payload, {
						encoding: "utf8",
						flag: "wx",
						mode: 384
					});
				}
				reservation.published = true;
			});
			await removeSocketFile(socketPath).catch(() => {});
			return lease;
		}, {
			reservation,
			capturedIdentity: lease
		});
	} catch (error) {
		return await handleLeaseCollision(sessionId, error);
	}
}
function readMcpConfigFingerprint(mcpConfigOrNowIsoFactory) {
	return typeof mcpConfigOrNowIsoFactory === "object" ? mcpConfigOrNowIsoFactory?.fingerprint : void 0;
}
function createMcpConfigMetadata(mcpConfigPath, mcpConfigFingerprint) {
	return {
		...mcpConfigPath ? { mcpConfigPath } : {},
		...mcpConfigFingerprint ? { mcpConfigFingerprint } : {}
	};
}
async function handleLeaseCollision(sessionId, error) {
	if (error.code !== "EEXIST") throw error;
	const owner = await readQueueOwnerRecord(sessionId);
	if (!owner) {
		await cleanupAbandonedReservation(sessionId);
		return;
	}
	await resolveUsableQueueOwner(sessionId, owner);
}
async function cleanupAbandonedReservation(sessionId) {
	const lockPath = queueLockFilePath(sessionId);
	await withQueueLeaseMutation(sessionId, async () => {
		try {
			const observed = await fs$1.lstat(lockPath, { bigint: true });
			if (!observed.isFile() || Date.now() - Number(observed.mtimeMs) <= QUEUE_OWNER_STALE_HEARTBEAT_MS) return;
			const raw = await fs$1.readFile(lockPath, "utf8");
			if (await readQueueOwnerRecord(sessionId)) return;
			await cleanupGuardedQueueOwnerFiles(sessionId, queueSocketPath(sessionId), async () => {
				const current = await fs$1.lstat(lockPath, { bigint: true });
				return current.isFile() && current.dev === observed.dev && current.ino === observed.ino && current.mtimeNs === observed.mtimeNs && await fs$1.readFile(lockPath, "utf8") === raw;
			});
		} catch (error) {
			if (error.code !== "ENOENT") throw error;
		}
	});
}
function resolveLeaseArguments(mcpConfigOrNowIsoFactory, nowIsoFactory) {
	if (typeof mcpConfigOrNowIsoFactory === "string") return {
		mcpConfigPath: mcpConfigOrNowIsoFactory,
		clock: nowIsoFactory
	};
	if (typeof mcpConfigOrNowIsoFactory === "function") return {
		mcpConfigPath: void 0,
		clock: mcpConfigOrNowIsoFactory
	};
	if (mcpConfigOrNowIsoFactory) return {
		mcpConfigPath: mcpConfigOrNowIsoFactory.path,
		clock: nowIsoFactory
	};
	return {
		mcpConfigPath: void 0,
		clock: nowIsoFactory
	};
}
function refreshQueueOwnerLease(lease, options, nowIsoFactory = nowIso) {
	if (lease.released) return Promise.resolve();
	const update = lease.updates.then(async () => {
		await withQueueLeaseMutation(lease.sessionId, async () => {
			const current = await readQueueOwnerRecord(lease.sessionId);
			if (!matchesQueueOwner(current, lease)) return;
			if (current.retirement === null) throw queueRetirementIncomplete();
			await replaceQueueOwnerRecord({
				...current,
				heartbeatAt: nowIsoFactory(),
				queueDepth: Math.max(0, Math.round(options.queueDepth))
			});
		}, { capturedIdentity: lease });
	});
	lease.updates = update.catch(() => {});
	return update;
}
async function stageQueueOwnerRecord(lease, queueDepth, clock, publish) {
	await stagePreparedQueueOwnerRecord({
		pid: lease.pid,
		sessionId: lease.sessionId,
		socketPath: lease.socketPath,
		createdAt: lease.createdAt,
		heartbeatAt: clock(),
		ownerGeneration: lease.ownerGeneration,
		...lease.processIdentity ? { processIdentity: lease.processIdentity } : {},
		queueDepth: Math.max(0, Math.round(queueDepth)),
		sharedRuntime: true,
		sessionWatch: true,
		persistsControlState: true,
		...lease.mcpConfigPath ? { mcpConfigPath: lease.mcpConfigPath } : {},
		...lease.mcpConfigFingerprint ? { mcpConfigFingerprint: lease.mcpConfigFingerprint } : {}
	}, publish);
}
async function replaceQueueOwnerRecord(owner) {
	await stagePreparedQueueOwnerRecord(owner, async (tempPath) => {
		await fs$1.rename(tempPath, queueLockFilePath(owner.sessionId));
	});
}
async function stagePreparedQueueOwnerRecord(owner, publish) {
	const payload = JSON.stringify(owner, null, 2);
	await withTempFile({
		rootDir: path.dirname(queueLockFilePath(owner.sessionId)),
		prefix: "owner",
		fileName: "lease"
	}, async (tempPath) => {
		await fs$1.writeFile(tempPath, `${payload}\n`, {
			encoding: "utf8",
			flag: "wx",
			mode: 384
		});
		await publish(tempPath, `${payload}\n`);
	});
}
async function releaseQueueOwnerLease(lease) {
	lease.released = true;
	await lease.updates;
	await cleanupQueueOwnerFiles(lease.sessionId, lease.socketPath, () => ownsQueueLease(lease), lease);
}
function unverifiedQueueOwnerError(owner) {
	return new QueueConnectionError(`Cannot safely retire queue owner pid ${owner.pid}: its process birth identity is unverified. Its lease was retained. Retry from the same local process namespace with process-query access, or let the owner finish normal shutdown or idle expiry.`, {
		detailCode: "QUEUE_OWNER_IDENTITY_UNVERIFIED",
		origin: "queue",
		retryable: true
	});
}
function retirementDeadline() {
	return performance.now() + PROCESS_SIGTERM_GRACE_MS + PROCESS_SIGKILL_GRACE_MS;
}
async function createQueueOwnerRetirement(deadline) {
	const snapshot = process.platform === "win32" ? await readRetirementSnapshot(deadline).catch(() => void 0) : void 0;
	return {
		gone: false,
		unverified: false,
		leaseReleased: false,
		deadline,
		snapshot,
		capturedIdentity: process.platform === "win32" ? { processIdentity: snapshot?.get(process.pid)?.birth } : void 0
	};
}
async function observeRetiringOwner(owner, deadline) {
	return await observeProcessIncarnation(owner.pid, owner.processIdentity, process.platform === "win32" ? retirementTimeRemaining(deadline) : void 0);
}
function retirementBlockedByHeartbeat(owner, signal, requireStale) {
	return requireStale && owner.retirement === void 0 && signal === "SIGTERM" && !isQueueOwnerHeartbeatStale(owner);
}
async function prepareWindowsRetirement(owner, table, deadline) {
	if (owner.retirement === null || !table) throw queueRetirementIncomplete();
	owner.retirement = captureQueueRetirementReceipt(owner, owner.retirement, true, table);
	await replaceQueueOwnerRecord(owner);
	return await observeRetirementWitness(owner.retirement.root, deadline);
}
async function prepareRetiringOwner(owner, signal, retirement) {
	const windows = process.platform === "win32";
	const table = windows && signal !== "SIGTERM" ? await readRetirementSnapshot(retirement.deadline) : retirement.snapshot;
	let identity = windows ? observeRetirementSnapshot(owner, table) : await observeRetiringOwner(owner, retirement.deadline);
	if (identity === "matching" && windows) identity = await prepareWindowsRetirement(owner, table, retirement.deadline);
	retirement.gone = identity === "gone";
	retirement.unverified = identity === "unknown";
	return identity === "matching";
}
async function dispatchVerifiedQueueOwnerSignal(owner, signal, requireStale, retirement) {
	return await withQueueLeaseMutation(owner.sessionId, async () => {
		const current = await readQueueOwnerRecord(owner.sessionId);
		retirement.leaseReleased = current?.pid !== owner.pid;
		if (!matchesQueueOwner(current, owner) || retirementBlockedByHeartbeat(current, signal, requireStale)) return false;
		if (current.retirement === null) throw queueRetirementIncomplete();
		if (!await prepareRetiringOwner(current, signal, retirement)) return false;
		return await dispatchQueueOwnerSignal(owner.pid, signal, retirement.deadline);
	}, { capturedIdentity: retirement.capturedIdentity });
}
async function retireQueueOwner(owner, requireStale, retirement) {
	const { deadline } = retirement;
	const exited = await terminateWithDispatch(owner.pid, (signal) => dispatchVerifiedQueueOwnerSignal(owner, signal, requireStale, retirement), isProcessDefinitelyDead, process.platform === "win32" ? deadline : 1e400);
	if (await waitForReleasedOwner(owner, requireStale, retirement)) return false;
	const gone = retirement.gone || process.platform === "win32" && exited || await observeRetiringOwner(owner, deadline) === "gone";
	if (retirement.unverified && !gone) throw unverifiedQueueOwnerError(owner);
	return gone;
}
async function waitForReleasedOwner(owner, requireStale, retirement) {
	if (retirement.unverified && requireStale) throw unverifiedQueueOwnerError(owner);
	if (retirement.leaseReleased || retirement.unverified) {
		await waitForProcessExit(owner.pid, Math.max(0, retirement.deadline - performance.now()), isProcessDefinitelyDead);
		if (performance.now() >= retirement.deadline) {
			if (retirement.unverified) throw unverifiedQueueOwnerError(owner);
			return true;
		}
	}
	return false;
}
async function retireRecordedDescendants(owner, retirement) {
	await withQueueLeaseMutation(owner.sessionId, async () => {
		const current = await readQueueOwnerRecord(owner.sessionId);
		if (!matchesQueueOwner(current, owner) || current.retirement === void 0) return;
		if (current.retirement === null || process.platform !== "win32") throw queueRetirementIncomplete();
		await retireSnapshotDescendants(current, current.retirement, retirement.deadline);
	}, { capturedIdentity: retirement.capturedIdentity });
}
function hasNewRetirementWitness(previous, receipt) {
	const saved = new Map(previous.descendants.map((witness) => [witness.pid, witness.processIdentity]));
	return receipt.descendants.some((witness) => compareProcessBirthIdentity(saved.get(witness.pid), witness.processIdentity) !== "matching");
}
async function retireSnapshotDescendants(owner, receipt, deadline) {
	while (receipt.descendants.length > 0) {
		const table = await readRetirementSnapshot(deadline);
		const discovered = captureQueueRetirementReceipt(owner, receipt, false, table);
		if (hasNewRetirementWitness(receipt, discovered)) {
			receipt = discovered;
			owner.retirement = receipt;
			await replaceQueueOwnerRecord(owner);
			continue;
		}
		signalRecordedDescendants(discovered, table, deadline);
		await waitForRecordedDescendants(discovered, deadline);
		discovered.descendants = discovered.descendants.filter((witness) => !isProcessDefinitelyDead(witness.pid));
		receipt = discovered;
		owner.retirement = receipt;
		await replaceQueueOwnerRecord(owner);
	}
}
function leafFirstRetirementWitnesses(receipt, table) {
	const children = new Map(receipt.descendants.map((witness) => [witness.pid, 0]));
	for (const witness of receipt.descendants) {
		const parent = retirementParent(witness.pid, table);
		const count = children.get(parent);
		if (count !== void 0) children.set(parent, count + 1);
	}
	const pending = receipt.descendants.filter((witness) => children.get(witness.pid) === 0);
	const byPid = new Map(receipt.descendants.map((witness) => [witness.pid, witness]));
	for (let index = 0; index < pending.length; index += 1) {
		const parent = retirementParent(pending[index].pid, table);
		const count = children.get(parent);
		if (count !== void 0) {
			const remaining = count - 1;
			children.set(parent, remaining);
			if (remaining === 0) pending.push(byPid.get(parent));
		}
	}
	if (pending.length !== receipt.descendants.length) throw queueRetirementIncomplete();
	return pending;
}
function retirementParent(pid, table) {
	const identity = table.get(pid);
	return identity && !hasStaleWindowsParent(identity, table.get(identity.parentPid)) ? identity.parentPid : 0;
}
function signalRecordedDescendants(receipt, table, deadline) {
	if (receipt.descendants.some((witness) => observeRetirementSnapshot(witness, table) === "unknown")) throw queueRetirementIncomplete();
	const ordered = leafFirstRetirementWitnesses(receipt, table);
	let failure;
	for (const witness of ordered) {
		if (observeRetirementSnapshot(witness, table) !== "matching") continue;
		retirementTimeRemaining(deadline);
		try {
			process.kill(witness.pid, "SIGKILL");
		} catch (error) {
			if (!isProcessDefinitelyDead(witness.pid)) failure ??= error;
		}
	}
	if (failure) throw failure;
}
async function waitForRecordedDescendants(receipt, deadline) {
	for (let waited = 0; waited < 1e3; waited += PROCESS_POLL_MS) {
		if (receipt.descendants.every((witness) => isProcessDefinitelyDead(witness.pid))) return;
		await waitMs(Math.min(PROCESS_POLL_MS, retirementTimeRemaining(deadline)));
	}
}
async function assertNoPendingRetirement(owner) {
	const current = await readQueueOwnerRecord(owner.sessionId);
	if (matchesQueueOwner(current, owner) && current.retirement !== void 0) throw queueRetirementIncomplete();
}
async function terminateQueueOwnerForSession(sessionId, expectedOwner, requireStale = false) {
	await settlePendingQueueLeaseGuard(sessionId);
	const owner = expectedOwner ?? await readQueueOwnerRecord(sessionId);
	if (!owner || owner.sessionId !== sessionId) return;
	if (owner.pid === process.pid) {
		if (owner.retirement !== void 0) throw queueRetirementIncomplete();
		return;
	}
	const deadline = retirementDeadline();
	const retirement = await createQueueOwnerRetirement(deadline);
	if (!await retireQueueOwner(owner, requireStale, retirement)) {
		await assertNoPendingRetirement(owner);
		return;
	}
	await retireRecordedDescendants(owner, retirement);
	await cleanupQueueOwnerFiles(sessionId, owner.socketPath, () => ownsQueueLease(owner), retirement.capturedIdentity, deadline);
}
async function waitMs(ms) {
	await new Promise((resolve) => {
		setTimeout(resolve, ms);
	});
}
export { PERMISSION_MODES as A, GeminiAcpStartupTimeoutError as B, isProcessAlive as C, OUTPUT_ERROR_CODES as D, NON_INTERACTIVE_PERMISSION_POLICIES as E, AgentSpawnError as F, SessionConfigOptionReplayError as G, PermissionPromptUnavailableError as H, AgentStartupError as I, SessionNotFoundError as J, SessionModeReplayError as K, AuthPolicyError as L, SESSION_RECORD_SCHEMA as M, AcpxOperationalError as N, OUTPUT_ERROR_ORIGINS as O, AgentDisconnectedError as P, describeSpawnEnoent as Q, ClaudeAcpSessionCreateTimeoutError as R, startPerfTimer as S, EXIT_CODES as T, QueueConnectionError as U, PermissionDeniedError as V, QueueProtocolError as W, SessionResumeRequiredError as X, SessionResolutionError as Y, UnsupportedPromptContentError as Z, incrementPerfCounter as _, terminateProcess as a, resetPerfMetrics as b, waitMs as c, ProcessDescendants as d, createLockOwner as f, getPerfMetricsSnapshot as g, formatPerfMetric as h, resolveUsableQueueOwner as i, PERMISSION_POLICY_ACTIONS as j, OUTPUT_FORMATS as k, QueueLeaseGuardSettlementError as l, observeProcessIncarnation as m, refreshQueueOwnerLease as n, terminateQueueOwnerForSession as o, lockOwnerPid as p, SessionModelReplayError as q, releaseQueueOwnerLease as r, tryAcquireQueueOwnerLease as s, readQueueOwnerRecord as t, settlePendingQueueLeaseGuard as u, measurePerf as v, AUTH_POLICIES as w, setPerfGauge as x, recordPerfDuration as y, CopilotAcpUnsupportedError as z };

//# sourceMappingURL=lease-store-ae8fe9bc.js.map