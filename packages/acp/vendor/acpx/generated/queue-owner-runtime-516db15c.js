import { AGENT_ARGV_REGISTRY, AGENT_REGISTRY, BUILT_IN_AGENT_PACKAGES, PROCESS_HELPER_MAX_BUFFER_BYTES, PROCESS_HELPER_TIMEOUT_MS, asAbsoluteCwd, basenameToken, buildAgentSpawnCommand, buildSpawnCommandOptions, buildTerminalShellSpawnCommand, buildTerminalSpawnCommand, isChildProcessRunning, isoNow as isoNow$2, launchLocalProcess, readWindowsEnvValue, requireAgentStdio, resolveAgentCommandParts, resolveAgentSessionCwd, resolveBuiltInAgentLaunch, resolveInstalledExecutable, resolvePreferredExecutable, resolvePreferredInstalledAgentCommand, resolveWindowsExecutablePath, runTimedExecFile, splitCommandLine, waitForChildExit, waitForSpawn } from "./agent-registry-a37d3da6.js";
import fs, { readFileSync, realpathSync, statSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import path from "node:path";
import { spawn } from "node:child_process";
import fs$1 from "node:fs/promises";
import os from "node:os";
import { isDeepStrictEqual } from "node:util";
import { appendRegularFile, appendRegularFileSync, statRegularFile, tempFile, withTempFile } from "@openclaw/fs-safe/advanced";
import { setTimeout as setTimeout$1 } from "node:timers/promises";
import { root } from "@openclaw/fs-safe";
import { z } from "zod";
import { createHash, randomInt, randomUUID } from "node:crypto";
import { isHardlinkFallbackError } from "@openclaw/fs-safe/durability";
import { acquireFileLock } from "@openclaw/fs-safe/file-lock";
import { Worker } from "node:worker_threads";
import { Readable, Writable } from "node:stream";
import { PROTOCOL_VERSION, RequestError, client, methods } from "@agentclientprotocol/sdk/unstable";
import { FsSafeError } from "@openclaw/fs-safe/errors";
import { isPathInside } from "@openclaw/fs-safe/path";
import { root as root$1 } from "@openclaw/fs-safe/root";
import readline from "node:readline/promises";
import net from "node:net";
import { resolveSecureTempRoot } from "@openclaw/fs-safe/secure-temp-root";
// \0rolldown/runtime.js
var __defProp = Object.defineProperty;
var __exportAll = (all, flags) => {
	let target = Object.setPrototypeOf({}, null);
	for (var name in all) __defProp(target, name, {
		get: all[name],
		enumerable: true
	});
	if (!(flags & 1)) __defProp(target, Symbol.toStringTag, { value: "Module" });
	return flags & 2 ? target : Object.preventExtensions(target);
};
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
function fileReadError(error, label, filePath) {
	if (error instanceof Error && "code" in error && error.code === "EISDIR") error.message = `${label} is not a file: ${filePath}`;
	return error;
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
// src/acp/error-shapes.ts
const RESOURCE_NOT_FOUND_ACP_CODES = /* @__PURE__ */ new Set([-32001, -32002]);
function asRecord$8(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	return value;
}
function toAcpErrorPayload(value) {
	const record = asRecord$8(value);
	if (!record) return;
	if (typeof record.code !== "number" || !Number.isFinite(record.code)) return;
	if (typeof record.message !== "string" || record.message.length === 0) return;
	return {
		code: record.code,
		message: record.message,
		data: record.data
	};
}
function extractAcpErrorInternal(value, depth) {
	if (depth > 5) return;
	const direct = toAcpErrorPayload(value);
	if (direct) return direct;
	const record = asRecord$8(value);
	if (!record) return;
	return extractNestedAcpError(record, depth);
}
function extractNestedAcpError(record, depth) {
	for (const key of [
		"error",
		"acp",
		"cause"
	]) if (key in record) {
		const nested = extractAcpErrorInternal(record[key], depth + 1);
		if (nested) return nested;
	}
}
function formatUnknownErrorMessage(error) {
	if (error instanceof Error) return error.message;
	if (error && typeof error === "object") {
		const maybeMessage = error.message;
		if (typeof maybeMessage === "string" && maybeMessage.length > 0) return maybeMessage;
		try {
			return JSON.stringify(error);
		} catch {}
	}
	return String(error);
}
const SESSION_NOT_FOUND_PATTERN = /session\s+["'\w-]+\s+not found/i;
function isSessionNotFoundText(value) {
	if (typeof value !== "string") return false;
	const normalized = value.toLowerCase();
	return normalized.includes("resource_not_found") || normalized.includes("resource not found") || normalized.includes("session not found") || normalized.includes("unknown session") || normalized.includes("invalid session identifier") || SESSION_NOT_FOUND_PATTERN.test(value);
}
function hasSessionNotFoundHint(value, depth = 0) {
	if (depth > 4) return false;
	if (isSessionNotFoundText(value)) return true;
	if (Array.isArray(value)) return value.some((entry) => hasSessionNotFoundHint(entry, depth + 1));
	const record = asRecord$8(value);
	if (!record) return false;
	return Object.values(record).some((entry) => hasSessionNotFoundHint(entry, depth + 1));
}
function extractAcpError(error) {
	return extractAcpErrorInternal(error, 0);
}
function isAcpResourceNotFoundError(error) {
	const acp = extractAcpError(error);
	if (acp && RESOURCE_NOT_FOUND_ACP_CODES.has(acp.code)) return true;
	if (acp) {
		if (isSessionNotFoundText(acp.message)) return true;
		if (hasSessionNotFoundHint(acp.data)) return true;
	}
	return isSessionNotFoundText(formatUnknownErrorMessage(error));
}
// src/acp/error-normalization.ts
const AUTH_REQUIRED_ACP_CODES = /* @__PURE__ */ new Set([-32e3]);
function asRecord$7(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	return value;
}
function isAuthRequiredMessage(value) {
	if (!value) return false;
	const normalized = value.toLowerCase();
	return [
		"auth required",
		"authentication required",
		"authorization required",
		"credential required",
		"credentials required",
		"token required",
		"login required"
	].some((needle) => normalized.includes(needle));
}
function isAcpAuthRequiredPayload(acp) {
	if (!acp) return false;
	if (!AUTH_REQUIRED_ACP_CODES.has(acp.code)) return false;
	if (isAuthRequiredMessage(acp.message)) return true;
	const data = asRecord$7(acp.data);
	if (!data) return false;
	return hasAuthRequiredData(data);
}
function hasAuthRequiredData(data) {
	return data.authRequired === true || hasNonEmptyString(data.methodId) || hasNonEmptyArray(data.methods);
}
function hasNonEmptyString(value) {
	return typeof value === "string" && value.trim().length > 0;
}
function hasNonEmptyArray(value) {
	return Array.isArray(value) && value.length > 0;
}
function isOutputErrorCode$1(value) {
	return typeof value === "string" && OUTPUT_ERROR_CODES.includes(value);
}
function isOutputErrorOrigin$1(value) {
	return typeof value === "string" && OUTPUT_ERROR_ORIGINS.includes(value);
}
function readOutputErrorMeta(error) {
	const record = asRecord$7(error);
	if (!record) return {};
	return {
		outputCode: isOutputErrorCode$1(record.outputCode) ? record.outputCode : void 0,
		detailCode: typeof record.detailCode === "string" && record.detailCode.trim().length > 0 ? record.detailCode : void 0,
		origin: isOutputErrorOrigin$1(record.origin) ? record.origin : void 0,
		retryable: typeof record.retryable === "boolean" ? record.retryable : void 0,
		acp: extractAcpError(record.acp)
	};
}
function isTimeoutLike(error) {
	return error instanceof Error && error.name === "TimeoutError";
}
function isNoSessionLike(error) {
	return error instanceof Error && error.name === "NoSessionError";
}
function isSessionNotFoundLike(error) {
	return !(error instanceof SessionResolutionError) && isAcpResourceNotFoundError(error);
}
function isUsageLike(error) {
	if (!(error instanceof Error)) return false;
	return error.name === "CommanderError" || error.name === "InvalidArgumentError" || asRecord$7(error)?.code === "commander.invalidArgument";
}
function formatErrorMessage(error) {
	return formatUnknownErrorMessage(error);
}
function mapErrorCode(error) {
	if (error instanceof PermissionPromptUnavailableError) return "PERMISSION_PROMPT_UNAVAILABLE";
	if (error instanceof PermissionDeniedError) return "PERMISSION_DENIED";
	if (isTimeoutLike(error)) return "TIMEOUT";
	if (isNoSessionLike(error) || isSessionNotFoundLike(error)) return "NO_SESSION";
	if (isUsageLike(error)) return "USAGE";
}
function normalizeOutputError(error, options = {}) {
	const meta = readOutputErrorMeta(error);
	const code = resolveOutputErrorCode(error, options, meta);
	const acp = options.acp ?? meta.acp ?? extractAcpError(error);
	return {
		code,
		message: formatErrorMessage(error),
		detailCode: resolveDetailCode(error, acp, options, meta),
		origin: meta.origin ?? options.origin,
		retryable: meta.retryable ?? options.retryable,
		acp
	};
}
function resolveOutputErrorCode(error, options, meta) {
	const code = meta.outputCode ?? mapErrorCode(error) ?? options.defaultCode ?? "RUNTIME";
	if (code === "RUNTIME" && isSessionNotFoundLike(error)) return "NO_SESSION";
	return code;
}
function resolveDetailCode(error, acp, options, meta) {
	return meta.detailCode ?? options.detailCode ?? (error instanceof AuthPolicyError || isAcpAuthRequiredPayload(acp) ? "AUTH_REQUIRED" : void 0);
}
/**
* Returns true when an error from `client.prompt()` looks transient and
* can reasonably be retried (e.g. model-API 400/500, network hiccups that
* surface as ACP internal errors).
*
* Errors that are definitively non-recoverable (auth, missing session,
* invalid params, timeout, permission) return false.
*/
function isRetryablePromptError(error) {
	if (isNonRetryablePromptError(error)) return false;
	const acp = extractAcpError(error);
	if (!acp) return false;
	return acp.code === -32603 || acp.code === -32700;
}
function isNonRetryablePromptError(error) {
	return error instanceof PermissionDeniedError || error instanceof PermissionPromptUnavailableError || isTimeoutLike(error) || isNoSessionLike(error) || isUsageLike(error);
}
function exitCodeForOutputErrorCode(code) {
	switch (code) {
		case "USAGE": return EXIT_CODES.USAGE;
		case "TIMEOUT": return EXIT_CODES.TIMEOUT;
		case "NO_SESSION": return EXIT_CODES.NO_SESSION;
		case "PERMISSION_DENIED":
		case "PERMISSION_PROMPT_UNAVAILABLE": return EXIT_CODES.PERMISSION_DENIED;
		default: return EXIT_CODES.ERROR;
	}
}
// src/async-control.ts
var TimeoutError = class extends Error {
	constructor(timeoutMs) {
		super(`Timed out after ${timeoutMs}ms`);
		this.name = "TimeoutError";
	}
};
var InterruptedError = class extends Error {
	constructor() {
		super("Interrupted");
		this.name = "InterruptedError";
	}
};
function assertControlAuthority(authority) {
	authority?.signal?.throwIfAborted();
	authority?.assertActive?.();
}
async function withTimeout(promise, timeoutMs) {
	if (timeoutMs == null || timeoutMs <= 0) return await promise;
	let timer;
	const timeoutPromise = new Promise((_resolve, reject) => {
		timer = setTimeout(() => {
			reject(new TimeoutError(timeoutMs));
		}, timeoutMs);
	});
	try {
		return await Promise.race([promise, timeoutPromise]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}
async function withInterrupt(run, onInterrupt) {
	return await new Promise((resolve, reject) => {
		let settled = false;
		let interrupting = false;
		const finish = (cb) => {
			if (settled) return;
			settled = true;
			process.off("SIGINT", onSigint);
			process.off("SIGTERM", onSigterm);
			process.off("SIGHUP", onSighup);
			cb();
		};
		const rejectInterrupted = (signal) => {
			if (settled || interrupting) return;
			interrupting = true;
			onInterrupt(signal).then(() => finish(() => reject(new InterruptedError())), (error) => finish(() => reject(error)));
		};
		const onSigint = () => {
			rejectInterrupted("SIGINT");
		};
		const onSigterm = () => {
			rejectInterrupted("SIGTERM");
		};
		const onSighup = () => {
			rejectInterrupted("SIGHUP");
		};
		process.once("SIGINT", onSigint);
		process.once("SIGTERM", onSigterm);
		process.once("SIGHUP", onSighup);
		run().then((result) => {
			if (!interrupting) finish(() => resolve(result));
		}, (error) => {
			if (!interrupting) finish(() => reject(error));
		});
	});
}
// src/acp/codex-compat.ts
function isLegacyZedCodexAcpInvocation(agentCommand) {
	return /@zed-industries\/codex-acp\b/u.test(agentCommand);
}
// XMD bridged codex permissions: the dialect decides, so a worker that answers for Codex
// presents and explains a refusal the way the carried adapter does (#1834).
function preferCodexPermissionRefusal(request, facts) {
	if (codexConfigDialect(facts) === void 0) return request;
	const preferred = request.options.find((option) => option.kind === "reject_once" && ["decline", "reject_permissions"].includes(option.optionId));
	return preferred ? {
		...request,
		options: [preferred, ...request.options.filter((option) => option !== preferred)]
	} : request;
}
// XMD bridged codex permissions: the same dialect reader explains the refusal (#1834).
function codexPermissionNotice(request, response, facts) {
	if (codexConfigDialect(facts) === void 0) return;
	if (response.outcome.outcome === "cancelled") return "No matching permission option was available. The request was safely cancelled; Codex may end the current turn.";
	const selectedId = response.outcome.optionId;
	return request.options.find((option) => option.optionId === selectedId)?.kind === "reject_once" && selectedId === "cancel" ? "Permission refused using Codex's cancellation option; this can end the current turn. The operation was not approved." : void 0;
}
function speedChoices(options) {
	const speed = options.find((option) => (option.id === "fast-mode" || option.id === "ultrafast-mode") && (option.category === "speed" || option.category === "model_config"));
	if (speed?.type !== "select") return {
		current: "off",
		values: /* @__PURE__ */ new Set()
	};
	const choices = speed.options.flatMap((item) => "options" in item ? item.options : [item]);
	return {
		current: speed.currentValue,
		values: new Set(choices.map((item) => item.value))
	};
}
function hasLegacyCodexSpeedOptions(options = []) {
	return speedChoices(options).values.has("on");
}
function replayCatalogForSpeed(options, replacing) {
	return replacing && !hasLegacyCodexSpeedOptions(options) ? [] : options;
}
function disabledLegacyTier(fast, ultra, legacy) {
	if (ultra === "off" && fast === void 0) return "ultrafast";
	if (fast === "off" && ultra === void 0 && legacy) return "fast";
}
function selectedSpeed(fast, ultra) {
	if (ultra === "on") return "ultrafast";
	if (fast === "on") return "fast";
	return fast ?? "off";
}
// XMD bridged codex speed: the Codex adapter dialect a worker's identity facts stand for (#1834).
function codexConfigDialect(facts) {
	const agent = facts?.agentInfo;
	if (agent?.name === "@agentclientprotocol/codex-acp") return { version: agent.version };
	const stated = facts?._meta?.["executablemd.acp-bridge/v1"];
	if (stated?.backend !== "codex" || stated.adapter?.name !== "@agentclientprotocol/codex-acp") return void 0;
	const version = stated.adapter.version;
	return typeof version === "string" && /^\d+\.\d+\.\d+/u.test(version) ? { version } : void 0;
}
// XMD bridged codex speed: the dialect decides, and its adapter version is the only release
// `isToggleRelease` compares.
function codexSpeedForReplay(dialect, options, desired, { previous, pending, previousDialect, replacingSpeed, modelAcknowledged } = {}) {
	if (dialect === void 0) return { desired };
	const currentVersion = dialect.version;
	const legacy = pending === void 0 ? legacyCatalog(previous, previousDialect) : pending !== "selector";
	const live = options ?? [];
	if (!pending) {
		if (combinedChoice(desired["fast-mode"], desired["ultrafast-mode"], legacy)) return replayCombinedChoice(options, desired, modelAcknowledged, currentVersion);
		if (usesLegacyToggles(live, currentVersion)) return { desired };
	}
	return replayAvailableSpeed(replayCatalogForSpeed(live, replacingSpeed), desired, legacy);
}
function usesLegacyToggles(options, version) {
	const speed = speedChoices(options);
	return speed.values.has("on") || speed.values.size === 0 && isToggleRelease(version);
}
function replayCombinedChoice(options, desired, modelAcknowledged, currentVersion) {
	const { "fast-mode": value, ...rest } = desired;
	const live = options ?? [];
	if (usesLegacyToggles(live, currentVersion)) return combinedOnLegacy(live, desired, rest);
	if (options === void 0) return { desired };
	const speed = speedChoices(options);
	return { desired: modelAcknowledged || speed.values.has(value) ? desired : rest };
}
function isToggleRelease(version) {
	const parts = /^(\d+)\.(\d+)\.\d+/u.exec(version ?? "");
	return parts !== null && (Number(parts[1]) < 2 || Number(parts[1]) === 2 && Number(parts[2]) < 16);
}
// XMD bridged codex speed: the saved side states its dialect the same way.
function legacyCatalog(previous, dialect) {
	const { values } = speedChoices(previous ?? []);
	if (values.size > 0) return values.has("on");
	return dialect !== void 0 && isToggleRelease(dialect.version);
}
function deferredSpeed(desired, rest, pendingFastDisable) {
	if (desired["fast-mode"] === "off" && desired["ultrafast-mode"] === "off") return {
		desired: rest,
		deferred: { "fast-mode": "off" }
	};
	return {
		desired: rest,
		deferred: Object.fromEntries(Object.entries(desired).filter(([key]) => key === "fast-mode" || key === "ultrafast-mode")),
		...pendingFastDisable ? { pendingFastDisable: true } : {}
	};
}
function combinedChoice(fast, ultra, legacy) {
	return fast === "fast" || fast === "ultrafast" || fast === "off" && ultra === void 0 && !legacy;
}
function shouldDisableSpeed(speed, disabled) {
	return speed.current === disabled || speed.current === "off" && !speed.values.has(disabled);
}
function replayAvailableSpeed(options, desired, legacy) {
	const { "fast-mode": fast, "ultrafast-mode": ultra, ...rest } = desired;
	if (fast === void 0 && ultra === void 0) return { desired };
	const speed = speedChoices(options);
	if (speed.values.has("on")) return legacyReplay(options, desired, rest, legacy);
	const disabled = disabledLegacyTier(fast, ultra, legacy);
	if (disabled && speed.values.size > 0) return {
		desired: shouldDisableSpeed(speed, disabled) ? {
			"fast-mode": "off",
			...rest
		} : rest,
		retireSpeedToggle: true
	};
	const value = selectedSpeed(fast, ultra);
	if (!speed.values.has(value)) return deferredSpeed(desired, rest, disabled === "fast");
	return { desired: {
		"fast-mode": value,
		...rest
	} };
}
function legacyReplay(options, desired, rest, legacy) {
	const fast = desired["fast-mode"];
	const ultra = desired["ultrafast-mode"];
	if (combinedChoice(fast, ultra, legacy) || fast === "off" && ultra === "off") return combinedOnLegacy(options, desired, rest);
	const requested = ultra === "on" || fast === void 0 ? "ultrafast-mode" : "fast-mode";
	const available = options.filter((option) => option.id === "fast-mode" || option.id === "ultrafast-mode");
	const replay = {
		...rest,
		...Object.fromEntries(available.filter((option) => Object.hasOwn(desired, option.id)).map((option) => [option.id, desired[option.id]]))
	};
	return Object.hasOwn(replay, requested) ? { desired: replay } : deferredSpeed(desired, replay, disabledLegacyTier(fast, ultra, legacy) === "fast");
}
function combinedOnLegacy(options, desired, rest) {
	if (desired["fast-mode"] !== "off") return deferredSpeed(desired, rest, false);
	const toggles = options.filter((option) => option.id === "fast-mode" || option.id === "ultrafast-mode");
	const controls = Object.fromEntries(toggles.map((option) => [option.id, "off"]));
	const replay = {
		...controls,
		...rest
	};
	if (Object.hasOwn(controls, "fast-mode") && Object.hasOwn(controls, "ultrafast-mode")) return { desired: replay };
	return {
		desired: replay,
		deferred: { "fast-mode": "off" }
	};
}
// src/acp/agent-command.ts
const DEFAULT_AGENT_CLOSE_AFTER_STDIN_END_MS = 100;
const QODER_AGENT_CLOSE_AFTER_STDIN_END_MS = 750;
const GEMINI_ACP_STARTUP_TIMEOUT_MS = 15e3;
const CLAUDE_ACP_SESSION_CREATE_TIMEOUT_MS = 6e4;
const GEMINI_VERSION_TIMEOUT_MS = 2e3;
const GEMINI_ACP_FLAG_VERSION = [
	0,
	33,
	0
];
const COPILOT_HELP_TIMEOUT_MS = 2e3;
const CLAUDE_CODE_DEFAULT_SETTING_SOURCES = ["project", "local"];
const QODER_BENIGN_STDOUT_LINES = /* @__PURE__ */ new Set(["Received interrupt signal. Cleaning up resources...", "Cleanup completed. Exiting..."]);
function isQoderCommand(command) {
	const name = basenameToken(command);
	return name === "qoder" || name === "qodercli";
}
function resolveAgentCloseAfterStdinEndMs(agentCommand) {
	const { command } = splitCommandLine(agentCommand);
	return isQoderCommand(command) ? QODER_AGENT_CLOSE_AFTER_STDIN_END_MS : DEFAULT_AGENT_CLOSE_AFTER_STDIN_END_MS;
}
function shouldIgnoreNonJsonAgentOutputLine(agentCommand, trimmedLine) {
	const { command } = splitCommandLine(agentCommand);
	return isQoderCommand(command) && QODER_BENIGN_STDOUT_LINES.has(trimmedLine);
}
function isGeminiAcpCommand(command, args) {
	return basenameToken(command) === "gemini" && (args.includes("--acp") || args.includes("--experimental-acp"));
}
function isClaudeAcpCommand(command, args) {
	if (basenameToken(command) === "claude-agent-acp") return true;
	// XMD bridged claude recognition: a worker answering for Claude runs under the
	// private launch shape rather than the carried archive's own path (#1834).
	const mode = args.indexOf("__xmd-acp-bridge");
	if (mode !== -1 && args[mode + 1] === "claude") return true;
	return args.some((arg) => arg.includes("claude-agent-acp"));
}
function isCopilotAcpCommand(command, args) {
	return basenameToken(command) === "copilot" && args.includes("--acp");
}
function isQoderAcpCommand(command, args) {
	return isQoderCommand(command) && args.includes("--acp");
}
function isCursorAcpCommand(command, args) {
	const commandToken = basenameToken(command);
	return commandToken === "cursor-agent" || commandToken === "agent" && args.includes("acp");
}
function isDevinAcpCommand(command, args) {
	return basenameToken(command) === "devin" && (args.includes("acp") || args.includes("--acp") || args.includes("--experimental-acp"));
}
function hasCommandFlag(args, flagName) {
	return args.some((arg) => arg === flagName || arg.startsWith(`${flagName}=`));
}
function normalizeQoderAllowedToolName(tool) {
	switch (tool.trim().toLowerCase()) {
		case "bash":
		case "glob":
		case "grep":
		case "ls":
		case "read":
		case "write": return tool.trim().toUpperCase();
		default: return tool.trim();
	}
}
function buildQoderAcpCommandArgs(initialArgs, options) {
	const args = [...initialArgs];
	const sessionOptions = options.sessionOptions;
	if (typeof sessionOptions?.maxTurns === "number" && !hasCommandFlag(args, "--max-turns")) args.push(`--max-turns=${sessionOptions.maxTurns}`);
	if (Array.isArray(sessionOptions?.allowedTools) && !hasCommandFlag(args, "--allowed-tools") && !hasCommandFlag(args, "--disallowed-tools")) {
		const encodedTools = sessionOptions.allowedTools.map(normalizeQoderAllowedToolName).join(",");
		args.push(`--allowed-tools=${encodedTools}`);
	}
	return args;
}
function resolveGeminiAcpStartupTimeoutMs() {
	const raw = process.env.ACPX_GEMINI_ACP_STARTUP_TIMEOUT_MS;
	if (typeof raw === "string" && raw.trim().length > 0) {
		const parsed = Number(raw);
		if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed);
	}
	return GEMINI_ACP_STARTUP_TIMEOUT_MS;
}
function resolveClaudeAcpSessionCreateTimeoutMs() {
	const raw = process.env.ACPX_CLAUDE_ACP_SESSION_CREATE_TIMEOUT_MS;
	if (typeof raw === "string" && raw.trim().length > 0) {
		const parsed = Number(raw);
		if (Number.isFinite(parsed) && parsed > 0) return Math.round(parsed);
	}
	return CLAUDE_ACP_SESSION_CREATE_TIMEOUT_MS;
}
function parseGeminiVersion(value) {
	if (typeof value !== "string") return;
	const normalized = value.trim();
	const match = normalized.match(/(\d+)\.(\d+)\.(\d+)/);
	if (!match) return;
	return {
		raw: normalized,
		parts: [
			Number(match[1]),
			Number(match[2]),
			Number(match[3])
		]
	};
}
function compareVersionParts(left, right) {
	for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
		const leftPart = left[index] ?? 0;
		const rightPart = right[index] ?? 0;
		if (leftPart !== rightPart) return leftPart - rightPart;
	}
	return 0;
}
async function detectGeminiVersion(command, context, diagnostic = false) {
	return parseGeminiVersion((await context.readOutput(command, ["--version"], GEMINI_VERSION_TIMEOUT_MS, diagnostic))?.split(/\r?\n/).map((line) => line.trim()).find((line) => /\d+\.\d+\.\d+/.test(line)));
}
async function resolveGeminiCommandArgs(command, args, context) {
	if (basenameToken(command) !== "gemini" || !args.includes("--acp")) return [...args];
	const version = await detectGeminiVersion(command, context);
	if (version && compareVersionParts(version.parts, GEMINI_ACP_FLAG_VERSION) < 0) return args.map((arg) => arg === "--acp" ? "--experimental-acp" : arg);
	return [...args];
}
async function buildGeminiAcpStartupTimeoutMessage(command, context) {
	const parts = ["Gemini CLI ACP startup timed out before initialize completed.", "This usually means the local Gemini CLI is waiting on interactive OAuth or has incompatible ACP subprocess behavior."];
	const version = await detectGeminiVersion(command, context, true);
	if (version) parts.push(`Detected Gemini CLI version: ${version.raw}.`);
	const env = context.env;
	if (!env.GEMINI_API_KEY && !env.GOOGLE_API_KEY) parts.push("No GEMINI_API_KEY or GOOGLE_API_KEY was set for non-interactive auth.");
	parts.push("Try upgrading Gemini CLI and using API-key-based auth for non-interactive ACP runs.");
	return parts.join(" ");
}
function buildClaudeAcpSessionCreateTimeoutMessage() {
	return [
		"Claude ACP session creation timed out before session/new completed.",
		"This matches the known persistent-session stall seen with some Claude Code and @agentclientprotocol/claude-agent-acp combinations.",
		"In harnessed or non-interactive runs, prefer --approve-all with nonInteractivePermissions=deny, upgrade Claude Code and the Claude ACP adapter, or use acpx claude exec as a one-shot fallback."
	].join(" ");
}
function buildCopilotAcpUnsupportedMessage() {
	return [
		"GitHub Copilot CLI ACP stdio mode is not available in the installed copilot binary.",
		"acpx copilot expects a Copilot CLI release that supports --acp --stdio.",
		"Detected copilot --help output without --acp support.",
		"Upgrade GitHub Copilot CLI to a release with ACP stdio support, or use --agent with another ACP-compatible adapter in the meantime."
	].join(" ");
}
async function ensureCopilotAcpSupport(command, context) {
	const helpOutput = await context.readOutput(command, ["--help"], COPILOT_HELP_TIMEOUT_MS);
	if (typeof helpOutput === "string" && !helpOutput.includes("--acp")) throw new CopilotAcpUnsupportedError(buildCopilotAcpUnsupportedMessage(), { retryable: false });
}
function buildClaudeCodeOptionsMeta(options, claudeAcp = false) {
	const claudeCodeOptions = {};
	if (claudeAcp) claudeCodeOptions.settingSources = resolveClaudeCodeSettingSources();
	if (options) assignClaudeCodeOptions(claudeCodeOptions, options, claudeAcp);
	const meta = {};
	if (Object.keys(claudeCodeOptions).length > 0) meta.claudeCode = { options: claudeCodeOptions };
	assignClaudeCodeSystemPrompt(meta, options?.systemPrompt);
	if (Object.keys(meta).length === 0) return;
	return meta;
}
function resolveClaudeCodeSettingSources(env = process.env) {
	if (env.ACPX_CLAUDE_INCLUDE_USER_SETTINGS?.trim() === "1") return ["user", ...CLAUDE_CODE_DEFAULT_SETTING_SOURCES];
	return [...CLAUDE_CODE_DEFAULT_SETTING_SOURCES];
}
function assignClaudeCodeOptions(target, options, claudeAcp) {
	if (typeof options.model === "string" && options.model.trim().length > 0 && (!claudeAcp || options.model.trim() !== "default")) target.model = options.model;
	if (Array.isArray(options.allowedTools)) target.allowedTools = [...options.allowedTools];
	if (Array.isArray(options.disallowedTools)) target.disallowedTools = [...options.disallowedTools];
	if (typeof options.maxTurns === "number") target.maxTurns = options.maxTurns;
}
function assignClaudeCodeSystemPrompt(target, systemPrompt) {
	if (typeof systemPrompt === "string" && systemPrompt.length > 0) {
		target.systemPrompt = systemPrompt;
		return;
	}
	if (isAppendSystemPrompt(systemPrompt)) target.systemPrompt = { append: systemPrompt.append };
}
function isAppendSystemPrompt(value) {
	return !!value && typeof value === "object" && typeof value.append === "string" && value.append.length > 0;
}
/** Antigravity advertises its own append-only system prompt slot at initialize. */
function advertisesAntigravitySystemPromptAppend(capabilityMeta) {
	return (capabilityMeta?.antigravity)?.systemPrompt?.append === true;
}
function acceptsMcpTransport(agentCapabilities, type) {
	const { mcpCapabilities, _meta } = agentCapabilities ?? {};
	const advertised = mcpCapabilities?.[type];
	if (advertised !== void 0 || type !== "http") return advertised === true;
	const antigravity = _meta?.antigravity;
	return typeof antigravity === "object" && antigravity !== null;
}
function withAntigravitySystemPrompt(meta, systemPrompt) {
	if (!isAppendSystemPrompt(systemPrompt)) return meta;
	return {
		...meta,
		antigravity: { systemPrompt: { append: systemPrompt.append } }
	};
}
function resolveClaudeCodeExecutable(platform = process.platform, env = process.env, cwd) {
	if (platform !== "win32") return;
	if (readWindowsEnvValue(env, "CLAUDE_CODE_EXECUTABLE")) return;
	return resolveWindowsExecutablePath("claude", env, cwd);
}
// src/acp/model-config-state.ts
function asRecord$6(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	return value;
}
function parseAvailableModel(value) {
	const option = asRecord$6(value);
	if (!option || typeof option.value !== "string" || typeof option.name !== "string") return;
	return {
		modelId: option.value,
		name: option.name
	};
}
function parseAvailableModelGroup(value) {
	const group = asRecord$6(value);
	if (!group || typeof group.group !== "string" || typeof group.name !== "string" || !Array.isArray(group.options)) return;
	const models = group.options.map((option) => parseAvailableModel(option));
	return models.every((model) => model !== void 0) ? models : void 0;
}
function parseAvailableModels(value) {
	if (!Array.isArray(value)) return;
	const directModels = value.map((option) => parseAvailableModel(option));
	if (directModels.every((model) => model !== void 0)) return directModels;
	const groupedModels = value.map((group) => parseAvailableModelGroup(group));
	return groupedModels.every((models) => models !== void 0) ? groupedModels.flat() : void 0;
}
function isModelSelectOption(option) {
	return option.type === "select" && (option.category === "model" || option.id === "model");
}
function parseModelConfigOption(option) {
	if (!isModelSelectOption(option) || typeof option.id !== "string" || typeof option.currentValue !== "string") return;
	const availableModels = parseAvailableModels(option.options);
	return availableModels ? {
		configId: option.id,
		currentModelId: option.currentValue,
		availableModels
	} : void 0;
}
function modelConfigPriority(option) {
	if (option.category !== "model") return 0;
	return option.id === "model" ? 2 : 1;
}
function modelStateFromConfigOptions(configOptions) {
	if (!Array.isArray(configOptions)) return;
	let selected;
	let selectedPriority = -1;
	for (const value of configOptions) {
		const option = asRecord$6(value);
		if (!option) continue;
		const models = parseModelConfigOption(option);
		if (!models) continue;
		const priority = modelConfigPriority(option);
		if (priority > selectedPriority) {
			selected = models;
			selectedPriority = priority;
		}
	}
	return selected;
}
// src/acp/model-support.ts
const REQUESTED_MODEL_UNSUPPORTED_ERROR_CODE = "ACP_MODEL_UNSUPPORTED";
const REQUESTED_MODEL_UNSUPPORTED_REASONS = ["missing-capability", "unadvertised-model"];
var RequestedModelUnsupportedError = class extends Error {
	code = REQUESTED_MODEL_UNSUPPORTED_ERROR_CODE;
	reason;
	ambiguous;
	constructor(message, reason, details) {
		super(message);
		this.name = "RequestedModelUnsupportedError";
		this.reason = reason;
		if (details?.ambiguous) this.ambiguous = true;
	}
};
function isRequestedModelUnsupportedReason(value) {
	return typeof value === "string" && REQUESTED_MODEL_UNSUPPORTED_REASONS.includes(value);
}
function isRequestedModelUnsupportedError(value) {
	if (value instanceof RequestedModelUnsupportedError) return true;
	if (!value || typeof value !== "object") return false;
	const candidate = value;
	return candidate.name === "RequestedModelUnsupportedError" && candidate.code === "ACP_MODEL_UNSUPPORTED" && isRequestedModelUnsupportedReason(candidate.reason);
}
function supportsLegacyClaudeCodeModelMetadata(agentCommand) {
	if (!agentCommand) return false;
	const { command, args } = splitCommandLine(agentCommand);
	return isClaudeAcpCommand(command, args);
}
function modelStateFromLegacyResponse(response) {
	if (!response || typeof response !== "object") return;
	const models = response.models;
	if (!models || typeof models.currentModelId !== "string" || !Array.isArray(models.availableModels)) return;
	const availableModels = models.availableModels.flatMap((entry) => {
		if (!entry || typeof entry !== "object") return [];
		const candidate = entry;
		return typeof candidate.modelId === "string" && typeof candidate.name === "string" ? [{
			modelId: candidate.modelId,
			name: candidate.name
		}] : [];
	});
	return {
		currentModelId: models.currentModelId,
		availableModels
	};
}
function modelStateFromSessionResponse(params) {
	return modelStateFromConfigOptions(params.configOptions) ?? modelStateFromLegacyResponse(params.response);
}
function formatAvailableModelIds(models) {
	const ids = models?.availableModels.map((model) => model.modelId.trim()).filter((modelId) => modelId.length > 0) ?? [];
	return ids.length > 0 ? ids.join(", ") : "none advertised";
}
function resolveRequestedModelId(params) {
	if (!params.models || !isCursorAcpCommandForModelAlias(params.agentCommand)) return params.requestedModel;
	if (params.models.availableModels.some((model) => model.modelId === params.requestedModel)) return params.requestedModel;
	const candidates = params.models.availableModels.map((model) => model.modelId).filter((modelId) => modelId.startsWith(`${params.requestedModel}[`));
	if (candidates.length > 1) throw new RequestedModelUnsupportedError(`Cannot select model "${params.requestedModel}": multiple advertised Cursor models match (${candidates.join(", ")}). Use an exact advertised model ID.`, "unadvertised-model", { ambiguous: true });
	return candidates.length === 1 ? candidates[0] : params.requestedModel;
}
function resolveRequestedConfigOption(params) {
	const modelConfigId = params.models?.configId;
	return {
		modelConfigId,
		resolvedValue: modelConfigId === params.configId ? resolveRequestedModelId({
			...params,
			requestedModel: params.value
		}) : params.value
	};
}
function modelSelectorValue(params) {
	return params.normalizeModelSelector && params.modelConfigId === params.configId ? params.value.trim() : params.value;
}
function isCursorAcpCommandForModelAlias(agentCommand) {
	if (!agentCommand) return false;
	const { command, args } = splitCommandLine(agentCommand);
	return isCursorAcpCommand(command, args);
}
function assertRequestedModelSupported(params) {
	if (!params.models) {
		if (supportsLegacyClaudeCodeModelMetadata(params.agentCommand)) return;
		throw new RequestedModelUnsupportedError(`Cannot ${params.context === "replay" ? "replay saved model" : "apply --model"} "${params.requestedModel}": the ACP agent did not advertise model support through a session config option or legacy models metadata, and the adapter does not support a startup model flag.`, "missing-capability");
	}
	if (!new Set(params.models.availableModels.map((model) => model.modelId)).has(params.requestedModel)) {
		const resolvedModel = resolveRequestedModelId(params);
		if (resolvedModel !== params.requestedModel) return `Cursor ACP advertised "${resolvedModel}" for requested model "${params.requestedModel}"; using the advertised id.`;
		if (supportsLegacyClaudeCodeModelMetadata(params.agentCommand)) return `requested model "${params.requestedModel}" was not in the Claude ACP advertised model list (${formatAvailableModelIds(params.models)}); forwarding it to Claude Code so the adapter can accept or reject it.`;
		throw new RequestedModelUnsupportedError(`Cannot ${params.context === "replay" ? "replay saved model" : "apply --model"} "${params.requestedModel}": the ACP agent did not advertise that model. Available models: ${formatAvailableModelIds(params.models)}.`, "unadvertised-model");
	}
}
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
// \0@oxc-project+runtime@0.163.0/helpers/esm/usingCtx.js
function _usingCtx() {
	var r = "function" == typeof SuppressedError ? SuppressedError : function(r, e) {
		var n = Error();
		return n.name = "SuppressedError", n.error = r, n.suppressed = e, n;
	}, e = {}, n = [];
	function using(r, e) {
		if (null != e) {
			if (Object(e) !== e) throw new TypeError("using declarations can only be used with objects, functions, null, or undefined.");
			if (r) var o = e[Symbol.asyncDispose || Symbol["for"]("Symbol.asyncDispose")];
			if (void 0 === o && (o = e[Symbol.dispose || Symbol["for"]("Symbol.dispose")], r)) var t = o;
			if ("function" != typeof o) throw new TypeError("Object is not disposable.");
			t && (o = function o() {
				try {
					t.call(e);
				} catch (r) {
					return Promise.reject(r);
				}
			}), n.push({
				v: e,
				d: o,
				a: r
			});
		} else r && n.push({
			d: e,
			a: r
		});
		return e;
	}
	return {
		e,
		u: using.bind(null, !1),
		a: using.bind(null, !0),
		d: function d() {
			var o, t = this.e, s = 0;
			function next() {
				for (; o = n.pop();) try {
					if (!o.a && 1 === s) return s = 0, n.push(o), Promise.resolve().then(next);
					if (o.d) {
						var r = o.d.call(o.v);
						if (o.a) return s |= 2, Promise.resolve(r).then(next, err);
					} else s |= 1;
				} catch (r) {
					return err(r);
				}
				if (1 === s) return t !== e ? Promise.reject(t) : Promise.resolve();
				if (t !== e) throw t;
			}
			function err(n) {
				return t = t !== e ? new r(n, t) : n, next();
			}
			return next();
		}
	};
}
// src/state-files.ts
async function writePrivateFile(filePath, content, options = {}) {
	try {
		var _usingCtx$1 = _usingCtx();
		const privateDirectory = options.privateDirectory !== false;
		await fs$1.mkdir(path.dirname(filePath), {
			recursive: true,
			mode: privateDirectory ? 448 : void 0
		});
		const directory = await fs$1.realpath(path.dirname(filePath));
		if (privateDirectory && process.platform !== "win32") await fs$1.chmod(directory, 448);
		const temporary = _usingCtx$1.a(await tempFile({
			rootDir: directory,
			prefix: "acpx-write",
			fileName: "record.json"
		}));
		const handle = await fs$1.open(temporary.path, "wx", 384);
		try {
			await handle.writeFile(content, "utf8");
			await handle.chmod(384);
		} finally {
			await handle.close();
		}
		await fs$1.rename(temporary.path, path.join(directory, path.basename(filePath)));
	} catch (_) {
		_usingCtx$1.e = _;
	} finally {
		await _usingCtx$1.d();
	}
}
async function writePrivateJsonFile(filePath, value) {
	await writePrivateFile(filePath, `${JSON.stringify(value, null, 2)}\n`);
}
// src/session/event-log.ts
const DEFAULT_EVENT_SEGMENT_MAX_BYTES = 67108864;
/** Upper bound stored for a newly imported journal. */
const MAX_EVENT_SEGMENTS = 1024;
function retainedEventMaxSegments(value) {
	if (!Number.isFinite(value) || value < 1) return 0;
	return Math.floor(value);
}
function boundedEventMaxSegments(value) {
	if (!Number.isFinite(value) || value < 1) return 0;
	return Math.min(Math.floor(value), MAX_EVENT_SEGMENTS);
}
function sessionBaseDir() {
	return path.join(os.homedir(), ".acpx", "sessions");
}
function safeSessionId(sessionId) {
	return encodeURIComponent(sessionId);
}
function sessionEventActivePath(sessionId) {
	return path.join(sessionBaseDir(), `${safeSessionId(sessionId)}.stream.ndjson`);
}
function sessionEventSegmentPath(sessionId, segment) {
	return path.join(sessionBaseDir(), `${safeSessionId(sessionId)}.stream.${segment}.ndjson`);
}
function sessionEventLockPath(sessionId) {
	return path.join(sessionBaseDir(), `${safeSessionId(sessionId)}.stream.lock`);
}
async function existingEventSegmentIndices(sessionId) {
	return (await sessionEventFiles(sessionId)).indices;
}
async function sessionEventFiles(sessionId) {
	const activeName = `${safeSessionId(sessionId)}.stream.ndjson`;
	const indices = [];
	let active = false;
	for (const name of await readSessionDirNames()) {
		if (name === activeName) {
			active = true;
			continue;
		}
		const index = eventSegmentIndex(sessionId, name);
		if (index !== void 0) indices.push(index);
	}
	return {
		indices,
		active
	};
}
async function readSessionDirNames() {
	try {
		return await fs$1.readdir(sessionBaseDir());
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") return [];
		throw error;
	}
}
function eventSegmentIndex(sessionId, name) {
	const prefix = `${safeSessionId(sessionId)}.stream.`;
	if (!name.startsWith(prefix) || !name.endsWith(".ndjson")) return;
	const middle = name.slice(prefix.length, -7);
	if (!/^[1-9]\d*$/.test(middle)) return;
	const index = Number(middle);
	return Number.isSafeInteger(index) ? index : void 0;
}
function defaultSessionEventLog(sessionId) {
	return {
		active_path: sessionEventActivePath(sessionId),
		segment_count: 5,
		max_segment_bytes: DEFAULT_EVENT_SEGMENT_MAX_BYTES,
		max_segments: 5,
		last_write_at: void 0,
		last_write_error: null
	};
}
// src/acp/jsonrpc.ts
function asRecord$5(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	return value;
}
function isAcpMessageObject(value) {
	return asRecord$5(value) !== null;
}
function hasValidId(value) {
	return value === null || typeof value === "string" || typeof value === "number" && Number.isFinite(value);
}
function isErrorObject(value) {
	const record = asRecord$5(value);
	return !!record && typeof record.code === "number" && Number.isFinite(record.code) && typeof record.message === "string";
}
function hasResultOrError(value) {
	const hasResult = Object.hasOwn(value, "result");
	const hasError = Object.hasOwn(value, "error");
	if (hasResult && hasError) return false;
	if (!hasResult && !hasError) return false;
	if (hasError && !isErrorObject(value.error)) return false;
	return true;
}
function hasMethod(value) {
	return typeof value.method === "string" && value.method.length > 0;
}
function isJsonRpcRequest(value) {
	return hasMethod(value) && Object.hasOwn(value, "id") && hasValidId(value.id);
}
function isJsonRpcNotificationRecord(value) {
	return hasMethod(value) && !Object.hasOwn(value, "id");
}
function isJsonRpcResponse(value) {
	if (hasMethod(value) || !Object.hasOwn(value, "id") || !hasValidId(value.id)) return false;
	return hasResultOrError(value);
}
function isAcpJsonRpcMessage(value) {
	const record = asRecord$5(value);
	if (!record || record.jsonrpc !== "2.0") return false;
	return isJsonRpcNotificationRecord(record) || isJsonRpcRequest(record) || isJsonRpcResponse(record);
}
function isJsonRpcNotification(message) {
	return Object.hasOwn(message, "method") && typeof message.method === "string" && !Object.hasOwn(message, "id");
}
function isSessionUpdateNotification(message) {
	return isJsonRpcNotification(message) && message.method === "session/update";
}
/** Shape check for a `session/update` payload, shared by the CLI and runtime paths. */
function sessionUpdateHasRequiredFields(update) {
	const kind = update.sessionUpdate;
	if (typeof kind !== "string") return false;
	if (isMessageChunkKind(kind)) return isChunkContent(update.content);
	if (kind === "plan") return Array.isArray(update.entries) && update.entries.every(isPlanEntry);
	if (kind === "compaction_update") return isCompactionUpdate(update);
	if (kind === "compaction_summary_chunk") return hasCompactionId(update) && isSummaryBlock(update.content);
	return true;
}
function isMessageChunkKind(kind) {
	return kind === "agent_message_chunk" || kind === "agent_thought_chunk" || kind === "user_message_chunk";
}
function isCompactionUpdate(update) {
	return hasCompactionId(update) && isNonBlankString(update.status) && (update.error === void 0 || update.error === null || typeof update.error === "string") && isReplacementSummary(update.summary);
}
/** Omitted, null (cleared), or a list of well-formed content blocks. */
function isReplacementSummary(value) {
	return value === void 0 || value === null || Array.isArray(value) && value.every(isSummaryBlock);
}
function hasCompactionId(update) {
	return isNonBlankString(update.compactionId);
}
/** Non-blank strings pass; padded values are kept verbatim by callers. */
function isNonBlankString(value) {
	return typeof value === "string" && value.trim().length > 0;
}
/** Fields an ACP content block of each known type requires. */
const REQUIRED_BLOCK_FIELDS = {
	text: ["text"],
	image: ["data", "mimeType"],
	audio: ["data", "mimeType"],
	resource_link: ["uri", "name"]
};
/**
* A compaction summary block (replacement or chunk): known types need their
* required fields, so a malformed block is dropped rather than misread.
*/
function isSummaryBlock(value) {
	const block = asRecord$5(value);
	if (block === null || typeof block.type !== "string") return false;
	if (block.type === "resource") return isEmbeddedResource(block.resource);
	return (Object.hasOwn(REQUIRED_BLOCK_FIELDS, block.type) ? REQUIRED_BLOCK_FIELDS[block.type] : []).every((field) => typeof block[field] === "string");
}
/** An embedded resource needs a `uri` and its `text` or `blob` contents. */
function isEmbeddedResource(value) {
	const resource = asRecord$5(value);
	return resource !== null && typeof resource.uri === "string" && (typeof resource.text === "string" || typeof resource.blob === "string");
}
function isChunkContent(value) {
	const content = asRecord$5(value);
	return content !== null && typeof content.type === "string" && (content.type !== "text" || typeof content.text === "string");
}
function isPlanEntry(value) {
	const entry = asRecord$5(value);
	return entry !== null && typeof entry.status === "string" && typeof entry.content === "string";
}
function extractSessionUpdateNotification(message) {
	if (!isSessionUpdateNotification(message)) return;
	const params = asRecord$5(message.params);
	if (!params) return;
	const sessionId = typeof params.sessionId === "string" ? params.sessionId : null;
	if (!sessionId) return;
	const update = asRecord$5(params.update);
	if (!update || !sessionUpdateHasRequiredFields(update)) return;
	return {
		sessionId,
		update
	};
}
function parsePromptStopReason(message) {
	if (!Object.hasOwn(message, "id") || !Object.hasOwn(message, "result")) return;
	const record = asRecord$5(message.result);
	if (!record) return;
	return typeof record.stopReason === "string" ? record.stopReason : void 0;
}
function parsePermissionNotice(message) {
	if (!Object.hasOwn(message, "id") || !Object.hasOwn(message, "result")) return;
	const notice = asRecord$5(asRecord$5(asRecord$5(message.result)?._meta)?.acpx)?.permissionNotice;
	return typeof notice === "string" ? notice : void 0;
}
function parseJsonRpcErrorMessage(message) {
	if (!Object.hasOwn(message, "error")) return;
	const errorRecord = asRecord$5(message.error);
	if (!errorRecord || typeof errorRecord.message !== "string") return;
	return errorRecord.message;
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
// src/session/journal.ts
const SESSION_JOURNAL_SCHEMA = "acpx.session.journal.v1";
const sequenceSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const resultSchema = z.union([z.object({
	status: z.enum(["completed", "cancelled"]),
	stopReason: z.string().optional(),
	_meta: z.record(z.string(), z.unknown()).nullable().optional()
}), z.object({
	status: z.literal("failed"),
	error: z.object({
		message: z.string(),
		code: z.string().optional(),
		detailCode: z.string().optional(),
		retryable: z.boolean().optional()
	})
})]);
const markerSchema = z.discriminatedUnion("type", [
	z.object({
		schema: z.literal(SESSION_JOURNAL_SCHEMA),
		type: z.literal("segment"),
		record_id: z.string(),
		sequence: sequenceSchema,
		message_sequence: sequenceSchema,
		request_id: z.string().nullable()
	}),
	z.object({
		schema: z.literal(SESSION_JOURNAL_SCHEMA),
		type: z.literal("turn_started"),
		request_id: z.string().min(1)
	}),
	z.object({
		schema: z.literal(SESSION_JOURNAL_SCHEMA),
		type: z.literal("turn_result"),
		request_id: z.string().min(1),
		result: resultSchema
	})
]);
const WATCH_PAGE_BYTES = 1048576;
function createJournalPage(options = {}) {
	const maxBytes = options.maxBytes ?? 1e400;
	if (!(maxBytes > 0)) throw new Error("Session journal page size must be positive");
	return {
		events: [],
		after: options.after ?? -1,
		bytes: 0,
		maxBytes
	};
}
function pageFull(page) {
	return page !== void 0 && page.bytes >= page.maxBytes;
}
function eventSink(page, sequence, bytes) {
	if (!page || sequence <= page.after) return;
	page.bytes += bytes;
	return page.events;
}
var SessionWatchError = class extends AcpxOperationalError {
	code;
	constructor(code, message) {
		super(message, {
			outputCode: code.startsWith("WATCH_CURSOR_") ? "USAGE" : "RUNTIME",
			detailCode: code,
			origin: "runtime",
			retryable: false
		});
		this.code = code;
	}
};
function corrupt(message) {
	throw new SessionWatchError("WATCH_JOURNAL_CORRUPT", message);
}
function sessionWatchCursor(recordId, sequence) {
	return Buffer.from(JSON.stringify([recordId, sequence])).toString("base64url");
}
function parseCursor(recordId, cursor) {
	let value;
	try {
		value = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8"));
	} catch {
		throw new SessionWatchError("WATCH_CURSOR_INVALID", "Invalid session watch cursor");
	}
	const parsed = z.tuple([z.string(), sequenceSchema]).safeParse(value);
	if (!parsed.success || sessionWatchCursor(...parsed.data) !== cursor) throw new SessionWatchError("WATCH_CURSOR_INVALID", "Invalid session watch cursor");
	if (parsed.data[0] !== recordId) throw new SessionWatchError("WATCH_CURSOR_FOREIGN", "Cursor belongs to another session");
	return parsed.data[1];
}
function fileIdentity(stat) {
	return `${stat.dev}:${stat.ino}:${stat.birthtimeNs}`;
}
async function pathIdentity(filePath) {
	try {
		return fileIdentity(await fs$1.lstat(filePath, { bigint: true }));
	} catch (error) {
		if (error instanceof Error && "code" in error && error.code === "ENOENT") return;
		throw error;
	}
}
function boundedJournalPaths(sessionId, saved) {
	const paths = [];
	for (let index = saved; index > 0; index -= 1) paths.push(sessionEventSegmentPath(sessionId, index));
	paths.push(sessionEventActivePath(sessionId));
	return paths;
}
function sparseRotationHoles(indices, present, saved) {
	const holes = [];
	if (!present.has(1)) holes.push(1);
	for (const index of indices) {
		const next = index + 1;
		if (index < saved && next <= saved && !present.has(next)) holes.push(next);
	}
	return holes;
}
function emptySegment() {
	return {
		offset: 0,
		sequence: 0,
		messageSequence: 0,
		requestId: null
	};
}
function unreadPage(state) {
	return state.pending?.kind === "unread" ? state.pending.bytes : void 0;
}
function completeLine(prefix, last) {
	if (!prefix) return last;
	const parts = [last];
	for (let part = prefix; part; part = part.previous) parts.push(part.bytes);
	return Buffer.concat(parts.toReversed());
}
function retryableSnapshotError(error) {
	return error instanceof Error && "code" in error && (error.code === "ENOENT" || error.code === "not-found" || error.code === "path-mismatch");
}
var SessionJournalReader = class {
	record;
	states = /* @__PURE__ */ new Map();
	constructor(record) {
		this.record = record;
	}
	async discoverPaths() {
		const saved = retainedEventMaxSegments(this.record.eventLog.max_segments);
		if (saved > 1024) return await this.discoverSparsePaths(saved);
		return { paths: boundedJournalPaths(this.record.acpxRecordId, saved) };
	}
	async discoverSparsePaths(saved) {
		const id = this.record.acpxRecordId;
		const files = await sessionEventFiles(id);
		const indices = files.indices.filter((index) => index <= saved);
		const holeIndices = sparseRotationHoles(indices, new Set(indices), saved);
		const paths = [.../* @__PURE__ */ new Set([...indices, ...holeIndices])].toSorted((left, right) => right - left).map((index) => sessionEventSegmentPath(id, index));
		const active = sessionEventActivePath(id);
		paths.push(active);
		const holes = new Set(holeIndices.map((index) => sessionEventSegmentPath(id, index)));
		if (!files.active) holes.add(active);
		return {
			paths,
			holes
		};
	}
	async openSnapshot(signal) {
		for (;;) {
			signal?.throwIfAborted();
			const segments = [];
			try {
				const scan = await this.discoverPaths();
				const paths = await this.openPresentSegments(segments, scan.paths);
				if (await this.matchesSnapshot(paths, segments, scan.holes)) return segments;
			} catch (error) {
				if (!retryableSnapshotError(error)) {
					await this.closeSnapshot(segments);
					throw error;
				}
			}
			await this.closeSnapshot(segments);
			await setTimeout$1(5, void 0, { signal });
		}
	}
	async openPresentSegments(segments, paths) {
		const present = await Promise.all(paths.map((filePath) => statRegularFile(filePath)));
		if (present.every((entry) => entry.missing)) return paths;
		const directory = await root(path.dirname(paths[0]));
		const results = await Promise.allSettled(paths.filter((_, index) => !present[index].missing).map(async (filePath) => {
			const opened = await directory.open(path.basename(filePath), { symlinks: "reject" });
			try {
				return {
					filePath,
					opened,
					identity: fileIdentity(await opened.handle.stat({ bigint: true }))
				};
			} catch (error) {
				await opened[Symbol.asyncDispose]();
				throw error;
			}
		}));
		let failure;
		for (const result of results) if (result.status === "fulfilled") segments.push(result.value);
		else failure ??= result.reason;
		if (failure) throw failure;
		return paths;
	}
	async closeSnapshot(segments) {
		await Promise.all(segments.map(({ opened }) => opened[Symbol.asyncDispose]()));
	}
	async matchesSnapshot(paths, segments, holes) {
		const current = await Promise.all(paths.map(pathIdentity));
		const identities = new Map(segments.map((entry) => [entry.filePath, entry.identity]));
		return paths.every((filePath, index) => {
			const expected = identities.get(filePath);
			if (current[index] !== expected) return false;
			return holes === void 0 || expected !== void 0 || holes.has(filePath);
		});
	}
	async withSnapshot(read, signal) {
		for (;;) {
			const segments = await this.openSnapshot(signal);
			try {
				const outcome = await read(segments).then((value) => ({ value }), (error) => {
					if (!(error instanceof SessionWatchError) || error.code !== "WATCH_JOURNAL_CORRUPT") throw error;
					return { error };
				});
				const scan = await this.discoverPaths();
				if (await this.matchesSnapshot(scan.paths, segments, scan.holes)) {
					signal?.throwIfAborted();
					if ("error" in outcome) throw outcome.error;
					return outcome.value;
				}
			} finally {
				await this.closeSnapshot(segments);
			}
			await setTimeout$1(5, void 0, { signal });
		}
	}
	async readAcpMessages() {
		return await this.withSnapshot(async (segments) => {
			const messages = [];
			for (const { opened } of segments) {
				const payload = await opened.handle.readFile("utf8");
				for (const line of payload.split("\n")) try {
					const value = JSON.parse(line);
					if (isAcpJsonRpcMessage(value)) messages.push(value);
				} catch {}
			}
			return messages;
		});
	}
	async readTail() {
		return await this.withSnapshot(async (segments) => {
			let tail = emptySegment();
			let active = emptySegment();
			for (const segment of segments.toReversed()) {
				const state = emptySegment();
				await this.readSegment(segment.opened.handle, segment.opened.stat.size, state, void 0);
				if (segment.filePath === sessionEventActivePath(this.record.acpxRecordId)) active = state;
				if (state.firstSequence !== void 0) {
					tail = state;
					break;
				}
			}
			return {
				sequence: tail.sequence,
				messageSequence: tail.firstSequence === void 0 ? void 0 : tail.messageSequence,
				requestId: tail.requestId,
				activeSize: active.offset,
				activeAnchored: active.firstSequence !== void 0,
				activePartial: active.pending !== void 0
			};
		});
	}
	async read(signal, options) {
		const { result, states } = await this.withSnapshot(async (segments) => {
			const page = createJournalPage(options);
			const states = new Map(this.states);
			let hasMore = false;
			let firstSequence;
			let tail = emptySegment();
			let active = emptySegment();
			for (const segment of segments) {
				const state = { ...states.get(segment.identity) ?? emptySegment() };
				await this.readSegment(segment.opened.handle, segment.opened.stat.size, state, page, signal);
				states.set(segment.identity, state);
				if (state.firstSequence !== void 0) {
					if (firstSequence === void 0) firstSequence = state.firstSequence;
					else if (state.firstSequence !== tail.sequence) corrupt("Session journal segments are not contiguous");
					tail = state;
				}
				if (segment.filePath === sessionEventActivePath(this.record.acpxRecordId)) active = state;
				if (pageFull(page)) {
					hasMore = true;
					break;
				}
			}
			this.pruneStates(states, segments);
			return {
				states,
				result: {
					events: page.events,
					hasMore,
					firstSequence,
					sequence: tail.sequence,
					messageSequence: tail.messageSequence,
					requestId: tail.requestId,
					activeSize: active.offset,
					activeAnchored: active.firstSequence !== void 0,
					activePartial: active.pending !== void 0
				}
			};
		}, signal);
		signal?.throwIfAborted();
		this.states = states;
		return result;
	}
	pruneStates(states, segments) {
		const retained = new Set(segments.map((entry) => entry.identity));
		for (const identity of states.keys()) if (!retained.has(identity)) states.delete(identity);
	}
	async readSegment(handle, size, state, page, signal) {
		if (size < state.offset) corrupt("Session journal was truncated while watching");
		const buffer = Buffer.alloc(Math.min(65536, size - state.offset));
		let chunk = unreadPage(state);
		for (;;) {
			signal?.throwIfAborted();
			if (chunk) this.consumeChunk(chunk, state, page);
			if (pageFull(page) || state.offset >= size) return;
			const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, size - state.offset), state.offset);
			if (bytesRead === 0) corrupt("Session journal changed while reading");
			state.offset += bytesRead;
			chunk = buffer.subarray(0, bytesRead);
		}
	}
	consumeChunk(chunk, state, page) {
		let prefix = state.pending?.kind === "partial" ? state.pending : void 0;
		state.pending = void 0;
		let start = 0;
		for (let end = chunk.indexOf(10); end >= 0; end = chunk.indexOf(10, start)) {
			const line = completeLine(prefix, chunk.subarray(start, end));
			prefix = void 0;
			this.consumeLine(line.toString("utf8"), state, page, line.length + 1);
			start = end + 1;
			if (pageFull(page)) break;
		}
		if (start < chunk.length) {
			const rest = chunk.subarray(start);
			state.pending = pageFull(page) ? {
				kind: "unread",
				bytes: rest
			} : {
				kind: "partial",
				bytes: Buffer.from(rest),
				previous: prefix
			};
		}
	}
	consumeLine(line, state, page, bytes) {
		const entry = decodeJournalLine(line, state.firstSequence !== void 0);
		if (!entry) return;
		if (entry.type === "marker") {
			this.consumeMarker(entry.marker, state, page, bytes);
			return;
		}
		if (state.firstSequence === void 0) return;
		this.advance(state);
		state.messageSequence += 1;
		eventSink(page, state.sequence, bytes)?.push({
			...this.eventPosition(state),
			type: "message",
			requestId: state.requestId,
			message: entry.message
		});
	}
	advance(state) {
		state.sequence += 1;
		if (!Number.isSafeInteger(state.sequence)) corrupt("Session journal sequence exceeds its supported range");
	}
	eventPosition(state) {
		return {
			sequence: state.sequence,
			cursor: sessionWatchCursor(this.record.acpxRecordId, state.sequence)
		};
	}
	consumeMarker(marker, state, page, bytes) {
		if (marker.type === "segment") {
			this.acceptAnchor(marker, state);
			return;
		}
		if (state.firstSequence === void 0) corrupt("Session journal lifecycle record has no segment anchor");
		this.advance(state);
		if (marker.type === "turn_started") {
			state.requestId = marker.request_id;
			eventSink(page, state.sequence, bytes)?.push({
				...this.eventPosition(state),
				type: "turn_started",
				requestId: state.requestId
			});
		} else {
			if (state.requestId !== marker.request_id) corrupt("Session journal result does not match the active request");
			eventSink(page, state.sequence, bytes)?.push({
				...this.eventPosition(state),
				type: "turn_result",
				requestId: state.requestId,
				result: marker.result
			});
			state.requestId = null;
		}
	}
	acceptAnchor(anchor, state) {
		if (state.firstSequence !== void 0 || anchor.record_id !== this.record.acpxRecordId) corrupt("Invalid session journal segment anchor");
		state.firstSequence = anchor.sequence;
		state.sequence = anchor.sequence;
		state.messageSequence = anchor.message_sequence;
		state.requestId = anchor.request_id;
	}
};
function decodeJournalLine(line, anchored) {
	let value;
	try {
		value = JSON.parse(line);
	} catch {
		if (anchored) corrupt("Invalid complete line in session journal");
		return;
	}
	if (isAcpJsonRpcMessage(value)) return {
		type: "message",
		message: value
	};
	const marker = markerSchema.safeParse(value);
	if (marker.success) return {
		type: "marker",
		marker: marker.data
	};
	if (anchored || hasJournalSchema(value)) corrupt("Invalid record in session journal");
}
function hasJournalSchema(value) {
	return value !== null && typeof value === "object" && "schema" in value;
}
function watchSession(options) {
	return { [Symbol.asyncIterator]() {
		const stopped = new AbortController();
		const signal = options.signal ? AbortSignal.any([options.signal, stopped.signal]) : stopped.signal;
		const iterator = iterateSession({
			...options,
			signal
		});
		return {
			next: () => iterator.next(),
			return: async () => {
				stopped.abort();
				return await iterator.return();
			}
		};
	} };
}
async function* iterateSession(options) {
	const { signal } = options;
	if (signal.aborted) return;
	const record = await settleUnlessAborted(Promise.resolve(options.record), signal);
	if (!record) return;
	yield* iterateJournal(record, options);
}
async function* iterateJournal(record, options) {
	const { signal } = options;
	let after = options.cursor === void 0 ? -1 : parseCursor(record.acpxRecordId, options.cursor);
	const reader = new SessionJournalReader(record);
	let first = true;
	const observation = {};
	for (;;) {
		if (signal.aborted) return;
		const snapshot = await settleUnlessAborted(reader.read(signal, {
			after,
			maxBytes: WATCH_PAGE_BYTES
		}), signal);
		if (!snapshot) return;
		assertRetainedCursor(after, snapshot, first);
		first = false;
		for (const { sequence, ...event } of snapshot.events) {
			if (signal.aborted) return;
			after = sequence;
			yield event;
		}
		if (!await continueAfterPage(record, snapshot, options, observation)) return;
	}
}
async function continueAfterPage(record, snapshot, options, observation) {
	if (options.signal.aborted || confirmsTerminalObservation(snapshot, observation)) return false;
	if (!snapshot.hasMore && options.continueWatching) {
		const decision = await settleUnlessAborted(options.continueWatching(record, snapshot.requestId), options.signal).catch((error) => {
			if (error instanceof SessionWatchError && error.code === "WATCH_OUTCOME_UNKNOWN") return error;
			throw error;
		});
		if (decision !== true) {
			observation.terminal = {
				requestId: snapshot.requestId,
				error: decision instanceof SessionWatchError ? decision : void 0
			};
			return !options.signal.aborted;
		}
	}
	await settleUnlessAborted(setTimeout$1(snapshot.hasMore ? 0 : 100, void 0, { signal: options.signal }), options.signal);
	return !options.signal.aborted;
}
function confirmsTerminalObservation(snapshot, observation) {
	const terminal = observation.terminal;
	delete observation.terminal;
	if (!terminal || snapshot.events.length > 0 || snapshot.hasMore || snapshot.requestId !== terminal.requestId) return false;
	if (terminal.error) throw terminal.error;
	return true;
}
function assertRetainedCursor(after, snapshot, first) {
	if (after < 0) return;
	if (after > snapshot.sequence) throw new SessionWatchError(first ? "WATCH_CURSOR_FUTURE" : "WATCH_CURSOR_EXPIRED", "Cursor is beyond the available session journal");
	if (snapshot.firstSequence !== void 0 && after < snapshot.firstSequence) throw new SessionWatchError("WATCH_CURSOR_EXPIRED", "Cursor is older than retained session history");
}
async function settleUnlessAborted(operation, signal) {
	try {
		return await operation;
	} catch (error) {
		if (signal?.aborted) return;
		throw error;
	}
}
// src/acp/agent-session-id.ts
const AGENT_SESSION_ID_META_KEYS = ["agentSessionId", "sessionId"];
function normalizeAgentSessionId(value) {
	if (typeof value !== "string") return;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : void 0;
}
function asMetaRecord(meta) {
	if (!meta || typeof meta !== "object" || Array.isArray(meta)) return;
	return meta;
}
function extractAgentSessionId(meta) {
	const record = asMetaRecord(meta);
	if (!record) return;
	for (const key of AGENT_SESSION_ID_META_KEYS) {
		const normalized = normalizeAgentSessionId(record[key]);
		if (normalized) return normalized;
	}
}
// src/session/persistence/serialize.ts
function serializeSessionRecordForDisk(record) {
	return {
		schema: SESSION_RECORD_SCHEMA,
		acpx_record_id: record.acpxRecordId,
		acp_session_id: record.acpSessionId,
		agent_session_id: normalizeAgentSessionId(record.agentSessionId),
		agent_command: record.agentCommand,
		agent_argv: record.agentArgv,
		cwd: record.cwd,
		name: record.name,
		created_at: record.createdAt,
		last_used_at: record.lastUsedAt,
		last_seq: record.lastSeq,
		last_request_id: record.lastRequestId,
		event_log: record.eventLog,
		closed: record.closed,
		closed_at: record.closedAt,
		pid: record.pid,
		agent_started_at: record.agentStartedAt,
		last_prompt_at: record.lastPromptAt,
		last_agent_exit_code: record.lastAgentExitCode,
		last_agent_exit_signal: record.lastAgentExitSignal,
		last_agent_exit_at: record.lastAgentExitAt,
		last_agent_disconnect_reason: record.lastAgentDisconnectReason,
		protocol_version: record.protocolVersion,
		agent_capabilities: record.agentCapabilities,
		agent_info: record.agentInfo,
		initialize_meta: record.initializeMeta,
		title: record.title,
		messages: record.messages,
		updated_at: record.updated_at,
		cumulative_token_usage: record.cumulative_token_usage,
		cumulative_cost: record.cumulative_cost,
		request_token_usage: record.request_token_usage,
		acpx: record.acpx,
		session_materialization: record.sessionMaterialization,
		imported_from: record.importedFrom ? {
			record_id: record.importedFrom.recordId,
			cwd_original: record.importedFrom.cwdOriginal,
			exported_by: record.importedFrom.exportedBy,
			exported_at: record.importedFrom.exportedAt
		} : void 0
	};
}
// src/acp/builtin-command-migration.ts
const LEGACY_AGENT_COMMANDS = {
	pi: [
		"npx pi-acp",
		"npx pi-acp@^0.0.22",
		"npx pi-acp@^0.0.26",
		"npx pi-acp@^0.0.31",
		"npx pi-acp@^0.0.33",
		"npx --package=pi-acp@^0.0.33 -- pi-acp"
	],
	codex: [
		"npx @zed-industries/codex-acp",
		"npx @zed-industries/codex-acp@^0.9.5",
		"npx @zed-industries/codex-acp@^0.10.0",
		"npx @zed-industries/codex-acp@^0.11.1",
		"npx @zed-industries/codex-acp@^0.12.0",
		"npx -y @agentclientprotocol/codex-acp@^0.0.44",
		"npx -y @agentclientprotocol/codex-acp@^1.1.4",
		"npx -y @agentclientprotocol/codex-acp@^1.1.5",
		"npx -y --package=@agentclientprotocol/codex-acp@^1.1.5 -- codex-acp",
		"npx -y @agentclientprotocol/codex-acp@^2.14.1",
		"npx -y --package=@agentclientprotocol/codex-acp@^2.14.1 -- codex-acp"
	],
	claude: [
		"npx @zed-industries/claude-agent-acp",
		"npx -y @zed-industries/claude-agent-acp",
		"npx -y @zed-industries/claude-agent-acp@^0.21.0",
		"npx -y @zed-industries/claude-agent-acp@^0.23.1",
		"npx -y @zed-industries/claude-agent-acp@^0.24.2",
		"npx -y @zed-industries/claude-agent-acp@^0.25.0",
		"npx -y @zed-industries/claude-agent-acp@^0.31.0",
		"npx -y @agentclientprotocol/claude-agent-acp@^0.24.2",
		"npx -y @agentclientprotocol/claude-agent-acp@^0.25.0",
		"npx -y @agentclientprotocol/claude-agent-acp@^0.31.0",
		"npx -y @agentclientprotocol/claude-agent-acp@^0.36.1",
		"npx -y @agentclientprotocol/claude-agent-acp@^0.37.0",
		"npx -y @agentclientprotocol/claude-agent-acp@^0.60.0",
		"npx -y @agentclientprotocol/claude-agent-acp@^0.76.0",
		"npx -y @agentclientprotocol/claude-agent-acp@^0.81.2",
		"npx -y @agentclientprotocol/claude-agent-acp@^0.95.0",
		"npx -y --package=@agentclientprotocol/claude-agent-acp@^0.95.0 -- claude-agent-acp",
		"npm exec @agentclientprotocol/claude-agent-acp@^0.25.0",
		"npm exec @agentclientprotocol/claude-agent-acp@^0.31.0",
		"npm exec @agentclientprotocol/claude-agent-acp@^0.36.1",
		"npm exec @agentclientprotocol/claude-agent-acp@^0.37.0",
		"npm exec @agentclientprotocol/claude-agent-acp@^0.60.0",
		"npm exec @agentclientprotocol/claude-agent-acp@^0.76.0",
		"npm exec @agentclientprotocol/claude-agent-acp@^0.81.2",
		"npm exec @agentclientprotocol/claude-agent-acp@^0.95.0"
	],
	gemini: ["gemini", "gemini --experimental-acp"],
	kilocode: ["npx -y @kilocode/cli acp"],
	kiro: ["kiro-cli acp"],
	mux: [
		"npx -y mux@^0.27.0 acp",
		"npx -y mux@^0.28.0 acp",
		"npx -y --package=mux@^0.28.0 -- mux acp"
	],
	opencode: ["npx opencode-ai", "npx -y opencode-ai acp"]
};
function currentArgv(name) {
	const argv = AGENT_ARGV_REGISTRY[name];
	return argv ? [...argv] : void 0;
}
function isFallbackCommand(name, agentCommand) {
	return (BUILT_IN_AGENT_PACKAGES[name]?.legacyFallbackCommands ?? []).includes(agentCommand);
}
/** Built-in agent whose current or earlier default command is exactly `agentCommand`. */
function builtInAgentForCommand(agentCommand) {
	return Object.keys(AGENT_REGISTRY).find((name) => AGENT_REGISTRY[name] === agentCommand) ?? Object.keys(BUILT_IN_AGENT_PACKAGES).find((name) => isFallbackCommand(name, agentCommand)) ?? Object.keys(LEGACY_AGENT_COMMANDS).find((name) => LEGACY_AGENT_COMMANDS[name].includes(agentCommand));
}
function resolveAgentArgvForCommand(agentCommand) {
	const name = builtInAgentForCommand(agentCommand);
	return name ? currentArgv(name) : void 0;
}
function commandArgv(agentCommand) {
	const { command, args } = splitCommandLine(agentCommand);
	return [command, ...args];
}
function sameArgv(left, right) {
	return left.length === right.length && left.every((value, index) => value === right[index]);
}
function launchesBuiltIn(agentCommand, agentArgv, name) {
	return agentArgv === void 0 || sameArgv(agentArgv, commandArgv(agentCommand)) || sameArgv(agentArgv, AGENT_ARGV_REGISTRY[name] ?? []);
}
/**
* Maps a saved launch identity from an earlier built-in default onto the current
* built-in command and argv, so agent-scoped lookup keeps finding the session
* after an adapter range change. Identities with a custom argv, and commands
* acpx never shipped as a built-in default, are returned unchanged.
*/
function migrateBuiltInAgentIdentity(agentCommand, agentArgv) {
	const name = builtInAgentForCommand(agentCommand);
	const current = name ? AGENT_REGISTRY[name] : void 0;
	if (!name || !current || current === agentCommand) return {
		agentCommand,
		agentArgv
	};
	if (!launchesBuiltIn(agentCommand, agentArgv, name)) return {
		agentCommand,
		agentArgv
	};
	return {
		agentCommand: current,
		agentArgv: currentArgv(name)
	};
}
/** The agent command a session saved under `agentCommand` is filed under after migration. */
function canonicalAgentCommand(agentCommand) {
	return migrateBuiltInAgentIdentity(agentCommand).agentCommand;
}
// src/session/persistence/parse.ts
function asRecord$4(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	return value;
}
function hasOwn$1(source, key) {
	return Object.prototype.hasOwnProperty.call(source, key);
}
function isStringArray(value) {
	return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}
function parseAgentInfo(value) {
	const info = asRecord$4(value);
	if (typeof info?.name !== "string" || typeof info.version !== "string") return;
	return {
		name: info.name,
		version: info.version,
		...typeof info.title === "string" ? { title: info.title } : {}
	};
}
function parseOptionalAgentArgv(value) {
	return isStringArray(value) && value.length > 0 && value[0]?.length > 0 ? value : void 0;
}
function parsePersistedAgentIdentity(agentCommand, rawArgv) {
	const identity = migrateBuiltInAgentIdentity(agentCommand, parseOptionalAgentArgv(rawArgv));
	return {
		agentCommand: identity.agentCommand,
		agentArgv: identity.agentArgv ?? resolveAgentArgvForCommand(identity.agentCommand)
	};
}
function hasModelConfigOption(options) {
	if (!Array.isArray(options)) return false;
	return options.some((entry) => {
		const option = asRecord$4(entry);
		return option?.category === "model" || option?.id === "model";
	});
}
function parseConfigOptions(raw) {
	if (!Array.isArray(raw) || !raw.every((entry) => asRecord$4(entry) !== void 0)) return;
	return raw;
}
function parseAvailableCommand(raw) {
	if (typeof raw === "string") {
		const name = raw.trim();
		return name ? { name } : void 0;
	}
	const record = asRecord$4(raw);
	if (!record) return;
	const name = parseNonEmptyString$1(record.name);
	if (!name) return;
	const description = parseNonEmptyString$1(record.description);
	return {
		name,
		...description ? { description } : {},
		...typeof record.has_input === "boolean" ? { has_input: record.has_input } : {}
	};
}
function parseAvailableCommands(raw) {
	if (!Array.isArray(raw)) return;
	const commands = raw.map((entry) => parseAvailableCommand(entry)).filter((entry) => entry !== void 0);
	return commands.length > 0 ? commands : void 0;
}
function parseNonEmptyString$1(value) {
	if (typeof value !== "string") return;
	const trimmed = value.trim();
	return trimmed ? trimmed : void 0;
}
function parseTokenUsage(raw) {
	if (raw === void 0 || raw === null) return;
	const record = asRecord$4(raw);
	if (!record) return null;
	const usage = {};
	for (const field of [
		"input_tokens",
		"output_tokens",
		"cache_creation_input_tokens",
		"cache_read_input_tokens",
		"thought_tokens",
		"total_tokens"
	]) {
		const value = record[field];
		if (value === void 0) continue;
		if (!isNonNegativeFiniteNumber(value)) return null;
		usage[field] = value;
	}
	return usage;
}
function isNonNegativeFiniteNumber(value) {
	return typeof value === "number" && Number.isFinite(value) && value >= 0;
}
function parseUsageCost(raw) {
	if (raw === void 0 || raw === null) return;
	const record = asRecord$4(raw);
	if (!record) return null;
	return parseUsageCostRecord(record);
}
function parseUsageCostRecord(record) {
	const amount = parseCostAmount(record.amount);
	const currency = parseCostCurrency(record.currency);
	if (amount === null || currency === null) return null;
	const cost = {
		...amount !== void 0 ? { amount } : {},
		...currency !== void 0 ? { currency } : {}
	};
	return Object.keys(cost).length > 0 ? cost : void 0;
}
function parseCostAmount(value) {
	if (value === void 0) return;
	return isNonNegativeFiniteNumber(value) ? value : null;
}
function parseCostCurrency(value) {
	if (value === void 0) return;
	if (typeof value !== "string") return null;
	const currency = value.trim();
	return currency.length > 0 ? currency : void 0;
}
function parseRequestTokenUsage(raw) {
	if (raw === void 0 || raw === null) return;
	const record = asRecord$4(raw);
	if (!record) return null;
	const usage = {};
	for (const [key, value] of Object.entries(record)) {
		const parsed = parseTokenUsage(value);
		if (parsed == null) return null;
		Object.defineProperty(usage, key, {
			value: parsed,
			writable: true,
			enumerable: true,
			configurable: true
		});
	}
	return usage;
}
function isValidImageSize(size) {
	if (size === void 0 || size === null) return true;
	const record = asRecord$4(size);
	return !!record && isFiniteNumber(record.width) && isFiniteNumber(record.height);
}
function isSessionMessageImage(raw) {
	const record = asRecord$4(raw);
	if (!record || typeof record.source !== "string" || !isOptionalString(record.mime_type)) return false;
	return isValidImageSize(record.size);
}
function isSessionMessageAudio(raw) {
	const record = asRecord$4(raw);
	return !!record && typeof record.source === "string" && typeof record.mime_type === "string";
}
function isFiniteNumber(value) {
	return typeof value === "number" && Number.isFinite(value);
}
function isUserContent(raw) {
	const record = asRecord$4(raw);
	if (!record) return false;
	if (typeof record.Text === "string") return true;
	if (record.Mention !== void 0) {
		const mention = asRecord$4(record.Mention);
		return !!mention && typeof mention.uri === "string" && typeof mention.content === "string";
	}
	if (record.Image !== void 0) return isSessionMessageImage(record.Image);
	if (record.Audio !== void 0) return isSessionMessageAudio(record.Audio);
	return false;
}
function isToolUse(raw) {
	const record = asRecord$4(raw);
	return !!record && hasStringFields$1(record, [
		"id",
		"name",
		"raw_input"
	]) && hasOwn$1(record, "input") && typeof record.is_input_complete === "boolean" && isOptionalString(record.thought_signature);
}
function hasStringFields$1(record, keys) {
	return keys.every((key) => typeof record[key] === "string");
}
function isOptionalString(value) {
	return value === void 0 || value === null || typeof value === "string";
}
function isToolResultContent(raw) {
	const record = asRecord$4(raw);
	if (!record) return false;
	if (typeof record.Text === "string") return true;
	if (record.Image !== void 0) return isSessionMessageImage(record.Image);
	return false;
}
function isToolResult(raw) {
	const record = asRecord$4(raw);
	return !!record && typeof record.tool_use_id === "string" && typeof record.tool_name === "string" && typeof record.is_error === "boolean" && isToolResultContent(record.content);
}
function isAgentContent(raw) {
	const record = asRecord$4(raw);
	if (!record) return false;
	if (typeof record.Text === "string") return true;
	if (record.Thinking !== void 0) return isThinkingContent(record.Thinking);
	if (typeof record.RedactedThinking === "string") return true;
	if (record.ToolUse !== void 0) return isToolUse(record.ToolUse);
	return false;
}
function isThinkingContent(raw) {
	const thinking = asRecord$4(raw);
	return !!thinking && typeof thinking.text === "string" && isOptionalString(thinking.signature);
}
function isUserMessage$1(raw) {
	const record = asRecord$4(raw);
	if (!record || record.User === void 0) return false;
	const user = asRecord$4(record.User);
	return !!user && typeof user.id === "string" && Array.isArray(user.content) && user.content.every((entry) => isUserContent(entry));
}
function isAgentMessage$1(raw) {
	const record = asRecord$4(raw);
	if (!record || record.Agent === void 0) return false;
	const agent = asRecord$4(record.Agent);
	if (!agent || !Array.isArray(agent.content) || !agent.content.every(isAgentContent)) return false;
	const toolResults = asRecord$4(agent.tool_results);
	if (!toolResults) return false;
	return Object.values(toolResults).every(isToolResult);
}
function isConversationMessage(raw) {
	return raw === "Resume" || isUserMessage$1(raw) || isAgentMessage$1(raw);
}
function parseConversationRecord(record) {
	if (!hasValidConversationCore(record)) return;
	const title = parseConversationTitle(record.title);
	if (title === INVALID_VALUE) return;
	const cumulativeTokenUsage = parseTokenUsage(record.cumulative_token_usage);
	const cumulativeCost = parseUsageCost(record.cumulative_cost);
	const requestTokenUsage = parseRequestTokenUsage(record.request_token_usage);
	if (cumulativeTokenUsage === null || cumulativeCost === null || requestTokenUsage === null) return;
	return {
		title,
		messages: record.messages,
		updated_at: record.updated_at,
		cumulative_token_usage: cumulativeTokenUsage ?? {},
		cumulative_cost: cumulativeCost,
		request_token_usage: requestTokenUsage ?? {}
	};
}
const INVALID_VALUE = Symbol("invalid");
function parseConversationTitle(value) {
	if (value === void 0 || value === null || typeof value === "string") return value;
	return INVALID_VALUE;
}
function hasValidConversationCore(record) {
	return Array.isArray(record.messages) && record.messages.every(isConversationMessage) && typeof record.updated_at === "string";
}
function assignDesiredOptions(state, record) {
	const desiredConfigOptions = parseStringMap(record.desired_config_options);
	if (desiredConfigOptions) {
		state.desired_config_options = desiredConfigOptions;
		if (record.pending_codex_speed === "fast-mode" || record.pending_codex_speed === "ultrafast-mode" || record.pending_codex_speed === "selector") state.pending_codex_speed = record.pending_codex_speed;
	}
}
function parseAcpxState(raw) {
	const record = asRecord$4(raw);
	if (!record) return;
	const state = {};
	if (record.session_origin === "new" || record.session_origin === "resume") state.session_origin = record.session_origin;
	if (record.reset_on_next_ensure === true) state.reset_on_next_ensure = true;
	assignStringState(state, "current_mode_id", record.current_mode_id);
	assignStringState(state, "desired_mode_id", record.desired_mode_id);
	assignDesiredOptions(state, record);
	const modelNames = parseStringMap(record.available_model_names, true);
	if (modelNames) state.available_model_names = modelNames;
	assignParsedModelState(state, record);
	const availableCommands = parseAvailableCommands(record.available_commands);
	if (availableCommands) state.available_commands = availableCommands;
	assignParsedSessionOptions(state, record.session_options);
	return state;
}
function assignParsedModelState(state, record) {
	assignStringState(state, "current_model_id", record.current_model_id);
	if (isStringArray(record.available_models)) state.available_models = [...record.available_models];
	if (record.model_control === "config_option" || record.model_control === "legacy_set_model") state.model_control = record.model_control;
	const configOptions = parseConfigOptions(record.config_options);
	if (configOptions) state.config_options = configOptions;
	if (state.model_control === void 0 && state.available_models !== void 0) state.model_control = hasModelConfigOption(state.config_options) ? "config_option" : "legacy_set_model";
}
function assignStringState(state, key, value) {
	if (typeof value === "string") state[key] = value;
}
function parseStringMap(raw, preserveEmpty = false) {
	const record = asRecord$4(raw);
	if (!record) return;
	const parsed = Object.fromEntries(Object.entries(record).filter((entry) => typeof entry[1] === "string"));
	return Object.keys(parsed).length > 0 || preserveEmpty ? parsed : void 0;
}
function assignParsedSessionOptions(state, raw) {
	const sessionOptions = asRecord$4(raw);
	if (!sessionOptions) return;
	const parsedSessionOptions = {};
	if (typeof sessionOptions.model === "string") parsedSessionOptions.model = sessionOptions.model;
	if (isStringArray(sessionOptions.allowed_tools)) parsedSessionOptions.allowed_tools = [...sessionOptions.allowed_tools];
	assignSessionOptionDisallowedTools(parsedSessionOptions, sessionOptions.disallowed_tools);
	if (isPositiveInteger$1(sessionOptions.max_turns)) parsedSessionOptions.max_turns = sessionOptions.max_turns;
	assignSessionOptionSystemPrompt(parsedSessionOptions, sessionOptions.system_prompt);
	const env = parseStringMap(sessionOptions.env);
	if (env) parsedSessionOptions.env = env;
	if (Object.keys(parsedSessionOptions).length > 0) state.session_options = parsedSessionOptions;
}
function assignSessionOptionDisallowedTools(options, value) {
	if (isStringArray(value)) options.disallowed_tools = [...value];
}
function assignSessionOptionSystemPrompt(options, value) {
	if (typeof value === "string" && value.length > 0) {
		options.system_prompt = value;
		return;
	}
	const appendRecord = asRecord$4(value);
	if (appendRecord && typeof appendRecord.append === "string" && appendRecord.append.length > 0) options.system_prompt = { append: appendRecord.append };
}
function parseEventLog(raw, sessionId) {
	const record = asRecord$4(raw);
	if (!record || !hasValidEventLogCore(record)) return defaultSessionEventLog(sessionId);
	return {
		active_path: record.active_path,
		segment_count: record.segment_count,
		max_segment_bytes: record.max_segment_bytes,
		max_segments: record.max_segments,
		last_write_at: typeof record.last_write_at === "string" ? record.last_write_at : void 0,
		last_write_error: record.last_write_error == null || typeof record.last_write_error === "string" ? record.last_write_error : null
	};
}
function hasValidEventLogCore(record) {
	return typeof record.active_path === "string" && isPositiveInteger$1(record.segment_count) && isPositiveInteger$1(record.max_segment_bytes) && isPositiveInteger$1(record.max_segments);
}
function isPositiveInteger$1(value) {
	return typeof value === "number" && Number.isInteger(value) && value > 0;
}
function parseImportedFrom(raw) {
	if (raw == null) return;
	const record = asRecord$4(raw);
	if (!record || typeof record.record_id !== "string" || typeof record.cwd_original !== "string" || typeof record.exported_by !== "string" || typeof record.exported_at !== "string") return null;
	return {
		recordId: record.record_id,
		cwdOriginal: record.cwd_original,
		exportedBy: record.exported_by,
		exportedAt: record.exported_at
	};
}
function parseSessionRecordMetadata(record) {
	const lastRequestId = normalizeOptionalString(record.last_request_id);
	if (lastRequestId === null) return null;
	const importedFrom = parseImportedFrom(record.imported_from);
	if (importedFrom === null) return null;
	return {
		lastRequestId,
		importedFrom
	};
}
function normalizeOptionalName(value) {
	if (value == null) return;
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : void 0;
}
function normalizeOptionalPid(value) {
	if (value == null) return;
	return isPositiveInteger$1(value) ? value : null;
}
function normalizeOptionalBoolean(value, fallback = false) {
	if (value == null) return fallback;
	return typeof value === "boolean" ? value : null;
}
function normalizeOptionalString(value) {
	if (value == null) return;
	return typeof value === "string" ? value : null;
}
function normalizeOptionalExitCode(value) {
	if (value === void 0) return;
	if (value === null) return null;
	if (Number.isInteger(value)) return value;
	return Symbol("invalid");
}
function normalizeOptionalSignal(value) {
	if (value === void 0) return;
	if (value === null) return null;
	if (typeof value === "string") return value;
	return Symbol("invalid");
}
function parseSessionRecord(raw) {
	const record = asRecord$4(raw);
	if (!record) return null;
	if (record.schema !== "acpx.session.v1") return null;
	const optionals = validSessionOptionals({
		name: normalizeOptionalName(record.name),
		pid: normalizeOptionalPid(record.pid),
		closed: normalizeOptionalBoolean(record.closed, false),
		closedAt: normalizeOptionalString(record.closed_at),
		agentStartedAt: normalizeOptionalString(record.agent_started_at),
		lastPromptAt: normalizeOptionalString(record.last_prompt_at),
		lastAgentExitCode: normalizeOptionalExitCode(record.last_agent_exit_code),
		lastAgentExitSignal: normalizeOptionalSignal(record.last_agent_exit_signal),
		lastAgentExitAt: normalizeOptionalString(record.last_agent_exit_at),
		lastAgentDisconnectReason: normalizeOptionalString(record.last_agent_disconnect_reason)
	});
	if (!hasValidSessionRecordCore(record) || !optionals) return null;
	const conversation = parseConversationRecord(record);
	if (!conversation) return null;
	const eventLog = parseEventLog(record.event_log, record.acpx_record_id);
	const metadata = parseSessionRecordMetadata(record);
	if (!metadata) return null;
	const agent = parsePersistedAgentIdentity(record.agent_command, record.agent_argv);
	return {
		schema: SESSION_RECORD_SCHEMA,
		acpxRecordId: record.acpx_record_id,
		acpSessionId: record.acp_session_id,
		agentSessionId: normalizeAgentSessionId(record.agent_session_id),
		agentCommand: agent.agentCommand,
		agentArgv: agent.agentArgv,
		cwd: record.cwd,
		name: optionals.name,
		createdAt: record.created_at,
		lastUsedAt: record.last_used_at,
		lastSeq: record.last_seq,
		lastRequestId: metadata.lastRequestId,
		eventLog,
		closed: optionals.closed,
		closedAt: optionals.closedAt,
		pid: optionals.pid,
		agentStartedAt: optionals.agentStartedAt,
		lastPromptAt: optionals.lastPromptAt,
		lastAgentExitCode: optionals.lastAgentExitCode,
		lastAgentExitSignal: optionals.lastAgentExitSignal,
		lastAgentExitAt: optionals.lastAgentExitAt,
		lastAgentDisconnectReason: optionals.lastAgentDisconnectReason,
		protocolVersion: typeof record.protocol_version === "number" ? record.protocol_version : void 0,
		agentCapabilities: asRecord$4(record.agent_capabilities),
		agentInfo: parseAgentInfo(record.agent_info),
		initializeMeta: asRecord$4(record.initialize_meta),
		title: conversation.title,
		messages: conversation.messages,
		updated_at: conversation.updated_at,
		cumulative_token_usage: conversation.cumulative_token_usage,
		cumulative_cost: conversation.cumulative_cost,
		request_token_usage: conversation.request_token_usage,
		acpx: parseAcpxState(record.acpx),
		sessionMaterialization: parseSessionMaterialization(record.session_materialization),
		importedFrom: metadata.importedFrom
	};
}
function parseSessionMaterialization(value) {
	if (!value || value.state !== "pending" || value.contract !== "executablemd.session-materialization/v1") return;
	return { state: "pending", contract: "executablemd.session-materialization/v1" };
}
function hasValidSessionRecordCore(record) {
	return hasStringFields$1(record, [
		"acpx_record_id",
		"acp_session_id",
		"agent_command",
		"cwd",
		"created_at",
		"last_used_at"
	]) && typeof record.last_seq === "number" && Number.isInteger(record.last_seq) && record.last_seq >= 0;
}
function validSessionOptionals(options) {
	if (hasNullOptionalSessionFields(options) || hasInvalidExitStatus(options)) return null;
	return options;
}
function hasNullOptionalSessionFields(options) {
	return [
		options.name,
		options.pid,
		options.closed,
		options.closedAt,
		options.agentStartedAt,
		options.lastPromptAt,
		options.lastAgentExitAt,
		options.lastAgentDisconnectReason
	].some((value) => value === null);
}
function hasInvalidExitStatus(options) {
	return typeof options.lastAgentExitCode === "symbol" || typeof options.lastAgentExitSignal === "symbol";
}
// src/persisted-key-policy.ts
const SNAKE_CASE_KEY = /^[a-z][a-z0-9_]*$/;
const ZED_TAG_KEYS = /* @__PURE__ */ new Set([
	"User",
	"Agent",
	"Resume",
	"Text",
	"Mention",
	"Image",
	"Audio",
	"Thinking",
	"RedactedThinking",
	"ToolUse"
]);
const MAP_OBJECT_PATHS = /* @__PURE__ */ new Set([
	"request_token_usage",
	"messages.Agent.tool_results",
	"acpx.session_options.env",
	"acpx.available_model_names"
]);
const OPAQUE_VALUE_PATHS = /* @__PURE__ */ new Set([
	"agent_capabilities",
	"initialize_meta",
	"messages.Agent.content.ToolUse.input",
	"acpx.desired_config_options",
	"acpx.config_options"
]);
function isRecord$1(value) {
	return !!value && typeof value === "object" && !Array.isArray(value);
}
function isToolResultOutputPath(path) {
	if (path.length < 5 || path[path.length - 1] !== "output") return false;
	const toolResultsIndex = path.lastIndexOf("tool_results");
	if (toolResultsIndex === -1 || toolResultsIndex + 2 !== path.length - 1) return false;
	return path.slice(0, toolResultsIndex + 1).join(".") === "messages.Agent.tool_results";
}
function collectViolations(value, path, violations) {
	if (Array.isArray(value)) {
		for (const entry of value) collectViolations(entry, path, violations);
		return;
	}
	if (!isRecord$1(value)) return;
	const skipKeyRule = MAP_OBJECT_PATHS.has(path.join("."));
	for (const [key, child] of Object.entries(value)) collectKeyViolation(child, key, path, skipKeyRule, violations);
}
function collectKeyViolation(child, key, path, skipKeyRule, violations) {
	if (!skipKeyRule && !SNAKE_CASE_KEY.test(key) && !ZED_TAG_KEYS.has(key)) violations.push(`${path.join(".")}.${key}`.replace(/^\./, ""));
	const childPath = [...path, key];
	if (!OPAQUE_VALUE_PATHS.has(childPath.join(".")) && !isToolResultOutputPath(childPath)) collectViolations(child, childPath, violations);
}
function findPersistedKeyPolicyViolations(value) {
	const violations = [];
	collectViolations(value, [], violations);
	return violations;
}
function assertPersistedKeyPolicy(value) {
	const violations = findPersistedKeyPolicyViolations(value);
	if (violations.length === 0) return;
	throw new Error(`Persisted key policy violation (expected snake_case keys): ${violations.join(", ")}`);
}
// src/session/persistence/discovery.ts
const DISCOVERY_BATCH_SIZE = 4;
/** Select and return the same canonical snapshot; cached metadata cannot exclude records. */
async function* scanSessionRecords(sessionDir) {
	const files = (await fs$1.readdir(sessionDir, { withFileTypes: true }).catch((error) => {
		if (error.code === "ENOENT") return [];
		throw error;
	})).filter((entry) => entry.isFile() && entry.name.endsWith(".json") && entry.name !== "index.json").map((entry) => entry.name).toSorted();
	for (let offset = 0; offset < files.length; offset += DISCOVERY_BATCH_SIZE) {
		const records = await Promise.all(files.slice(offset, offset + DISCOVERY_BATCH_SIZE).map((file) => readRecord(path.join(sessionDir, file))));
		for (const record of records) if (record) yield record;
	}
}
async function readRecord(file) {
	try {
		const payload = await fs$1.readFile(file, "utf8");
		const record = parseSessionRecord(JSON.parse(payload));
		return record && path.basename(file) === `${safeSessionId(record.acpxRecordId)}.json` ? record : void 0;
	} catch {
		return;
	}
}
// src/session/persistence/repository.ts
const DEFAULT_HISTORY_LIMIT = 20;
function sessionFilePath(acpxRecordId) {
	const safeId = safeSessionId(acpxRecordId);
	return path.join(sessionBaseDir(), `${safeId}.json`);
}
async function ensureSessionDir$1() {
	await fs$1.mkdir(sessionBaseDir(), {
		recursive: true,
		mode: 448
	});
}
async function* sessionRecords(readOnly = false) {
	if (!readOnly) await ensureSessionDir$1();
	yield* scanSessionRecords(sessionBaseDir());
}
/**
* Commands a scoped query matches: the query itself, plus the current built-in
* command when the query is an earlier built-in default (records under it are
* migrated on read unless they carry a custom launcher).
*/
function agentScope(agentCommand) {
	return /* @__PURE__ */ new Set([agentCommand, canonicalAgentCommand(agentCommand)]);
}
function matchesSession(session, scope, normalizedName, includeClosed = false) {
	if (!scope.has(session.agentCommand)) return false;
	if (!includeClosed && session.closed) return false;
	if (normalizedName == null) return session.name == null;
	return session.name === normalizedName;
}
function isNewer(record, previous) {
	return !previous || record.lastUsedAt.localeCompare(previous.lastUsedAt) > 0;
}
async function writeSessionRecord(record) {
	await measurePerf("session.write_record", async () => {
		const persisted = serializeSessionRecordForDisk(record);
		assertPersistedKeyPolicy(persisted);
		await writePrivateJsonFile(sessionFilePath(record.acpxRecordId), persisted);
	});
}
async function resolveSessionRecord(sessionId) {
	await ensureSessionDir$1();
	try {
		const directRecord = await measurePerf("session.resolve_direct", async () => await readSessionRecord(sessionId));
		if (directRecord?.acpxRecordId === sessionId) return directRecord;
	} catch {}
	const { exactRecords, suffixRecords } = await findSessionIdMatches(sessionId);
	if (exactRecords.length === 1) return exactRecords[0];
	if (exactRecords.length > 1) throw new SessionResolutionError(`Multiple sessions match id: ${sessionId}`);
	if (suffixRecords.length === 1) return suffixRecords[0];
	if (suffixRecords.length > 1) throw new SessionResolutionError(`Session id is ambiguous: ${sessionId}`);
	incrementPerfCounter("session.resolve_miss");
	throw new SessionNotFoundError(sessionId);
}
async function findSessionIdMatches(sessionId) {
	const exactRecords = [];
	const suffixRecords = [];
	for await (const record of sessionRecords()) {
		if (record.acpxRecordId === sessionId || record.acpSessionId === sessionId) retainMatch(exactRecords, record);
		if (record.acpxRecordId.endsWith(sessionId) || record.acpSessionId.endsWith(sessionId)) retainMatch(suffixRecords, record);
	}
	return {
		exactRecords,
		suffixRecords
	};
}
function retainMatch(matches, record) {
	if (matches.length < 2) matches.push(record);
}
/** Reads one canonical record without creating directories or scanning other sessions. */
async function readSessionRecord(sessionId) {
	let payload;
	try {
		payload = await fs$1.readFile(sessionFilePath(sessionId), "utf8");
	} catch (error) {
		if (error.code === "ENOENT") return;
		throw error;
	}
	try {
		const record = parseSessionRecord(JSON.parse(payload));
		return record?.acpxRecordId === sessionId ? record : void 0;
	} catch {
		return;
	}
}
function hasGitMarker(dir) {
	const gitPath = path.join(dir, ".git");
	try {
		const marker = statSync(gitPath);
		return marker.isDirectory() || marker.isFile();
	} catch {
		return false;
	}
}
function isWithinBoundary(boundary, target) {
	const relative = path.relative(boundary, target);
	return relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
}
function absolutePath(value) {
	return path.resolve(value);
}
function findGitRepositoryRoot(startDir) {
	let current = absolutePath(startDir);
	const root = path.parse(current).root;
	for (;;) {
		if (hasGitMarker(current)) return current;
		if (current === root) return;
		const parent = path.dirname(current);
		if (parent === current) return;
		current = parent;
	}
}
function normalizeName(value) {
	if (value == null) return;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : void 0;
}
function isoNow$1() {
	return (/* @__PURE__ */ new Date()).toISOString();
}
async function listSessions() {
	return await collectSessionRecords();
}
async function listSessionsForAgent(agentCommand) {
	return await collectSessionRecords(agentCommand);
}
async function collectSessionRecords(agentCommand) {
	const scope = agentCommand === void 0 ? void 0 : agentScope(agentCommand);
	const records = [];
	for await (const record of sessionRecords(true)) if (scope === void 0 || scope.has(record.agentCommand)) records.push(record);
	return records.toSorted((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
}
async function findSession(options) {
	const normalizedCwd = absolutePath(options.cwd);
	const normalizedName = normalizeName(options.name);
	const scope = agentScope(options.agentCommand);
	let match;
	for await (const record of sessionRecords(options.readOnly)) if (record.cwd === normalizedCwd && matchesSession(record, scope, normalizedName, options.includeClosed) && isNewer(record, match)) match = record;
	return match;
}
async function findSessionByDirectoryWalk(options) {
	const normalizedName = normalizeName(options.name);
	const scope = agentScope(options.agentCommand);
	const directories = walkDirectories(options);
	let match;
	let distance = 1e400;
	for await (const record of sessionRecords(options.readOnly)) {
		const candidateDistance = directories.get(record.cwd);
		if (candidateDistance !== void 0 && matchesSession(record, scope, normalizedName) && (candidateDistance < distance || candidateDistance === distance && isNewer(record, match))) {
			match = record;
			distance = candidateDistance;
		}
	}
	return match;
}
function walkDirectories(options) {
	const normalizedStart = absolutePath(options.cwd);
	const normalizedBoundary = absolutePath(options.boundary ?? normalizedStart);
	const walkBoundary = isWithinBoundary(normalizedBoundary, normalizedStart) ? normalizedBoundary : normalizedStart;
	const directories = /* @__PURE__ */ new Map();
	const walkRoot = path.parse(normalizedStart).root;
	let current = normalizedStart;
	while (current) {
		directories.set(current, directories.size);
		current = nextWalkParent(current, walkBoundary, walkRoot);
	}
	return directories;
}
function nextWalkParent(current, walkBoundary, walkRoot) {
	if (current === walkBoundary || current === walkRoot) return;
	const parent = path.dirname(current);
	if (parent === current || !isWithinBoundary(walkBoundary, parent)) return;
	return parent;
}
function closedAtOrLastUsedAt(record) {
	return record.closedAt ?? record.lastUsedAt;
}
function isSessionStreamFile(fileName, safeId) {
	const segmentPrefix = `${safeId}.stream.`;
	return fileName === `${safeId}.stream.ndjson` || fileName === `${safeId}.stream.lock` || fileName.startsWith(segmentPrefix) && /^\d+\.ndjson$/.test(fileName.slice(segmentPrefix.length));
}
async function pruneSessions(options = {}) {
	const cutoff = options.before ?? (options.olderThanMs != null ? new Date(Date.now() - options.olderThanMs) : void 0);
	const sessionDir = options.sessionDir ?? sessionBaseDir();
	const records = await loadPrunableRecords(sessionDir, cutoff, options.agentCommand);
	if (options.dryRun) return {
		pruned: records,
		bytesFreed: 0,
		dryRun: true
	};
	let bytesFreed = 0;
	const dirEntries = options.includeHistory ? await fs$1.readdir(sessionDir).catch(() => []) : [];
	for (const record of records) bytesFreed += await pruneSessionFiles(record, sessionDir, dirEntries, options.includeHistory === true);
	return {
		pruned: records,
		bytesFreed,
		dryRun: false
	};
}
function isPruneCandidate(record, scope) {
	return record.closed === true && (!scope || scope.has(record.agentCommand));
}
async function loadPrunableRecords(sessionDir, cutoff, agentCommand) {
	const records = [];
	const cutoffIso = cutoff?.toISOString();
	const scope = agentCommand === void 0 ? void 0 : agentScope(agentCommand);
	for await (const record of scanSessionRecords(sessionDir)) if (isPruneCandidate(record, scope) && isBeforeCutoff(record, cutoffIso)) records.push(record);
	return records.toSorted((a, b) => b.lastUsedAt.localeCompare(a.lastUsedAt));
}
function isBeforeCutoff(record, cutoffIso) {
	return !cutoffIso || closedAtOrLastUsedAt(record) < cutoffIso;
}
async function pruneSessionFiles(record, sessionDir, dirEntries, includeHistory) {
	const safeId = safeSessionId(record.acpxRecordId);
	let bytesFreed = await unlinkCountingBytes(path.join(sessionDir, `${safeId}.json`));
	if (includeHistory) for (const name of dirEntries.filter((entry) => isSessionStreamFile(entry, safeId))) bytesFreed += await unlinkCountingBytes(path.join(sessionDir, name));
	return bytesFreed;
}
async function unlinkCountingBytes(filePath) {
	let bytes = 0;
	try {
		bytes = (await fs$1.stat(filePath)).size;
	} catch {}
	try {
		await fs$1.unlink(filePath);
		return bytes;
	} catch (error) {
		if (error.code === "ENOENT") return 0;
		throw error;
	}
}
// src/session/events.ts
async function ensureSessionDir() {
	await fs$1.mkdir(sessionBaseDir(), {
		recursive: true,
		mode: 448
	});
}
async function pathExists(filePath) {
	try {
		await fs$1.access(filePath);
		return true;
	} catch {
		return false;
	}
}
async function countExistingSegments(sessionId, maxSegments) {
	const limit = retainedEventMaxSegments(maxSegments);
	let count = (await existingEventSegmentIndices(sessionId)).filter((index) => index <= limit).length;
	if (await pathExists(sessionEventActivePath(sessionId))) count += 1;
	return count;
}
async function resolveInitialSegmentCount(record, maxSegments) {
	if (Number.isInteger(record.eventLog.segment_count) && record.eventLog.segment_count > 0) return record.eventLog.segment_count;
	return await countExistingSegments(record.acpxRecordId, maxSegments) || 1;
}
async function resolveSessionMaxSegments(sessionId) {
	try {
		const retained = retainedEventMaxSegments((await resolveSessionRecord(sessionId)).eventLog.max_segments);
		if (retained > 0) return retained;
	} catch {}
	return 5;
}
async function rotateSegments(sessionId, maxSegments) {
	const limit = retainedEventMaxSegments(maxSegments);
	if (limit < 1) return;
	await discardOverflowSegment(sessionId, limit);
	await shiftRetainedSegments(sessionId, limit);
	await promoteActiveSegment(sessionId);
}
async function discardOverflowSegment(sessionId, limit) {
	if (!(await existingEventSegmentIndices(sessionId)).includes(limit)) return;
	await fs$1.unlink(sessionEventSegmentPath(sessionId, limit)).catch((error) => {
		if (error.code !== "ENOENT") throw error;
	});
}
async function shiftRetainedSegments(sessionId, limit) {
	const movable = (await existingEventSegmentIndices(sessionId)).filter((index) => index < limit).toSorted((left, right) => right - left);
	for (const segment of movable) {
		const from = sessionEventSegmentPath(sessionId, segment);
		if (!await pathExists(from)) continue;
		const next = segment + 1;
		if (!Number.isSafeInteger(next)) throw new Error("Session journal segment index exceeds its supported range");
		await fs$1.rename(from, sessionEventSegmentPath(sessionId, next));
	}
}
async function promoteActiveSegment(sessionId) {
	const active = sessionEventActivePath(sessionId);
	if (await pathExists(active)) await fs$1.rename(active, sessionEventSegmentPath(sessionId, 1));
}
var SessionEventWriter = class SessionEventWriter {
	record;
	maxSegmentBytes;
	maxSegments;
	activePath;
	activeSizeBytes;
	segmentCount;
	closed = false;
	pending = Promise.resolve();
	appendFailure;
	sequence;
	requestId;
	recoveryPending;
	needsAnchor;
	needsRotation;
	activeEntries;
	constructor(record, options, state) {
		this.record = record;
		this.maxSegmentBytes = options.maxSegmentBytes;
		this.maxSegments = options.maxSegments;
		this.activePath = state.activePath;
		this.activeSizeBytes = state.activeSizeBytes;
		this.segmentCount = state.segmentCount;
		this.sequence = state.sequence;
		this.requestId = state.requestId;
		this.recoveryPending = state.requestId !== null;
		this.needsAnchor = !state.anchored;
		this.needsRotation = state.activeSizeBytes > 0 && (!state.anchored || state.partial);
		this.activeEntries = state.anchored ? 1 : 0;
	}
	static async open(record, options = {}) {
		const maxSegmentBytes = options.maxSegmentBytes ?? record.eventLog.max_segment_bytes ?? 67108864;
		const maxSegments = retainedEventMaxSegments(options.maxSegments ?? record.eventLog.max_segments ?? 5);
		const activePath = sessionEventActivePath(record.acpxRecordId);
		const tail = await new SessionJournalReader({
			...record,
			eventLog: {
				...record.eventLog,
				max_segments: maxSegments
			}
		}).readTail();
		if (tail.messageSequence !== void 0) record.lastSeq = tail.messageSequence;
		const segmentCount = await resolveInitialSegmentCount(record, maxSegments);
		return new SessionEventWriter(record, {
			maxSegmentBytes,
			maxSegments
		}, {
			activePath,
			activeSizeBytes: tail.activeSize,
			segmentCount,
			sequence: tail.sequence,
			requestId: tail.requestId,
			anchored: tail.activeAnchored,
			partial: tail.activePartial
		});
	}
	getRecord() {
		return this.record;
	}
	enqueue(run) {
		if (this.closed) return Promise.reject(/* @__PURE__ */ new Error("SessionEventWriter is closed"));
		const operation = this.pending.then(run);
		this.pending = operation.catch(() => {});
		return operation;
	}
	async beginTurn(requestId) {
		if (!requestId) throw new Error("Session journal request ID must not be empty");
		await this.enqueue(async () => {
			if (this.requestId !== null) {
				if (!this.recoveryPending) throw new Error("A session journal turn is already active");
				await this.appendEntry({
					schema: SESSION_JOURNAL_SCHEMA,
					type: "turn_result",
					request_id: this.requestId,
					result: {
						status: "failed",
						error: {
							message: "The previous owner ended without recording a settled result; the turn outcome is unknown.",
							detailCode: "WATCH_OUTCOME_UNKNOWN",
							retryable: false
						}
					}
				});
				this.requestId = null;
			}
			this.recoveryPending = false;
			await this.appendEntry({
				schema: SESSION_JOURNAL_SCHEMA,
				type: "turn_started",
				request_id: requestId
			});
			this.requestId = requestId;
		});
	}
	async finishTurn(requestId, result) {
		await this.enqueue(async () => {
			if (requestId !== this.requestId) throw new Error("Session journal result does not match the active request");
			await this.appendEntry({
				schema: SESSION_JOURNAL_SCHEMA,
				type: "turn_result",
				request_id: requestId,
				result
			});
			this.requestId = null;
		});
	}
	async appendMessage(message, options = {}) {
		await this.appendMessages([message], options);
	}
	async appendMessages(messages, options = {}) {
		await this.enqueue(async () => {
			await measurePerf("session.events.append_batch", async () => {
				for (const message of messages) {
					if (!isAcpJsonRpcMessage(message)) throw new Error("Attempted to persist invalid ACP JSON-RPC payload");
					await this.appendEntry(message);
					this.record.lastSeq += 1;
					if (Object.hasOwn(message, "id")) {
						const id = message.id;
						if (typeof id === "string" || typeof id === "number") this.record.lastRequestId = String(id);
					}
				}
			});
			if (options.checkpoint === true) await writeSessionRecord(this.record);
		});
	}
	async appendEntry(entry) {
		if (this.appendFailure) throw this.appendFailure.error;
		try {
			await this.writeEntry(entry);
		} catch (error) {
			this.appendFailure = { error };
			throw error;
		}
	}
	async writeEntry(entry) {
		if (!Number.isSafeInteger(this.sequence + 1)) throw new Error("Session journal sequence exceeds its supported range");
		await ensureSessionDir();
		const line = `${JSON.stringify(entry)}\n`;
		const lineBytes = Buffer.byteLength(line);
		if (this.needsRotation || this.activeEntries > 0 && this.activeSizeBytes + lineBytes > this.maxSegmentBytes) {
			await rotateSegments(this.record.acpxRecordId, this.maxSegments);
			this.activeSizeBytes = 0;
			this.activeEntries = 0;
			this.needsAnchor = true;
			this.needsRotation = false;
			this.segmentCount = Math.min(this.segmentCount + 1, this.maxSegments);
			incrementPerfCounter("session.events.rotate");
		}
		if (this.needsAnchor) {
			const anchor = {
				schema: SESSION_JOURNAL_SCHEMA,
				type: "segment",
				record_id: this.record.acpxRecordId,
				sequence: this.sequence,
				message_sequence: this.record.lastSeq,
				request_id: this.requestId
			};
			const header = `${JSON.stringify(anchor)}\n`;
			await appendRegularFile({
				filePath: this.activePath,
				content: header,
				mode: 384
			});
			this.activeSizeBytes += Buffer.byteLength(header);
			this.needsAnchor = false;
		}
		await appendRegularFile({
			filePath: this.activePath,
			content: line,
			mode: 384
		});
		this.activeSizeBytes += lineBytes;
		this.activeEntries += 1;
		this.sequence += 1;
		const writeTs = (/* @__PURE__ */ new Date()).toISOString();
		this.record.lastUsedAt = writeTs;
		this.record.eventLog = {
			active_path: this.activePath,
			segment_count: this.segmentCount,
			max_segment_bytes: this.maxSegmentBytes,
			max_segments: this.maxSegments,
			last_write_at: writeTs,
			last_write_error: null
		};
	}
	async checkpoint() {
		await this.enqueue(async () => await writeSessionRecord(this.record));
	}
	async close(options = {}) {
		if (this.closed) return;
		this.closed = true;
		await this.pending;
		if (this.appendFailure) throw this.appendFailure.error;
		if (options.checkpoint !== false) await writeSessionRecord(this.record);
	}
};
async function listSessionEvents(sessionId, maxSegments) {
	maxSegments = retainedEventMaxSegments(maxSegments ?? await resolveSessionMaxSegments(sessionId));
	return await new SessionJournalReader({
		acpxRecordId: sessionId,
		eventLog: { max_segments: maxSegments }
	}).readAcpMessages();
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
// src/session/turn-ownership.ts
const LOCK_RETRY_MS = 15;
const INCOMPLETE_RESERVATION_GRACE_MS = 15e3;
let lastCreatedAt = 0;
const localTurns = /* @__PURE__ */ new Map();
async function readLock(filePath) {
	try {
		const stat = await fs$1.lstat(filePath, { bigint: true });
		if (!stat.isFile()) throw new Error(`Session turn lock is not a regular file: ${filePath}`);
		return {
			stat,
			payload: await fs$1.readFile(filePath, "utf8")
		};
	} catch (error) {
		if (error.code === "ENOENT") return;
		throw error;
	}
}
function parseLock(payload) {
	try {
		return JSON.parse(payload);
	} catch {
		return;
	}
}
async function tryAcquireGuard(filePath, owner, signal) {
	try {
		return await acquireFileLock(filePath, {
			managerKey: "acpx.session-turn",
			lockPath: `${filePath}.guard`,
			staleMs: 1e400,
			timeoutMs: LOCK_RETRY_MS,
			retry: {
				retries: 8,
				minTimeout: 1,
				maxTimeout: 2,
				factor: 1,
				randomize: false
			},
			staleRecovery: "remove-if-unchanged",
			payload: () => owner.payload,
			shouldReclaim: ({ payload }) => owner.hasExited(payload, false, signal),
			shouldRemoveStaleLock: ({ payload }) => owner.hasExited(payload, true, signal)
		});
	} catch (error) {
		if (error.code === "file_lock_timeout") return;
		throw error;
	}
}
async function removeObservedLock(filePath, observed) {
	const current = await readLock(filePath);
	if (!current) return true;
	if (current.payload !== observed.payload || current.stat.mtimeNs !== observed.stat.mtimeNs || current.stat.size !== observed.stat.size) return false;
	await fs$1.unlink(filePath).catch((error) => {
		if (error.code !== "ENOENT") throw error;
	});
	return true;
}
async function recoverAbandonedLock(filePath, owner, signal) {
	const observed = await readLock(filePath);
	if (!observed) return true;
	const payload = parseLock(observed.payload);
	const pid = lockOwnerPid(payload);
	if (pid && (!await owner.hasExited(payload, false, signal) || !await owner.hasExited(payload, true, signal))) return false;
	if (!pid && Date.now() - Number(observed.stat.mtimeMs) <= INCOMPLETE_RESERVATION_GRACE_MS) return false;
	if (await removeObservedLock(filePath, observed)) {
		incrementPerfCounter("session.events.stale_lock_recovered");
		return true;
	}
	return false;
}
async function publishLock(filePath, payload, signal) {
	await withTempFile({
		rootDir: path.dirname(filePath),
		prefix: "session-turn",
		fileName: "lock"
	}, async (temporaryPath) => {
		await fs$1.writeFile(temporaryPath, payload, {
			encoding: "utf8",
			flag: "wx",
			mode: 384
		});
		signal?.throwIfAborted();
		try {
			await fs$1.link(temporaryPath, filePath);
		} catch (error) {
			if (!isHardlinkFallbackError(error)) throw error;
			await fs$1.writeFile(filePath, payload, {
				encoding: "utf8",
				flag: "wx",
				mode: 384
			});
		}
	});
}
async function removePublishedLock(filePath, payload) {
	const current = await readLock(filePath);
	if (current?.payload === payload) await removeObservedLock(filePath, current);
}
async function rejectAcquisition(filePath, receipt, error) {
	const failures = [error];
	await disposeTurn(filePath, receipt).catch((cleanupError) => {
		failures.push(...cleanupError instanceof AggregateError ? cleanupError.errors : [cleanupError]);
	});
	if (failures.length > 1) throw new AggregateError(failures, "Session turn acquisition and cleanup failed");
	throw error;
}
async function releaseTurnGuard(receipt) {
	await receipt.guard?.release();
	receipt.guard = void 0;
}
async function removeTurnMarker(filePath, receipt) {
	if (!receipt.removeMarker) return true;
	if (receipt.guard && !await receipt.guard.verifyStillHeld()) await releaseTurnGuard(receipt);
	receipt.guard ??= await tryAcquireGuard(filePath, receipt.owner);
	if (!receipt.guard) return false;
	await receipt.removeMarker();
	receipt.removeMarker = void 0;
	return true;
}
async function settleTurn(filePath, receipt) {
	if (receipt.settled) return true;
	const pending = receipt.pending ??= (async () => {
		receipt.failed = false;
		const failures = [];
		try {
			if (!await removeTurnMarker(filePath, receipt)) return false;
		} catch (error) {
			failures.push(error);
		}
		if (failures.length === 0 || !receipt.admitted) try {
			await releaseTurnGuard(receipt);
		} catch (error) {
			failures.push(error);
		}
		if (failures.length > 1) throw new AggregateError(failures, "Session turn cleanup failed");
		if (failures.length === 1) throw failures[0];
		receipt.settled = true;
		localTurns.delete(filePath);
		return true;
	})();
	try {
		return await pending;
	} finally {
		if (receipt.pending === pending) {
			receipt.pending = void 0;
			receipt.failed = !receipt.settled;
		}
	}
}
async function disposeTurn(filePath, receipt) {
	if (!await settleTurn(filePath, receipt)) throw new Error(`Session turn cleanup is waiting for its guard: ${filePath}`);
}
async function tryPublishLock(filePath, payload, owner, signal) {
	for (;;) try {
		await publishLock(filePath, payload, signal);
		return true;
	} catch (error) {
		if (error.code !== "EEXIST") throw error;
		if (!await recoverAbandonedLock(filePath, owner, signal)) return false;
	}
}
async function tryAcquireTurnCleanup(filePath, payload, owner, signal) {
	const previous = localTurns.get(filePath);
	if (previous) {
		if (previous.failed) await settleTurn(filePath, previous);
		return;
	}
	const receipt = {
		owner,
		removeMarker: async () => await removePublishedLock(filePath, payload),
		admitted: false,
		failed: false,
		settled: false
	};
	localTurns.set(filePath, receipt);
	try {
		receipt.guard = await tryAcquireGuard(filePath, owner, signal);
	} catch (error) {
		localTurns.delete(filePath);
		throw error;
	}
	if (!receipt.guard) {
		localTurns.delete(filePath);
		return;
	}
	return receipt;
}
async function tryAcquireTurn(filePath, payload, owner, signal) {
	const receipt = await tryAcquireTurnCleanup(filePath, payload, owner, signal);
	if (!receipt) return;
	try {
		signal?.throwIfAborted();
		if (!await tryPublishLock(filePath, payload, owner, signal)) {
			await disposeTurn(filePath, receipt);
			return;
		}
		const observed = await readLock(filePath);
		if (observed?.payload !== payload) throw new Error(`Session turn ownership changed before admission: ${filePath}`);
		signal?.throwIfAborted();
		receipt.admitted = true;
		receipt.removeMarker = async () => await removeObservedLock(filePath, observed);
		return { [Symbol.asyncDispose]: async () => await disposeTurn(filePath, receipt) };
	} catch (error) {
		return await rejectAcquisition(filePath, receipt, error);
	}
}
async function acquireSessionTurn(recordId, signal) {
	return await acquireSessionOwnership(sessionEventLockPath(recordId), signal);
}
async function acquireSessionScope(scope, signal) {
	return await acquireSessionTurn(`ensure:${createHash("sha256").update(JSON.stringify([
		canonicalAgentCommand(scope.agentCommand),
		scope.cwd,
		scope.name
	])).digest("hex")}`, signal);
}
async function acquireSessionImport(signal) {
	return await acquireSessionOwnership(path.join(sessionBaseDir(), ".import-admission.lock"), signal);
}
async function acquireSessionOwnership(requestedPath, signal) {
	await fs$1.mkdir(path.dirname(requestedPath), {
		recursive: true,
		mode: 448
	});
	const filePath = path.join(await fs$1.realpath(path.dirname(requestedPath)), path.basename(requestedPath));
	const owner = await createLockOwner({ signal });
	lastCreatedAt = Math.max(Date.now(), lastCreatedAt + 1);
	const payload = `${JSON.stringify({
		...owner.payload,
		created_at: new Date(lastCreatedAt).toISOString()
	}, null, 2)}\n`;
	for (;;) {
		signal?.throwIfAborted();
		const turn = await tryAcquireTurn(filePath, payload, owner, signal);
		if (turn) return turn;
		await setTimeout$1(LOCK_RETRY_MS, void 0, { signal });
	}
}
// src/session/model-state.ts
function configOptionsAreAuthoritative(state) {
	return state.model_control === "config_option";
}
function legacyModelState(state) {
	if (!Array.isArray(state.available_models)) return;
	return {
		currentModelId: state.current_model_id ?? "",
		availableModels: state.available_models.map((modelId) => ({
			modelId,
			name: state.available_model_names && Object.hasOwn(state.available_model_names, modelId) ? state.available_model_names[modelId] : modelId
		}))
	};
}
function advertisedModelState(state) {
	if (!state) return;
	const configModels = modelStateFromConfigOptions(state?.config_options);
	if (configModels) return configModels;
	if (configOptionsAreAuthoritative(state)) return;
	return legacyModelState(state);
}
function applyAdvertisedModelState(state, models) {
	state.current_model_id = models.currentModelId;
	state.available_models = models.availableModels.map((model) => model.modelId);
	state.available_model_names = Object.fromEntries(models.availableModels.map((model) => [model.modelId, model.name]));
	state.model_control = models.configId ? "config_option" : "legacy_set_model";
}
function clearAdvertisedModelState(state) {
	delete state.current_model_id;
	delete state.available_models;
	delete state.available_model_names;
	delete state.model_control;
}
function removeModelConfigOptions(state) {
	if (!state.config_options) return;
	state.config_options = state.config_options.filter((option) => option.category !== "model" && option.id !== "model");
}
function applyConfigOptionsModelState(state, configOptions) {
	if (!Array.isArray(configOptions)) return;
	const previousConfigModels = modelStateFromConfigOptions(state.config_options);
	const preservesLegacyControl = state.model_control === "legacy_set_model" || state.model_control === void 0 && previousConfigModels === void 0 && legacyModelState(state) !== void 0;
	state.config_options = structuredClone(configOptions);
	const models = modelStateFromConfigOptions(configOptions);
	if (models) applyAdvertisedModelState(state, models);
	else if (preservesLegacyControl) state.model_control = "legacy_set_model";
	else clearAdvertisedModelState(state);
}
// src/session/execution/contracts.ts
const DEFAULT_QUEUE_OWNER_TTL_MS = 3e5;
function normalizeQueueOwnerTtlMs(ttlMs) {
	if (ttlMs == null) return DEFAULT_QUEUE_OWNER_TTL_MS;
	if (!Number.isFinite(ttlMs) || ttlMs < 0) return DEFAULT_QUEUE_OWNER_TTL_MS;
	return Math.round(ttlMs);
}
// src/file-read-window.ts
function sliceReadWindow(content, line, limit) {
	if (line == null && limit == null) return content;
	const lines = content.split("\n");
	const startIndex = Math.max(0, (line == null ? 1 : Math.max(1, Math.trunc(line))) - 1);
	const maxLines = limit == null ? void 0 : Math.max(0, Math.trunc(limit));
	if (maxLines === 0) return "";
	const endIndex = maxLines == null ? lines.length : Math.min(lines.length, startIndex + maxLines);
	return lines.slice(startIndex, endIndex).join("\n");
}
// src/permission-prompt.ts
function visiblePromptText(value) {
	let rendered = "";
	for (const character of value) {
		const codePoint = character.codePointAt(0);
		if (codePoint !== void 0 && (codePoint <= 31 || codePoint >= 127 && codePoint <= 159)) {
			rendered += `\\x${codePoint.toString(16).padStart(2, "0")}`;
			continue;
		}
		rendered += character;
	}
	return rendered;
}
let promptQueue = Promise.resolve();
async function promptForPermission(options) {
	options.signal?.throwIfAborted();
	const result = promptQueue.then(() => askPermission(options));
	promptQueue = result.then(() => {}, () => {});
	const signal = options.signal;
	if (!signal) return await result;
	let onAbort = () => {};
	const aborted = new Promise((_, reject) => {
		onAbort = () => reject(signal.reason);
		signal.addEventListener("abort", onAbort, { once: true });
	});
	try {
		return await Promise.race([result, aborted]);
	} finally {
		signal.removeEventListener("abort", onAbort);
	}
}
function promptForDisplay(prompt) {
	if (prompt.startsWith("\n")) return `\n${visiblePromptText(prompt.slice(1))}`;
	return visiblePromptText(prompt);
}
async function askPermission(options) {
	options.signal?.throwIfAborted();
	if (!canPrompt()) return false;
	writePromptDetails(options);
	const rl = readline.createInterface({
		input: process.stdin,
		output: process.stderr
	});
	const questionController = new AbortController();
	const signal = options.signal ? AbortSignal.any([options.signal, questionController.signal]) : questionController.signal;
	let onClose = () => {};
	const closed = new Promise((resolve) => {
		onClose = () => resolve(void 0);
		rl.once("close", onClose);
	});
	try {
		const answer = await Promise.race([rl.question(promptForDisplay(options.prompt), { signal }), closed]);
		options.signal?.throwIfAborted();
		const normalized = answer?.trim().toLowerCase();
		return normalized === "y" || normalized === "yes";
	} finally {
		rl.removeListener("close", onClose);
		questionController.abort();
		rl.close();
	}
}
function canPrompt() {
	return process.stdin.isTTY && process.stderr.isTTY && !process.stdin.readableEnded && !process.stdin.destroyed;
}
function writePromptDetails(options) {
	if (options.header) process.stderr.write(`\n${visiblePromptText(options.header)}\n`);
	if (options.details && options.details.trim().length > 0) process.stderr.write(`${options.details.split("\n").map(visiblePromptText).join("\n")}\n`);
}
// src/filesystem.ts
const WRITE_PREVIEW_MAX_LINES = 16;
const WRITE_PREVIEW_MAX_CHARS = 1200;
function nowIso$2() {
	return (/* @__PURE__ */ new Date()).toISOString();
}
function toWritePreview(content) {
	const lines = content.replace(/\r\n/g, "\n").split("\n");
	const visibleLines = lines.slice(0, WRITE_PREVIEW_MAX_LINES);
	let preview = visibleLines.join("\n");
	if (lines.length > visibleLines.length) preview += `\n... (${lines.length - visibleLines.length} more lines)`;
	if (preview.length > WRITE_PREVIEW_MAX_CHARS) preview = `${preview.slice(0, 1197)}...`;
	return preview;
}
async function defaultConfirmWrite(filePath, preview, signal) {
	return await promptForPermission({
		header: `[permission] Allow write to ${filePath}?`,
		details: preview,
		prompt: "Allow write? (y/N) ",
		signal
	});
}
function canPromptForPermission$2() {
	return process.stdin.isTTY && process.stderr.isTTY;
}
var FileSystemHandlers = class {
	rootDir;
	workspace;
	permissionMode;
	nonInteractivePermissions;
	onOperation;
	usesDefaultConfirmWrite;
	confirmWrite;
	constructor(options) {
		this.rootDir = path.resolve(options.cwd);
		this.permissionMode = options.permissionMode;
		this.nonInteractivePermissions = options.nonInteractivePermissions ?? "deny";
		this.onOperation = options.onOperation;
		this.usesDefaultConfirmWrite = options.confirmWrite == null;
		this.confirmWrite = options.confirmWrite ?? defaultConfirmWrite;
	}
	updatePermissionPolicy(permissionMode, nonInteractivePermissions) {
		this.permissionMode = permissionMode;
		this.nonInteractivePermissions = nonInteractivePermissions ?? "deny";
	}
	async readTextFile(params, authority) {
		assertControlAuthority(authority);
		const filePath = this.resolvePathWithinRoot(params.path);
		const summary = `read_text_file: ${filePath}`;
		this.emitOperation({
			method: "fs/read_text_file",
			status: "running",
			summary,
			details: this.readWindowDetails(params.line, params.limit),
			timestamp: nowIso$2()
		});
		try {
			if (this.permissionMode === "deny-all") throw new PermissionDeniedError("Permission denied for fs/read_text_file (--deny-all)");
			const content = await (await this.getWorkspace()).readText(filePath);
			assertControlAuthority(authority);
			const sliced = sliceReadWindow(content, params.line, params.limit);
			this.emitOperation({
				method: "fs/read_text_file",
				status: "completed",
				summary,
				details: this.readWindowDetails(params.line, params.limit),
				timestamp: nowIso$2()
			});
			return { content: sliced };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.emitOperation({
				method: "fs/read_text_file",
				status: "failed",
				summary,
				details: message,
				timestamp: nowIso$2()
			});
			throw error;
		}
	}
	async writeTextFile(params, authority) {
		assertControlAuthority(authority);
		const filePath = this.resolvePathWithinRoot(params.path);
		const preview = toWritePreview(params.content);
		const summary = `write_text_file: ${filePath}`;
		this.emitOperation({
			method: "fs/write_text_file",
			status: "running",
			summary,
			details: preview,
			timestamp: nowIso$2()
		});
		try {
			const approved = await this.isWriteApproved(filePath, preview, authority?.signal);
			assertControlAuthority(authority);
			if (!approved) throw new PermissionDeniedError("Permission denied for fs/write_text_file");
			const workspace = await this.getWorkspace();
			const target = await workspace.resolve(filePath);
			const file = await workspace.openWritable(target, {
				mode: 438,
				assertBeforeMutation: () => assertControlAuthority(authority)
			});
			try {
				assertControlAuthority(authority);
				await file.handle.writeFile(params.content, "utf8");
			} finally {
				await file.handle.close();
			}
			this.emitOperation({
				method: "fs/write_text_file",
				status: "completed",
				summary,
				details: preview,
				timestamp: nowIso$2()
			});
			return {};
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.emitOperation({
				method: "fs/write_text_file",
				status: "failed",
				summary,
				details: message,
				timestamp: nowIso$2()
			});
			throw error;
		}
	}
	async isWriteApproved(filePath, preview, signal) {
		if (this.permissionMode === "approve-all") return true;
		if (this.permissionMode === "deny-all") return false;
		if (this.usesDefaultConfirmWrite && this.nonInteractivePermissions === "fail" && !canPromptForPermission$2()) throw new PermissionPromptUnavailableError();
		return await this.confirmWrite(filePath, preview, signal);
	}
	resolvePathWithinRoot(rawPath) {
		if (!path.isAbsolute(rawPath)) throw new Error(`Path must be absolute: ${rawPath}`);
		const resolved = path.resolve(rawPath);
		if (!isPathInside(this.rootDir, resolved)) throw new Error(`Path is outside allowed cwd subtree: ${resolved}`);
		return rawPath;
	}
	getWorkspace() {
		return this.workspace ??= root$1(this.rootDir, {
			symlinks: "follow-within-root",
			hardlinks: "allow",
			maxBytes: 1e400
		});
	}
	readWindowDetails(line, limit) {
		if (line == null && limit == null) return;
		return `line=${line == null ? 1 : Math.max(1, Math.trunc(line))}, limit=${limit == null ? "all" : Math.max(0, Math.trunc(limit))}`;
	}
	emitOperation(operation) {
		this.onOperation?.(operation);
	}
};
// src/permissions.ts
const PERMISSION_MODE_RANK = {
	"deny-all": 0,
	"approve-reads": 1,
	"approve-all": 2
};
function selected(optionId) {
	return { outcome: {
		outcome: "selected",
		optionId
	} };
}
function cancelled() {
	return { outcome: { outcome: "cancelled" } };
}
function withPermissionMetadata(response, metadata) {
	return {
		...response,
		_meta: {
			...response._meta,
			acpx: {
				...response._meta?.acpx && typeof response._meta.acpx === "object" && !Array.isArray(response._meta.acpx) ? response._meta.acpx : {},
				...metadata
			}
		}
	};
}
function pickOption(options, kinds) {
	for (const kind of kinds) {
		const match = options.find((option) => option.kind === kind);
		if (match) return match;
	}
}
const TOOL_KIND_TITLE_MATCHERS = [
	{
		kind: "read",
		names: ["read", "cat"]
	},
	{
		kind: "search",
		names: [
			"search",
			"find",
			"grep"
		]
	},
	{
		kind: "edit",
		names: [
			"write",
			"edit",
			"patch"
		]
	},
	{
		kind: "delete",
		names: ["delete", "remove"]
	},
	{
		kind: "move",
		names: ["move", "rename"]
	},
	{
		kind: "execute",
		names: [
			"run",
			"execute",
			"bash"
		]
	},
	{
		kind: "fetch",
		names: [
			"fetch",
			"http",
			"url"
		]
	},
	{
		kind: "think",
		names: ["think"]
	}
];
function inferToolKind(params) {
	if (params.toolCall.kind) return params.toolCall.kind;
	const title = params.toolCall.title?.trim().toLowerCase();
	if (!title) return;
	const head = title.split(/[:\s]/, 1)[0];
	if (!head) return;
	return TOOL_KIND_TITLE_MATCHERS.find(({ names }) => names.includes(head))?.kind ?? "other";
}
function isAutoApprovedReadKind(kind) {
	return kind === "read" || kind === "search";
}
async function promptForToolPermission(params, signal) {
	return await promptForPermission({
		prompt: `\n[permission] Allow ${params.toolCall.title ?? "tool"} [${inferToolKind(params) ?? "other"}]? (y/N) `,
		signal
	});
}
function canPromptForPermission$1() {
	return process.stdin.isTTY && process.stderr.isTTY;
}
function readStringProperty(value, keys) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	const record = value;
	for (const key of keys) {
		const entry = record[key];
		if (typeof entry === "string" && entry.trim().length > 0) return entry.trim();
	}
}
function readToolName(params) {
	const rawInputName = readStringProperty(params.toolCall.rawInput, [
		"name",
		"tool",
		"toolName"
	]);
	if (rawInputName) return rawInputName;
	const head = (params.toolCall.title?.trim())?.split(/[:\s]/, 1)[0]?.trim();
	return head && head.length > 0 ? head : void 0;
}
function normalizeMatcher(value) {
	return value.trim().toLowerCase();
}
function permissionMatchTokens(params) {
	const tokens = /* @__PURE__ */ new Set();
	const kind = inferToolKind(params);
	const rawKind = params.toolCall.kind;
	const title = params.toolCall.title?.trim();
	const toolName = readToolName(params);
	for (const value of [
		kind,
		rawKind,
		title,
		toolName
	]) if (typeof value === "string" && value.trim().length > 0) tokens.add(normalizeMatcher(value));
	if (title) {
		const head = title.split(/[:\s]/, 1)[0]?.trim();
		if (head) tokens.add(normalizeMatcher(head));
	}
	return [...tokens];
}
function findPolicyRule(rules, params) {
	if (!rules || rules.length === 0) return;
	const tokens = permissionMatchTokens(params);
	for (const rule of rules) {
		const normalized = normalizeMatcher(rule);
		if (normalized === "*" || tokens.includes(normalized)) return rule;
	}
}
function matchPermissionPolicy(params, policy) {
	if (!policy) return;
	const denyRule = findPolicyRule(policy.autoDeny, params);
	if (denyRule) return {
		action: "deny",
		matchedRule: denyRule
	};
	const approveRule = findPolicyRule(policy.autoApprove, params);
	if (approveRule) return {
		action: "approve",
		matchedRule: approveRule
	};
	const escalateRule = findPolicyRule(policy.escalate, params);
	if (escalateRule) return {
		action: "escalate",
		matchedRule: escalateRule
	};
	return policy.defaultAction ? { action: policy.defaultAction } : void 0;
}
function buildEscalationEvent(params, matchedRule) {
	const toolKind = inferToolKind(params);
	const toolTitle = params.toolCall.title?.trim() || "tool";
	const toolName = readToolName(params);
	return {
		type: "permission_escalation",
		sessionId: params.sessionId,
		toolCallId: params.toolCall.toolCallId,
		...toolName ? { toolName } : {},
		toolTitle,
		...params.toolCall.rawInput !== void 0 ? { toolInput: params.toolCall.rawInput } : {},
		...toolKind ? { toolKind } : {},
		action: "escalate",
		...matchedRule ? { matchedRule } : {},
		message: `Permission escalation required for ${toolTitle}`,
		timestamp: (/* @__PURE__ */ new Date()).toISOString()
	};
}
function selectedOrFirst(options, allowOption) {
	return { response: selected((allowOption ?? options[0]).optionId) };
}
function selectedOrCancelled(option) {
	return { response: option ? selected(option.optionId) : cancelled() };
}
async function resolveEscalatingPermissionRequest(params, policyMatch, allowOption, rejectOption, signal) {
	if (canPromptForPermission$1()) return resolveInteractivePromptResult(params, allowOption, rejectOption, signal);
	const escalation = buildEscalationEvent(params, policyMatch.matchedRule);
	return {
		response: withPermissionMetadata(rejectOption ? selected(rejectOption.optionId) : cancelled(), { permissionEscalation: escalation }),
		escalation
	};
}
async function resolveInteractivePromptResult(params, allowOption, rejectOption, signal) {
	const approved = await promptForToolPermission(params, signal);
	if (approved && allowOption) return { response: selected(allowOption.optionId) };
	if (!approved && rejectOption) return { response: selected(rejectOption.optionId) };
	return { response: cancelled() };
}
function resolvePolicyMatch(params, policyMatch, options, allowOption, rejectOption, signal) {
	if (policyMatch?.action === "approve") return selectedOrFirst(options, allowOption);
	if (policyMatch?.action === "deny") return selectedOrCancelled(rejectOption);
	if (policyMatch?.action === "escalate") return resolveEscalatingPermissionRequest(params, policyMatch, allowOption, rejectOption, signal);
}
function resolveModeMatch(options, mode, allowOption, rejectOption) {
	if (mode === "approve-all") return selectedOrFirst(options, allowOption);
	if (mode === "deny-all") return selectedOrCancelled(rejectOption);
}
function resolveNonInteractivePermission(nonInteractivePolicy, rejectOption) {
	if (nonInteractivePolicy === "fail") throw new PermissionPromptUnavailableError();
	return selectedOrCancelled(rejectOption);
}
async function resolveReadOrPromptPermission(params, nonInteractivePolicy, allowOption, rejectOption, signal) {
	if (isAutoApprovedReadKind(inferToolKind(params)) && allowOption) return { response: selected(allowOption.optionId) };
	if (!canPromptForPermission$1()) return resolveNonInteractivePermission(nonInteractivePolicy, rejectOption);
	return resolveInteractivePromptResult(params, allowOption, rejectOption, signal);
}
function permissionModeSatisfies(actual, required) {
	return PERMISSION_MODE_RANK[actual] >= PERMISSION_MODE_RANK[required];
}
async function resolvePermissionRequest(params, mode, nonInteractivePolicy = "deny", policy, signal) {
	try {
		signal?.throwIfAborted();
		const result = await resolvePermissionByPolicy(params, mode, nonInteractivePolicy, policy, signal);
		signal?.throwIfAborted();
		return result;
	} catch (error) {
		if (signal?.aborted) return { response: cancelled() };
		throw error;
	}
}
async function resolvePermissionByPolicy(params, mode, nonInteractivePolicy, policy, signal) {
	const options = params.options ?? [];
	if (options.length === 0) return { response: cancelled() };
	const allowOption = pickOption(options, ["allow_once", "allow_always"]);
	const rejectOption = pickOption(options, ["reject_once", "reject_always"]);
	const resolvedByPolicy = await resolvePolicyMatch(params, matchPermissionPolicy(params, policy), options, allowOption, rejectOption, signal);
	if (resolvedByPolicy) return resolvedByPolicy;
	const resolvedByMode = resolveModeMatch(options, mode, allowOption, rejectOption);
	if (resolvedByMode) return resolvedByMode;
	return resolveReadOrPromptPermission(params, nonInteractivePolicy, allowOption, rejectOption, signal);
}
const DECISION_FALLBACK_ORDER = {
	allow_once: ["allow_once", "allow_always"],
	allow_always: ["allow_always", "allow_once"],
	reject_once: ["reject_once", "reject_always"],
	reject_always: ["reject_always", "reject_once"]
};
function decisionToResponse(params, decision) {
	if (decision.outcome === "cancel") return cancelled();
	if (decision.outcome === "selected") return params.options.some((option) => option.optionId === decision.optionId) ? selected(decision.optionId) : cancelled();
	const matched = pickOption(params.options ?? [], DECISION_FALLBACK_ORDER[decision.outcome]);
	return matched ? selected(matched.optionId) : cancelled();
}
function classifyPermissionDecision(params, response) {
	if (response.outcome.outcome !== "selected") return "cancelled";
	const selectedOptionId = response.outcome.optionId;
	const selectedOption = params.options.find((option) => option.optionId === selectedOptionId);
	if (!selectedOption) return "cancelled";
	if (selectedOption.kind === "allow_once" || selectedOption.kind === "allow_always") return "approved";
	return "denied";
}
// src/prompt-content.ts
var PromptInputValidationError = class extends Error {
	constructor(message) {
		super(message);
		this.name = "PromptInputValidationError";
	}
};
function asRecord$3(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	return value;
}
function isNonEmptyString(value) {
	return typeof value === "string" && value.trim().length > 0;
}
function isBase64Char(code) {
	return code >= 65 && code <= 90 || code >= 97 && code <= 122 || code >= 48 && code <= 57 || code === 43 || code === 47;
}
function isBase64Data(value) {
	if (value.length === 0 || value.length % 4 !== 0) return false;
	const padding = value.endsWith("==") ? 2 : value.endsWith("=") ? 1 : 0;
	const end = value.length - padding;
	for (let index = 0; index < end; index += 1) if (!isBase64Char(value.charCodeAt(index))) return false;
	return true;
}
function isImageMimeType(value) {
	return /^image\/[A-Za-z0-9.+-]+$/i.test(value);
}
function isAudioMimeType(value) {
	return /^audio\/[A-Za-z0-9.+-]+$/i.test(value);
}
function isResourcePayload(value) {
	const record = asRecord$3(value);
	if (!record || !isNonEmptyString(record.uri)) return false;
	return typeof record.text === "string" || typeof record.blob === "string";
}
const CONTENT_BLOCK_ERROR_VALIDATORS = {
	text: validateTextContentBlock,
	image: validateImageContentBlock,
	audio: validateAudioContentBlock,
	resource_link: validateResourceLinkContentBlock,
	resource: validateResourceContentBlock
};
function contentBlockErrorValidator(type) {
	return Object.hasOwn(CONTENT_BLOCK_ERROR_VALIDATORS, type) ? CONTENT_BLOCK_ERROR_VALIDATORS[type] : void 0;
}
function validateTextContentBlock(record, index) {
	return typeof record.text === "string" ? void 0 : `prompt[${index}] text block must include a string text field`;
}
function validateImageContentBlock(record, index) {
	if (!isNonEmptyString(record.mimeType)) return `prompt[${index}] image block must include a non-empty mimeType`;
	if (!isImageMimeType(record.mimeType)) return `prompt[${index}] image block mimeType must start with image/`;
	if (typeof record.data !== "string" || record.data.length === 0) return `prompt[${index}] image block must include non-empty base64 data`;
	return isBase64Data(record.data) ? void 0 : `prompt[${index}] image block data must be valid base64`;
}
function validateAudioContentBlock(record, index) {
	if (!isNonEmptyString(record.mimeType)) return `prompt[${index}] audio block must include a non-empty mimeType`;
	if (!isAudioMimeType(record.mimeType)) return `prompt[${index}] audio block mimeType must start with audio/`;
	if (typeof record.data !== "string" || record.data.length === 0) return `prompt[${index}] audio block must include non-empty base64 data`;
	return isBase64Data(record.data) ? void 0 : `prompt[${index}] audio block data must be valid base64`;
}
function validateResourceLinkContentBlock(record, index) {
	if (!isNonEmptyString(record.uri)) return `prompt[${index}] resource_link block must include a non-empty uri`;
	if (record.title != null && typeof record.title !== "string") return `prompt[${index}] resource_link block title must be a string or null when present`;
	if (typeof record.name !== "string") return `prompt[${index}] resource_link block must include a string name`;
}
function validateResourceContentBlock(record, index) {
	if (!asRecord$3(record.resource)) return `prompt[${index}] resource block must include a resource object`;
	return isResourcePayload(record.resource) ? void 0 : `prompt[${index}] resource block resource must include a non-empty uri and a string text or blob field`;
}
function getContentBlockValidationError(value, index) {
	const record = asRecord$3(value);
	if (!record || typeof record.type !== "string") return `prompt[${index}] must be an ACP content block object`;
	const validator = contentBlockErrorValidator(record.type);
	return validator ? validator(record, index) : `prompt[${index}] has unsupported content block type ${JSON.stringify(record.type)}`;
}
function isPromptInput(value) {
	return Array.isArray(value) && value.every((entry, index) => getContentBlockValidationError(entry, index) === void 0);
}
function promptCapabilityRequirement(block) {
	switch (block.type) {
		case "image": return {
			blockType: "image",
			capability: "image"
		};
		case "audio": return {
			blockType: "audio",
			capability: "audio"
		};
		case "resource": return {
			blockType: "resource",
			capability: "embeddedContext"
		};
		default: return;
	}
}
function getUnsupportedPromptContentMessage(prompt, agentCapabilities) {
	for (const [index, block] of prompt.entries()) {
		const requirement = promptCapabilityRequirement(block);
		if (!requirement) continue;
		if (agentCapabilities?.promptCapabilities?.[requirement.capability] === true) continue;
		return `prompt[${index}] ${requirement.blockType} content requires agentCapabilities.promptCapabilities.${requirement.capability}`;
	}
}
function textPrompt(text) {
	return [{
		type: "text",
		text
	}];
}
function parseStructuredPrompt(source) {
	if (!source.startsWith("[")) return;
	const parsed = parseJsonArray(source);
	if (!parsed) return;
	if (isPromptInput(parsed)) return parsed;
	throw new PromptInputValidationError(parsed.map((entry, index) => getContentBlockValidationError(entry, index)).find((message) => message !== void 0) ?? "Structured prompt JSON must be an array of valid ACP content blocks");
}
function parseJsonArray(source) {
	let parsed;
	try {
		parsed = JSON.parse(source);
	} catch {
		return;
	}
	return Array.isArray(parsed) ? parsed : void 0;
}
function parsePromptSource(source) {
	const trimmed = source.trim();
	const structured = parseStructuredPrompt(trimmed);
	if (structured) return structured;
	if (!trimmed) return [];
	return textPrompt(trimmed);
}
function mergePromptSourceWithText(source, suffixText) {
	const prompt = parsePromptSource(source);
	const appended = suffixText.trim();
	if (!appended) return prompt;
	if (prompt.length === 0) return textPrompt(appended);
	return [...prompt, ...textPrompt(appended)];
}
function promptToDisplayText(prompt) {
	return prompt.map((block) => contentBlockDisplayText(block)).filter((entry) => entry.trim().length > 0).join("\n\n").trim();
}
function contentBlockDisplayText(block) {
	switch (block.type) {
		case "text": return block.text;
		case "resource_link": return block.title ?? block.name ?? block.uri;
		case "resource": return resourceBlockDisplayText(block);
		case "image": return `[image] ${block.mimeType}`;
		case "audio": return `[audio] ${block.mimeType}`;
		default: return "";
	}
}
function resourceBlockDisplayText(block) {
	return "text" in block.resource && typeof block.resource.text === "string" ? block.resource.text : block.resource.uri;
}
/**
* Concatenate the text of compaction summary content blocks. Only `text`
* blocks contribute; all other block types are skipped. Returns undefined
* when there is no text block; empty text blocks give an empty string.
*/
function compactionSummaryText(blocks) {
	let text;
	for (const block of blocks) {
		const record = asRecord$3(block);
		if (!record || record.type !== "text" || typeof record.text !== "string") continue;
		text = (text ?? "") + record.text;
	}
	return text;
}
// src/acp/inherited-env.ts
const AUTH_GRANT_PREFIX = "ACPX_AUTH_";
const POSIX_ESSENTIAL_NAMES = [
	"PATH",
	"HOME",
	"USER",
	"LOGNAME",
	"SHELL",
	"LANG",
	"LANGUAGE",
	"TZ",
	"TMPDIR",
	"TMP",
	"TEMP"
];
const WINDOWS_ESSENTIAL_NAMES = [
	"SYSTEMROOT",
	"WINDIR",
	"SYSTEMDRIVE",
	"COMSPEC",
	"PATHEXT",
	"USERPROFILE",
	"HOMEDRIVE",
	"HOMEPATH",
	"USERNAME",
	"USERDOMAIN",
	"APPDATA",
	"LOCALAPPDATA",
	"PROGRAMDATA",
	"ALLUSERSPROFILE",
	"PROGRAMFILES",
	"PROGRAMFILES(X86)",
	"PROGRAMW6432",
	"COMMONPROGRAMFILES",
	"COMMONPROGRAMFILES(X86)",
	"COMMONPROGRAMW6432"
];
const ESSENTIAL_PREFIXES = ["LC_", "XDG_"];
/** Environment name as compared on this platform: Windows names are case-insensitive. */
function envNameKey(name) {
	return process.platform === "win32" ? name.toUpperCase() : name;
}
function essentialNames() {
	return process.platform === "win32" ? [...POSIX_ESSENTIAL_NAMES, ...WINDOWS_ESSENTIAL_NAMES] : POSIX_ESSENTIAL_NAMES;
}
/** Whether a name is accepted in an allow or block list: non-empty, without NUL or '='. */
function isEnvName(name) {
	return typeof name === "string" && name.length > 0 && !name.includes("=") && !name.includes("\0");
}
function validateEnvNames(option, names) {
	if (!Array.isArray(names) || !names.every(isEnvName)) throw new Error(`Invalid ${option}: expected an array of non-empty names without NUL or '='`);
	return names;
}
/** Validate and copy an embedder's name list once, when a client or runtime is constructed. */
function snapshotEnvNames(option, names) {
	return names === void 0 ? void 0 : [...validateEnvNames(option, names)];
}
function inheritedNameFilter(policy) {
	const blocked = new Set((policy?.block ?? []).map(envNameKey));
	const allowed = policy?.allow ? new Set([...essentialNames(), ...policy.allow].map(envNameKey)) : void 0;
	return (name) => {
		const key = envNameKey(name);
		if (key.startsWith(AUTH_GRANT_PREFIX)) return true;
		if (blocked.has(key)) return false;
		return !allowed || allowed.has(key) || ESSENTIAL_PREFIXES.some((p) => key.startsWith(p));
	};
}
/** Whether a parent environment name reaches agent children under this policy. */
function isInheritedEnvName(policy, name) {
	return inheritedNameFilter(policy)(name);
}
/** Whether the policy changes inheritance at all; with neither list set it does not. */
function hasInheritedEnvPolicy(policy) {
	return policy?.allow !== void 0 || (policy?.block?.length ?? 0) > 0;
}
/** Copy the parent environment, keeping only the names this policy lets children inherit. */
function inheritParentEnvironment(policy) {
	const env = { ...process.env };
	if (!hasInheritedEnvPolicy(policy)) return env;
	validateEnvNames("agentProcessEnvAllow", policy?.allow ?? []);
	validateEnvNames("agentProcessEnvBlock", policy?.block ?? []);
	const inherits = inheritedNameFilter(policy);
	for (const name of Object.keys(env)) if (!inherits(name)) delete env[name];
	return env;
}
/**
* Comparable identity of an agent environment policy as configured, not of the
* values it takes from the current process: the allow and block lists as sets
* of names, and the overlay as the environment it produces (a later entry wins).
* An omitted allow list (inherit everything) differs from an empty one (inherit
* only essentials); an empty block list removes nothing, like an omitted one.
*/
function agentEnvironmentIdentity(environment) {
	const names = (list) => list === void 0 ? null : [...new Set(list.map(envNameKey))].toSorted();
	const blocked = environment?.agentProcessEnvBlock;
	const overlay = /* @__PURE__ */ new Map();
	for (const [key, value] of Object.entries(environment?.agentProcessEnv ?? {})) overlay.set(envNameKey(key), value);
	return JSON.stringify([
		names(environment?.agentProcessEnvAllow),
		names(blocked?.length ? blocked : void 0),
		[...overlay].toSorted(([a], [b]) => a < b ? -1 : 1)
	]);
}
// src/acp/auth-env.ts
const AUTH_ENV_PREFIX = "ACPX_AUTH_";
function toEnvToken(value) {
	return value.trim().replace(/[^a-zA-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").toUpperCase();
}
function buildAuthEnvKey(methodId) {
	const token = toEnvToken(methodId);
	return token.length > 0 ? `${AUTH_ENV_PREFIX}${token}` : void 0;
}
const authEnvKeyCache = /* @__PURE__ */ new Map();
function authEnvKey(methodId) {
	const cached = authEnvKeyCache.get(methodId);
	if (cached !== void 0) return cached;
	const key = buildAuthEnvKey(methodId);
	authEnvKeyCache.set(methodId, key);
	return key;
}
function readEnvCredential(methodId) {
	const key = authEnvKey(methodId);
	if (!key) return;
	const value = process.env[key];
	if (typeof value === "string" && value.trim().length > 0) return value;
}
function protectedEnvKey(key) {
	return process.platform === "win32" ? key.toUpperCase() : key;
}
function isAuthEnvKey(key) {
	return protectedEnvKey(key).startsWith(AUTH_ENV_PREFIX);
}
function authEnvSuffix(key) {
	return key.slice(10);
}
function protectEnvKey(protectedKeys, key) {
	protectedKeys.add(protectedEnvKey(key));
}
function promotePrefixedAuthEnvironment(env) {
	const protectedKeys = /* @__PURE__ */ new Set();
	for (const [key, value] of Object.entries(env)) {
		if (!isAuthEnvKey(key)) continue;
		if (typeof value !== "string" || value.trim().length === 0) continue;
		const normalized = toEnvToken(authEnvSuffix(key));
		if (!normalized) continue;
		protectEnvKey(protectedKeys, key);
		protectEnvKey(protectedKeys, normalized);
		assignIfMissing(env, normalized, value);
	}
	return protectedKeys;
}
/** Whether an overlay entry is accepted: a string value, no NUL anywhere, no '=' in the name. */
function isAgentProcessEnvEntry(key, value) {
	return typeof value === "string" && !key.includes("=") && !key.includes("\0") && !value.includes("\0");
}
function validateAgentProcessEnv(agentProcessEnv) {
	for (const [key, value] of Object.entries(agentProcessEnv ?? {})) if (!isAgentProcessEnvEntry(key, value)) throw new Error("Invalid agentProcessEnv: environment entries cannot contain NUL or names with '='");
}
function buildAgentEnvironment(authCredentials, sessionEnv, agentProcessEnv, inheritedEnv) {
	validateAgentProcessEnv(agentProcessEnv);
	const env = inheritParentEnvironment(inheritedEnv);
	const protectedAuthEnvKeys = promotePrefixedAuthEnvironment(env);
	if (authCredentials) for (const [methodId, credential] of Object.entries(authCredentials)) {
		addAuthCredentialEnvKeys(protectedAuthEnvKeys, methodId, credential);
		assignAuthCredentialEnv(env, methodId, credential);
	}
	for (const overlay of [sessionEnv, agentProcessEnv]) for (const [key, value] of Object.entries(overlay ?? {})) {
		if (typeof value !== "string" || protectedAuthEnvKeys.has(protectedEnvKey(key))) continue;
		assignSessionEnv$1(env, key, value);
	}
	return env;
}
function assignSessionEnv$1(env, key, value) {
	const normalizedKey = protectedEnvKey(key);
	for (const existingKey of Object.keys(env)) if (protectedEnvKey(existingKey) === normalizedKey) delete env[existingKey];
	Object.defineProperty(env, key, {
		value,
		writable: true,
		enumerable: true,
		configurable: true
	});
}
function addAuthCredentialEnvKeys(protectedKeys, methodId, credential) {
	if (typeof credential !== "string" || credential.trim().length === 0) return;
	if (!methodId.includes("=") && !methodId.includes("\0")) protectEnvKey(protectedKeys, methodId);
	const normalized = toEnvToken(methodId);
	if (normalized) {
		protectEnvKey(protectedKeys, `${AUTH_ENV_PREFIX}${normalized}`);
		protectEnvKey(protectedKeys, normalized);
	}
}
function assignAuthCredentialEnv(env, methodId, credential) {
	if (typeof credential !== "string" || credential.trim().length === 0) return;
	if (!methodId.includes("=") && !methodId.includes("\0")) assignIfMissing(env, methodId, credential);
	const normalized = toEnvToken(methodId);
	if (normalized) {
		assignIfMissing(env, `${AUTH_ENV_PREFIX}${normalized}`, credential);
		assignIfMissing(env, normalized, credential);
	}
}
function assignIfMissing(env, key, value) {
	if (env[key] != null) return;
	const normalizedKey = protectedEnvKey(key);
	if (process.platform === "win32" && Object.entries(env).some(([existingKey, existingValue]) => existingValue != null && protectedEnvKey(existingKey) === normalizedKey)) return;
	env[key] = value;
}
function resolveConfiguredAuthCredential(methodId, authCredentials) {
	const configCredentials = authCredentials ?? {};
	return configCredentials[methodId] ?? configCredentials[toEnvToken(methodId)];
}
function buildAgentSpawnOptions(cwd, authCredentials, sessionEnv, agentProcessEnv, inheritedEnv) {
	return {
		cwd,
		env: buildAgentEnvironment(authCredentials, sessionEnv, agentProcessEnv, inheritedEnv),
		stdio: [
			"pipe",
			"pipe",
			"pipe"
		],
		windowsHide: true
	};
}
// src/version.ts
const UNKNOWN_VERSION = "0.0.0-unknown";
let cachedVersion = null;
function parseVersion(value) {
	if (typeof value !== "string") return null;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : null;
}
function readPackageVersion(packageJsonPath) {
	try {
		return parseVersion(JSON.parse(readFileSync(packageJsonPath, "utf8")).version);
	} catch {
		return null;
	}
}
function resolveVersionFromAncestors(startDir) {
	let current = startDir;
	while (true) {
		const packageVersion = readPackageVersion(path.join(current, "package.json"));
		if (packageVersion) return packageVersion;
		const parent = path.dirname(current);
		if (parent === current) return null;
		current = parent;
	}
}
function resolveInstalledVersion() {
	if (!import.meta.url.startsWith("file:")) return null;
	return resolveVersionFromAncestors(path.dirname(fileURLToPath(import.meta.url)));
}
function resolveAcpxVersion(params) {
	const envVersion = resolvePackageEnvVersion(params?.env ?? process.env);
	if (envVersion) return envVersion;
	if (params?.packageJsonPath) return readPackageVersion(params.packageJsonPath) ?? UNKNOWN_VERSION;
	return resolveInstalledVersion() ?? UNKNOWN_VERSION;
}
function resolvePackageEnvVersion(env) {
	const envPackageName = parseVersion(env.npm_package_name);
	const envVersion = parseVersion(env.npm_package_version);
	return envPackageName === "acpx" ? envVersion : null;
}
function getAcpxVersion() {
	if (cachedVersion) return cachedVersion;
	cachedVersion = resolveAcpxVersion();
	return cachedVersion;
}
// src/acp/client-protocol.ts
const DEVIN_COMPATIBILITY_CLIENT_CAPABILITIES_META = Object.freeze({ "cognition.ai/requestDiagnostics": true });
const DEVIN_COMPATIBILITY_CLIENT_NAME = "windsurf";
const DEFAULT_DEVIN_COMPATIBILITY_CLIENT_VERSION = "1.110.1";
function resolveClientInfo(devinAcp) {
	if (!devinAcp) return {
		name: "acpx",
		version: getAcpxVersion()
	};
	return {
		name: DEVIN_COMPATIBILITY_CLIENT_NAME,
		version: process.env.ACPX_DEVIN_WINDSURF_VERSION ?? DEFAULT_DEVIN_COMPATIBILITY_CLIENT_VERSION
	};
}
function resolveClientCapabilities(params) {
	const baseCapabilities = {
		fs: {
			readTextFile: params.fs,
			writeTextFile: params.fs
		},
		terminal: params.terminal,
		session: { compaction: {} },
		...params.elicitationModes.length > 0 ? { elicitation: {
			...params.elicitationModes.includes("form") ? { form: {} } : {},
			...params.elicitationModes.includes("url") ? { url: {} } : {}
		} } : {}
	};
	if (!params.devinAcp) return baseCapabilities;
	return {
		...baseCapabilities,
		_meta: DEVIN_COMPATIBILITY_CLIENT_CAPABILITIES_META
	};
}
// src/acp/codebuddy-compat.ts
const LEGACY_PERMISSION_KINDS = /* @__PURE__ */ new Map([
	["allow:allow_once", "allow_once"],
	["allow:allow_session", "allow_always"],
	["reject:deny", "reject_once"]
]);
function isCodeBuddy(command, agentName) {
	return command.replace(/\\/g, "/").split("/").pop()?.replace(/\.(cmd|exe|ps1)$/iu, "").toLowerCase() === "codebuddy" || agentName?.toLowerCase() === "codebuddy";
}
function normalizeOption(option) {
	if (!option || typeof option !== "object" || !("kind" in option) || !("optionId" in option)) return option;
	if (typeof option.kind !== "string" || typeof option.optionId !== "string") return option;
	const kind = LEGACY_PERMISSION_KINDS.get(`${option.kind}:${option.optionId}`);
	return kind ? {
		...option,
		kind
	} : option;
}
/** Repair known CodeBuddy legacy kinds before ACP schema validation. */
function normalizeCodeBuddyPermissionRequest(message, command, agentName) {
	if (!isCodeBuddy(command, agentName)) return message;
	if (!("method" in message) || message.method !== methods.client.session.requestPermission) return message;
	const params = message.params;
	if (!params || typeof params !== "object" || !("options" in params)) return message;
	if (!Array.isArray(params.options)) return message;
	return {
		...message,
		params: {
			...params,
			options: params.options.map(normalizeOption)
		}
	};
}
// src/acp/command-probe.ts
var CommandProbeAdmissionError = class extends Error {
	reason;
	constructor(reason) {
		super("Agent command admission rejected", { cause: reason });
		this.reason = reason;
		this.name = "CommandProbeAdmissionError";
	}
};
async function admitCommandProbe(admit) {
	try {
		return await admit();
	} catch (error) {
		throw new CommandProbeAdmissionError(error);
	}
}
/** Collect only this short adapter command; its client owns process retirement. */
function captureCommandProbeOutput(child, timeoutMs, retire) {
	let stdout = "";
	let stderr = "";
	let settled = false;
	let disposed = false;
	let timer;
	let resolveResult;
	const result = new Promise((resolve) => {
		resolveResult = resolve;
	});
	const finish = (value) => {
		if (settled) return;
		settled = true;
		clearTimeout(timer);
		resolveResult(value);
	};
	const fail = () => {
		if (disposed) return;
		finish(void 0);
		retire().catch(() => {});
	};
	const onStdout = (chunk) => {
		if (!settled) stdout += chunk;
	};
	const onStderr = (chunk) => {
		if (!settled) stderr += chunk;
	};
	const onClose = () => finish(`${stdout}\n${stderr}`);
	const attach = (pipe, onData) => {
		pipe?.setEncoding("utf8").on("data", onData).on("error", fail);
	};
	const { stdout: initialOut, stderr: initialErr } = child;
	attach(initialOut, onStdout);
	attach(initialErr, onStderr);
	const onSpawn = () => {
		if (child.stdout !== initialOut) attach(child.stdout, onStdout);
		if (child.stderr !== initialErr) attach(child.stderr, onStderr);
	};
	child.once("spawn", onSpawn);
	child.on("error", fail);
	child.once("close", onClose);
	timer = setTimeout(fail, timeoutMs);
	return {
		result,
		dispose: () => {
			disposed = true;
			finish(void 0);
			clearTimeout(timer);
			child.stdout?.off("data", onStdout);
			child.stderr?.off("data", onStderr);
			child.off("spawn", onSpawn);
			child.off("close", onClose);
		}
	};
}
// src/acp/ndjson-stream.ts
const DEFAULT_MAX_ACP_MESSAGE_BYTES = 67108864;
var AcpMessageLimitError = class extends AcpxOperationalError {
	constructor(limit) {
		super(`ACP message exceeded ACPX_MAX_ACP_MESSAGE_BYTES (${limit} bytes). Increase the limit or set it to 0 for unlimited input.`, {
			outputCode: "RUNTIME",
			detailCode: "ACP_MESSAGE_TOO_LARGE",
			origin: "acp",
			retryable: false
		});
	}
};
function readMaxAcpMessageBytes(raw = process.env.ACPX_MAX_ACP_MESSAGE_BYTES) {
	const value = raw?.trim();
	if (!value) return DEFAULT_MAX_ACP_MESSAGE_BYTES;
	const bytes = Number(value);
	if (!/^\d+$/.test(value) || !Number.isSafeInteger(bytes)) throw new Error("ACPX_MAX_ACP_MESSAGE_BYTES must be a non-negative safe integer; zero is unlimited");
	return bytes === 0 ? void 0 : bytes;
}
function countLineBytes(chunk, retained, limit) {
	let start = 0;
	while (start < chunk.length) {
		const newline = chunk.indexOf(10, start);
		const end = newline < 0 ? chunk.length : newline;
		retained += end - start;
		if (retained > limit) throw new AcpMessageLimitError(limit);
		if (newline < 0) return retained;
		retained = 0;
		start = end + 1;
	}
	return retained;
}
function parseAcpJsonMessageLine(line) {
	const message = JSON.parse(line);
	return isAcpMessageObject(message) ? message : void 0;
}
function enqueueNdJsonLine(agentCommand, line, controller, quietInvalidLines) {
	const trimmedLine = line.trim();
	if (!trimmedLine || shouldIgnoreNonJsonAgentOutputLine(agentCommand, trimmedLine)) return;
	try {
		const message = parseAcpJsonMessageLine(trimmedLine);
		if (message) controller.enqueue(message);
	} catch (err) {
		if (!quietInvalidLines?.()) console.error("Failed to parse JSON message:", trimmedLine, err);
	}
}
function enqueueNdJsonChunk(agentCommand, chunk, fragments, controller, quietInvalidLines) {
	const lines = chunk.split("\n");
	const suffix = lines.pop() || "";
	if (lines.length > 0 && fragments.length > 0) {
		lines[0] = fragments.join("") + lines[0];
		fragments.length = 0;
	}
	for (const line of lines) enqueueNdJsonLine(agentCommand, line, controller, quietInvalidLines);
	if (suffix) fragments.push(suffix);
}
function createNdJsonMessageStream(agentCommand, output, input, maxMessageBytes, onReadError, quietInvalidLines) {
	const textEncoder = new TextEncoder();
	const textDecoder = new TextDecoder();
	return {
		readable: new ReadableStream({ async start(controller) {
			const fragments = [];
			let retainedBytes = 0;
			const reader = input.getReader();
			try {
				while (true) {
					const { value, done } = await reader.read();
					if (done) break;
					if (maxMessageBytes !== void 0) retainedBytes = countLineBytes(value, retainedBytes, maxMessageBytes);
					enqueueNdJsonChunk(agentCommand, textDecoder.decode(value, { stream: true }), fragments, controller, quietInvalidLines);
				}
				controller.close();
			} catch (err) {
				const error = err instanceof Error ? err : new Error(String(err));
				controller.error(error);
				onReadError?.(error);
			} finally {
				reader.releaseLock();
			}
		} }),
		writable: new WritableStream({ async write(message) {
			const content = JSON.stringify(message) + "\n";
			const writer = output.getWriter();
			try {
				await writer.write(textEncoder.encode(content));
			} finally {
				writer.releaseLock();
			}
		} })
	};
}
// src/acp/observed-stream.ts
function observeAcpStream(base, options) {
	const elicitationRequestIds = /* @__PURE__ */ new Set();
	const inventoryRequestIds = /* @__PURE__ */ new Set();
	const shouldSuppressInboundReplaySessionUpdate = (message) => {
		return options.suppressReplaySessionUpdates() && isSessionUpdateNotification(message);
	};
	const observeInbound = (message) => {
		const requestId = requestIdFor(message, methods.client.elicitation.create);
		if (requestId !== void 0) {
			elicitationRequestIds.add(requestId);
			return;
		}
		const id = responseId(message);
		if (id !== void 0 && inventoryRequestIds.delete(id)) return;
		if (!shouldSuppressInboundReplaySessionUpdate(message)) options.onMessage("inbound", message);
	};
	return {
		readable: new ReadableStream({ async start(controller) {
			const reader = base.readable.getReader();
			try {
				while (true) {
					const { value, done } = await reader.read();
					if (done) break;
					if (!value) continue;
					observeInbound(value);
					if (isExtensionNotification(value)) continue;
					controller.enqueue(options.normalizeInbound?.(value) ?? value);
				}
			} finally {
				reader.releaseLock();
				controller.close();
			}
		} }),
		writable: new WritableStream({ async write(message) {
			const inventoryId = requestIdFor(message, methods.agent.session.list);
			if (inventoryId !== void 0) inventoryRequestIds.add(inventoryId);
			const promptOwner = promptRequestOwner(message);
			const activePrompt = promptOwner ? options.bindPromptOwner(promptOwner) : void 0;
			const id = responseId(message);
			if (!(id !== void 0 && elicitationRequestIds.delete(id))) options.onMessage("outbound", message);
			if (activePrompt) options.assertPromptActive(activePrompt);
			const writer = base.writable.getWriter();
			try {
				await writer.write(message);
			} finally {
				writer.releaseLock();
			}
			if (activePrompt && promptOwner) options.onPromptRequestWritten(activePrompt, promptOwner);
		} })
	};
}
function isExtensionNotification(message) {
	if (!("method" in message) || "id" in message || typeof message.method !== "string") return false;
	return message.method !== methods.client.session.update && message.method !== methods.client.elicitation.complete && message.method !== methods.protocol.cancelRequest;
}
function requestIdFor(message, method) {
	if (!("method" in message) || message.method !== method || !("id" in message)) return;
	return message.id;
}
function responseId(message) {
	if (!("id" in message) || "method" in message) return;
	return message.id;
}
function promptRequestOwner(message) {
	if (!("method" in message) || message.method !== methods.agent.session.prompt || !("id" in message)) return;
	const sessionId = message.params?.sessionId;
	return typeof sessionId === "string" ? {
		requestId: message.id,
		sessionId
	} : void 0;
}
// src/acp/openclaw-session.ts
function isOpenClawAcpAgent(agentCommand, agentArgv, agentName) {
	if (agentName === "openclaw-acp") return true;
	const { command, args } = resolveAgentCommandParts(agentCommand, agentArgv);
	return basenameToken(command) === "openclaw" && args.includes("acp");
}
function openClawResumeMeta(sessionId, agentCommand, agentArgv) {
	const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu.test(sessionId);
	const { args } = resolveAgentCommandParts(agentCommand, agentArgv);
	const explicitRouting = args.some((arg) => /^--session(?:-label)?(?:=|$)/u.test(arg));
	return {
		...!(isUuid && explicitRouting) ? { sessionKey: isUuid ? `acp-bridge:${sessionId}` : sessionId } : {},
		requireExisting: true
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
// src/acp/session-control-errors.ts
const SESSION_CONTROL_UNSUPPORTED_ACP_CODES = /* @__PURE__ */ new Set([-32601, -32602]);
function asRecord$2(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	return value;
}
function isLikelySessionControlUnsupportedError(acp) {
	if (SESSION_CONTROL_UNSUPPORTED_ACP_CODES.has(acp.code)) return true;
	if (acp.code !== -32603) return false;
	const details = asRecord$2(acp.data)?.details;
	return typeof details === "string" && details.toLowerCase().includes("invalid params");
}
function formatSessionControlAcpSummary(acp) {
	const data = asRecord$2(acp.data);
	for (const value of [data?.details, data?.message]) if (typeof value === "string" && value.trim().length > 0) return `${value.trim()} (ACP ${acp.code}, adapter reported "${acp.message}")`;
	return `${acp.message} (ACP ${acp.code})`;
}
function maybeWrapSessionControlError(method, error, context) {
	const acp = extractAcpError(error);
	if (!acp || !isLikelySessionControlUnsupportedError(acp)) return error;
	const acpSummary = formatSessionControlAcpSummary(acp);
	const message = `Agent rejected ${method}${context ? ` ${context}` : ""}: ${acpSummary}. The adapter may not implement ${method}, or the requested value is not supported.`;
	const wrapped = new Error(message, { cause: error instanceof Error ? error : void 0 });
	wrapped.acp = acp;
	return wrapped;
}
// src/acp/steering.ts
const SESSION_STEERING_METHOD = "_session/steering";
const PROMPT_STEERING_RELEASE = [
	1,
	5,
	25
];
function isRecord(value) {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}
function parseAntigravityVersion(version) {
	const match = /^(?:v|agy_acp_server_)?(\d+)\.(\d+)\.(\d+)/.exec(version?.trim() ?? "");
	return match ? [
		Number(match[1]),
		Number(match[2]),
		Number(match[3])
	] : void 0;
}
function isAtLeast(version, release) {
	const index = version.findIndex((part, position) => part !== release[position]);
	return index === -1 || version[index] > release[index];
}
function isAntigravityAgent(facts) {
	return isRecord(facts.agentCapabilities?._meta?.antigravity) || (facts.agentInfo?.version?.trim().startsWith("agy_acp_server_") ?? false);
}
function advertisesSteeringRequest(facts) {
	const steering = facts._meta?.steering;
	return isRecord(steering) && steering.supported === true;
}
function steersWithPrompt(facts) {
	const version = parseAntigravityVersion(facts.agentInfo?.version);
	return version !== void 0 && isAntigravityAgent(facts) && isAtLeast(version, PROMPT_STEERING_RELEASE);
}
function resolveSteeringMethod(facts) {
	if (!facts) return;
	if (advertisesSteeringRequest(facts)) return SESSION_STEERING_METHOD;
	return steersWithPrompt(facts) ? "session/prompt" : void 0;
}
// src/acp/terminal-output.ts
var TerminalOutput = class {
	buffer = Buffer.alloc(0);
	end = 0;
	truncated = false;
	limit;
	constructor(limit) {
		this.limit = Number.isNaN(limit) ? 1e400 : limit;
	}
	append(chunk) {
		const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
		if (bytes.length === 0) return;
		this.reserve(bytes.length);
		this.truncated ||= this.end + bytes.length > this.limit;
		if (bytes.length >= this.limit) {
			this.end = bytes.copy(this.buffer, 0, bytes.length - this.limit);
			return;
		}
		const copied = bytes.copy(this.buffer, this.end);
		this.end += copied;
		if (copied < bytes.length) this.end = bytes.copy(this.buffer, 0, copied);
	}
	reserve(incoming) {
		const needed = this.end + incoming;
		if (needed <= this.buffer.length || this.buffer.length === this.limit) return;
		const capacity = Math.min(this.limit, Math.max(needed, this.buffer.length * 2));
		const next = Buffer.alloc(capacity);
		if (incoming < this.limit) this.buffer.copy(next, 0, 0, this.end);
		this.buffer = next;
	}
	read() {
		if (!this.truncated) return this.buffer.toString("utf8", 0, this.end);
		if (this.end < this.buffer.length) {
			const split = this.buffer.length - this.end;
			if (this.end <= split) {
				const prefix = Buffer.from(this.buffer.subarray(0, this.end));
				this.buffer.copyWithin(0, this.end);
				this.buffer.set(prefix, split);
			} else {
				const suffix = Buffer.from(this.buffer.subarray(this.end));
				this.buffer.copyWithin(split, 0, this.end);
				this.buffer.set(suffix);
			}
			this.end = this.buffer.length;
		}
		let start = 0;
		while (start < this.buffer.length && (this.buffer[start] & 192) === 128) start++;
		return this.buffer.toString("utf8", start);
	}
	clear() {
		this.buffer = Buffer.alloc(0);
		this.end = 0;
		this.truncated = false;
	}
};
// src/acp/terminal-manager.ts
const DEFAULT_TERMINAL_OUTPUT_LIMIT_BYTES = 65536;
const DEFAULT_KILL_GRACE_MS = 1500;
function nowIso$1() {
	return (/* @__PURE__ */ new Date()).toISOString();
}
function toCommandLine(command, args) {
	const renderedArgs = (args ?? []).map((arg) => JSON.stringify(arg)).join(" ");
	return renderedArgs.length > 0 ? `${command} ${renderedArgs}` : command;
}
function toEnvObject(env, inheritedEnv) {
	if (!env?.length && !hasInheritedEnvPolicy(inheritedEnv)) return;
	const merged = inheritParentEnvironment(inheritedEnv);
	for (const entry of env ?? []) merged[entry.name] = entry.value;
	return merged;
}
function buildTerminalSpawnOptions(command, cwd, env, platform = process.platform, inheritedEnv) {
	const resolvedEnv = toEnvObject(env, inheritedEnv);
	return buildSpawnCommandOptions(command, {
		cwd,
		env: resolvedEnv,
		stdio: [
			"ignore",
			"pipe",
			"pipe"
		],
		windowsHide: true
	}, platform, resolvedEnv ?? process.env, cwd);
}
function readTerminalOutputCeiling() {
	const raw = process.env.ACPX_TERMINAL_MAX_OUTPUT_BYTES?.trim();
	if (!raw) return;
	const bytes = Number(raw);
	if (!/^\d+$/.test(raw) || !Number.isSafeInteger(bytes)) throw new Error("ACPX_TERMINAL_MAX_OUTPUT_BYTES must be a non-negative safe integer; zero disables the host ceiling");
	return bytes === 0 ? void 0 : bytes;
}
function resolveTerminalOutputLimit(requested, ceiling) {
	return Math.min(Math.max(0, Math.round(requested ?? DEFAULT_TERMINAL_OUTPUT_LIMIT_BYTES)), ceiling ?? Number.POSITIVE_INFINITY);
}
function createTerminalDescendants(proc, killProcessGroup) {
	return process.platform === "win32" && killProcessGroup ? void 0 : new ProcessDescendants(proc, { ownProcessGroup: true });
}
async function defaultConfirmExecute(commandLine, signal) {
	return await promptForPermission({
		prompt: `\n[permission] Allow terminal command "${commandLine}"? (y/N) `,
		signal
	});
}
function canPromptForPermission() {
	return process.stdin.isTTY && process.stderr.isTTY;
}
function waitMs$1(ms) {
	return new Promise((resolve) => {
		setTimeout(resolve, Math.max(0, ms));
	});
}
function attachTerminalOutput(proc, appendOutput) {
	if (!proc.stdout || !proc.stderr) throw new Error("ACP terminal must be spawned with piped stdout/stderr");
	proc.stdout.on("data", appendOutput).on("error", onStreamError);
	proc.stderr.on("data", appendOutput).on("error", onStreamError);
}
function assertCreationActive(creation) {
	if (creation.abandoned) throw new Error("ACP terminal shutdown finished before this terminal started");
}
function onStreamError() {}
var TerminalManager = class {
	launchProcess;
	cwd;
	inheritedEnv;
	permissionMode;
	nonInteractivePermissions;
	onOperation;
	usesDefaultConfirmExecute;
	confirmExecute;
	killGraceMs;
	processHelperTimeoutMs;
	outputCeilingBytes;
	terminals = /* @__PURE__ */ new Map();
	creations = /* @__PURE__ */ new Map();
	constructor(options, launchProcess = launchLocalProcess) {
		this.launchProcess = launchProcess;
		this.outputCeilingBytes = readTerminalOutputCeiling();
		this.cwd = options.cwd;
		this.inheritedEnv = options.inheritedEnv;
		this.permissionMode = options.permissionMode;
		this.nonInteractivePermissions = options.nonInteractivePermissions ?? "deny";
		this.onOperation = options.onOperation;
		this.usesDefaultConfirmExecute = options.confirmExecute == null;
		this.confirmExecute = options.confirmExecute ?? defaultConfirmExecute;
		const killGraceMs = Math.max(0, Math.round(options.killGraceMs ?? DEFAULT_KILL_GRACE_MS));
		this.killGraceMs = Number.isFinite(killGraceMs) && killGraceMs <= 0x7fffffff ? killGraceMs : 1;
		this.processHelperTimeoutMs = Math.max(1, Math.round(options.processHelperTimeoutMs ?? 8e3));
	}
	updatePermissionPolicy(permissionMode, nonInteractivePermissions) {
		this.permissionMode = permissionMode;
		this.nonInteractivePermissions = nonInteractivePermissions ?? "deny";
	}
	createTerminal(params, authority) {
		const creation = {};
		const pending = Promise.resolve().then(() => this.create(params, authority, creation));
		this.creations.set(pending, creation);
		const remove = () => this.creations.delete(pending);
		pending.then(remove, remove);
		return pending;
	}
	async create(params, authority, creation) {
		assertControlAuthority(authority);
		const commandLine = toCommandLine(params.command, params.args);
		const summary = `terminal/create: ${commandLine}`;
		this.emitOperation({
			method: "terminal/create",
			status: "running",
			summary,
			timestamp: nowIso$1()
		});
		try {
			const approved = await this.isExecuteApproved(commandLine, authority?.signal);
			assertControlAuthority(authority);
			if (!approved) throw new PermissionDeniedError("Permission denied for terminal/create");
			const outputByteLimit = resolveTerminalOutputLimit(params.outputByteLimit, this.outputCeilingBytes);
			const { proc, spawnCommand } = await spawnTerminalProcess(params, {
				cwd: this.cwd,
				inheritedEnv: this.inheritedEnv,
				launchProcess: this.launchProcess
			}, authority);
			let resolveExit = () => {};
			const exitPromise = new Promise((resolve) => {
				resolveExit = resolve;
			});
			const terminal = {
				process: proc,
				killProcessGroup: spawnCommand.killProcessGroup,
				descendantPids: /* @__PURE__ */ new Set(),
				descendants: createTerminalDescendants(proc, spawnCommand.killProcessGroup),
				processHelperTimeoutMs: this.processHelperTimeoutMs,
				output: new TerminalOutput(outputByteLimit),
				exitCode: void 0,
				signal: void 0,
				exitPromise,
				resolveExit
			};
			proc.once("exit", (exitCode, signal) => {
				terminal.exitCode = exitCode;
				terminal.signal = signal;
				terminal.processGroupSnapshotPromise = terminal.descendants ? terminal.descendants.capture(terminal.processHelperTimeoutMs).then(() => {}) : rememberProcessGroupPids(terminal);
				(async () => {
					await terminal.processGroupSnapshotPromise;
					terminal.processGroupSnapshotPromise = void 0;
					terminal.resolveExit({
						exitCode: exitCode ?? null,
						signal: signal ?? null
					});
				})();
			});
			const terminalId = randomUUID();
			this.terminals.set(terminalId, terminal);
			try {
				attachTerminalOutput(proc, (chunk) => terminal.output.append(chunk));
				await terminal.descendants?.capture(terminal.processHelperTimeoutMs);
				assertControlAuthority(authority);
				assertCreationActive(creation);
			} catch (error) {
				try {
					await this.releaseTerminal({
						terminalId,
						sessionId: params.sessionId
					});
				} catch (cleanupError) {
					creation.cleanupFailure = { error: cleanupError };
					throw cleanupError;
				}
				throw error;
			}
			this.emitOperation({
				method: "terminal/create",
				status: "completed",
				summary,
				details: `terminalId=${terminalId}`,
				timestamp: nowIso$1()
			});
			return { terminalId };
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.emitOperation({
				method: "terminal/create",
				status: "failed",
				summary,
				details: message,
				timestamp: nowIso$1()
			});
			throw error;
		}
	}
	async terminalOutput(params) {
		const terminal = this.getTerminal(params.terminalId);
		if (!terminal) throw new Error(`Unknown terminal: ${params.terminalId}`);
		const hasExitStatus = terminal.exitCode !== void 0 || terminal.signal !== void 0;
		this.emitOperation({
			method: "terminal/output",
			status: "completed",
			summary: `terminal/output: ${params.terminalId}`,
			timestamp: nowIso$1()
		});
		return {
			output: terminal.output.read(),
			truncated: terminal.output.truncated,
			exitStatus: hasExitStatus ? {
				exitCode: terminal.exitCode ?? null,
				signal: terminal.signal ?? null
			} : void 0
		};
	}
	async waitForTerminalExit(params) {
		const terminal = this.getTerminal(params.terminalId);
		if (!terminal) throw new Error(`Unknown terminal: ${params.terminalId}`);
		const response = await terminal.exitPromise;
		this.emitOperation({
			method: "terminal/wait_for_exit",
			status: "completed",
			summary: `terminal/wait_for_exit: ${params.terminalId}`,
			details: `exitCode=${response.exitCode ?? "null"}, signal=${response.signal ?? "null"}`,
			timestamp: nowIso$1()
		});
		return response;
	}
	async killTerminal(params) {
		const terminal = this.getTerminal(params.terminalId);
		if (!terminal) throw new Error(`Unknown terminal: ${params.terminalId}`);
		const summary = `terminal/kill: ${params.terminalId}`;
		this.emitOperation({
			method: "terminal/kill",
			status: "running",
			summary,
			timestamp: nowIso$1()
		});
		try {
			await this.killProcess(terminal);
			this.emitOperation({
				method: "terminal/kill",
				status: "completed",
				summary,
				timestamp: nowIso$1()
			});
			return {};
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.emitOperation({
				method: "terminal/kill",
				status: "failed",
				summary,
				details: message,
				timestamp: nowIso$1()
			});
			throw error;
		}
	}
	async releaseTerminal(params) {
		const summary = `terminal/release: ${params.terminalId}`;
		this.emitOperation({
			method: "terminal/release",
			status: "running",
			summary,
			timestamp: nowIso$1()
		});
		const terminal = this.getTerminal(params.terminalId);
		if (!terminal) {
			this.emitOperation({
				method: "terminal/release",
				status: "completed",
				summary,
				details: "already released",
				timestamp: nowIso$1()
			});
			return {};
		}
		try {
			await this.killProcess(terminal);
			await terminal.exitPromise.catch(() => {});
			terminal.descendants?.retire();
			terminal.process.stdout?.destroy();
			terminal.process.stderr?.destroy();
			terminal.output.clear();
			this.terminals.delete(params.terminalId);
			this.emitOperation({
				method: "terminal/release",
				status: "completed",
				summary,
				timestamp: nowIso$1()
			});
			return {};
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.emitOperation({
				method: "terminal/release",
				status: "failed",
				summary,
				details: message,
				timestamp: nowIso$1()
			});
			throw error;
		}
	}
	async shutdown() {
		const creations = [...this.creations];
		const budget = new AbortController();
		if (!await Promise.race([Promise.allSettled(creations.map(([pending]) => pending)).then(() => true), setTimeout$1(8e3, false, { signal: budget.signal })]).finally(() => budget.abort())) for (const [, creation] of creations) creation.abandoned = true;
		const results = await Promise.allSettled(Array.from(this.terminals.keys(), (terminalId) => this.releaseTerminal({
			terminalId,
			sessionId: "shutdown"
		})));
		const failures = creations.flatMap(([, creation]) => creation.cleanupFailure ? [creation.cleanupFailure.error] : []);
		for (const result of results) if (result.status === "rejected") failures.push(result.reason);
		if (failures.length > 0) throw new AggregateError(failures, "Terminal shutdown failed", { cause: failures[0] });
	}
	getTerminal(terminalId) {
		return this.terminals.get(terminalId);
	}
	emitOperation(operation) {
		this.onOperation?.(operation);
	}
	async isExecuteApproved(commandLine, signal) {
		if (this.permissionMode === "approve-all") return true;
		if (this.permissionMode === "deny-all") return false;
		if (this.usesDefaultConfirmExecute && this.nonInteractivePermissions === "fail" && !canPromptForPermission()) throw new PermissionPromptUnavailableError();
		return await this.confirmExecute(commandLine, signal);
	}
	isRunning(terminal) {
		return terminal.exitCode === void 0 && terminal.signal === void 0;
	}
	async killProcess(terminal) {
		try {
			await this.signalProcess(terminal, "SIGTERM");
		} catch {
			return;
		}
		if (await this.waitForCleanupAfterSignal(terminal) && (!terminal.killProcessGroup || terminal.descendants)) return;
		try {
			await this.signalProcess(terminal, "SIGKILL");
		} catch {
			return;
		}
		await this.waitForFinalCleanup(terminal);
	}
	async signalProcess(terminal, signal) {
		if (terminal.descendants) {
			await terminal.descendants.signal(signal, terminal.processHelperTimeoutMs);
			if (this.isRunning(terminal)) terminal.process.kill(signal);
			return;
		}
		const pid = terminal.process.pid;
		if (terminal.killProcessGroup && pid && process.platform === "win32") {
			await this.signalWindowsProcessGroup(terminal, pid, signal);
			return;
		}
		terminal.process.kill(signal);
	}
	async signalWindowsProcessGroup(terminal, pid, signal) {
		await this.captureDescendantPids(terminal, pid);
		if (this.isRunning(terminal)) {
			await killWindowsProcessTree(pid, signal, terminal.processHelperTimeoutMs);
			return;
		}
		for (const descendantPid of terminal.descendantPids) await killWindowsProcessTree(descendantPid, signal, terminal.processHelperTimeoutMs);
	}
	async captureDescendantPids(terminal, pid) {
		if (!this.isRunning(terminal)) await terminal.processGroupSnapshotPromise?.catch(() => {});
		for (const descendantPid of await listDescendantPids(pid, terminal.processHelperTimeoutMs)) terminal.descendantPids.add(descendantPid);
	}
	async waitForFinalCleanup(terminal) {
		if (!await this.waitForCleanupAfterSignal(terminal) && process.platform === "win32") throw new Error("Terminal process cleanup did not finish after SIGKILL");
	}
	async waitForCleanupAfterSignal(terminal) {
		const deadline = performance.now() + this.killGraceMs;
		while (this.isRunning(terminal) || terminal.processGroupSnapshotPromise || await hasLiveTerminalDescendants(terminal, deadline - performance.now()) || hasLivePid(terminal.descendantPids)) {
			const remaining = deadline - performance.now();
			if (remaining <= 0) return false;
			await waitMs$1(Math.min(25, remaining));
		}
		return true;
	}
};
async function spawnTerminalProcess(params, context, authority) {
	const directCommand = buildTerminalSpawnCommand(params.command, params.args);
	try {
		return {
			proc: await spawnAndWait(directCommand, params, context, authority),
			spawnCommand: directCommand
		};
	} catch (error) {
		const fallbackCommand = params.args === void 0 && isShellFallbackSpawnError(error) ? buildTerminalFallbackSpawnCommand(params.command, params.cwd ?? context.cwd) : void 0;
		if (!fallbackCommand) throw error;
		return {
			proc: await spawnAndWait(fallbackCommand, params, context, authority),
			spawnCommand: fallbackCommand
		};
	}
}
async function spawnAndWait(spawnCommand, params, context, authority) {
	const spawnOptions = buildTerminalSpawnOptions(spawnCommand.command, params.cwd ?? context.cwd, params.env, process.platform, context.inheritedEnv);
	if (process.platform !== "win32") spawnOptions.detached = true;
	assertControlAuthority(authority);
	let proc;
	try {
		proc = context.launchProcess(spawnCommand.command, spawnCommand.args, spawnOptions);
		await waitForSpawn(proc);
	} catch (error) {
		throw describeSpawnEnoent(error, "", {
			command: spawnCommand.command,
			cwd: spawnOptions.cwd,
			env: spawnOptions.env ?? process.env
		});
	}
	return proc;
}
const SHELL_FALLBACK_SPAWN_ERROR_CODES = /* @__PURE__ */ new Set([
	"ENOENT",
	"ENAMETOOLONG",
	"ENOTDIR"
]);
function isShellFallbackSpawnError(error) {
	const code = error instanceof Error ? error.code : void 0;
	return typeof code === "string" && SHELL_FALLBACK_SPAWN_ERROR_CODES.has(code);
}
function buildTerminalFallbackSpawnCommand(command, cwd, platform = process.platform) {
	if (commandPathExists(command, cwd)) return;
	if (platform === "win32") return hasWindowsShellSyntax(command) || /\s/u.test(command) ? buildTerminalShellSpawnCommand(command, platform) : void 0;
	if (hasShellSyntax(command) || /\s/u.test(command)) return buildTerminalShellSpawnCommand(command, platform);
}
function hasShellSyntax(command) {
	return /[|&;<>()>$`*?[\]{}'"\\\r\n]/u.test(command);
}
function hasWindowsShellSyntax(command) {
	return /[|&;<>()>$`*?[\]{}'"\r\n]/u.test(command);
}
function commandPathExists(command, cwd) {
	if (!/[\\/]/u.test(command)) return false;
	const resolvedPath = path.isAbsolute(command) ? command : path.resolve(cwd, command);
	return fs.existsSync(resolvedPath);
}
async function listDescendantPids(rootPid, timeoutMs) {
	let output;
	try {
		output = await runWindowsProcessListCommand(timeoutMs);
	} catch {
		return [];
	}
	const childrenByParent = /* @__PURE__ */ new Map();
	for (const line of output.split("\n")) addProcessListLine(childrenByParent, line);
	const descendants = [];
	const queue = [...childrenByParent.get(rootPid) ?? []];
	for (let index = 0; index < queue.length; index += 1) {
		const pid = queue[index];
		descendants.push(pid);
		queue.push(...childrenByParent.get(pid) ?? []);
	}
	return descendants;
}
function addProcessListLine(childrenByParent, line) {
	const parsed = parseProcessListLine(line);
	if (!parsed) return;
	const children = childrenByParent.get(parsed.parentPid);
	if (children) children.push(parsed.pid);
	else childrenByParent.set(parsed.parentPid, [parsed.pid]);
}
function parseProcessListLine(line) {
	const match = line.trim().match(/^(\d+)\s+(\d+)$/);
	if (!match) return;
	const pid = Number(match[1]);
	const parentPid = Number(match[2]);
	if (!Number.isInteger(pid) || !Number.isInteger(parentPid) || pid <= 0 || parentPid <= 0) return;
	return {
		pid,
		parentPid
	};
}
async function rememberProcessGroupPids(terminal) {
	const processGroupId = terminal.process.pid;
	if (!terminal.killProcessGroup || !processGroupId) return;
	for (const pid of await listDescendantPids(processGroupId, terminal.processHelperTimeoutMs)) terminal.descendantPids.add(pid);
}
async function runWindowsProcessListCommand(timeoutMs) {
	const command = ["Get-CimInstance Win32_Process |", "ForEach-Object { \"$($_.ProcessId) $($_.ParentProcessId)\" }"].join(" ");
	return await runTimedExecFile("powershell.exe", [
		"-NoProfile",
		"-NonInteractive",
		"-Command",
		command
	], {
		timeoutMs,
		windowsHide: true
	});
}
async function killWindowsProcessTree(pid, signal, timeoutMs = PROCESS_HELPER_TIMEOUT_MS) {
	const args = [
		"/pid",
		String(pid),
		"/t"
	];
	if (signal === "SIGKILL") args.push("/f");
	try {
		await runTimedExecFile("taskkill", args, {
			timeoutMs,
			windowsHide: true
		});
	} catch {}
}
async function hasLiveTerminalDescendants(terminal, timeoutMs) {
	const descendants = terminal.descendants;
	if (!descendants) return false;
	if (timeoutMs > 0) await descendants.capture(Math.min(terminal.processHelperTimeoutMs, timeoutMs));
	return descendants.hasTrackedProcesses();
}
function hasLivePid(pids) {
	for (const pid of pids) try {
		process.kill(pid, 0);
		return true;
	} catch {
		pids.delete(pid);
	}
	return false;
}
// src/acp/client.ts
const REPLAY_IDLE_MS = 80;
const REPLAY_DRAIN_TIMEOUT_MS = 5e3;
const DRAIN_POLL_INTERVAL_MS = 20;
const AGENT_CLOSE_TERM_GRACE_MS = 1500;
const AGENT_CLOSE_KILL_GRACE_MS = 1e3;
const AGENT_CLEANUP_BUDGET_MS = 8e3;
const STARTUP_STDERR_MAX_CHARS = 8192;
const ELICITATION_CANCEL_MESSAGES = {
	inactive: "elicitation owner is no longer active",
	unavailable: "elicitation handler is unavailable",
	unsupported: "elicitation mode is not supported",
	mismatchedSession: "elicitation session is not active",
	cancelled: "elicitation request was cancelled",
	requestScoped: "request-scoped elicitation has no owner"
};
function normalizeElicitationModes(modes) {
	return [...new Set((modes ?? []).filter((mode) => mode === "form" || mode === "url"))];
}
function cancelledElicitationResponse(message) {
	return {
		action: "cancel",
		_meta: { message }
	};
}
function isKnownElicitationResponse(response) {
	if (!response || typeof response !== "object") return false;
	const action = response.action;
	return action === "accept" || action === "decline" || action === "cancel";
}
function elicitationSessionId(request) {
	const value = request.sessionId;
	return typeof value === "string" ? value : void 0;
}
function elicitationRequestScopeId(request) {
	const value = request.requestId;
	return value === null || typeof value === "string" || typeof value === "number" ? value : void 0;
}
async function raceWithAbort(signal, pending) {
	let onAbort;
	const aborted = new Promise((resolve) => {
		onAbort = () => resolve(void 0);
		if (signal.aborted) onAbort();
		else signal.addEventListener("abort", onAbort, { once: true });
	});
	try {
		return await Promise.race([pending, aborted]);
	} finally {
		signal.removeEventListener("abort", onAbort);
	}
}
function hasResponseField(response, field) {
	return !!response && typeof response === "object" && field in response;
}
function normalizeResponseConfigOptions(response) {
	if (!response || !("configOptions" in response)) return;
	return Array.isArray(response.configOptions) ? response.configOptions : void 0;
}
function normalizeConfigOptionAcknowledgement(response) {
	if (!response || typeof response !== "object" || Array.isArray(response)) return {};
	if (Array.isArray(response.configOptions)) return response;
	const acknowledgement = { ...response };
	delete acknowledgement.configOptions;
	return acknowledgement;
}
function toReconnectedSessionResult(response) {
	const configOptions = normalizeResponseConfigOptions(response);
	return {
		agentSessionId: extractAgentSessionId(response?._meta),
		configOptions,
		models: modelStateFromSessionResponse({
			configOptions,
			response
		}),
		configOptionsPresent: configOptions !== void 0,
		legacyModelMetadataPresent: hasResponseField(response, "models"),
		currentModeId: readReportedModeId(response)
	};
}
function readReportedModeId(response) {
	const modeId = response?.modes?.currentModeId;
	return typeof modeId === "string" && modeId.trim() ? modeId.trim() : void 0;
}
function snapshotPermissionPolicy(policy) {
	if (!policy) return;
	return {
		...policy.autoApprove ? { autoApprove: [...policy.autoApprove] } : {},
		...policy.autoDeny ? { autoDeny: [...policy.autoDeny] } : {},
		...policy.escalate ? { escalate: [...policy.escalate] } : {},
		...policy.defaultAction ? { defaultAction: policy.defaultAction } : {}
	};
}
function snapshotProcessLaunchScope(scope) {
	if (!scope || scope.kind === "client") return Object.freeze({ kind: "client" });
	if (scope.kind === "runtime-session") return Object.freeze({
		kind: "runtime-session",
		sessionKey: scope.sessionKey
	});
	return Object.freeze({
		kind: "runtime-probe",
		agent: scope.agent
	});
}
function childProcessIsRunning(agent) {
	if (!agent) return false;
	return agent.exitCode == null && agent.signalCode == null && !agent.killed;
}
function cancelledPermissionResponse() {
	return { outcome: { outcome: "cancelled" } };
}
var AcpClient = class {
	launchProcess;
	options;
	connection;
	agent;
	agentDescendants = /* @__PURE__ */ new WeakMap();
	agentCleanups = /* @__PURE__ */ new WeakMap();
	pendingSpawns = /* @__PURE__ */ new WeakMap();
	commandProbes = /* @__PURE__ */ new Set();
	initResult;
	mcpSkipWarnedFor;
	loadedSessionId;
	loadedModelControl;
	eventHandlers;
	permissionStats = {
		requested: 0,
		approved: 0,
		denied: 0,
		cancelled: 0
	};
	filesystem;
	terminalManager;
	sessionUpdateChain = Promise.resolve();
	observedSessionUpdates = 0;
	processedSessionUpdates = 0;
	suppressSessionUpdates = false;
	activePrompt;
	pendingPromptOwners = [];
	cancellingSessionIds = /* @__PURE__ */ new Set();
	permissionAbortControllers = /* @__PURE__ */ new Map();
	closing = false;
	closeTask;
	closeEpoch = 0;
	agentStartedAt;
	lastAgentExit;
	lastKnownPid;
	promptPermissionFailures = /* @__PURE__ */ new Map();
	pendingConnectionRequests = /* @__PURE__ */ new Set();
	constructor(options) {
		this.launchProcess = options.launchProcess ?? launchLocalProcess;
		this.options = {
			...options,
			cwd: asAbsoluteCwd(options.cwd),
			agentProcessEnv: options.agentProcessEnv ? { ...options.agentProcessEnv } : void 0,
			agentProcessEnvAllow: snapshotEnvNames("agentProcessEnvAllow", options.agentProcessEnvAllow),
			agentProcessEnvBlock: snapshotEnvNames("agentProcessEnvBlock", options.agentProcessEnvBlock),
			authPolicy: options.authPolicy ?? "skip",
			permissionPolicy: snapshotPermissionPolicy(options.permissionPolicy),
			elicitationModes: normalizeElicitationModes(options.elicitationModes)
		};
		this.eventHandlers = {
			onAcpMessage: this.options.onAcpMessage,
			onAcpOutputMessage: this.options.onAcpOutputMessage,
			onSessionUpdate: this.options.onSessionUpdate,
			onClientOperation: this.options.onClientOperation,
			onPermissionEscalation: this.options.onPermissionEscalation
		};
		this.filesystem = new FileSystemHandlers({
			cwd: this.options.cwd,
			permissionMode: this.options.permissionMode,
			nonInteractivePermissions: this.options.nonInteractivePermissions,
			onOperation: (operation) => {
				this.eventHandlers.onClientOperation?.(operation);
			}
		});
		this.terminalManager = new TerminalManager({
			cwd: this.options.cwd,
			inheritedEnv: this.inheritedEnvPolicy(),
			permissionMode: this.options.permissionMode,
			nonInteractivePermissions: this.options.nonInteractivePermissions,
			onOperation: (operation) => {
				this.eventHandlers.onClientOperation?.(operation);
			}
		}, this.launchProcess);
	}
	get initializeResult() {
		return this.initResult;
	}
	getAgentPid() {
		return this.agent?.pid ?? this.lastKnownPid;
	}
	getPermissionStats() {
		return { ...this.permissionStats };
	}
	getAgentLifecycleSnapshot() {
		const pid = this.agent?.pid ?? this.lastKnownPid;
		const running = childProcessIsRunning(this.agent);
		return {
			pid,
			startedAt: this.agentStartedAt,
			running,
			lastExit: this.lastAgentExit ? { ...this.lastAgentExit } : void 0
		};
	}
	supportsLoadSession() {
		return Boolean(this.initResult?.agentCapabilities?.loadSession);
	}
	supportsResumeSession() {
		return Boolean(this.initResult?.agentCapabilities?.sessionCapabilities?.resume);
	}
	supportsCloseSession() {
		return Boolean(this.initResult?.agentCapabilities?.sessionCapabilities?.close);
	}
	supportsListSessions() {
		return Boolean(this.initResult?.agentCapabilities?.sessionCapabilities?.list);
	}
	supportsForkSession() {
		return Boolean(this.initResult?.agentCapabilities?.sessionCapabilities?.fork);
	}
	setEventHandlers(handlers) {
		this.eventHandlers = { ...handlers };
	}
	clearEventHandlers() {
		this.eventHandlers = {};
	}
	updateRuntimeOptions(options) {
		const shouldRefreshPermissionPolicy = options.permissionMode !== void 0 || options.nonInteractivePermissions !== void 0;
		if (options.permissionMode) this.options.permissionMode = options.permissionMode;
		if (options.nonInteractivePermissions !== void 0) this.options.nonInteractivePermissions = options.nonInteractivePermissions;
		if (Object.prototype.hasOwnProperty.call(options, "permissionPolicy")) this.options.permissionPolicy = snapshotPermissionPolicy(options.permissionPolicy);
		this.updateClientCapabilityPreferences(options);
		this.refreshRuntimePermissionPolicy(shouldRefreshPermissionPolicy);
		if (options.suppressSdkConsoleErrors !== void 0) this.options.suppressSdkConsoleErrors = options.suppressSdkConsoleErrors;
		if (options.verbose !== void 0) this.options.verbose = options.verbose;
	}
	updateClientCapabilityPreferences(options) {
		if (options.fs !== void 0) this.options.fs = options.fs;
		if (options.terminal !== void 0) this.options.terminal = options.terminal;
	}
	refreshRuntimePermissionPolicy(enabled) {
		if (!enabled) return;
		this.filesystem.updatePermissionPolicy(this.options.permissionMode, this.options.nonInteractivePermissions);
		this.terminalManager.updatePermissionPolicy(this.options.permissionMode, this.options.nonInteractivePermissions);
	}
	hasLiveConnection() {
		return !this.closing && this.connection != null && !this.connection.signal.aborted && this.agent != null && isChildProcessRunning(this.agent);
	}
	hasReusableSession(sessionId) {
		return this.hasLiveConnection() && this.loadedSessionId === sessionId;
	}
	liveModelConfigId(sessionId) {
		return this.hasReusableSession(sessionId) && this.loadedModelControl?.sessionId === sessionId ? this.loadedModelControl.configId : void 0;
	}
	hasActivePrompt(sessionId) {
		if (!this.activePrompt) return false;
		if (sessionId == null) return true;
		return this.activePrompt.sessionId === sessionId;
	}
	hasUnresolvedPrompt() {
		return this.activePrompt !== void 0;
	}
	abortSessionRequests(sessionId) {
		const owners = this.pendingPromptOwners.filter((owner) => owner.sessionId === sessionId);
		const fallback = this.takePermissionAbortController(sessionId);
		for (const owner of owners) {
			owner.elicitationHandler = void 0;
			owner.elicitationController.abort();
			owner.requestController.abort();
		}
		fallback?.abort();
	}
	async start(authority, options) {
		assertControlAuthority(authority);
		if (options) this.options.sessionOptions = structuredClone(options.sessionOptions);
		if (this.hasLiveConnection()) return;
		const epoch = await this.waitForPreviousClose();
		const maxMessageBytes = readMaxAcpMessageBytes();
		const launch = await this.resolveAgentLaunchPlan(epoch, authority);
		this.assertCommandProbeActive(epoch, authority);
		this.logAgentLaunch(launch);
		await this.ensureLaunchSupport(launch);
		this.assertCommandProbeActive(epoch, authority);
		const { child, process: startedProcess } = await this.spawnAgentProcess(launch, authority);
		if (this.closeEpoch === epoch) {
			this.agent = child;
			this.closing = false;
			this.agentStartedAt = startedProcess.startedAt;
			this.lastAgentExit = void 0;
			this.lastKnownPid = startedProcess.pid;
		}
		const startupStderr = [];
		child.stderr.on("data", (chunk) => {
			this.captureStartupStderr(startupStderr, chunk);
			if (!this.options.verbose) return;
			process.stderr.write(chunk);
		});
		const startupFailure = this.createStartupFailureWatcher(child, startupStderr);
		try {
			await this.admitAndObserveSpawnedProcess(child, startedProcess, authority);
			const admissionExit = startupFailure.getError();
			if (admissionExit) throw admissionExit;
		} catch (error) {
			startupFailure.dispose();
			throw error;
		}
		await this.stopIfClosedDuringLaunch(epoch, child, startupFailure, authority);
		const input = Writable.toWeb(child.stdin);
		const output = Readable.toWeb(child.stdout);
		let connection;
		const stream = this.createTappedStream(createNdJsonMessageStream(this.options.agentCommand, input, output, maxMessageBytes, (error) => {
			this.rejectPendingConnectionRequests(error);
			connection?.close(error);
		}, () => this.options.suppressSdkConsoleErrors === true));
		const capabilities = resolveClientCapabilities({
			devinAcp: launch.devinAcp,
			fs: this.options.fs !== false,
			terminal: this.options.terminal !== false,
			elicitationModes: this.options.elicitationModes
		});
		connection = this.createConnection(stream, launch, capabilities);
		const onConnectionClose = () => {
			this.handleAgentDisconnect(child, "connection_close", child.exitCode ?? null, child.signalCode ?? null);
		};
		connection.signal.addEventListener("abort", onConnectionClose, { once: true });
		await this.initializeAgentConnection({
			child,
			connection,
			startupFailure,
			startupStderr,
			launch,
			capabilities
		});
		if (connection.signal.aborted) onConnectionClose();
	}
	async waitForPreviousClose() {
		const cleanup = this.closeTask ?? (this.connection || this.agent ? this.close() : void 0);
		const epoch = this.closeEpoch;
		await cleanup;
		if (this.closeEpoch !== epoch) throw new Error("ACP client was closed while the agent was starting");
		return epoch;
	}
	async resolveAgentLaunchPlan(epoch, authority) {
		const configuredCommand = resolveAgentCommandParts(this.options.agentCommand, this.options.agentArgv);
		const resolvedBuiltInLaunch = resolveBuiltInAgentLaunch(this.options.agentCommand);
		const spawnOptions = buildAgentSpawnOptions(this.options.cwd, this.options.authCredentials, this.options.sessionOptions?.env, this.options.agentProcessEnv, this.inheritedEnvPolicy());
		const launchCommand = resolvedBuiltInLaunch ?? resolvePreferredInstalledAgentCommand(configuredCommand, (command) => resolvePreferredExecutable(command, spawnOptions)) ?? configuredCommand;
		const spawnCommand = launchCommand.command;
		const commandContext = {
			env: spawnOptions.env,
			readOutput: async (command, args, timeoutMs, diagnostic = false) => {
				try {
					const output = await this.readAgentCommandOutput(command, args, timeoutMs, spawnOptions, epoch, authority);
					await admitCommandProbe(() => this.assertCommandProbeActive(epoch, authority));
					return output;
				} catch (error) {
					if (error instanceof CommandProbeAdmissionError) {
						if (diagnostic) return;
						throw error.reason;
					}
					throw error;
				}
			}
		};
		let args = [...launchCommand.args];
		args = await resolveGeminiCommandArgs(spawnCommand, args, commandContext);
		if (isQoderAcpCommand(spawnCommand, args)) args = buildQoderAcpCommandArgs(args, this.options);
		return {
			spawnCommand,
			args,
			resolvedBuiltInLaunch,
			devinAcp: isDevinAcpCommand(spawnCommand, args),
			geminiAcp: isGeminiAcpCommand(spawnCommand, args),
			copilotAcp: isCopilotAcpCommand(spawnCommand, args),
			claudeAcp: isClaudeAcpCommand(spawnCommand, args),
			spawnOptions,
			commandContext
		};
	}
	logAgentLaunch(plan) {
		const launch = plan.resolvedBuiltInLaunch;
		if (launch?.source === "installed") {
			this.log(`spawning installed built-in agent ${launch.packageName}${launch.packageVersion ? `@${launch.packageVersion}` : ""} via ${plan.spawnCommand} ${plan.args.join(" ")}`);
			return;
		}
		if (launch?.source === "package-exec") {
			this.log(`spawning built-in agent ${launch.packageName}@${launch.packageRange} via current Node package exec bridge ${plan.spawnCommand} ${plan.args.join(" ")}`);
			return;
		}
		this.log(`spawning agent: ${plan.spawnCommand} ${plan.args.join(" ")}`);
	}
	async ensureLaunchSupport(plan) {
		if (plan.copilotAcp) await ensureCopilotAcpSupport(plan.spawnCommand, plan.commandContext);
		if (!plan.claudeAcp) return;
		const claudeExe = resolveClaudeCodeExecutable(process.platform, plan.spawnOptions.env, plan.spawnOptions.cwd);
		if (claudeExe) {
			plan.spawnOptions.env.CLAUDE_CODE_EXECUTABLE = claudeExe;
			this.log(`resolved system Claude Code executable: ${claudeExe}`);
		}
	}
	prepareProcessLaunch(command, args, options) {
		const resolved = buildAgentSpawnCommand(command, args, process.platform, options.env, options.cwd);
		return {
			launch: Object.freeze({
				launchId: randomUUID(),
				scope: snapshotProcessLaunchScope(this.options.processLaunchScope),
				command: resolved.command,
				args: Object.freeze([...resolved.args]),
				cwd: options.cwd
			}),
			windowsVerbatimArguments: resolved.windowsVerbatimArguments
		};
	}
	startedProcess(launch, pid) {
		return Object.freeze({
			...launch,
			pid,
			startedAt: isoNow$2()
		});
	}
	async spawnAgentProcess(plan, authority) {
		const prepared = this.prepareProcessLaunch(plan.spawnCommand, plan.args, plan.spawnOptions);
		const { launch } = prepared;
		await this.options.processLifecycle?.onBeforeSpawn?.(launch);
		assertControlAuthority(authority);
		let spawnedChild;
		try {
			spawnedChild = this.launchProcess(launch.command, [...launch.args], {
				...plan.spawnOptions,
				windowsVerbatimArguments: prepared.windowsVerbatimArguments
			});
			await waitForSpawn(spawnedChild);
			this.agentDescendants.set(spawnedChild, new ProcessDescendants(spawnedChild));
			const child = requireAgentStdio(spawnedChild);
			if (child.pid === void 0) throw new Error("spawned agent process did not expose a PID");
			return {
				child,
				process: this.startedProcess(launch, child.pid)
			};
		} catch (error) {
			const spawnError = new AgentSpawnError(this.options.agentCommand, error, {
				command: launch.command,
				cwd: launch.cwd,
				env: plan.spawnOptions.env
			});
			this.notifyProcessSpawnFailure(launch, spawnError);
			if (spawnedChild) await this.terminateAgentProcess(spawnedChild);
			throw spawnError;
		}
	}
	assertCommandProbeActive(epoch, authority) {
		assertControlAuthority(authority);
		if (this.closeEpoch !== epoch) throw new Error("ACP client was closed while the agent was starting");
	}
	async readAgentCommandOutput(command, args, timeoutMs, options, epoch, authority) {
		const prepared = this.prepareProcessLaunch(command, args, options);
		const { launch } = prepared;
		await admitCommandProbe(async () => {
			this.assertCommandProbeActive(epoch, authority);
			await this.options.processLifecycle?.onBeforeSpawn?.(launch);
		});
		try {
			this.assertCommandProbeActive(epoch, authority);
		} catch (error) {
			throw new CommandProbeAdmissionError(error);
		}
		let child;
		try {
			child = this.launchProcess(launch.command, [...launch.args], {
				cwd: options.cwd,
				env: options.env,
				stdio: [
					"ignore",
					"pipe",
					"pipe"
				],
				windowsHide: true,
				windowsVerbatimArguments: prepared.windowsVerbatimArguments,
				detached: process.platform !== "win32"
			});
		} catch (error) {
			this.notifyProcessSpawnFailure(launch, new AgentSpawnError(command, error, {
				command: launch.command,
				cwd: launch.cwd,
				env: options.env
			}));
			return;
		}
		this.commandProbes.add(child);
		this.agentDescendants.set(child, new ProcessDescendants(child, { ownProcessGroup: true }));
		const spawned = waitForSpawn(child);
		this.pendingSpawns.set(child, spawned.catch(() => {}));
		const capture = captureCommandProbeOutput(child, timeoutMs, () => this.terminateAgentProcess(child));
		try {
			try {
				await spawned;
			} catch (error) {
				this.notifyProcessSpawnFailure(launch, new AgentSpawnError(command, error, {
					command: launch.command,
					cwd: launch.cwd,
					env: options.env
				}));
				return;
			}
			if (child.pid === void 0) {
				this.notifyProcessSpawnFailure(launch, new AgentSpawnError(command, /* @__PURE__ */ new Error("spawned probe did not expose a PID")));
				return;
			}
			const started = this.startedProcess(launch, child.pid);
			await this.admitSpawnedProcess(child, (barrier) => this.attachProcessExitObserver(child, started, barrier), () => admitCommandProbe(async () => {
				await this.options.processLifecycle?.onSpawned?.(started);
				this.assertCommandProbeActive(epoch, authority);
			}));
			const output = await capture.result;
			await admitCommandProbe(() => this.assertCommandProbeActive(epoch, authority));
			return output;
		} finally {
			try {
				await this.terminateAgentProcess(child);
			} finally {
				capture.dispose();
				this.commandProbes.delete(child);
			}
		}
	}
	async admitAndObserveSpawnedProcess(child, process, authority) {
		await this.admitSpawnedProcess(child, (barrier) => this.attachAgentLifecycleObservers(child, process, barrier), async () => {
			await this.options.processLifecycle?.onSpawned?.(process);
			assertControlAuthority(authority);
		});
	}
	async admitSpawnedProcess(child, observe, admit) {
		let releaseExitNotification = () => {};
		observe(new Promise((resolve) => {
			releaseExitNotification = resolve;
		}));
		try {
			await admit();
		} catch (error) {
			await this.terminateAgentProcess(child);
			throw error;
		} finally {
			releaseExitNotification();
		}
	}
	createConnection(stream, launch, capabilities) {
		const app = client({ name: "acpx" }).onNotification(methods.client.session.update, async ({ params }) => {
			await this.handleSessionUpdate(params);
		}).onNotification(methods.client.elicitation.complete, async () => {}).onRequest(methods.client.session.requestPermission, async ({ params, signal }) => {
			return await this.handlePermissionRequest(params, signal);
		}).onRequest(methods.client.elicitation.create, async ({ params, requestId, signal }) => {
			return await this.handleElicitationRequest(params, requestId, signal);
		});
		if (capabilities.fs?.readTextFile) app.onRequest(methods.client.fs.readTextFile, async ({ params, signal }) => {
			return await this.handleReadTextFile(params, signal);
		});
		if (capabilities.fs?.writeTextFile) app.onRequest(methods.client.fs.writeTextFile, async ({ params, signal }) => {
			return await this.handleWriteTextFile(params, signal);
		});
		if (capabilities.terminal) app.onRequest(methods.client.terminal.create, async ({ params, signal }) => {
			return await this.handleCreateTerminal(params, signal);
		}).onRequest(methods.client.terminal.output, async ({ params }) => {
			return await this.terminalManager.terminalOutput(params);
		}).onRequest(methods.client.terminal.waitForExit, async ({ params }) => {
			return await this.terminalManager.waitForTerminalExit(params);
		}).onRequest(methods.client.terminal.kill, async ({ params }) => {
			return await this.terminalManager.killTerminal(params);
		}).onRequest(methods.client.terminal.release, async ({ params }) => {
			return await this.terminalManager.releaseTerminal(params);
		});
		if (launch.devinAcp) app.onRequest("_cognition.ai/request_diagnostics", (params) => {
			return params && typeof params === "object" && !Array.isArray(params) ? params : {};
		}, async () => ({}));
		return app.connect(stream);
	}
	async initializeAgentConnection(params) {
		try {
			const initResult = await Promise.race([this.initializeProtocolConnection(params.connection, params.launch, params.capabilities), params.startupFailure.promise]);
			params.startupFailure.dispose();
			this.connection = params.connection;
			this.initResult = initResult;
			await this.captureAgentDescendants(params.child);
			this.log(`initialized protocol version ${initResult.protocolVersion}`);
		} catch (error) {
			params.connection.close(error);
			await this.handleInitializeFailure(params, error);
		}
	}
	async initializeProtocolConnection(connection, launch, capabilities) {
		const initializePromise = connection.agent.request(methods.agent.initialize, {
			protocolVersion: PROTOCOL_VERSION,
			clientCapabilities: capabilities,
			clientInfo: resolveClientInfo(launch.devinAcp)
		});
		const initialized = launch.geminiAcp ? await withTimeout(initializePromise, resolveGeminiAcpStartupTimeoutMs()) : await initializePromise;
		await this.authenticateIfRequired(connection, initialized.authMethods ?? []);
		return initialized;
	}
	async handleInitializeFailure(params, error) {
		params.startupFailure.dispose();
		await this.captureAgentDescendants(params.child);
		const normalizedError = error instanceof AcpMessageLimitError ? error : await this.normalizeInitializeError(error, params.child, params.startupStderr);
		await this.terminateAgentProcess(params.child);
		if (params.launch.geminiAcp && error instanceof TimeoutError) throw new GeminiAcpStartupTimeoutError(await buildGeminiAcpStartupTimeoutMessage(params.launch.spawnCommand, params.launch.commandContext), {
			cause: error,
			retryable: true
		});
		throw normalizedError;
	}
	createTappedStream(base) {
		const { command } = resolveAgentCommandParts(this.options.agentCommand, this.options.agentArgv);
		return observeAcpStream(base, {
			normalizeInbound: (message) => normalizeCodeBuddyPermissionRequest(message, command, this.initResult?.agentInfo?.name),
			onMessage: (direction, message) => {
				this.eventHandlers.onAcpOutputMessage?.(direction, message);
				this.eventHandlers.onAcpMessage?.(direction, message);
			},
			suppressReplaySessionUpdates: () => this.suppressSessionUpdates,
			bindPromptOwner: (owner) => this.bindPromptOwner(owner),
			assertPromptActive: (active) => this.assertPromptActive(active),
			onPromptRequestWritten: (active, owner) => this.onPromptRequestWritten(active, owner)
		});
	}
	isOpenClawAgent() {
		return isOpenClawAcpAgent(this.options.agentCommand, this.options.agentArgv, this.initResult?.agentInfo?.name);
	}
	sessionMcpServers() {
		const agentCapabilities = this.initResult?.agentCapabilities;
		const servers = this.options.mcpServers ?? [];
		const supported = servers.filter((server) => !("type" in server) || acceptsMcpTransport(agentCapabilities, server.type));
		const skipped = servers.flatMap((server) => "type" in server && !supported.includes(server) ? [`${server.name} (${server.type})`] : []);
		if (skipped.length > 0 && this.mcpSkipWarnedFor !== this.initResult) {
			this.mcpSkipWarnedFor = this.initResult;
			if (!this.options.suppressSdkConsoleErrors) process.stderr.write(`[acpx] Skipped MCP servers whose transport the agent did not advertise: ${skipped.join(", ")}\n`);
		}
		return supported;
	}
	sessionMeta() {
		const { command, args } = resolveAgentCommandParts(this.options.agentCommand, this.options.agentArgv);
		const meta = buildClaudeCodeOptionsMeta(this.options.sessionOptions, isClaudeAcpCommand(command, args));
		return advertisesAntigravitySystemPromptAppend(this.initResult?.agentCapabilities?._meta) ? withAntigravitySystemPrompt(meta, this.options.sessionOptions?.systemPrompt) : meta;
	}
	async createSession(cwd = this.options.cwd, authority) {
		assertControlAuthority(authority);
		const connection = this.getConnection();
		const { command, args } = resolveAgentCommandParts(this.options.agentCommand, this.options.agentArgv);
		const claudeAcp = isClaudeAcpCommand(command, args);
		const sessionCwd = await resolveAgentSessionCwd(cwd, this.options.agentCommand);
		let result;
		try {
			const createPromise = this.runConnectionRequest(() => connection.agent.request(methods.agent.session.new, {
				cwd: sessionCwd,
				mcpServers: this.sessionMcpServers(),
				_meta: this.sessionMeta()
			}), authority);
			result = claudeAcp ? await withTimeout(createPromise, resolveClaudeAcpSessionCreateTimeoutMs()) : await createPromise;
		} catch (error) {
			if (claudeAcp && error instanceof TimeoutError) throw new ClaudeAcpSessionCreateTimeoutError(buildClaudeAcpSessionCreateTimeoutMessage(), {
				cause: error,
				retryable: true
			});
			throw error;
		}
		this.loadedSessionId = result.sessionId;
		const configOptions = normalizeResponseConfigOptions(result);
		const models = modelStateFromSessionResponse({
			configOptions,
			response: result
		});
		this.loadedModelControl = {
			sessionId: result.sessionId,
			configId: models?.configId
		};
		await this.captureAgentDescendants(this.agent);
		return {
			sessionId: result.sessionId,
			agentSessionId: extractAgentSessionId(result._meta),
			configOptions,
			models,
			configOptionsPresent: configOptions !== void 0,
			legacyModelMetadataPresent: hasResponseField(result, "models")
		};
	}
	async loadSession(sessionId, cwd = this.options.cwd) {
		this.getConnection();
		return await this.loadSessionWithOptions(sessionId, cwd, {});
	}
	async loadSessionWithOptions(sessionId, cwd = this.options.cwd, options = {}) {
		if (this.isOpenClawAgent()) return await this.resumeSession(sessionId, cwd, options.authority);
		const connection = this.getConnection();
		const sessionCwd = await resolveAgentSessionCwd(cwd, this.options.agentCommand);
		assertControlAuthority(options.authority);
		const previousSuppression = this.suppressSessionUpdates;
		this.suppressSessionUpdates = previousSuppression || Boolean(options.suppressReplayUpdates);
		let response;
		try {
			response = await this.runConnectionRequest(() => connection.agent.request(methods.agent.session.load, {
				sessionId,
				cwd: sessionCwd,
				mcpServers: this.sessionMcpServers(),
				_meta: this.sessionMeta()
			}), options.authority);
			await this.waitForSessionUpdateDrain(options.replayIdleMs ?? REPLAY_IDLE_MS, options.replayDrainTimeoutMs ?? REPLAY_DRAIN_TIMEOUT_MS);
		} finally {
			this.suppressSessionUpdates = previousSuppression;
		}
		this.loadedSessionId = sessionId;
		const result = toReconnectedSessionResult(response);
		this.loadedModelControl = {
			sessionId,
			configId: result.models?.configId
		};
		await this.captureAgentDescendants(this.agent);
		return result;
	}
	async resumeSession(sessionId, cwd = this.options.cwd, authority) {
		assertControlAuthority(authority);
		const openClaw = this.isOpenClawAgent();
		if (openClaw && !this.supportsResumeSession()) throw new Error("OpenClaw recovery requires session/resume support; update OpenClaw before resuming this session.");
		const connection = this.getConnection();
		const sessionCwd = await resolveAgentSessionCwd(cwd, this.options.agentCommand);
		const response = await this.runConnectionRequest(() => connection.agent.request(methods.agent.session.resume, {
			sessionId,
			cwd: sessionCwd,
			mcpServers: this.sessionMcpServers(),
			_meta: openClaw ? {
				...this.sessionMeta(),
				...openClawResumeMeta(sessionId, this.options.agentCommand, this.options.agentArgv)
			} : this.sessionMeta()
		}), authority);
		this.loadedSessionId = sessionId;
		const result = toReconnectedSessionResult(response);
		this.loadedModelControl = {
			sessionId,
			configId: result.models?.configId
		};
		await this.captureAgentDescendants(this.agent);
		return result;
	}
	async prompt(sessionId, prompt, onRequestWritten, onElicitation, onPermissionRequest, authority, options) {
		const connection = this.getConnection();
		const normalizedPrompt = this.normalizePromptForAgent(prompt);
		const { steered, previousActivePrompt, replacedOwners } = this.resolvePromptSuccession(sessionId, options?.steer === true);
		const activePrompt = this.beginActivePrompt(sessionId, onRequestWritten, onElicitation, onPermissionRequest, authority, steered);
		try {
			const promptPromise = this.runConnectionRequest(() => connection.agent.request(methods.agent.session.prompt, {
				sessionId,
				prompt: normalizedPrompt
			}), authority);
			activePrompt.promise = promptPromise;
			previousActivePrompt?.elicitationController?.abort();
			for (const owner of replacedOwners) owner.requestController.abort();
			return this.returnPromptResponseOrPermissionFailure(sessionId, await promptPromise);
		} catch (error) {
			if (activePrompt.admissionFailure) throw activePrompt.admissionFailure.error;
			this.throwPromptPermissionFailureIfPresent(sessionId);
			throw error;
		} finally {
			this.clearActivePrompt(activePrompt);
		}
	}
	resolvePromptSuccession(sessionId, steer) {
		const sessionOwners = this.pendingPromptOwners.filter((owner) => owner.sessionId === sessionId);
		if (steer) return {
			steered: sessionOwners.at(-1),
			replacedOwners: []
		};
		return {
			previousActivePrompt: this.activePrompt,
			replacedOwners: sessionOwners
		};
	}
	beginActivePrompt(sessionId, onRequestWritten, elicitationHandler, permissionHandler, authority, steered) {
		if (!steered) this.cancellingSessionIds.delete(sessionId);
		const active = {
			sessionId,
			onRequestWritten,
			authority,
			elicitationHandler,
			permissionHandler,
			elicitationController: steered?.elicitationController ?? new AbortController(),
			requestController: steered?.requestController ?? new AbortController()
		};
		this.activePrompt = active;
		this.pendingPromptOwners.push(active);
		return active;
	}
	bindPromptOwner(owner) {
		const active = this.pendingPromptOwners.find((candidate) => {
			return candidate.requestId === void 0 && candidate.sessionId === owner.sessionId;
		});
		if (active) active.requestId = owner.requestId;
		return active;
	}
	assertPromptActive(active) {
		try {
			assertControlAuthority(active.authority);
		} catch (error) {
			active.admissionFailure = { error };
			throw error;
		}
	}
	onPromptRequestWritten(active, owner) {
		if (active.requestId !== owner.requestId || active.sessionId !== owner.sessionId) return;
		try {
			Promise.resolve(active.onRequestWritten?.()).catch(() => {});
		} catch {}
	}
	clearActivePrompt(active) {
		const pendingIndex = this.pendingPromptOwners.indexOf(active);
		const clearSession = !this.pendingPromptOwners.some((candidate, index) => index > pendingIndex && candidate.sessionId === active.sessionId);
		if (pendingIndex >= 0) this.pendingPromptOwners.splice(pendingIndex, 1);
		const continuation = this.pendingPromptOwners.findLast((candidate) => candidate.requestController === active.requestController);
		if (this.activePrompt === active) this.activePrompt = continuation;
		let permissionController;
		if (clearSession) {
			this.cancellingSessionIds.delete(active.sessionId);
			permissionController = this.takePermissionAbortController(active.sessionId);
			this.promptPermissionFailures.delete(active.sessionId);
		}
		if (!continuation) {
			active.elicitationController.abort();
			active.requestController.abort();
		}
		permissionController?.abort();
	}
	normalizePromptForAgent(prompt) {
		const agentCapabilities = this.initResult?.agentCapabilities;
		const normalizedPrompt = (typeof prompt === "string" ? textPrompt(prompt) : prompt).filter((block) => block.type !== "image" || block._meta?.["ai.openclaw/optional"] !== true || agentCapabilities?.promptCapabilities?.image === true);
		const unsupportedPromptContent = getUnsupportedPromptContentMessage(normalizedPrompt, agentCapabilities);
		if (unsupportedPromptContent) throw new UnsupportedPromptContentError(unsupportedPromptContent);
		return normalizedPrompt;
	}
	returnPromptResponseOrPermissionFailure(sessionId, response) {
		this.throwPromptPermissionFailureIfPresent(sessionId);
		return response;
	}
	throwPromptPermissionFailureIfPresent(sessionId) {
		const permissionFailure = this.consumePromptPermissionFailure(sessionId);
		if (permissionFailure) throw permissionFailure;
	}
	async setSessionMode(sessionId, modeId, authority) {
		const connection = this.getConnection();
		await this.runConnectionRequest(() => connection.agent.request(methods.agent.session.setMode, {
			sessionId,
			modeId
		}), authority, (error) => maybeWrapSessionControlError("session/set_mode", error, `for mode "${modeId}"`));
	}
	async setSessionConfigOption(sessionId, configId, value, models, authority) {
		assertControlAuthority(authority);
		const resolvedValue = models?.configId === configId ? this.resolveSessionModelId(value, models) : value;
		const connection = this.getConnection();
		return normalizeConfigOptionAcknowledgement(await this.runConnectionRequest(() => connection.agent.request(methods.agent.session.setConfigOption, {
			sessionId,
			configId,
			value: resolvedValue
		}), authority, (error) => maybeWrapSessionControlError("session/set_config_option", error, `for "${configId}"="${value}"`)));
	}
	async setSessionModel(sessionId, modelId, models, authority) {
		assertControlAuthority(authority);
		if (!models) throw new RequestedModelUnsupportedError(`Cannot set model "${modelId}": the ACP session did not advertise a model config option or legacy session/set_model support.`, "missing-capability");
		const resolvedModelId = this.resolveSessionModelId(modelId, models);
		return models.configId ? await this.setSessionModelThroughConfig(sessionId, resolvedModelId, models.configId, authority) : await this.setSessionModelThroughLegacyMethod(sessionId, resolvedModelId, authority);
	}
	resolveSessionModelId(modelId, models) {
		const params = {
			requestedModel: modelId,
			models,
			agentCommand: this.options.agentCommand
		};
		assertRequestedModelSupported({
			...params,
			context: "apply"
		});
		return resolveRequestedModelId(params);
	}
	async setSessionModelThroughConfig(sessionId, modelId, configId, authority) {
		const connection = this.getConnection();
		return normalizeConfigOptionAcknowledgement(await this.runConnectionRequest(() => connection.agent.request(methods.agent.session.setConfigOption, {
			sessionId,
			configId,
			value: modelId
		}), authority, (error) => this.throwSessionModelError("session/set_config_option", modelId, error)));
	}
	async setSessionModelThroughLegacyMethod(sessionId, modelId, authority) {
		const connection = this.getConnection();
		await this.runConnectionRequest(() => connection.agent.request("session/set_model", {
			sessionId,
			modelId
		}), authority, (error) => this.throwSessionModelError("session/set_model", modelId, error));
	}
	throwSessionModelError(method, modelId, error) {
		const wrapped = maybeWrapSessionControlError(method, error, `for model "${modelId}"`);
		if (wrapped !== error) throw wrapped;
		const acp = extractAcpError(error);
		const summary = acp ? formatSessionControlAcpSummary(acp) : error instanceof Error ? error.message : String(error);
		throw new Error(`Failed ${method} for model "${modelId}": ${summary}`, { cause: error });
	}
	async cancel(sessionId) {
		const connection = this.getConnection();
		const owners = this.pendingPromptOwners.filter((owner) => owner.sessionId === sessionId);
		const active = owners.at(-1);
		const cancellation = active?.cancelPromise ?? this.runConnectionRequest(() => connection.agent.notify(methods.agent.session.cancel, { sessionId })).catch((error) => {
			if (active?.cancelPromise === cancellation) active.cancelPromise = void 0;
			throw error;
		});
		const permissionController = this.takePermissionAbortController(sessionId);
		if (active) {
			active.cancelPromise = cancellation;
			this.cancellingSessionIds.add(sessionId);
		} else this.cancellingSessionIds.delete(sessionId);
		for (const owner of owners) {
			owner.elicitationController.abort();
			owner.requestController.abort();
		}
		permissionController?.abort();
		await cancellation;
	}
	async steer(sessionId, prompt, authority) {
		const connection = this.getConnection();
		const response = await this.runConnectionRequest(() => connection.agent.request(SESSION_STEERING_METHOD, {
			sessionId,
			prompt: this.normalizePromptForAgent(prompt),
			_meta: { steering: { idleBehavior: "promptRequired" } }
		}), authority);
		return typeof response?.outcome === "string" ? response.outcome : void 0;
	}
	async closeSession(sessionId) {
		const connection = this.getConnection();
		this.cancellingSessionIds.add(sessionId);
		this.abortSessionRequests(sessionId);
		await this.runConnectionRequest(() => connection.agent.request(methods.agent.session.close, { sessionId }));
		if (this.loadedSessionId === sessionId) this.loadedSessionId = void 0;
	}
	async listSessions(params = {}) {
		const connection = this.getConnection();
		return await this.runConnectionRequest(() => connection.agent.request(methods.agent.session.list, params));
	}
	async forkSession(sessionId, cwd = this.options.cwd) {
		const connection = this.getConnection();
		const sessionCwd = await resolveAgentSessionCwd(cwd, this.options.agentCommand);
		const response = await this.runConnectionRequest(() => connection.agent.request(methods.agent.session.fork, {
			sessionId,
			cwd: sessionCwd,
			mcpServers: this.sessionMcpServers(),
			_meta: this.sessionMeta()
		}));
		this.loadedSessionId = response.sessionId;
		return response;
	}
	async requestCancelActivePrompt() {
		const active = this.activePrompt;
		if (!active) return false;
		await this.cancel(active.sessionId);
		return true;
	}
	async cancelActivePrompt(waitMs = 2500) {
		const active = this.activePrompt;
		if (!active) return;
		try {
			await this.cancel(active.sessionId);
		} catch (error) {
			const message = error instanceof Error ? error.message : String(error);
			this.log(`failed to send session/cancel: ${message}`);
		}
		if (waitMs <= 0) return;
		const activePromise = active.promise;
		if (!activePromise) return;
		let timer;
		const timeoutPromise = new Promise((resolve) => {
			timer = setTimeout(resolve, waitMs);
		});
		try {
			return await Promise.race([activePromise.then((response) => response, () => void 0), timeoutPromise]);
		} finally {
			if (timer) clearTimeout(timer);
		}
	}
	close() {
		this.closing = true;
		this.closeEpoch += 1;
		if (this.closeTask) return this.closeTask;
		this.closeTask = Promise.resolve().then(() => this.finishClose()).finally(() => {
			this.closeTask = void 0;
		});
		return this.closeTask;
	}
	async finishClose() {
		const permissionControllers = [...this.permissionAbortControllers.values()];
		this.permissionAbortControllers.clear();
		const owners = [...this.pendingPromptOwners];
		this.abortActiveElicitation();
		for (const owner of owners) owner.requestController.abort();
		for (const controller of permissionControllers) controller.abort();
		await this.retireNativeResources();
		this.sessionUpdateChain = Promise.resolve();
		this.observedSessionUpdates = 0;
		this.processedSessionUpdates = 0;
		this.suppressSessionUpdates = false;
		this.activePrompt = void 0;
		this.pendingPromptOwners.length = 0;
		this.cancellingSessionIds.clear();
		for (const controller of this.permissionAbortControllers.values()) controller.abort();
		this.permissionAbortControllers.clear();
		this.promptPermissionFailures.clear();
		this.loadedSessionId = void 0;
		this.initResult = void 0;
		this.connection = void 0;
		this.agent = void 0;
	}
	async retireNativeResources() {
		const owned = [...this.commandProbes, ...this.agent ? [this.agent] : []];
		const failures = [];
		try {
			await this.terminalManager.shutdown();
		} catch (error) {
			failures.push(error);
		}
		const budget = new AbortController();
		const retired = await Promise.allSettled(owned.map((child) => child.pid === void 0 ? Promise.race([this.terminateAgentProcess(child), setTimeout$1(AGENT_CLEANUP_BUDGET_MS, void 0, { signal: budget.signal })]) : this.terminateAgentProcess(child))).finally(() => budget.abort());
		for (const result of retired) if (result.status === "rejected") failures.push(result.reason);
		try {
			this.closeConnection();
		} finally {
			this.rejectPendingConnectionRequests(this.lastAgentExit ? new AgentDisconnectedError(this.lastAgentExit.reason, this.lastAgentExit.exitCode, this.lastAgentExit.signal, { outputAlreadyEmitted: Boolean(this.activePrompt) }) : new AgentDisconnectedError("connection_close", null, null, { outputAlreadyEmitted: Boolean(this.activePrompt) }));
		}
		if (failures.length > 0) throw new AggregateError(failures, "ACP client cleanup failed", { cause: failures[0] });
	}
	async stopIfClosedDuringLaunch(epoch, child, startupFailure, authority) {
		if (this.closeEpoch === epoch) return;
		startupFailure.dispose();
		await this.terminateAgentProcess(child);
		assertControlAuthority(authority);
		throw new Error("ACP client was closed while the agent was starting");
	}
	abortActiveElicitation() {
		this.activePrompt?.elicitationController?.abort();
	}
	closeConnection() {
		this.connection?.close();
	}
	async captureAgentDescendants(child) {
		const descendants = child && this.agentDescendants.get(child);
		if (descendants && !await descendants.capture()) this.log("could not verify agent descendants; skipping unverified process cleanup");
	}
	terminateAgentProcess(child) {
		let cleanup = this.agentCleanups.get(child);
		if (!cleanup) {
			cleanup = (this.pendingSpawns.get(child) ?? Promise.resolve()).then(async () => {
				if (child.pid === void 0) {
					this.agentDescendants.get(child)?.retire();
					this.detachAgentHandles(child, true);
					return;
				}
				await this.cleanupAgentProcess(child);
			});
			this.agentCleanups.set(child, cleanup);
		}
		return cleanup;
	}
	async cleanupAgentProcess(child) {
		const descendants = this.agentDescendants.get(child);
		const deadline = performance.now() + AGENT_CLEANUP_BUDGET_MS;
		const stdinCloseGraceMs = resolveAgentCloseAfterStdinEndMs(this.options.agentCommand);
		try {
			if (descendants) await descendants.capture(Math.max(1, deadline - performance.now()));
			this.endAgentStdin(child);
			await waitForChildExit(child, Math.min(stdinCloseGraceMs, Math.max(0, deadline - performance.now())));
			if (!await this.signalAgentAndDescendants(child, "SIGTERM", AGENT_CLOSE_TERM_GRACE_MS, deadline)) {
				this.log("agent processes did not exit after SIGTERM; forcing SIGKILL");
				await this.signalAgentAndDescendants(child, "SIGKILL", AGENT_CLOSE_KILL_GRACE_MS, deadline);
			}
		} finally {
			descendants?.retire();
			this.detachAgentHandles(child, isChildProcessRunning(child));
		}
	}
	endAgentStdin(child) {
		if (!child.stdin || child.stdin.destroyed) return;
		try {
			child.stdin.end();
		} catch {}
	}
	async signalAgentAndDescendants(child, signal, waitMs, deadline) {
		const descendants = this.agentDescendants.get(child);
		if (descendants && performance.now() < deadline) await descendants.signal(signal, deadline - performance.now());
		if (isChildProcessRunning(child)) try {
			child.kill(signal);
		} catch {}
		const remaining = Math.min(waitMs, Math.max(0, deadline - performance.now()));
		const [exited, descendantsExited] = await Promise.all([waitForChildExit(child, remaining), descendants ? descendants.waitForExit(remaining) : Promise.resolve(true)]);
		return exited && descendantsExited;
	}
	detachAgentHandles(agent, unref) {
		const stdin = agent.stdin;
		const stdout = agent.stdout;
		const stderr = agent.stderr;
		stdin?.destroy();
		stdout?.destroy();
		stderr?.destroy();
		if (unref) try {
			agent.unref();
		} catch {}
	}
	getConnection() {
		if (!this.connection) throw new Error("ACP client not started");
		return this.connection;
	}
	log(message) {
		if (!this.options.verbose) return;
		process.stderr.write(`[acpx] ${message}\n`);
	}
	captureStartupStderr(target, chunk) {
		const text = typeof chunk === "string" ? chunk : chunk.toString("utf8");
		if (text.length === 0) return;
		target.push(text);
		if (target.join("").length - STARTUP_STDERR_MAX_CHARS <= 0) return;
		const joined = target.join("");
		target.splice(0, target.length, joined.slice(-8192));
	}
	summarizeStartupStderr(target) {
		const joined = target.join("").trim();
		if (!joined) return;
		return joined.replace(/\s+/gu, " ").trim().slice(0, STARTUP_STDERR_MAX_CHARS);
	}
	createStartupFailureWatcher(child, startupStderr) {
		let settled = false;
		let failure;
		let rejectPromise;
		const cleanup = () => {
			child.off("error", onError);
			child.off("exit", onExit);
			child.off("close", onClose);
		};
		const finish = (error) => {
			if (settled) return;
			settled = true;
			cleanup();
			if (error) {
				failure = error;
				rejectPromise(error);
			}
		};
		const createError = (params) => new AgentStartupError({
			agentCommand: this.options.agentCommand,
			exitCode: params?.exitCode ?? child.exitCode ?? null,
			signal: params?.signal ?? child.signalCode ?? null,
			stderrSummary: this.summarizeStartupStderr(startupStderr),
			cause: params?.cause
		});
		const onError = (error) => {
			finish(createError({ cause: error }));
		};
		const onExit = (exitCode, signal) => {
			finish(createError({
				exitCode,
				signal
			}));
		};
		const onClose = (exitCode, signal) => {
			finish(createError({
				exitCode,
				signal
			}));
		};
		const promise = new Promise((_resolve, reject) => {
			rejectPromise = reject;
			child.once("error", onError);
			child.once("exit", onExit);
			child.once("close", onClose);
			if (child.exitCode !== null || child.signalCode !== null) onExit(child.exitCode, child.signalCode);
		});
		promise.catch(() => {});
		return {
			promise,
			dispose: () => finish(),
			getError: () => failure
		};
	}
	async normalizeInitializeError(error, child, startupStderr) {
		if (error instanceof AgentStartupError) return error;
		const connectionClosedDuringInitialize = error instanceof Error && /acp connection closed/i.test(error.message);
		await waitForChildExit(child, 100);
		const childExited = child.exitCode !== null || child.signalCode !== null;
		if (!connectionClosedDuringInitialize && !childExited) return error;
		return new AgentStartupError({
			agentCommand: this.options.agentCommand,
			exitCode: child.exitCode ?? null,
			signal: child.signalCode ?? null,
			stderrSummary: this.summarizeStartupStderr(startupStderr),
			cause: error
		});
	}
	selectAuthMethod(methods) {
		for (const method of methods) {
			const envCredential = readEnvCredential(method.id);
			if (envCredential) return {
				methodId: method.id,
				credential: envCredential,
				source: "env"
			};
			const configCredential = resolveConfiguredAuthCredential(method.id, this.options.authCredentials);
			if (typeof configCredential === "string" && configCredential.trim().length > 0) return {
				methodId: method.id,
				credential: configCredential,
				source: "config"
			};
			const agentSpecificEnvCredential = this.readAgentSpecificEnvCredential(method.id);
			if (agentSpecificEnvCredential) return {
				methodId: method.id,
				credential: agentSpecificEnvCredential,
				source: "env"
			};
		}
		for (const method of methods) {
			const agentManagedSelection = this.selectAgentManagedAuthMethod(method.id);
			if (agentManagedSelection) return agentManagedSelection;
		}
	}
	inheritedEnvPolicy() {
		return {
			allow: this.options.agentProcessEnvAllow,
			block: this.options.agentProcessEnvBlock
		};
	}
	readAgentSpecificEnvCredential(methodId) {
		if (!this.isGrokBuildAcpCommand() || methodId !== "xai.api_key" || !isInheritedEnvName(this.inheritedEnvPolicy(), "XAI_API_KEY")) return;
		const value = process.env.XAI_API_KEY;
		return typeof value === "string" && value.trim().length > 0 ? value : void 0;
	}
	selectAgentManagedAuthMethod(methodId) {
		if (!this.isGrokBuildAcpCommand() || methodId !== "cached_token") return;
		return {
			methodId,
			source: "agent"
		};
	}
	isGrokBuildAcpCommand() {
		const { command, args } = resolveAgentCommandParts(this.options.agentCommand, this.options.agentArgv);
		const executable = command.replace(/\\/g, "/").split("/").pop()?.replace(/\.(cmd|exe|ps1)$/iu, "").toLowerCase();
		const transport = args[1] === "--no-leader" ? args[2] : args[1];
		return executable === "grok" && args[0] === "agent" && transport === "stdio";
	}
	async authenticateIfRequired(connection, authMethods) {
		if (authMethods.length === 0) return;
		const selected = this.selectAuthMethod(authMethods);
		if (!selected) {
			if (this.options.authPolicy === "fail") throw new AuthPolicyError(`agent advertised auth methods [${authMethods.map((m) => m.id).join(", ")}] but no matching credentials found`);
			this.log(`agent advertised auth methods [${authMethods.map((m) => m.id).join(", ")}] but no matching credentials found — skipping (agent may handle auth internally)`);
			return;
		}
		await connection.agent.request(methods.agent.authenticate, { methodId: selected.methodId });
		this.log(`authenticated with method ${selected.methodId} (${selected.source})`);
	}
	async handlePermissionRequest(params, requestSignal) {
		const owner = this.captureDelegatedRequestOwner(params.sessionId, requestSignal);
		if (!this.isDelegatedRequestActive(owner)) return cancelledPermissionResponse();
		if (!this.hasPermissionOwner(params.sessionId)) return this.finishPermissionRequest(params, owner, cancelledPermissionResponse());
		if (params.toolCall.toolCallId.startsWith("interaction_")) {
			const response = this.handleModePermissionError(params.sessionId, new PermissionPromptUnavailableError("Antigravity requested a user answer. acpx cannot answer Antigravity interaction questions; continue in an interactive client."));
			return this.finishPermissionRequest(params, owner, response);
		}
		const response = await this.tryHandlePermissionRequestWithHost(params, owner) ?? await this.resolvePermissionRequestFromMode(params, owner);
		return this.finishPermissionRequest(params, owner, response);
	}
	finishPermissionRequest(params, owner, response) {
		const result = this.isDelegatedRequestActive(owner) ? response : cancelledPermissionResponse();
		this.recordPermissionDecision(classifyPermissionDecision(params, result));
		return result;
	}
	hasPermissionOwner(sessionId) {
		return !this.pendingPromptOwners.some((owner) => owner.permissionHandler !== void 0) || this.pendingPromptOwners.some((owner) => owner.sessionId === sessionId);
	}
	async handleElicitationRequest(request, requestId, requestSignal) {
		const resolved = this.resolveElicitationOwner(request);
		if ("response" in resolved) return resolved.response;
		const { active, handler } = resolved.owner;
		const signal = AbortSignal.any([
			requestSignal,
			active.elicitationController.signal,
			active.authority?.signal
		].filter((candidate) => candidate !== void 0));
		const outcome = await raceWithAbort(signal, Promise.resolve().then(async () => {
			signal.throwIfAborted();
			return await handler(request, {
				requestId,
				signal
			});
		}).then((response) => ({
			kind: "response",
			response
		}), (error) => ({
			kind: "error",
			error
		})));
		if (!this.isCurrentElicitationOwner(active)) return cancelledElicitationResponse(ELICITATION_CANCEL_MESSAGES.inactive);
		if (!outcome || signal.aborted) return cancelledElicitationResponse(ELICITATION_CANCEL_MESSAGES.cancelled);
		if (outcome.kind === "error" || !isKnownElicitationResponse(outcome.response)) return cancelledElicitationResponse(ELICITATION_CANCEL_MESSAGES.unavailable);
		return outcome.response;
	}
	isCurrentElicitationOwner(active) {
		return this.activePrompt?.elicitationController === active.elicitationController;
	}
	resolveElicitationOwner(request) {
		if (!this.options.elicitationModes?.includes(request.mode)) return { response: cancelledElicitationResponse(ELICITATION_CANCEL_MESSAGES.unsupported) };
		const active = this.activePrompt;
		if (!active) return { response: cancelledElicitationResponse(ELICITATION_CANCEL_MESSAGES.inactive) };
		const scope = this.resolveElicitationScope(request, active);
		if ("response" in scope) return scope;
		if (this.isElicitationSessionCancelling(scope.sessionId)) return { response: cancelledElicitationResponse(ELICITATION_CANCEL_MESSAGES.cancelled) };
		if (!active.elicitationHandler) return { response: cancelledElicitationResponse(ELICITATION_CANCEL_MESSAGES.unavailable) };
		return { owner: {
			active,
			handler: active.elicitationHandler
		} };
	}
	resolveElicitationScope(request, active) {
		const sessionId = elicitationSessionId(request);
		if (sessionId) return sessionId === active.sessionId ? { sessionId } : { response: cancelledElicitationResponse(ELICITATION_CANCEL_MESSAGES.mismatchedSession) };
		const requestScopeId = elicitationRequestScopeId(request);
		if (requestScopeId === void 0 || requestScopeId !== active.requestId) return { response: cancelledElicitationResponse(ELICITATION_CANCEL_MESSAGES.requestScoped) };
		return { sessionId: active.sessionId };
	}
	isElicitationSessionCancelling(sessionId) {
		return this.closing || this.cancellingSessionIds.has(sessionId);
	}
	captureDelegatedRequestOwner(sessionId, requestSignal) {
		const active = this.pendingPromptOwners.findLast((owner) => owner.sessionId === sessionId);
		const signal = AbortSignal.any([
			active?.requestController.signal ?? this.cancellationSignalForSession(sessionId),
			active?.authority?.signal,
			requestSignal
		].filter((candidate) => candidate !== void 0));
		const epoch = this.closeEpoch;
		return {
			signal,
			permissionHandler: active?.permissionHandler ?? this.options.onPermissionRequest,
			assertActive: () => {
				if (this.closing || this.closeEpoch !== epoch || this.cancellingSessionIds.has(sessionId)) throw RequestError.requestCancelled();
			}
		};
	}
	isDelegatedRequestActive(owner) {
		try {
			assertControlAuthority(owner);
			return true;
		} catch {
			return false;
		}
	}
	async tryHandlePermissionRequestWithHost(params, owner) {
		const handler = owner.permissionHandler;
		if (!handler) return;
		const { signal } = owner;
		if (!this.isDelegatedRequestActive(owner)) return cancelledPermissionResponse();
		try {
			const decision = await raceWithAbort(signal, handler({
				sessionId: params.sessionId,
				raw: params,
				inferredKind: inferToolKind(params)
			}, { signal }));
			return this.hostPermissionDecisionResponse(params, owner, decision);
		} catch (error) {
			return this.hostPermissionErrorResponse(owner, error);
		}
	}
	hostPermissionDecisionResponse(params, owner, decision) {
		if (!this.isDelegatedRequestActive(owner)) return cancelledPermissionResponse();
		if (!decision) return;
		// XMD bridged codex permissions: the identity facts, read as a dialect (#1834).
		const response = decisionToResponse(preferCodexPermissionRefusal(params, this.initResult), decision);
		return decision.outcome === "cancel" ? response : this.explainPermissionRefusal(params, response);
	}
	hostPermissionErrorResponse(owner, error) {
		if (!this.isDelegatedRequestActive(owner)) return cancelledPermissionResponse();
		this.log(`onPermissionRequest threw, falling through to mode-based resolver: ${error instanceof Error ? error.message : String(error)}`);
	}
	async resolvePermissionRequestFromMode(params, owner) {
		try {
			assertControlAuthority(owner);
			// XMD bridged codex permissions: the same reader on the mode-resolved path (#1834).
			const result = await resolvePermissionRequest(preferCodexPermissionRefusal(params, this.initResult), this.options.permissionMode, this.options.nonInteractivePermissions ?? "deny", this.options.permissionPolicy, owner.signal);
			assertControlAuthority(owner);
			this.emitPermissionEscalation(result.escalation);
			return this.explainPermissionRefusal(params, result.response);
		} catch (error) {
			if (!this.isDelegatedRequestActive(owner)) return cancelledPermissionResponse();
			return this.handleModePermissionError(params.sessionId, error);
		}
	}
	explainPermissionRefusal(params, response) {
		// XMD bridged codex permissions: the notice a cancelling refusal earns (#1834).
		const notice = codexPermissionNotice(params, response, this.initResult);
		if (!notice || this.cancellingSessionIds.has(params.sessionId)) return response;
		try {
			this.eventHandlers.onClientOperation?.({
				method: "session/request_permission",
				status: "completed",
				summary: notice,
				timestamp: isoNow$2()
			});
		} catch {}
		return withPermissionMetadata(response, { permissionNotice: notice });
	}
	emitPermissionEscalation(escalation) {
		if (escalation) this.eventHandlers.onPermissionEscalation?.(escalation);
	}
	handleModePermissionError(sessionId, error) {
		if (!(error instanceof PermissionPromptUnavailableError)) throw error;
		this.notePromptPermissionFailure(sessionId, error);
		return cancelledPermissionResponse();
	}
	attachAgentLifecycleObservers(child, startedProcess, exitNotificationBarrier) {
		this.attachProcessExitObserver(child, startedProcess, exitNotificationBarrier, (exitCode, signal) => {
			this.handleAgentDisconnect(child, "process_exit", exitCode, signal);
			this.terminateAgentProcess(child);
		});
		child.once("close", (exitCode, signal) => {
			this.handleAgentDisconnect(child, "process_close", exitCode, signal);
		});
		child.stdout.once("close", () => {
			this.handleAgentDisconnect(child, "pipe_close", child.exitCode ?? null, child.signalCode ?? null);
		});
	}
	attachProcessExitObserver(child, started, barrier, onProcessExit) {
		const onExit = (exitCode, signal) => {
			const exitedAt = isoNow$2();
			onProcessExit?.(exitCode, signal);
			barrier.then(() => this.notifyProcessExit(started, exitCode, signal, exitedAt));
		};
		child.once("exit", onExit);
		if (child.exitCode !== null || child.signalCode !== null) {
			child.off("exit", onExit);
			onExit(child.exitCode, child.signalCode);
		}
	}
	handleAgentDisconnect(child, reason, exitCode, signal) {
		this.recordAgentExit(child, reason, exitCode, signal);
		if (this.agent !== child || this.closing || !this.connection) return;
		this.close().catch((error) => {
			this.log(`disconnected agent cleanup failed: ${String(error)}`);
		});
	}
	notifyProcessSpawnFailure(launch, error) {
		const handler = this.options.processLifecycle?.onSpawnFailed;
		if (!handler) return;
		const event = Object.freeze({
			...launch,
			error,
			failedAt: isoNow$2()
		});
		try {
			Promise.resolve(handler(event)).catch((observerError) => {
				this.logProcessLifecycleError("onSpawnFailed", observerError);
			});
		} catch (observerError) {
			this.logProcessLifecycleError("onSpawnFailed", observerError);
		}
	}
	notifyProcessExit(startedProcess, exitCode, signal, exitedAt) {
		const handler = this.options.processLifecycle?.onExit;
		if (!handler) return;
		const event = Object.freeze({
			...startedProcess,
			exitCode,
			signal,
			exitedAt
		});
		try {
			Promise.resolve(handler(event)).catch((error) => {
				this.logProcessLifecycleError("onExit", error);
			});
		} catch (error) {
			this.logProcessLifecycleError("onExit", error);
		}
	}
	logProcessLifecycleError(hook, error) {
		const message = error instanceof Error ? error.message : String(error);
		this.log(`process lifecycle ${hook} hook failed: ${message}`);
	}
	recordAgentExit(child, reason, exitCode, signal) {
		if (this.agent !== child) return;
		const recorded = this.lastAgentExit;
		if (recorded) {
			if (recorded.unexpectedDuringPrompt && recorded.exitCode === null && recorded.signal === null) this.lastAgentExit = {
				...recorded,
				exitCode,
				signal
			};
			return;
		}
		this.lastAgentExit = {
			exitCode,
			signal,
			exitedAt: isoNow$2(),
			reason,
			unexpectedDuringPrompt: !this.closing && Boolean(this.activePrompt)
		};
		this.rejectPendingConnectionRequests(new AgentDisconnectedError(reason, exitCode, signal, { outputAlreadyEmitted: Boolean(this.activePrompt) }));
	}
	notePromptPermissionFailure(sessionId, error) {
		if (!this.promptPermissionFailures.has(sessionId)) this.promptPermissionFailures.set(sessionId, error);
	}
	consumePromptPermissionFailure(sessionId) {
		const error = this.promptPermissionFailures.get(sessionId);
		if (error) this.promptPermissionFailures.delete(sessionId);
		return error;
	}
	async runConnectionRequest(run, authority, mapRequestError) {
		return await new Promise((resolve, reject) => {
			const rejectRequestError = (error) => {
				try {
					reject(mapRequestError ? mapRequestError(error) : error);
				} catch (mappedError) {
					reject(mappedError);
				}
			};
			const pending = {
				settled: false,
				reject: rejectRequestError
			};
			const finish = (cb) => {
				if (pending.settled) return;
				pending.settled = true;
				this.pendingConnectionRequests.delete(pending);
				cb();
			};
			this.pendingConnectionRequests.add(pending);
			Promise.resolve().then(async () => {
				if (pending.settled) return { started: false };
				try {
					assertControlAuthority(authority);
				} catch (error) {
					finish(() => reject(error));
					return { started: false };
				}
				return {
					started: true,
					value: await run()
				};
			}).then((outcome) => {
				if (outcome.started) finish(() => resolve(outcome.value));
			}, (error) => finish(() => rejectRequestError(error)));
		});
	}
	rejectPendingConnectionRequests(error) {
		for (const pending of this.pendingConnectionRequests) {
			if (pending.settled) {
				this.pendingConnectionRequests.delete(pending);
				continue;
			}
			pending.settled = true;
			this.pendingConnectionRequests.delete(pending);
			pending.reject(error);
		}
	}
	async handleReadTextFile(params, requestSignal) {
		try {
			return await this.runDelegatedOperation(params.sessionId, requestSignal, (owner) => this.filesystem.readTextFile(params, owner));
		} catch (error) {
			if (error instanceof FsSafeError && error.code === "not-found" || error instanceof Error && "code" in error && error.code === "ENOENT") throw RequestError.resourceNotFound(pathToFileURL(params.path).href);
			throw error;
		}
	}
	async handleWriteTextFile(params, requestSignal) {
		return await this.runDelegatedOperation(params.sessionId, requestSignal, (owner) => this.filesystem.writeTextFile(params, owner));
	}
	async handleCreateTerminal(params, requestSignal) {
		return await this.runDelegatedOperation(params.sessionId, requestSignal, (owner) => this.terminalManager.createTerminal(params, owner));
	}
	async runDelegatedOperation(sessionId, requestSignal, run) {
		const owner = this.captureDelegatedRequestOwner(sessionId, requestSignal);
		try {
			assertControlAuthority(owner);
			const result = await run(owner);
			assertControlAuthority(owner);
			return result;
		} catch (error) {
			if (!this.isDelegatedRequestActive(owner)) throw RequestError.requestCancelled();
			this.recordPermissionError(sessionId, error);
			throw error;
		}
	}
	cancellationSignalForSession(sessionId) {
		let controller = this.permissionAbortControllers.get(sessionId);
		if (!controller) {
			controller = new AbortController();
			this.permissionAbortControllers.set(sessionId, controller);
		}
		return controller.signal;
	}
	takePermissionAbortController(sessionId) {
		const controller = this.permissionAbortControllers.get(sessionId);
		this.permissionAbortControllers.delete(sessionId);
		return controller;
	}
	recordPermissionDecision(decision) {
		this.permissionStats.requested += 1;
		if (decision === "approved") {
			this.permissionStats.approved += 1;
			return;
		}
		if (decision === "denied") {
			this.permissionStats.denied += 1;
			return;
		}
		this.permissionStats.cancelled += 1;
	}
	recordPermissionError(sessionId, error) {
		if (error instanceof PermissionPromptUnavailableError) {
			this.notePromptPermissionFailure(sessionId, error);
			this.recordPermissionDecision("cancelled");
			return;
		}
		if (error instanceof PermissionDeniedError) this.recordPermissionDecision("denied");
	}
	async handleSessionUpdate(notification) {
		const sequence = ++this.observedSessionUpdates;
		this.sessionUpdateChain = this.sessionUpdateChain.then(async () => {
			try {
				if (!this.suppressSessionUpdates) this.eventHandlers.onSessionUpdate?.(notification);
			} catch (error) {
				const message = error instanceof Error ? error.message : String(error);
				this.log(`session update handler failed: ${message}`);
			} finally {
				this.processedSessionUpdates = sequence;
			}
		});
		await this.sessionUpdateChain;
	}
	async waitForSessionUpdateDrain(idleMs, timeoutMs) {
		const normalizedIdleMs = Math.max(0, idleMs);
		const normalizedTimeoutMs = Math.max(normalizedIdleMs, timeoutMs);
		const deadline = Date.now() + normalizedTimeoutMs;
		let lastObserved = this.observedSessionUpdates;
		let idleSince = Date.now();
		while (Date.now() <= deadline) {
			const observed = this.observedSessionUpdates;
			if (observed !== lastObserved) {
				lastObserved = observed;
				idleSince = Date.now();
			}
			if (this.processedSessionUpdates === this.observedSessionUpdates && Date.now() - idleSince >= normalizedIdleMs) {
				await this.sessionUpdateChain;
				if (this.processedSessionUpdates === this.observedSessionUpdates) return;
			}
			await new Promise((resolve) => {
				setTimeout(resolve, DRAIN_POLL_INTERVAL_MS);
			});
		}
		throw new Error(`Timed out waiting for session replay drain after ${normalizedTimeoutMs}ms`);
	}
	async waitForSessionUpdatesIdle(options) {
		await this.waitForSessionUpdateDrain(options?.idleMs ?? 0, options?.timeoutMs ?? 0);
	}
};
// src/session/conversation-reducer.ts
function resolveUserMessageId(value) {
	return typeof value === "string" ? value : value();
}
function deepClone(value) {
	try {
		return structuredClone(value);
	} catch {
		return value;
	}
}
function hasOwn(source, key) {
	return Object.prototype.hasOwnProperty.call(source, key);
}
function normalizeAgentName(value) {
	return trimmedString(value);
}
function trimmedString(value) {
	if (typeof value !== "string") return;
	const trimmed = value.trim();
	return trimmed.length > 0 ? trimmed : void 0;
}
function normalizeAvailableCommand(value) {
	const record = asRecord$1(value);
	if (!record) return;
	const name = trimmedString(record.name);
	if (!name) return;
	const description = trimmedString(record.description);
	return {
		name,
		...description ? { description } : {},
		has_input: record.input != null
	};
}
function extractText(content) {
	switch (content.type) {
		case "text": return content.text;
		case "resource_link": return content.title ?? content.name ?? content.uri;
		case "resource": return extractResourceText(content);
		case "audio": return `[audio] ${content.mimeType}`;
		default: return;
	}
}
function extractResourceText(content) {
	return "text" in content.resource && typeof content.resource.text === "string" ? content.resource.text : content.resource.uri;
}
function contentToUserContent(content) {
	if (content.type === "text") return { Text: content.text };
	if (content.type === "resource_link") {
		const value = content.title ?? content.name ?? content.uri;
		return { Mention: {
			uri: content.uri,
			content: value
		} };
	}
	if (content.type === "resource") return resourceToUserContent(content);
	if (content.type === "image") return { Image: {
		source: content.data,
		mime_type: content.mimeType,
		size: null
	} };
	if (content.type === "audio") return { Audio: {
		source: content.data,
		mime_type: content.mimeType
	} };
}
function resourceToUserContent(content) {
	if ("text" in content.resource && typeof content.resource.text === "string") return { Text: content.resource.text };
	return { Mention: {
		uri: content.resource.uri,
		content: content.resource.uri
	} };
}
function isUserMessage(message) {
	return typeof message === "object" && message !== null && hasOwn(message, "User");
}
function isAgentMessage(message) {
	return typeof message === "object" && message !== null && hasOwn(message, "Agent");
}
function isAgentTextContent(content) {
	return hasOwn(content, "Text");
}
function isAgentThinkingContent(content) {
	return hasOwn(content, "Thinking");
}
function isAgentToolUseContent(content) {
	return hasOwn(content, "ToolUse");
}
function updateConversationTimestamp(conversation, timestamp) {
	conversation.updated_at = timestamp;
}
function ensureAgentMessage(conversation) {
	const last = conversation.messages.at(-1);
	if (last && isAgentMessage(last)) return last.Agent;
	const created = {
		content: [],
		tool_results: {}
	};
	conversation.messages.push({ Agent: created });
	return created;
}
function appendAgentText(agent, text) {
	const last = agent.content.at(-1);
	if (last && isAgentTextContent(last)) {
		last.Text = `${last.Text}${text}`;
		return;
	}
	const next = { Text: text };
	agent.content.push(next);
}
function appendAgentThinking(agent, text) {
	const last = agent.content.at(-1);
	if (last && isAgentThinkingContent(last)) {
		last.Thinking.text = `${last.Thinking.text}${text}`;
		return;
	}
	const next = { Thinking: {
		text,
		signature: null
	} };
	agent.content.push(next);
}
function statusIndicatesComplete(status) {
	if (typeof status !== "string") return false;
	const normalized = status.toLowerCase();
	return normalized.includes("complete") || normalized.includes("done") || normalized.includes("success") || normalized.includes("failed") || normalized.includes("error") || normalized.includes("cancel");
}
function statusIndicatesError(status) {
	if (typeof status !== "string") return false;
	const normalized = status.toLowerCase();
	return normalized.includes("fail") || normalized.includes("error");
}
function toToolResultContent(value) {
	if (typeof value === "string") return { Text: value };
	if (value != null) try {
		return { Text: JSON.stringify(value) ?? "[Unserializable value]" };
	} catch {
		return { Text: "[Unserializable value]" };
	}
	return { Text: "" };
}
function toRawInput(value) {
	if (typeof value === "string") return value;
	try {
		return JSON.stringify(value ?? {}) ?? "[Unserializable input]";
	} catch {
		return value == null ? "" : "[Unserializable input]";
	}
}
function ensureToolUseContent(agent, toolCallId) {
	for (const content of agent.content) if (isAgentToolUseContent(content) && content.ToolUse.id === toolCallId) return content.ToolUse;
	const created = {
		id: toolCallId,
		name: "tool_call",
		raw_input: "{}",
		input: {},
		is_input_complete: false,
		thought_signature: null
	};
	agent.content.push({ ToolUse: created });
	return created;
}
function upsertToolResult(agent, toolCallId, patch) {
	const fallback = existingToolResultValues(hasOwn(agent.tool_results, toolCallId) ? agent.tool_results[toolCallId] : void 0);
	const next = {
		tool_use_id: toolCallId,
		tool_name: patch.tool_name ?? fallback.tool_name,
		is_error: patch.is_error ?? fallback.is_error,
		content: patch.content ?? fallback.content,
		output: patch.output ?? fallback.output
	};
	Object.defineProperty(agent.tool_results, toolCallId, {
		value: next,
		writable: true,
		enumerable: true,
		configurable: true
	});
}
function existingToolResultValues(existing) {
	if (existing) return existing;
	return {
		tool_use_id: "",
		tool_name: "tool_call",
		is_error: false,
		content: { Text: "" },
		output: void 0
	};
}
function applyToolCallUpdate(agent, update) {
	const contentCount = agent.content.length;
	const tool = ensureToolUseContent(agent, update.toolCallId);
	applyToolIdentityUpdate(tool, update);
	applyToolInputUpdate(tool, update);
	applyToolStatusUpdate(tool, update);
	applyToolResultUpdate(agent, tool, update);
	return agent.content.length !== contentCount || hasOwn(update, "rawInput") || hasToolResultPatch(update);
}
function applyToolIdentityUpdate(tool, update) {
	if (hasOwn(update, "title")) tool.name = normalizeAgentName(update.title) ?? tool.name ?? "tool_call";
	if (hasOwn(update, "kind")) {
		const kindName = normalizeAgentName(update.kind);
		if (!tool.name || tool.name === "tool_call") tool.name = kindName ?? tool.name;
	}
}
function applyToolInputUpdate(tool, update) {
	if (!hasOwn(update, "rawInput")) return;
	const rawInput = deepClone(update.rawInput);
	tool.input = rawInput ?? {};
	tool.raw_input = toRawInput(rawInput);
}
function applyToolStatusUpdate(tool, update) {
	if (hasOwn(update, "status")) tool.is_input_complete = statusIndicatesComplete(update.status);
}
function applyToolResultUpdate(agent, tool, update) {
	if (!hasToolResultPatch(update)) return;
	const status = update.status;
	const output = hasOwn(update, "rawOutput") ? deepClone(update.rawOutput) ?? void 0 : void 0;
	upsertToolResult(agent, update.toolCallId, {
		tool_name: tool.name,
		is_error: status === void 0 ? void 0 : statusIndicatesError(status),
		content: output === void 0 ? toolContentText(agent, update) : toToolResultContent(output),
		output
	});
}
function toolContentText(agent, update) {
	const content = update.content;
	if (!Array.isArray(content) || agent.tool_results[update.toolCallId]?.output != null) return;
	return { Text: content.flatMap((item) => {
		const block = item;
		const text = block?.type === "content" && block.content?.type === "text" && block.content.text;
		return typeof text === "string" ? [text] : [];
	}).join("\n") };
}
function hasToolResultPatch(update) {
	return [
		"rawOutput",
		"content",
		"status",
		"title",
		"kind"
	].some((key) => hasOwn(update, key));
}
function asRecord$1(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	return value;
}
function numberField(source, keys) {
	for (const key of keys) {
		const value = source[key];
		if (typeof value === "number" && Number.isFinite(value) && value >= 0) return value;
	}
}
function sourceToTokenUsage(source) {
	const usageRecord = asRecord$1(source);
	if (!usageRecord) return;
	const normalized = {
		input_tokens: numberField(usageRecord, ["input_tokens", "inputTokens"]),
		output_tokens: numberField(usageRecord, ["output_tokens", "outputTokens"]),
		cache_creation_input_tokens: numberField(usageRecord, [
			"cache_creation_input_tokens",
			"cacheCreationInputTokens",
			"cachedWriteTokens"
		]),
		cache_read_input_tokens: numberField(usageRecord, [
			"cache_read_input_tokens",
			"cacheReadInputTokens",
			"cachedReadTokens"
		]),
		thought_tokens: numberField(usageRecord, ["thought_tokens", "thoughtTokens"]),
		total_tokens: numberField(usageRecord, ["total_tokens", "totalTokens"])
	};
	if (!hasTokenUsageValue(normalized)) return;
	return normalized;
}
function usageToTokenUsage(update) {
	const updateRecord = asRecord$1(update);
	const source = asRecord$1(asRecord$1(updateRecord?._meta)?.usage) ?? updateRecord;
	if (!source) return;
	return sourceToTokenUsage(source);
}
function hasTokenUsageValue(usage) {
	return Object.values(usage).some((value) => value !== void 0);
}
function usageCost(update) {
	const cost = asRecord$1(asRecord$1(update)?.cost);
	if (!cost) return;
	return buildUsageCost(numberField(cost, ["amount"]), stringField(cost.currency));
}
function stringField(value) {
	return typeof value === "string" && value.trim() ? value : void 0;
}
function buildUsageCost(amount, currency) {
	const cost = {
		...amount !== void 0 ? { amount } : {},
		...currency !== void 0 ? { currency } : {}
	};
	return Object.keys(cost).length > 0 ? cost : void 0;
}
function ensureAcpxState$1(state) {
	return state ?? {};
}
function lastUserMessageId(conversation) {
	for (let index = conversation.messages.length - 1; index >= 0; index -= 1) {
		const message = conversation.messages[index];
		if (message && isUserMessage(message)) return message.User.id;
	}
}
function createConversation(timestamp) {
	return {
		title: null,
		messages: [],
		updated_at: timestamp,
		cumulative_token_usage: {},
		cumulative_cost: void 0,
		request_token_usage: {}
	};
}
function cloneConversation(conversation) {
	return {
		title: conversation.title,
		messages: deepClone(conversation.messages ?? []),
		updated_at: conversation.updated_at,
		cumulative_token_usage: deepClone(conversation.cumulative_token_usage ?? {}),
		cumulative_cost: cloneUsageCost(conversation.cumulative_cost),
		request_token_usage: deepClone(conversation.request_token_usage ?? {})
	};
}
function cloneUsageCost(cost) {
	return cost ? { ...cost } : void 0;
}
function cloneDesiredOptions(state) {
	return {
		...state.pending_codex_speed ? { pending_codex_speed: state.pending_codex_speed } : {},
		desired_config_options: state.desired_config_options ? { ...state.desired_config_options } : void 0
	};
}
function cloneSessionAcpxState(state) {
	if (!state) return;
	return {
		...state.session_origin ? { session_origin: state.session_origin } : {},
		current_mode_id: state.current_mode_id,
		desired_mode_id: state.desired_mode_id,
		...cloneDesiredOptions(state),
		current_model_id: state.current_model_id,
		available_models: state.available_models ? [...state.available_models] : void 0,
		...state.available_model_names ? { available_model_names: { ...state.available_model_names } } : {},
		model_control: state.model_control,
		available_commands: state.available_commands ? state.available_commands.map((command) => ({ ...command })) : void 0,
		config_options: state.config_options ? deepClone(state.config_options) : void 0,
		session_options: cloneSessionOptions(state.session_options)
	};
}
function cloneSessionOptions(options) {
	if (!options) return;
	return {
		model: options.model,
		allowed_tools: options.allowed_tools ? [...options.allowed_tools] : void 0,
		...options.disallowed_tools !== void 0 ? { disallowed_tools: [...options.disallowed_tools] } : {},
		max_turns: options.max_turns,
		...options.system_prompt !== void 0 ? { system_prompt: cloneSystemPromptOption(options.system_prompt) } : {},
		...options.env !== void 0 ? { env: { ...options.env } } : {}
	};
}
function cloneSystemPromptOption(option) {
	return typeof option === "string" ? option : { append: option.append };
}
function reducePromptSubmission(conversation, prompt, timestamp, messageId) {
	const userContent = (typeof prompt === "string" ? textPrompt(prompt) : prompt).map((content) => contentToUserContent(content)).filter((content) => content !== void 0);
	if (userContent.length === 0) return { messageIndex: void 0 };
	conversation.messages.push({ User: {
		id: resolveUserMessageId(messageId),
		content: userContent
	} });
	updateConversationTimestamp(conversation, timestamp);
	return { messageIndex: conversation.messages.length - 1 };
}
function reduceSessionUpdate(conversation, state, notification, timestamp, userMessageId) {
	const acpx = ensureAcpxState$1(state);
	const messageIndex = applySessionUpdate(conversation, acpx, notification.update, userMessageId);
	updateConversationTimestamp(conversation, timestamp);
	return {
		acpx,
		messageIndex
	};
}
function reducePromptResponseUsage(conversation, usage, promptMessageId, timestamp) {
	const tokenUsage = sourceToTokenUsage(usage);
	if (!tokenUsage) return false;
	applyTokenUsage(conversation, tokenUsage, promptMessageId);
	updateConversationTimestamp(conversation, timestamp);
	return true;
}
function applySessionUpdate(conversation, acpx, update, userMessageId) {
	return (Object.hasOwn(SESSION_UPDATE_HANDLERS, update.sessionUpdate) ? SESSION_UPDATE_HANDLERS[update.sessionUpdate] : void 0)?.(conversation, acpx, update, userMessageId);
}
const SESSION_UPDATE_HANDLERS = {
	user_message_chunk: (conversation, _acpx, update, userMessageId) => {
		if (update.sessionUpdate === "user_message_chunk") return appendUserMessageChunk(conversation, update.content, userMessageId);
	},
	agent_message_chunk: (conversation, _acpx, update) => {
		if (update.sessionUpdate === "agent_message_chunk") return appendAgentMessageChunk(conversation, update.content, appendAgentText);
	},
	agent_thought_chunk: (conversation, _acpx, update) => {
		if (update.sessionUpdate === "agent_thought_chunk") return appendAgentMessageChunk(conversation, update.content, appendAgentThinking);
	},
	tool_call: applyToolUpdate,
	tool_call_update: applyToolUpdate,
	usage_update: (conversation, _acpx, update) => {
		if (update.sessionUpdate === "usage_update") applyUsageUpdate(conversation, update);
	},
	session_info_update: (conversation, _acpx, update) => {
		if (update.sessionUpdate === "session_info_update") applySessionInfoUpdate(conversation, update);
	},
	available_commands_update: (_conversation, acpx, update) => {
		if (update.sessionUpdate === "available_commands_update") acpx.available_commands = update.availableCommands.map((entry) => normalizeAvailableCommand(entry)).filter((entry) => entry !== void 0);
	},
	current_mode_update: (_conversation, acpx, update) => {
		if (update.sessionUpdate === "current_mode_update") acpx.current_mode_id = update.currentModeId;
	},
	config_option_update: (_conversation, acpx, update) => {
		if (update.sessionUpdate === "config_option_update") applyConfigOptionsModelState(acpx, deepClone(update.configOptions));
	}
};
function applyToolUpdate(conversation, _acpx, update) {
	if (update.sessionUpdate !== "tool_call" && update.sessionUpdate !== "tool_call_update") return;
	return applyToolCallUpdate(ensureAgentMessage(conversation), update) ? conversation.messages.length - 1 : void 0;
}
function appendUserMessageChunk(conversation, content, messageId) {
	const userContent = contentToUserContent(content);
	if (!userContent) return;
	conversation.messages.push({ User: {
		id: resolveUserMessageId(messageId),
		content: [userContent]
	} });
	return conversation.messages.length - 1;
}
function appendAgentMessageChunk(conversation, content, append) {
	const text = extractText(content);
	if (!text) return;
	append(ensureAgentMessage(conversation), text);
	return conversation.messages.length - 1;
}
function applyUsageUpdate(conversation, update) {
	const usage = usageToTokenUsage(update);
	const cost = usageCost(update);
	if (!usage && !cost) return;
	if (usage) applyTokenUsage(conversation, usage);
	if (cost) conversation.cumulative_cost = cost;
}
function applyTokenUsage(conversation, usage, promptMessageId) {
	conversation.cumulative_token_usage = usage;
	const userId = promptMessageId ?? lastUserMessageId(conversation);
	if (userId) Object.defineProperty(conversation.request_token_usage, userId, {
		value: usage,
		writable: true,
		enumerable: true,
		configurable: true
	});
}
function applySessionInfoUpdate(conversation, update) {
	if (hasOwn(update, "title")) conversation.title = update.title ?? null;
	if (hasOwn(update, "updatedAt")) conversation.updated_at = update.updatedAt ?? conversation.updated_at;
}
// src/session/conversation-retention.ts
const MAX_RUNTIME_MESSAGES = 200;
const MAX_RUNTIME_AGENT_TEXT_CHARS = 8e3;
const MAX_RUNTIME_THINKING_CHARS = 4e3;
const MAX_RUNTIME_TOOL_IO_CHARS = 4e3;
const MAX_RUNTIME_REQUEST_TOKEN_USAGE = 100;
function trimRuntimeText(value, maxChars) {
	if (value.length <= maxChars) return value;
	let end = Math.max(0, maxChars - 3);
	const last = value.charCodeAt(end - 1);
	if (last >= 55296 && last <= 56319) end -= 1;
	return `${value.slice(0, end)}...`;
}
function trimConversationForRuntime(conversation) {
	if (conversation.messages.length > MAX_RUNTIME_MESSAGES) conversation.messages = conversation.messages.slice(-200);
	for (const message of conversation.messages) trimRuntimeMessage(message);
	const requestUsageEntries = Object.entries(conversation.request_token_usage);
	if (requestUsageEntries.length > MAX_RUNTIME_REQUEST_TOKEN_USAGE) conversation.request_token_usage = Object.fromEntries(sortByPromptOrder(conversation, requestUsageEntries).slice(-100));
}
function sortByPromptOrder(conversation, entries) {
	const promptIndex = /* @__PURE__ */ new Map();
	conversation.messages.forEach((message, index) => {
		if (isUserMessage(message)) promptIndex.set(message.User.id, index);
	});
	return entries.toSorted(([left], [right]) => (promptIndex.get(left) ?? -1) - (promptIndex.get(right) ?? -1));
}
function trimRuntimeMessage(message) {
	if (isUserMessage(message)) {
		trimRuntimeUserMessage(message.User);
		return;
	}
	if (isAgentMessage(message)) trimRuntimeAgentMessage(message.Agent);
}
function trimRuntimeUserMessage(message) {
	message.content = message.content.map((content) => {
		if ("Text" in content) return { Text: trimRuntimeText(content.Text, MAX_RUNTIME_AGENT_TEXT_CHARS) };
		return content;
	});
}
function trimRuntimeAgentMessage(message) {
	for (const content of message.content) trimRuntimeAgentContent(content);
	for (const result of Object.values(message.tool_results)) trimRuntimeToolResult(result);
}
function trimRuntimeAgentContent(content) {
	if ("Text" in content) content.Text = trimRuntimeText(content.Text, MAX_RUNTIME_AGENT_TEXT_CHARS);
	else if ("Thinking" in content) content.Thinking.text = trimRuntimeText(content.Thinking.text, MAX_RUNTIME_THINKING_CHARS);
	else if ("ToolUse" in content) content.ToolUse.raw_input = trimRuntimeText(content.ToolUse.raw_input, MAX_RUNTIME_TOOL_IO_CHARS);
}
function trimRuntimeToolResult(result) {
	if ("Text" in result.content) result.content.Text = trimRuntimeText(result.content.Text, MAX_RUNTIME_TOOL_IO_CHARS);
	if (typeof result.output === "string") result.output = trimRuntimeText(result.output, MAX_RUNTIME_TOOL_IO_CHARS);
}
// src/session/conversation-model.ts
function isoNow() {
	return (/* @__PURE__ */ new Date()).toISOString();
}
function createSessionConversation(timestamp = isoNow()) {
	return createConversation(timestamp);
}
function cloneSessionConversation(conversation) {
	return conversation ? cloneConversation(conversation) : createSessionConversation();
}
function recordPromptSubmission(conversation, prompt, timestamp = isoNow(), messageId) {
	let promptMessageId = messageId;
	if (reducePromptSubmission(conversation, prompt, timestamp, () => promptMessageId ??= randomUUID()).messageIndex === void 0) return;
	trimConversationForRuntime(conversation);
	return promptMessageId;
}
function recordSessionUpdate(conversation, state, notification, timestamp = isoNow(), userMessageId) {
	const { acpx } = reduceSessionUpdate(conversation, state, notification, timestamp, userMessageId ?? randomUUID);
	trimConversationForRuntime(conversation);
	return acpx;
}
function recordPromptResponseUsage(conversation, usage, promptMessageId, timestamp = isoNow()) {
	if (!reducePromptResponseUsage(conversation, usage, promptMessageId, timestamp)) return false;
	trimConversationForRuntime(conversation);
	return true;
}
function recordClientOperation(conversation, state, _operation, timestamp = isoNow()) {
	const acpx = state ?? {};
	conversation.updated_at = timestamp;
	trimConversationForRuntime(conversation);
	return acpx;
}
// src/runtime/engine/lifecycle.ts
function createInitialSessionRecord(params) {
	const now = (/* @__PURE__ */ new Date()).toISOString();
	return {
		schema: "acpx.session.v1",
		acpxRecordId: params.recordId,
		acpSessionId: params.sessionId,
		agentSessionId: params.agentSessionId,
		agentCommand: params.agentCommand,
		agentArgv: params.agentArgv,
		cwd: params.cwd,
		name: params.name,
		createdAt: now,
		lastUsedAt: now,
		lastSeq: 0,
		eventLog: defaultSessionEventLog(params.recordId),
		closed: false,
		closedAt: void 0,
		...createSessionConversation(now),
		acpx: params.sessionOrigin ? { session_origin: params.sessionOrigin } : {}
	};
}
function applyInitializeResultToRecord(record, result) {
	record.protocolVersion = result?.protocolVersion;
	record.agentCapabilities = result?.agentCapabilities;
	const info = result?.agentInfo;
	record.agentInfo = info ? {
		name: info.name,
		version: info.version,
		...info.title == null ? {} : { title: info.title }
	} : void 0;
	record.initializeMeta = result?._meta ?? void 0;
}
function applyLifecycleSnapshotToRecord(record, snapshot) {
	if (!snapshot) return;
	record.pid = snapshot.running ? snapshot.pid : void 0;
	record.agentStartedAt = snapshot.startedAt;
	if (snapshot.lastExit) {
		record.lastAgentExitCode = snapshot.lastExit.exitCode;
		record.lastAgentExitSignal = snapshot.lastExit.signal;
		record.lastAgentExitAt = snapshot.lastExit.exitedAt;
		record.lastAgentDisconnectReason = snapshot.lastExit.reason;
		return;
	}
	record.lastAgentExitCode = void 0;
	record.lastAgentExitSignal = void 0;
	record.lastAgentExitAt = void 0;
	record.lastAgentDisconnectReason = void 0;
}
function reconcileAgentSessionId(record, agentSessionId) {
	const normalized = normalizeAgentSessionId(agentSessionId);
	if (!normalized) return;
	record.agentSessionId = normalized;
}
function sessionHasAgentMessages(recordOrConversation) {
	return recordOrConversation.messages.some((message) => typeof message === "object" && message !== null && "Agent" in message);
}
function sessionHasAtMostOneUserMessage(recordOrConversation) {
	let userMessageCount = 0;
	for (const message of recordOrConversation.messages) if (typeof message === "object" && message !== null && "User" in message) {
		userMessageCount += 1;
		if (userMessageCount > 1) return false;
	}
	return true;
}
function sessionHasUserMessages(recordOrConversation) {
	return recordOrConversation.messages.some((message) => typeof message === "object" && message !== null && "User" in message);
}
function applyConversation(record, conversation) {
	record.title = conversation.title;
	record.updated_at = conversation.updated_at;
	record.messages = conversation.messages;
	record.cumulative_token_usage = conversation.cumulative_token_usage;
	record.cumulative_cost = conversation.cumulative_cost;
	record.request_token_usage = conversation.request_token_usage;
}
// src/runtime/engine/session-options.ts
function mergeSessionOptions(preferred, fallback) {
	const merged = { ...fallback };
	const overrides = preferred ?? {};
	assignDefinedOption(merged, "model", overrides.model);
	assignDefinedOption(merged, "allowedTools", overrides.allowedTools);
	assignDefinedOption(merged, "disallowedTools", overrides.disallowedTools);
	assignDefinedOption(merged, "maxTurns", overrides.maxTurns);
	assignDefinedOption(merged, "systemPrompt", overrides.systemPrompt);
	assignDefinedOption(merged, "env", mergeEnvRecords(fallback?.env, overrides.env));
	return Object.keys(merged).length > 0 ? merged : void 0;
}
function normalizeSessionOptionShape(options) {
	const normalized = mergeSessionOptions(options, void 0);
	if (normalized?.env !== void 0 && Object.keys(normalized.env).length === 0) delete normalized.env;
	return normalized && Object.keys(normalized).length > 0 ? normalized : void 0;
}
function mergeEnvRecords(fallback, preferred) {
	if (!fallback && !preferred) return;
	return {
		...fallback,
		...preferred
	};
}
function assignDefinedOption(target, key, value) {
	if (value !== void 0) target[key] = value;
}
function persistSessionOptions(record, options) {
	const next = options === void 0 ? void 0 : persistedSessionOptions(options);
	if (next !== void 0) {
		record.acpx = {
			...record.acpx,
			session_options: next
		};
		return;
	}
	if (!record.acpx) return;
	delete record.acpx.session_options;
}
function sessionOptionsFromRecord(record) {
	const stored = record.acpx?.session_options;
	if (!stored) return;
	const sessionOptions = {};
	assignDefinedOption(sessionOptions, "model", nonEmptyString(stored.model));
	assignDefinedOption(sessionOptions, "allowedTools", storedToolList(stored.allowed_tools));
	assignDefinedOption(sessionOptions, "disallowedTools", storedToolList(stored.disallowed_tools));
	assignDefinedOption(sessionOptions, "maxTurns", storedMaxTurns(stored.max_turns));
	assignDefinedOption(sessionOptions, "systemPrompt", normalizeSystemPromptOption(stored.system_prompt));
	assignDefinedOption(sessionOptions, "env", storedEnvRecord(stored.env));
	return Object.keys(sessionOptions).length > 0 ? sessionOptions : void 0;
}
function persistedSessionOptions(options) {
	const next = {
		model: nonEmptyString(options.model),
		allowed_tools: Array.isArray(options.allowedTools) ? [...options.allowedTools] : void 0,
		...Array.isArray(options.disallowedTools) ? { disallowed_tools: [...options.disallowedTools] } : {},
		max_turns: typeof options.maxTurns === "number" ? options.maxTurns : void 0,
		system_prompt: normalizeSystemPromptOption(options.systemPrompt),
		env: storedEnvRecord(options.env)
	};
	return hasPersistedSessionOptions(next) ? next : void 0;
}
function hasPersistedSessionOptions(options) {
	return options.model !== void 0 || options.allowed_tools !== void 0 || options.disallowed_tools !== void 0 || options.max_turns !== void 0 || options.system_prompt !== void 0 || options.env !== void 0;
}
function storedEnvRecord(value) {
	if (value === null || typeof value !== "object" || Array.isArray(value)) return;
	const entries = Object.entries(value);
	const result = {};
	for (const [key, raw] of entries) {
		if (typeof raw !== "string") continue;
		Object.defineProperty(result, key, {
			value: raw,
			writable: true,
			enumerable: true,
			configurable: true
		});
	}
	return Object.keys(result).length > 0 ? result : void 0;
}
function normalizeSystemPromptOption(value) {
	const prompt = nonEmptyPromptText(value);
	if (prompt !== void 0) return prompt;
	const append = appendedSystemPrompt(value);
	return append === void 0 ? void 0 : { append };
}
function appendedSystemPrompt(value) {
	if (typeof value !== "object" || value === null || Array.isArray(value)) return;
	return nonEmptyPromptText(value.append);
}
function nonEmptyPromptText(value) {
	return typeof value === "string" && value.length > 0 ? value : void 0;
}
function storedToolList(value) {
	return Array.isArray(value) && value.every((item) => typeof item === "string") ? [...value] : void 0;
}
function storedMaxTurns(value) {
	return typeof value === "number" ? value : void 0;
}
function nonEmptyString(value) {
	return typeof value === "string" && value.trim().length > 0 ? value : void 0;
}
// src/session/mode-preference.ts
function ensureAcpxState(state) {
	return state ?? {};
}
function normalizeModeId(modeId) {
	if (typeof modeId !== "string") return;
	const trimmed = modeId.trim();
	return trimmed.length > 0 ? trimmed : void 0;
}
function normalizeModelId(modelId) {
	if (typeof modelId !== "string") return;
	const trimmed = modelId.trim();
	return trimmed.length > 0 ? trimmed : void 0;
}
function getDesiredModeId(state) {
	return normalizeModeId(state?.desired_mode_id);
}
function getDesiredConfigOptions(state) {
	const desired = state?.desired_config_options;
	if (!desired) return {};
	return Object.fromEntries(Object.entries(desired).filter(([, value]) => typeof value === "string"));
}
/**
* Saves a mode the agent accepted as the explicit preference. Acceptance also
* makes it the current mode until the agent reports another one.
*/
function setDesiredModeId(record, modeId) {
	const acpx = ensureAcpxState(record.acpx);
	const normalized = normalizeModeId(modeId);
	if (normalized) {
		acpx.desired_mode_id = normalized;
		acpx.current_mode_id = normalized;
	} else delete acpx.desired_mode_id;
	record.acpx = acpx;
}
function clearDesiredConfigOption(state, configId) {
	if (typeof configId !== "string" || !state.desired_config_options) return;
	const desired = { ...state.desired_config_options };
	delete desired[configId];
	if (Object.keys(desired).length > 0) state.desired_config_options = desired;
	else delete state.desired_config_options;
}
function getDesiredModelId(state) {
	return normalizeModelId(state?.session_options?.model);
}
function syncAdvertisedModelState(record, models) {
	if (!models) return;
	const acpx = ensureAcpxState(record.acpx);
	applyAdvertisedModelState(acpx, models);
	record.acpx = acpx;
}
// src/session/model-application.ts
function currentModelIdFromSetModelResponse(response, fallbackModelId) {
	return modelStateFromConfigOptions(response?.configOptions)?.currentModelId ?? fallbackModelId;
}
async function applyRequestedModelIfAdvertised(params) {
	const requestedModel = typeof params.requestedModel === "string" ? params.requestedModel.trim() : "";
	if (!requestedModel) return { applied: false };
	const warning = assertRequestedModelSupported({
		requestedModel,
		models: params.models,
		agentCommand: params.agentCommand,
		context: "apply"
	});
	if (warning) params.onWarning?.(warning);
	if (!params.models) return { applied: false };
	const resolvedModelId = resolveRequestedModelId({
		...params,
		requestedModel
	});
	if (params.models.currentModelId === resolvedModelId) return {
		applied: true,
		modelId: requestedModel,
		resolvedModelId
	};
	return {
		applied: true,
		modelId: requestedModel,
		resolvedModelId,
		response: await withTimeout(params.client.setSessionModel(params.sessionId, requestedModel, params.models, params.authority), params.timeoutMs)
	};
}
// src/session/config-options.ts
function applyConfigOptionsToState(state, configOptions) {
	const acpxState = cloneSessionAcpxState(state) ?? {};
	applyConfigOptionsModelState(acpxState, configOptions);
	return acpxState;
}
function applyConfigOptionsToRecord(record, result) {
	const configOptions = result?.configOptions;
	if (!Array.isArray(configOptions)) return;
	record.acpx = applyConfigOptionsToState(record.acpx, configOptions);
}
function applyInitialModelSelection(record, originalModels, modelApplication) {
	applyConfigOptionsToRecord(record, modelApplication.response);
	const configOptions = modelApplication.response?.configOptions;
	syncAdvertisedModelState(record, Array.isArray(configOptions) ? modelStateFromConfigOptions(configOptions) : originalModels);
	if (modelApplication.applied) record.acpx = applyModelSelection(record.acpx, modelApplication.modelId, modelApplication.response, modelApplication.resolvedModelId);
}
function applyAcceptedConfigOptions(state, response, selection) {
	const next = cloneSessionAcpxState(state) ?? {};
	if (!Array.isArray(response?.configOptions)) {
		const option = next.config_options?.find((entry) => entry.id === selection.configId);
		if (option) option.currentValue = selection.value;
		return next;
	}
	applyConfigOptionsModelState(next, response.configOptions);
	reconcileDesiredConfigOptions(next, response.configOptions);
	return next;
}
function retainPendingSpeed(entries, state) {
	const key = pendingSpeedKey(state);
	const value = state.desired_config_options?.[key];
	if (value !== void 0) entries.push([key, value]);
}
function reconcileDesiredConfigOptions(state, configOptions) {
	if (!state.desired_config_options) return;
	const desiredEntries = [];
	for (const option of configOptions) if (typeof option.currentValue === "string" && Object.hasOwn(state.desired_config_options, option.id)) desiredEntries.push([option.id, option.currentValue]);
	if (state.pending_codex_speed) retainPendingSpeed(desiredEntries, state);
	if (desiredEntries.length > 0) state.desired_config_options = Object.fromEntries(desiredEntries);
	else delete state.desired_config_options;
}
function applyModelSelection(state, modelId, response, resolvedModelId = modelId) {
	const modelConfigId = advertisedModelState(state)?.configId;
	const next = applyAcceptedConfigOptions(state, response, {
		configId: modelConfigId,
		value: resolvedModelId
	});
	next.session_options = {
		...next.session_options,
		model: modelId
	};
	next.current_model_id = currentModelIdFromSetModelResponse(response, resolvedModelId);
	clearDesiredConfigOption(next, modelConfigId ?? advertisedModelState(next)?.configId);
	return next;
}
function isModelConfigSelection(configId, response, modelConfigId) {
	return configId === modelConfigId || configId === modelStateFromConfigOptions(response?.configOptions)?.configId;
}
function applyConfigOptionSelection(state, configId, value, response, modelConfigId = advertisedModelState(state)?.configId, resolvedValue = value) {
	if (isModelConfigSelection(configId, response, modelConfigId)) return applyModelSelection(state, value, response, resolvedValue);
	const next = cloneSessionAcpxState(state) ?? {};
	replacePendingSpeed(next, configId, value, response?.configOptions);
	next.desired_config_options = {
		...next.desired_config_options,
		[configId]: value
	};
	return applyAcceptedConfigOptions(next, response, {
		configId,
		value
	});
}
function replacePendingSpeed(state, key, value, options) {
	if (!state.pending_codex_speed || !["fast-mode", "ultrafast-mode"].includes(key)) return;
	if (value === "off" && hasLegacyCodexSpeedOptions(options ?? state.config_options)) {
		acknowledgeToggleOff(state, key);
		return;
	}
	delete state.pending_codex_speed;
	clearDesiredConfigOption(state, "fast-mode");
	clearDesiredConfigOption(state, "ultrafast-mode");
}
function pendingSpeedKey(state) {
	return state.pending_codex_speed === "ultrafast-mode" ? "ultrafast-mode" : "fast-mode";
}
function acknowledgeToggleOff(state, key) {
	const desired = state.desired_config_options;
	if (state.pending_codex_speed === "selector" && desired?.["fast-mode"] === "ultrafast") {
		delete desired["fast-mode"];
		desired["ultrafast-mode"] = "on";
		state.pending_codex_speed = "ultrafast-mode";
	}
	if (key === pendingSpeedKey(state)) delete state.pending_codex_speed;
}
// src/session/configuration.ts
async function applySessionConfigOptions(params) {
	let state = params.getState();
	const selections = [];
	for (const selection of params.configOptions ?? []) {
		assertControlAuthority(params.authority);
		const models = advertisedModelState(params.getState());
		const { modelConfigId, resolvedValue } = resolveRequestedConfigOption({
			...selection,
			models,
			agentCommand: params.agentCommand
		});
		const response = await withTimeout(params.client.setSessionConfigOption(params.sessionId, selection.configId, selection.value, models, params.authority), params.timeoutMs);
		assertControlAuthority(params.authority);
		state = applyConfigOptionSelection(params.getState(), selection.configId, selection.value, response, modelConfigId, resolvedValue);
		params.setState(state);
		const acceptedValue = Array.isArray(response?.configOptions) ? response.configOptions.find((option) => option.id === selection.configId)?.currentValue : void 0;
		selections.push({
			...selection,
			acceptedValue: typeof acceptedValue === "string" ? acceptedValue : resolvedValue,
			reported: typeof acceptedValue === "string"
		});
	}
	return {
		state,
		selections
	};
}
function describeSessionConfiguration(params) {
	return {
		...params.requestedModel === void 0 ? {} : { model: {
			requested: params.requestedModel,
			applied: params.modelApplied,
			...params.state?.current_model_id === void 0 ? {} : { accepted: params.state.current_model_id }
		} },
		configOptions: params.selections
	};
}
// src/session/execution/direct-lifetime.ts
function ownDirectClient(client, signal) {
	let closing;
	const cancel = async () => {
		await withTimeout(client.cancelActivePrompt(2500), 2500).catch(() => {});
		await client.close();
	};
	const onAbort = () => {
		closing ??= cancel();
		closing.catch(() => {});
	};
	signal?.addEventListener("abort", onAbort, { once: true });
	if (signal?.aborted) onAbort();
	const release = () => signal?.removeEventListener("abort", onAbort);
	return Object.assign(() => {
		release();
		closing ??= client.close();
		return closing;
	}, { release });
}
function directExecutionError(error, signal) {
	return signal?.aborted && error instanceof AgentDisconnectedError ? signal.reason : error;
}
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
// src/session/queue/ipc-transport.ts
const QUEUE_CONNECT_ATTEMPTS = 40;
const SOCKET_CONNECTION_TIMEOUT_MS = 5e3;
function shouldRetryQueueConnect(error) {
	const code = error.code;
	return code === "ENOENT" || code === "ECONNREFUSED";
}
async function connectToSocket(socketPath, timeoutMs = SOCKET_CONNECTION_TIMEOUT_MS) {
	return await new Promise((resolve, reject) => {
		const socket = net.createConnection(socketPath);
		let settled = false;
		const timeout = setTimeout(() => {
			if (settled) return;
			settled = true;
			socket.destroy();
			reject(/* @__PURE__ */ new Error(`Connection to ${socketPath} timed out after ${timeoutMs}ms`));
		}, timeoutMs);
		const onConnect = () => {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			socket.off("error", onError);
			resolve(socket);
		};
		const onError = (error) => {
			if (settled) return;
			settled = true;
			clearTimeout(timeout);
			socket.off("connect", onConnect);
			reject(error);
		};
		socket.once("connect", onConnect);
		socket.once("error", onError);
	});
}
async function connectToQueueOwner(owner, maxAttempts = QUEUE_CONNECT_ATTEMPTS) {
	const attempts = Math.max(1, Math.trunc(maxAttempts));
	for (let attempt = 0; attempt < attempts; attempt += 1) try {
		return await measurePerf("queue.connect", async () => await connectToSocket(owner.socketPath));
	} catch (error) {
		if (!shouldRetryQueueConnect(error)) throw error;
		await waitMs(50);
	}
}
// src/session/queue/ipc-health.ts
async function isStillCurrent(owner) {
	const current = await readQueueOwnerRecord(owner.sessionId);
	return current?.pid === owner.pid && current.ownerGeneration === owner.ownerGeneration;
}
async function probeQueueOwnerHealth(sessionId) {
	await settlePendingQueueLeaseGuard(sessionId);
	const ownerRecord = await readQueueOwnerRecord(sessionId);
	if (!ownerRecord) return {
		sessionId,
		hasLease: false,
		healthy: false,
		socketReachable: false,
		pidAlive: false
	};
	const owner = await resolveUsableQueueOwner(sessionId, ownerRecord);
	if (!owner) return {
		sessionId,
		hasLease: false,
		healthy: false,
		socketReachable: false,
		pidAlive: false
	};
	let socketReachable = false;
	try {
		const socket = await connectToQueueOwner(owner, 2);
		if (socket) {
			socketReachable = true;
			if (!socket.destroyed) socket.end();
		}
	} catch {
		socketReachable = false;
	}
	if (!await isStillCurrent(owner)) return {
		sessionId,
		hasLease: false,
		healthy: false,
		socketReachable: false,
		pidAlive: false
	};
	return {
		sessionId,
		hasLease: true,
		healthy: socketReachable,
		socketReachable,
		pidAlive: true,
		pid: owner.pid,
		socketPath: owner.socketPath,
		ownerGeneration: owner.ownerGeneration,
		queueDepth: owner.queueDepth
	};
}
// src/session/queue/messages.ts
function asRecord(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	return value;
}
function isPermissionMode(value) {
	return value === "approve-all" || value === "approve-reads" || value === "deny-all";
}
function isSessionResumePolicy(value) {
	return value === "allow-new" || value === "same-session-only";
}
function isNonInteractivePermissionPolicy(value) {
	return value === "deny" || value === "fail";
}
function isPermissionPolicy(value) {
	const record = asRecord(value);
	if (!record) return false;
	return hasValidPermissionRuleLists(record) && hasValidPermissionDefaultAction(record);
}
function hasValidPermissionRuleLists(record) {
	for (const key of [
		"autoApprove",
		"autoDeny",
		"escalate"
	]) if (!isOptionalStringList(record[key])) return false;
	return true;
}
function isOptionalStringList(value) {
	return value == null || Array.isArray(value) && value.every((item) => typeof item === "string");
}
function hasValidPermissionDefaultAction(record) {
	return record.defaultAction == null || record.defaultAction === "approve" || record.defaultAction === "deny" || record.defaultAction === "escalate";
}
function isOutputErrorCode(value) {
	return typeof value === "string" && OUTPUT_ERROR_CODES.includes(value);
}
function isOutputErrorOrigin(value) {
	return typeof value === "string" && OUTPUT_ERROR_ORIGINS.includes(value);
}
function isPermissionEscalationEvent(value) {
	const event = asRecord(value);
	return !!event && hasRequiredPermissionEscalationFields(event) && hasOptionalStringFields(event, [
		"toolName",
		"toolKind",
		"matchedRule"
	]);
}
function hasRequiredPermissionEscalationFields(event) {
	return event.type === "permission_escalation" && typeof event.sessionId === "string" && typeof event.toolCallId === "string" && typeof event.toolTitle === "string" && event.action === "escalate" && typeof event.message === "string" && typeof event.timestamp === "string";
}
function hasOptionalStringFields(record, keys) {
	return keys.every((key) => record[key] == null || typeof record[key] === "string");
}
function parseSessionOptions(value) {
	if (value == null) return;
	const record = asRecord(value);
	if (!record) return null;
	const sessionOptions = {};
	if (!assignSessionModel(sessionOptions, record.model)) return null;
	if (!assignSessionToolLists(sessionOptions, record)) return null;
	if (!assignSessionMaxTurns(sessionOptions, record.maxTurns)) return null;
	if (!assignSessionSystemPrompt(sessionOptions, record.systemPrompt)) return null;
	if (!assignSessionEnv(sessionOptions, record.env)) return null;
	return sessionOptions;
}
function assignSessionModel(options, value) {
	if (value == null) return true;
	if (typeof value !== "string" || value.trim().length === 0) return false;
	options.model = value;
	return true;
}
function assignSessionToolLists(options, record) {
	return assignSessionToolList(options, "allowedTools", record.allowedTools) && assignSessionToolList(options, "disallowedTools", record.disallowedTools);
}
function assignSessionToolList(options, key, value) {
	if (value == null) return true;
	if (!Array.isArray(value) || value.some((tool) => typeof tool !== "string")) return false;
	options[key] = value;
	return true;
}
function assignSessionMaxTurns(options, value) {
	if (value == null) return true;
	if (typeof value !== "number" || !Number.isFinite(value)) return false;
	options.maxTurns = Math.max(1, Math.round(value));
	return true;
}
function assignSessionSystemPrompt(options, value) {
	if (value == null) return true;
	if (typeof value === "string") {
		options.systemPrompt = value;
		return true;
	}
	const systemPrompt = asRecord(value);
	if (!systemPrompt || typeof systemPrompt.append !== "string") return false;
	options.systemPrompt = { append: systemPrompt.append };
	return true;
}
function assignSessionEnv(options, value) {
	if (value == null) return true;
	const env = asRecord(value);
	if (!env) return false;
	const entries = Object.entries(env);
	if (entries.some(([, entryValue]) => typeof entryValue !== "string")) return false;
	options.env = Object.fromEntries(entries);
	return true;
}
function parseOwnerGeneration(value) {
	if (value == null) return;
	if (typeof value !== "number" || !Number.isInteger(value) || value <= 0) return null;
	return value;
}
function parseNonNegativeInteger(value) {
	if (value == null) return;
	if (typeof value !== "number" || !Number.isFinite(value) || value < 0) return null;
	return Math.round(value);
}
function parseQueueRequest(raw) {
	const request = asRecord(raw);
	if (!request || typeof request.type !== "string" || typeof request.requestId !== "string") return null;
	const ownerGeneration = parseOwnerGeneration(request.ownerGeneration);
	if (ownerGeneration === null) return null;
	return parseTypedQueueRequest(request, parseQueueRequestContext(request.requestId, ownerGeneration, request.timeoutMs));
}
function parseQueueRequestContext(requestId, ownerGeneration, timeoutRaw) {
	return {
		requestId,
		ownerGeneration,
		timeoutMs: parsePositiveTimeout(timeoutRaw)
	};
}
function parsePositiveTimeout(value) {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return;
	return Math.round(value);
}
function parseTypedQueueRequest(request, context) {
	switch (request.type) {
		case "submit_prompt": return parseSubmitRequest(request, context);
		case "cancel_prompt": return parseCancelRequest(request, context);
		case "steer_prompt": return parseSteerRequest(request, context);
		case "close_session": return {
			type: "close_session",
			...context
		};
		case "set_mode": return parseStringFieldRequest(request, context, "set_mode", "modeId");
		case "set_model": return parseStringFieldRequest(request, context, "set_model", "modelId");
		case "set_config_option": return parseSetConfigOptionRequest(request, context);
		default: return null;
	}
}
function parseSteerRequest(request, context) {
	if (!isPromptInput(request.prompt)) return null;
	return {
		type: "steer_prompt",
		requestId: context.requestId,
		ownerGeneration: context.ownerGeneration,
		prompt: request.prompt
	};
}
function parseCancelRequest(request, context) {
	if (request.targetRequestId != null && !parseNonEmptyString(request.targetRequestId)) return null;
	return {
		type: "cancel_prompt",
		requestId: context.requestId,
		ownerGeneration: context.ownerGeneration,
		...typeof request.targetRequestId === "string" ? { targetRequestId: request.targetRequestId } : {}
	};
}
function parseSubmitRequest(request, context) {
	const parsed = parseSubmitRequestFields(request);
	if (!parsed) return null;
	return {
		...parsed,
		type: "submit_prompt",
		requestId: context.requestId,
		ownerGeneration: context.ownerGeneration,
		prompt: parsed.prompt ?? textPrompt(parsed.message),
		timeoutMs: context.timeoutMs
	};
}
function parseSubmitRequestFields(request) {
	const parsed = {
		message: typeof request.message === "string" ? request.message : null,
		prompt: parseOptionalValue(request.prompt, isPromptInput),
		permissionMode: parseRequiredValue(request.permissionMode, isPermissionMode),
		resumePolicy: parseOptionalValue(request.resumePolicy, isSessionResumePolicy),
		nonInteractivePermissions: parseOptionalValue(request.nonInteractivePermissions, isNonInteractivePermissionPolicy),
		permissionPolicy: parseOptionalValue(request.permissionPolicy, isPermissionPolicy),
		suppressSdkConsoleErrors: parseOptionalBoolean(request.suppressSdkConsoleErrors),
		promptRetries: parseNonNegativeInteger(request.promptRetries),
		waitForCompletion: typeof request.waitForCompletion === "boolean" ? request.waitForCompletion : null,
		reportPromptStarted: parseOptionalBoolean(request.reportPromptStarted),
		sessionOptions: parseSessionOptions(request.sessionOptions)
	};
	if (Object.values(parsed).some((value) => value === null)) return null;
	for (const key of [
		"resumePolicy",
		"permissionPolicy",
		"suppressSdkConsoleErrors",
		"promptRetries",
		"reportPromptStarted",
		"sessionOptions"
	]) if (parsed[key] === void 0) delete parsed[key];
	return parsed;
}
function parseOptionalValue(value, guard) {
	if (value == null) return;
	return guard(value) ? value : null;
}
function parseRequiredValue(value, guard) {
	return guard(value) ? value : null;
}
function parseOptionalBoolean(value) {
	if (value == null) return;
	return typeof value === "boolean" ? value : null;
}
function parseStringFieldRequest(request, context, type, field) {
	const value = parseNonEmptyString(request[field]);
	if (!value) return null;
	return {
		type,
		...context,
		[field]: value
	};
}
function parseSetConfigOptionRequest(request, context) {
	const configId = parseNonEmptyString(request.configId);
	const value = parseNonEmptyString(request.value);
	if (!configId || !value) return null;
	return {
		type: "set_config_option",
		...context,
		configId,
		value,
		...request.normalizeModelSelector === true ? { normalizeModelSelector: true } : {}
	};
}
function parseNonEmptyString(value) {
	if (typeof value !== "string" || value.trim().length === 0) return null;
	return value;
}
function parseSessionSendResult(raw) {
	const result = asRecord(raw);
	if (!result || !hasValidSessionSendResultCore(result)) return null;
	const permissionStats = asRecord(result.permissionStats);
	const record = asRecord(result.record);
	if (!permissionStats || !record) return null;
	if (!hasValidPermissionStats(permissionStats)) return null;
	if (!hasValidSessionRecordShape(record)) return null;
	return result;
}
function hasValidSessionSendResultCore(result) {
	return typeof result.stopReason === "string" && typeof result.sessionId === "string" && typeof result.resumed === "boolean" && (result._meta === void 0 || result._meta === null || asRecord(result._meta) !== void 0);
}
function hasValidPermissionStats(permissionStats) {
	return [
		"requested",
		"approved",
		"denied",
		"cancelled"
	].every((key) => typeof permissionStats[key] === "number");
}
function hasValidSessionRecordShape(record) {
	return hasStringFields(record, [
		"acpxRecordId",
		"acpSessionId",
		"agentCommand",
		"cwd",
		"createdAt",
		"lastUsedAt",
		"updated_at"
	]) && Array.isArray(record.messages) && typeof record.lastSeq === "number" && Number.isInteger(record.lastSeq) && !!record.eventLog && typeof record.eventLog === "object";
}
function hasStringFields(record, keys) {
	return keys.every((key) => typeof record[key] === "string");
}
function parseQueueOwnerMessage(raw) {
	const message = asRecord(raw);
	if (!message || typeof message.type !== "string" || typeof message.requestId !== "string") return null;
	const ownerGeneration = parseOwnerGeneration(message.ownerGeneration);
	if (ownerGeneration === null) return null;
	return parseTypedQueueOwnerMessage(message, {
		requestId: message.requestId,
		ownerGeneration
	});
}
function parseTypedQueueOwnerMessage(message, context) {
	const parser = queueOwnerMessageParser(message.type);
	return parser ? parser(message, context) : null;
}
const QUEUE_OWNER_MESSAGE_PARSERS = {
	accepted: (_message, context) => ({
		type: "accepted",
		...context
	}),
	prompt_started: (_message, context) => ({
		type: "prompt_started",
		...context
	}),
	event: parseEventOwnerMessage,
	permission_escalation: parsePermissionEscalationOwnerMessage,
	result: parseResultOwnerMessage,
	cancel_result: (message, context) => parseBooleanResultOwnerMessage(message, context, "cancel_result", "cancelled"),
	close_session_result: (message, context) => parseBooleanResultOwnerMessage(message, context, "close_session_result", "closed"),
	steer_result: (message, context) => parseBooleanResultOwnerMessage(message, context, "steer_result", "steered"),
	set_mode_result: (message, context) => parseStringResultOwnerMessage(message, context, "set_mode_result", "modeId"),
	set_model_result: parseSetModelOwnerMessage,
	set_config_option_result: parseSetConfigOptionOwnerMessage,
	error: parseErrorOwnerMessage
};
function queueOwnerMessageParser(type) {
	return Object.hasOwn(QUEUE_OWNER_MESSAGE_PARSERS, type) ? QUEUE_OWNER_MESSAGE_PARSERS[type] : void 0;
}
function parseEventOwnerMessage(message, context) {
	if (!isAcpJsonRpcMessage(message.message)) return null;
	const direction = message.direction;
	if (direction !== void 0 && direction !== "inbound" && direction !== "outbound") return null;
	return {
		type: "event",
		...context,
		...direction === void 0 ? {} : { direction },
		message: message.message
	};
}
function parsePermissionEscalationOwnerMessage(message, context) {
	if (!isPermissionEscalationEvent(message.event)) return null;
	return {
		type: "permission_escalation",
		...context,
		event: message.event
	};
}
function parseResultOwnerMessage(message, context) {
	const result = parseSessionSendResult(message.result);
	if (!result) return null;
	return {
		type: "result",
		...context,
		result
	};
}
function parseBooleanResultOwnerMessage(message, context, type, field) {
	if (typeof message[field] !== "boolean") return null;
	return {
		type,
		...context,
		[field]: message[field]
	};
}
function parseStringResultOwnerMessage(message, context, type, field) {
	if (typeof message[field] !== "string") return null;
	return {
		type,
		...context,
		[field]: message[field]
	};
}
function parseSetModelOwnerMessage(message, context) {
	if (typeof message.modelId !== "string") return null;
	const response = asRecord(message.response);
	if (message.response !== void 0 && (!response || response.configOptions !== void 0 && !Array.isArray(response.configOptions))) return null;
	return {
		type: "set_model_result",
		...context,
		modelId: message.modelId,
		...response ? { response } : {}
	};
}
function parseSetConfigOptionOwnerMessage(message, context) {
	const response = asRecord(message.response);
	if (!response || response.configOptions !== void 0 && !Array.isArray(response.configOptions)) return null;
	return {
		type: "set_config_option_result",
		...context,
		response
	};
}
function parseErrorOwnerMessage(message, context) {
	if (!isValidOwnerErrorCore(message)) return null;
	const outputAlreadyEmitted = typeof message.outputAlreadyEmitted === "boolean" ? message.outputAlreadyEmitted : void 0;
	return {
		type: "error",
		...context,
		code: message.code,
		detailCode: parseNonEmptyString(message.detailCode) ?? void 0,
		origin: message.origin,
		message: message.message,
		retryable: typeof message.retryable === "boolean" ? message.retryable : void 0,
		acp: toAcpErrorPayload(message.acp),
		...outputAlreadyEmitted === void 0 ? {} : { outputAlreadyEmitted }
	};
}
function isValidOwnerErrorCore(message) {
	return typeof message.message === "string" && isOutputErrorCode(message.code) && isOutputErrorOrigin(message.origin);
}
// src/session/queue/request-limit.ts
function queueRequestByteLimit(raw = process.env.ACPX_QUEUE_MAX_REQUEST_BYTES) {
	if (raw === void 0 || raw.trim() === "") return;
	const limit = Number(raw);
	if (!Number.isSafeInteger(limit) || limit < 0 || !/^\d+$/.test(raw.trim())) throw new Error("ACPX_QUEUE_MAX_REQUEST_BYTES must be a non-negative safe integer; zero is unlimited");
	return limit || void 0;
}
function queueRequestExceedsLimit(line, limit) {
	return limit !== void 0 && Buffer.byteLength(line, "utf8") > limit;
}
const REQUEST_FRAGMENT_BATCH_SIZE = 1024;
var QueueRequestReader = class {
	limit;
	onLine;
	fragments = [];
	prefix = "";
	bytes = 0;
	constructor(limit, onLine) {
		this.limit = limit;
		this.onLine = onLine;
	}
	push(chunk) {
		let offset = 0;
		while (offset < chunk.length) {
			const newline = chunk.indexOf("\n", offset);
			const fragment = chunk.slice(offset, newline < 0 ? chunk.length : newline);
			if (!this.append(fragment)) return false;
			if (newline < 0) break;
			const line = (this.prefix + this.fragments.join("")).trim();
			this.prefix = "";
			this.fragments.length = 0;
			this.bytes = 0;
			if (line) this.onLine(line);
			offset = newline + 1;
		}
		return true;
	}
	append(fragment) {
		if (this.limit !== void 0) {
			this.bytes += Buffer.byteLength(fragment, "utf8");
			if (this.bytes > this.limit) return false;
		}
		this.fragments.push(fragment);
		if (this.fragments.length === REQUEST_FRAGMENT_BATCH_SIZE) {
			this.prefix += this.fragments.join("");
			this.fragments.length = 0;
		}
		return true;
	}
};
function assertQueueRequestSize(line) {
	const limit = queueRequestByteLimit();
	if (queueRequestExceedsLimit(line, limit)) throw new QueueProtocolError(`Queue request exceeded ACPX_QUEUE_MAX_REQUEST_BYTES (${limit} bytes); raise or unset the limit`, {
		detailCode: "QUEUE_REQUEST_TOO_LARGE",
		origin: "queue",
		retryable: false
	});
}
// src/session/queue/socket-output.ts
const OUTPUT_CHUNK_BYTES = 65536;
const DRAIN_TIMEOUT_MS = 1e3;
const DEFAULT_LIMITS = Object.freeze({
	observerBytes: 67108864,
	totalBytes: 268435456,
	observers: 64
});
var QueueOutputBudget = class {
	limits;
	bytes = 0;
	files = 0;
	observers = 0;
	constructor(limits = DEFAULT_LIMITS) {
		this.limits = limits;
	}
	acquire() {
		if (this.files >= this.limits.observers) throw new Error("Queue output spool descriptor limit reached");
		this.files += 1;
	}
	grow(bytes) {
		if (bytes > this.limits.totalBytes - this.bytes) throw new Error("Queue output spool storage limit reached");
		this.bytes += bytes;
	}
	release(bytes) {
		this.bytes -= bytes;
		this.files -= 1;
	}
	acquireObserver() {
		if (this.observers >= this.limits.observers) throw new Error("Queue blocked observer limit reached");
		this.observers += 1;
	}
	releaseObserver() {
		this.observers -= 1;
	}
};
var OutputRing = class {
	budget;
	fd;
	physicalBytes = 0;
	readOffset = 0;
	length = 0;
	constructor(budget) {
		this.budget = budget;
		budget.acquire();
		try {
			const root = resolveSecureTempRoot({ fallbackPrefix: "acpx-output" });
			const file = path.join(root, `${randomUUID()}.tmp`);
			this.fd = fs.openSync(file, "wx+", 384);
			fs.unlinkSync(file);
		} catch (error) {
			if (this.fd === void 0) budget.release(0);
			else this.close();
			throw error;
		}
	}
	append(bytes, offset) {
		const capacity = this.budget.limits.observerBytes;
		if (bytes.length - offset > capacity - this.length) throw new Error("Queue observer output backlog limit reached");
		while (offset < bytes.length) {
			const position = (this.readOffset + this.length) % capacity;
			const count = Math.min(OUTPUT_CHUNK_BYTES, bytes.length - offset, capacity - position);
			const growth = Math.max(0, position + count - this.physicalBytes);
			this.budget.grow(growth);
			this.physicalBytes += growth;
			const written = fs.writeSync(this.fd, bytes, offset, count, position);
			if (written <= 0) throw new Error("Queue output spool write made no progress");
			offset += written;
			this.length += written;
		}
	}
	read() {
		const capacity = this.budget.limits.observerBytes;
		const bytes = Buffer.allocUnsafeSlow(Math.min(OUTPUT_CHUNK_BYTES, this.length, capacity - this.readOffset));
		let offset = 0;
		while (offset < bytes.length) {
			const read = fs.readSync(this.fd, bytes, offset, bytes.length - offset, this.readOffset + offset);
			if (read <= 0) throw new Error("Queue output spool ended before its committed bytes");
			offset += read;
		}
		this.readOffset = (this.readOffset + bytes.length) % capacity;
		this.length -= bytes.length;
		return bytes;
	}
	close() {
		const fd = this.fd;
		this.fd = void 0;
		if (fd !== void 0) {
			fs.closeSync(fd);
			this.budget.release(this.physicalBytes);
		}
	}
};
var QueueSocketOutput = class {
	socket;
	budget;
	ring;
	blocked = false;
	ending = false;
	disposed = false;
	reserved = false;
	pendingWrites = 0;
	constructor(socket, budget) {
		this.socket = socket;
		this.budget = budget;
		socket.on("drain", this.onDrain);
		socket.once("close", () => {
			this.disposed = true;
			socket.off("drain", this.onDrain);
			this.closeSpool();
			this.releaseObserver();
		});
	}
	send(message) {
		if (this.ending || this.socket.destroyed || !this.socket.writable) return;
		try {
			this.writeFrame(Buffer.from(`${JSON.stringify(message)}\n`));
		} catch (error) {
			this.fail(error);
		}
	}
	writeFrame(bytes) {
		let offset = 0;
		while (!this.blocked && offset < bytes.length) {
			const end = Math.min(offset + OUTPUT_CHUNK_BYTES, bytes.length);
			const chunk = Buffer.allocUnsafeSlow(end - offset);
			bytes.copy(chunk, 0, offset, end);
			this.write(chunk);
			offset = end;
		}
		if (offset < bytes.length) {
			this.ring ??= new OutputRing(this.budget);
			this.ring.append(bytes, offset);
		}
	}
	end() {
		if (this.ending || this.socket.destroyed) return;
		this.ending = true;
		this.armTimeout();
		this.finishIfDrained();
	}
	write(bytes) {
		if (!this.reserved) {
			this.budget.acquireObserver();
			this.reserved = true;
		}
		this.pendingWrites += 1;
		try {
			this.blocked = !this.socket.write(bytes, this.onWrite);
		} catch (error) {
			this.pendingWrites -= 1;
			throw error;
		}
		if (this.blocked && !this.socket.timeout) this.armTimeout();
	}
	onWrite = (error) => {
		this.pendingWrites -= 1;
		if (this.disposed) return;
		if (error) {
			this.fail(error);
			return;
		}
		this.releaseIfIdle();
	};
	armTimeout() {
		if (process.platform !== "win32") this.socket.setTimeout(DRAIN_TIMEOUT_MS);
	}
	onDrain = () => {
		if (this.disposed) return;
		this.blocked = false;
		if (!this.ending) this.socket.setTimeout(0);
		try {
			this.pump();
			this.releaseIfIdle();
			this.finishIfDrained();
		} catch (error) {
			this.fail(error);
		}
	};
	pump() {
		while (!this.blocked && this.ring && this.ring.length > 0) this.write(this.ring.read());
		if (this.ring?.length === 0) this.closeSpool();
	}
	finishIfDrained() {
		if (this.ending && !this.ring?.length && !this.socket.writableEnded) this.socket.end(() => this.socket.destroy());
	}
	releaseObserver() {
		if (this.reserved) {
			this.reserved = false;
			this.budget.releaseObserver();
		}
	}
	releaseIfIdle() {
		if (this.pendingWrites === 0 && !this.blocked && !this.ring?.length) this.releaseObserver();
	}
	closeSpool() {
		const ring = this.ring;
		this.ring = void 0;
		try {
			ring?.close();
		} catch (error) {
			this.socket.destroy(error instanceof Error ? error : new Error(String(error)));
		}
	}
	fail(error) {
		this.disposed = true;
		this.socket.destroy(error instanceof Error ? error : new Error(String(error)));
		this.closeSpool();
	}
};
// src/session/queue/ipc-server.ts
const QUEUE_SOCKET_DRAIN_TIMEOUT_MS = 1e3;
function makeQueueOwnerError(requestId, message, detailCode, options = {}) {
	return {
		type: "error",
		requestId,
		ownerGeneration: void 0,
		code: "RUNTIME",
		detailCode,
		origin: "queue",
		retryable: options.retryable,
		message
	};
}
function makeQueueOwnerErrorFromUnknown(requestId, error, detailCode, options = {}) {
	const normalized = normalizeOutputError(error, {
		defaultCode: "RUNTIME",
		origin: "queue",
		detailCode,
		retryable: options.retryable
	});
	return {
		type: "error",
		requestId,
		code: normalized.code,
		detailCode: normalized.detailCode,
		origin: normalized.origin,
		message: normalized.message,
		retryable: normalized.retryable,
		acp: normalized.acp
	};
}
var SessionQueueOwner = class SessionQueueOwner {
	server;
	controlHandlers;
	ownerGeneration;
	maxQueueDepth;
	maxRequestBytes;
	onQueueDepthChanged;
	pending = [];
	activeTask;
	waiters = [];
	sockets = /* @__PURE__ */ new Set();
	taskSockets = /* @__PURE__ */ new Set();
	drainingSockets = /* @__PURE__ */ new Set();
	outputBudget = new QueueOutputBudget();
	outputs = /* @__PURE__ */ new Map();
	closed = false;
	constructor(controlHandlers, lease, options) {
		this.server = net.createServer((socket) => this.handleConnection(socket));
		this.controlHandlers = controlHandlers;
		this.ownerGeneration = lease.ownerGeneration;
		this.maxQueueDepth = Math.max(1, Math.round(options.maxQueueDepth));
		this.maxRequestBytes = queueRequestByteLimit(options.maxRequestBytes?.toString());
		this.onQueueDepthChanged = options.onQueueDepthChanged;
	}
	static async start(lease, controlHandlers, options = { maxQueueDepth: 16 }) {
		const owner = new SessionQueueOwner(controlHandlers, lease, options);
		const { server } = owner;
		await new Promise((resolve, reject) => {
			const onListening = () => {
				server.off("error", onError);
				resolve();
			};
			const onError = (error) => {
				server.off("listening", onListening);
				reject(error);
			};
			server.once("listening", onListening);
			server.once("error", onError);
			server.listen(lease.socketPath);
		});
		return owner;
	}
	beginShutdown() {
		if (this.closed) return;
		this.closed = true;
		for (const waiter of this.waiters.splice(0)) waiter(void 0);
		for (const task of this.pending.splice(0)) {
			if (task.waitForCompletion) task.send(makeQueueOwnerError(task.requestId, "Queue owner shutting down before prompt execution", "QUEUE_OWNER_SHUTTING_DOWN", { retryable: true }));
			task.close();
		}
		for (const socket of this.sockets) if (!this.taskSockets.has(socket) && !this.drainingSockets.has(socket)) socket.destroy();
		this.emitQueueDepth();
	}
	async close() {
		this.beginShutdown();
		await new Promise((resolve) => {
			const forceCloseTimer = setTimeout(() => {
				for (const socket of this.sockets) socket.destroy();
			}, QUEUE_SOCKET_DRAIN_TIMEOUT_MS);
			forceCloseTimer.unref();
			this.server.close(() => {
				clearTimeout(forceCloseTimer);
				resolve();
			});
		});
	}
	async nextTask(timeoutMs) {
		if (this.pending.length > 0) {
			const task = this.pending.shift();
			this.emitQueueDepth();
			if (task) {
				this.activeTask = task;
				recordPerfDuration("queue.owner.wait_ms", Date.now() - task.enqueuedAt);
			}
			return task;
		}
		if (this.closed) return;
		return await new Promise((resolve) => {
			const timer = timeoutMs != null && setTimeout(() => {
				const index = this.waiters.indexOf(waiter);
				if (index >= 0) this.waiters.splice(index, 1);
				resolve(void 0);
			}, Math.max(0, timeoutMs));
			const waiter = (task) => {
				if (timer) clearTimeout(timer);
				resolve(task);
			};
			this.waiters.push(waiter);
		});
	}
	queueDepth() {
		return this.pending.length;
	}
	completeTask(task) {
		if (this.activeTask === task) this.activeTask = void 0;
	}
	async cancelPrompt(targetRequestId) {
		if (targetRequestId === void 0) return await this.controlHandlers.cancelPrompt();
		const index = this.pending.findIndex((task) => task.requestId === targetRequestId);
		if (index >= 0) {
			const [task] = this.pending.splice(index, 1);
			task.send(makeQueueOwnerError(task.requestId, "Prompt cancelled before execution", "QUEUE_REQUEST_CANCELLED", { retryable: false }));
			task.close();
			this.emitQueueDepth();
			return true;
		}
		return this.activeTask?.requestId === targetRequestId ? await this.controlHandlers.cancelPrompt() : false;
	}
	emitQueueDepth() {
		this.onQueueDepthChanged?.(this.pending.length);
	}
	enqueue(task) {
		if (this.activeTask?.requestId === task.requestId || this.pending.some((queued) => queued.requestId === task.requestId)) {
			task.send(makeQueueOwnerError(task.requestId, "Request is already queued or active", "QUEUE_REQUEST_DUPLICATE", { retryable: false }));
			task.close();
			return false;
		}
		const waiter = this.waiters.shift();
		if (waiter) {
			this.activeTask = task;
			waiter(task);
			return true;
		}
		if (this.pending.length >= this.maxQueueDepth) {
			task.send({
				...makeQueueOwnerError(task.requestId, `Queue owner is overloaded (${this.pending.length}/${this.maxQueueDepth} queued)`, "QUEUE_OWNER_OVERLOADED", { retryable: true }),
				ownerGeneration: this.ownerGeneration
			});
			task.close();
			return false;
		}
		this.pending.push(task);
		this.emitQueueDepth();
		return true;
	}
	handleControlRequest(options) {
		this.taskSockets.add(options.socket);
		this.writeQueueMessage(options.socket, {
			type: "accepted",
			requestId: options.requestId,
			ownerGeneration: this.ownerGeneration
		});
		options.run().then((message) => {
			this.writeQueueMessage(options.socket, {
				...message,
				ownerGeneration: this.ownerGeneration
			});
		}).catch((error) => {
			this.writeQueueMessage(options.socket, {
				...makeQueueOwnerErrorFromUnknown(options.requestId, error, "QUEUE_CONTROL_REQUEST_FAILED"),
				ownerGeneration: this.ownerGeneration
			});
		}).finally(() => {
			this.endSocket(options.socket);
		});
	}
	writeQueueMessage(socket, message) {
		this.outputs.get(socket)?.send(message);
	}
	endSocket(socket) {
		if (socket.destroyed || this.drainingSockets.has(socket)) return;
		this.taskSockets.delete(socket);
		this.drainingSockets.add(socket);
		this.outputs.get(socket)?.end();
	}
	failRequest(socket, requestId, message, detailCode) {
		this.writeQueueMessage(socket, {
			...makeQueueOwnerError(requestId, message, detailCode, { retryable: false }),
			ownerGeneration: this.ownerGeneration
		});
		this.endSocket(socket);
	}
	parseRequestLine(socket, line) {
		let parsed;
		try {
			parsed = JSON.parse(line);
		} catch {
			this.failRequest(socket, "unknown", "Invalid queue request payload", "QUEUE_REQUEST_PAYLOAD_INVALID_JSON");
			return;
		}
		const request = parseQueueRequest(parsed);
		if (!request) this.failRequest(socket, "unknown", "Invalid queue request", "QUEUE_REQUEST_INVALID");
		return request ?? void 0;
	}
	rejectStaleOwnerGeneration(socket, request) {
		if (request.ownerGeneration === void 0 || this.ownerGeneration === void 0 || request.ownerGeneration === this.ownerGeneration) return false;
		this.failRequest(socket, request.requestId, "Queue request targeted a stale queue owner generation", "QUEUE_OWNER_GENERATION_MISMATCH");
		return true;
	}
	rejectClosedOwner(socket, request) {
		if (!this.closed) return false;
		this.writeQueueMessage(socket, {
			...makeQueueOwnerError(request.requestId, "Queue owner is shutting down", "QUEUE_OWNER_CLOSED", { retryable: true }),
			ownerGeneration: this.ownerGeneration
		});
		this.endSocket(socket);
		return true;
	}
	handleControlQueueRequest(socket, request) {
		if (request.type === "cancel_prompt") {
			this.handleControlRequest({
				socket,
				requestId: request.requestId,
				run: async () => ({
					type: "cancel_result",
					requestId: request.requestId,
					cancelled: await this.cancelPrompt(request.targetRequestId)
				})
			});
			return true;
		}
		if (request.type === "steer_prompt") {
			this.handleControlRequest({
				socket,
				requestId: request.requestId,
				run: async () => {
					await this.controlHandlers.steerPrompt(request.prompt, request.requestId);
					return {
						type: "steer_result",
						requestId: request.requestId,
						steered: true
					};
				}
			});
			return true;
		}
		if (request.type === "close_session") {
			this.handleControlRequest({
				socket,
				requestId: request.requestId,
				run: async () => ({
					type: "close_session_result",
					requestId: request.requestId,
					closed: await this.controlHandlers.closeSession(request.timeoutMs)
				})
			});
			return true;
		}
		return this.handleSessionControlQueueRequest(socket, request);
	}
	handleSessionControlQueueRequest(socket, request) {
		if (request.type === "set_mode") {
			this.handleControlRequest({
				socket,
				requestId: request.requestId,
				run: async () => {
					await this.controlHandlers.setSessionMode(request.modeId, request.timeoutMs);
					return {
						type: "set_mode_result",
						requestId: request.requestId,
						modeId: request.modeId
					};
				}
			});
			return true;
		}
		if (request.type === "set_model") {
			this.handleControlRequest({
				socket,
				requestId: request.requestId,
				run: async () => {
					const response = await this.controlHandlers.setSessionModel(request.modelId, request.timeoutMs);
					return {
						type: "set_model_result",
						requestId: request.requestId,
						modelId: request.modelId,
						response
					};
				}
			});
			return true;
		}
		if (request.type === "set_config_option") {
			this.handleControlRequest({
				socket,
				requestId: request.requestId,
				run: async () => ({
					type: "set_config_option_result",
					requestId: request.requestId,
					response: await this.controlHandlers.setSessionConfigOption(request.configId, request.value, request.timeoutMs, request.normalizeModelSelector)
				})
			});
			return true;
		}
		return false;
	}
	enqueuePromptRequest(socket, request) {
		this.taskSockets.add(socket);
		const task = {
			requestId: request.requestId,
			message: request.message,
			prompt: request.prompt ?? textPrompt(request.message),
			permissionMode: request.permissionMode,
			resumePolicy: request.resumePolicy,
			nonInteractivePermissions: request.nonInteractivePermissions,
			permissionPolicy: request.permissionPolicy,
			timeoutMs: request.timeoutMs,
			suppressSdkConsoleErrors: request.suppressSdkConsoleErrors,
			promptRetries: request.promptRetries,
			sessionOptions: request.sessionOptions,
			waitForCompletion: request.waitForCompletion,
			reportPromptStarted: request.reportPromptStarted,
			enqueuedAt: Date.now(),
			send: (message) => {
				this.writeQueueMessage(socket, {
					...message,
					ownerGeneration: this.ownerGeneration
				});
			},
			close: () => {
				this.endSocket(socket);
			}
		};
		if (!this.enqueue(task)) return;
		this.writeQueueMessage(socket, {
			type: "accepted",
			requestId: request.requestId,
			ownerGeneration: this.ownerGeneration
		});
		if (!request.waitForCompletion) task.close();
	}
	handleConnection(socket) {
		this.sockets.add(socket);
		this.outputs.set(socket, new QueueSocketOutput(socket, this.outputBudget));
		socket.setEncoding("utf8");
		socket.on("timeout", () => socket.destroy());
		socket.once("close", () => {
			this.outputs.delete(socket);
			this.sockets.delete(socket);
			this.taskSockets.delete(socket);
			this.drainingSockets.delete(socket);
		});
		let handled = false;
		const processLine = (line) => {
			if (handled) return;
			handled = true;
			const request = this.parseRequestLine(socket, line);
			if (!request || this.rejectClosedOwner(socket, request) || this.rejectStaleOwnerGeneration(socket, request)) return;
			if (this.handleControlQueueRequest(socket, request)) return;
			if (request.type !== "submit_prompt") {
				this.failRequest(socket, request.requestId, "Invalid queue request", "QUEUE_REQUEST_INVALID");
				return;
			}
			this.enqueuePromptRequest(socket, request);
		};
		const reader = new QueueRequestReader(this.maxRequestBytes, processLine);
		socket.on("data", (chunk) => {
			if (!reader.push(chunk)) socket.destroy();
		});
		socket.on("error", () => {});
	}
};
// src/session/queue/ipc.ts
var ipc_exports = /* @__PURE__ */ __exportAll({
	tryCancelOnRunningOwner: () => tryCancelOnRunningOwner,
	trySteerOnRunningOwner: () => trySteerOnRunningOwner
});
function assertOwnerGeneration(owner, message) {
	if (owner.ownerGeneration !== void 0 && message.ownerGeneration !== void 0 && message.ownerGeneration !== owner.ownerGeneration) throw new QueueProtocolError("Queue owner returned mismatched generation", {
		detailCode: "QUEUE_OWNER_GENERATION_MISMATCH",
		origin: "queue",
		retryable: true
	});
	return message;
}
function queueConnectionErrorFromOwner(message, outputAlreadyEmitted) {
	return new QueueConnectionError(message.message, {
		outputCode: message.code,
		detailCode: message.detailCode,
		origin: message.origin ?? "queue",
		retryable: message.retryable,
		acp: message.acp,
		...outputAlreadyEmitted ? { outputAlreadyEmitted: true } : {}
	});
}
function makeMalformedQueueMessageError() {
	return new QueueProtocolError("Queue owner sent malformed message", {
		detailCode: "QUEUE_PROTOCOL_MALFORMED_MESSAGE",
		origin: "queue",
		retryable: true
	});
}
function notifyObserver(notify) {
	try {
		notify?.();
	} catch {}
}
function uncertainQueueOutcome(error) {
	const message = error instanceof Error ? error.message : "Queue request failed";
	const options = {
		detailCode: error instanceof QueueProtocolError ? error.detailCode : "QUEUE_SUBMISSION_OUTCOME_UNKNOWN",
		origin: "queue",
		retryable: false
	};
	return new (error instanceof QueueProtocolError ? QueueProtocolError : QueueConnectionError)(`${message}; request outcome is unknown. Do not automatically resubmit.`, options);
}
function emitQueueOwnerError(formatter, policy, sessionId, message) {
	notifyObserver(() => formatter.setContext({ sessionId }));
	const queueErrorAlreadyEmitted = policy?.queueErrorAlreadyEmitted ?? true;
	const shouldEmitInFormatter = message.outputAlreadyEmitted !== true || !queueErrorAlreadyEmitted;
	if (shouldEmitInFormatter) {
		notifyObserver(() => formatter.onError({
			code: message.code ?? "RUNTIME",
			detailCode: message.detailCode,
			origin: message.origin ?? "queue",
			message: message.message,
			retryable: message.retryable,
			acp: message.acp
		}));
		notifyObserver(() => formatter.flush());
	}
	return queueConnectionErrorFromOwner(message, queueErrorAlreadyEmitted || shouldEmitInFormatter);
}
function parseQueueOwnerResponseLine(owner, requestId, line) {
	let parsed;
	try {
		parsed = JSON.parse(line);
	} catch {
		throw new QueueProtocolError("Queue owner sent invalid JSON payload", {
			detailCode: "QUEUE_PROTOCOL_INVALID_JSON",
			origin: "queue",
			retryable: true
		});
	}
	const parsedMessage = parseQueueOwnerMessage(parsed);
	if (!parsedMessage) throw makeMalformedQueueMessageError();
	const message = assertOwnerGeneration(owner, parsedMessage);
	if (message.type === "error" && message.requestId === "unknown") return {
		...message,
		requestId
	};
	if (message.requestId !== requestId) throw makeMalformedQueueMessageError();
	return message;
}
async function runQueueOwnerRequest(options) {
	options.signal?.throwIfAborted();
	const requestLine = JSON.stringify(options.request);
	assertQueueRequestSize(requestLine);
	const socket = await connectToQueueOwner(options.owner);
	if (!socket) {
		options.signal?.throwIfAborted();
		return;
	}
	socket.setEncoding("utf8");
	return await new Promise((resolve, reject) => {
		let settled = false;
		const responseFragments = [];
		const state = { acknowledged: false };
		const finishResolve = (result) => {
			if (settled) return;
			settled = true;
			options.signal?.removeEventListener("abort", onAbort);
			socket.removeAllListeners();
			if (!socket.destroyed) socket.end();
			resolve(result);
		};
		const finishReject = (error) => {
			if (settled) return;
			settled = true;
			options.signal?.removeEventListener("abort", onAbort);
			socket.removeAllListeners();
			if (!socket.destroyed) socket.destroy();
			reject(error);
		};
		const onAbort = () => finishReject(options.signal?.reason);
		const controls = {
			state,
			resolve: finishResolve,
			reject: finishReject
		};
		const processLine = (line) => {
			let message;
			try {
				message = parseQueueOwnerResponseLine(options.owner, options.request.requestId, line);
			} catch (error) {
				finishReject(uncertainQueueOutcome(error));
				return;
			}
			if (message.type === "accepted") {
				state.acknowledged = true;
				notifyObserver(() => options.onAccepted?.(controls));
				return;
			}
			try {
				options.onMessage(message, controls);
			} catch (error) {
				finishReject(uncertainQueueOutcome(error));
			}
		};
		socket.on("data", (chunk) => {
			try {
				let offset = 0;
				let newline = chunk.indexOf("\n");
				while (newline >= 0) {
					if (settled) return;
					responseFragments.push(chunk.slice(offset, newline));
					const line = responseFragments.join("").trim();
					responseFragments.length = 0;
					if (line.length > 0) processLine(line);
					offset = newline + 1;
					newline = chunk.indexOf("\n", offset);
				}
				if (!settled && offset < chunk.length) responseFragments.push(chunk.slice(offset));
			} catch (error) {
				finishReject(uncertainQueueOutcome(error));
			}
		});
		socket.once("error", (error) => {
			finishReject(uncertainQueueOutcome(error));
		});
		socket.once("close", () => {
			if (settled) return;
			options.onClose(controls);
		});
		options.signal?.addEventListener("abort", onAbort, { once: true });
		if (options.signal?.aborted) {
			onAbort();
			return;
		}
		try {
			options.assertDispatch?.();
		} catch (error) {
			finishReject(error);
			return;
		}
		try {
			socket.write(`${requestLine}\n`);
		} catch (error) {
			finishReject(uncertainQueueOutcome(error));
		}
	});
}
function missingQueueAckError() {
	return new QueueConnectionError("Queue owner did not acknowledge request; outcome unknown", {
		detailCode: "QUEUE_ACK_MISSING",
		origin: "queue",
		retryable: false
	});
}
function unexpectedQueueResponseError() {
	return new QueueProtocolError("Queue owner returned unexpected response; outcome unknown", {
		detailCode: "QUEUE_PROTOCOL_UNEXPECTED_RESPONSE",
		origin: "queue",
		retryable: false
	});
}
function handleAcknowledgedSubmitMessage(message, controls, formatter) {
	if (message.type === "event") {
		notifyObserver(() => formatter.onAcpMessage(message.message, message.direction));
		return;
	}
	if (message.type === "permission_escalation") {
		notifyObserver(() => formatter.onPermissionEscalation(message.event));
		return;
	}
	if (message.type === "result") {
		notifyObserver(() => formatter.flush());
		controls.resolve(message.result);
		return;
	}
	controls.reject(unexpectedQueueResponseError());
}
function handleSubmitQueueOwnerMessage(message, controls, options) {
	if (message.type === "error") {
		controls.reject(emitQueueOwnerError(options.outputFormatter, options.errorEmissionPolicy, options.sessionId, message));
		return;
	}
	if (!controls.state.acknowledged) {
		controls.reject(missingQueueAckError());
		return;
	}
	if (message.type === "prompt_started") {
		notifyObserver(options.onPromptStarted);
		return;
	}
	handleAcknowledgedSubmitMessage(message, controls, options.outputFormatter);
}
async function submitToQueueOwner(owner, options) {
	const requestId = options.requestId ?? randomUUID();
	const request = {
		type: "submit_prompt",
		requestId,
		ownerGeneration: owner.ownerGeneration,
		message: options.message,
		prompt: options.prompt,
		permissionMode: options.permissionMode,
		resumePolicy: options.resumePolicy,
		nonInteractivePermissions: options.nonInteractivePermissions,
		permissionPolicy: options.permissionPolicy,
		timeoutMs: options.timeoutMs,
		suppressSdkConsoleErrors: options.suppressSdkConsoleErrors,
		promptRetries: options.promptRetries ?? 0,
		waitForCompletion: options.waitForCompletion,
		...options.onPromptStarted ? { reportPromptStarted: true } : {},
		sessionOptions: options.sessionOptions
	};
	notifyObserver(() => options.outputFormatter.setContext({ sessionId: options.sessionId }));
	return await runQueueOwnerRequest({
		owner,
		request,
		signal: options.signal,
		onAccepted: ({ resolve }) => {
			notifyObserver(options.onQueueAccepted);
			notifyObserver(() => options.outputFormatter.setContext({ sessionId: options.sessionId }));
			if (!options.waitForCompletion) resolve({
				queued: true,
				sessionId: options.sessionId,
				requestId
			});
		},
		onMessage: (message, controls) => {
			handleSubmitQueueOwnerMessage(message, controls, options);
		},
		onClose: ({ state, resolve, reject }) => {
			if (!state.acknowledged) {
				reject(new QueueConnectionError("Queue owner disconnected before acknowledging request; outcome unknown", {
					detailCode: "QUEUE_DISCONNECTED_BEFORE_ACK",
					origin: "queue",
					retryable: false
				}));
				return;
			}
			if (!options.waitForCompletion) {
				resolve({
					queued: true,
					sessionId: options.sessionId,
					requestId
				});
				return;
			}
			reject(new QueueConnectionError("Queue owner disconnected before prompt completion; outcome unknown", {
				detailCode: "QUEUE_DISCONNECTED_BEFORE_COMPLETION",
				origin: "queue",
				retryable: false
			}));
		}
	});
}
async function submitControlToQueueOwner(owner, request, isExpectedResponse, assertDispatch) {
	return await runQueueOwnerRequest({
		owner,
		request,
		assertDispatch,
		onMessage: (message, { state, resolve, reject }) => {
			if (message.type === "error") {
				reject(queueConnectionErrorFromOwner(message, false));
				return;
			}
			if (!state.acknowledged) {
				reject(missingQueueAckError());
				return;
			}
			if (!isExpectedResponse(message)) {
				reject(unexpectedQueueResponseError());
				return;
			}
			resolve(message);
		},
		onClose: ({ state, reject }) => {
			if (!state.acknowledged) {
				reject(new QueueConnectionError("Queue owner disconnected before acknowledging request; outcome unknown", {
					detailCode: "QUEUE_DISCONNECTED_BEFORE_ACK",
					origin: "queue",
					retryable: false
				}));
				return;
			}
			reject(new QueueConnectionError("Queue owner disconnected before responding; outcome unknown", {
				detailCode: "QUEUE_DISCONNECTED_BEFORE_COMPLETION",
				origin: "queue",
				retryable: false
			}));
		}
	});
}
async function submitCancelToQueueOwner(owner, targetRequestId) {
	if (targetRequestId !== void 0) assertSharedRuntimeOwner(owner);
	return (await submitControlToQueueOwner(owner, {
		type: "cancel_prompt",
		requestId: randomUUID(),
		ownerGeneration: owner.ownerGeneration,
		...targetRequestId !== void 0 ? { targetRequestId } : {}
	}, (message) => message.type === "cancel_result"))?.cancelled;
}
async function submitSetModeToQueueOwner(owner, modeId, timeoutMs, assertDispatch) {
	return await submitControlToQueueOwner(owner, {
		type: "set_mode",
		requestId: randomUUID(),
		ownerGeneration: owner.ownerGeneration,
		modeId,
		timeoutMs
	}, (message) => message.type === "set_mode_result", assertDispatch) ? true : void 0;
}
async function submitSetModelToQueueOwner(owner, modelId, timeoutMs, assertDispatch) {
	return await submitControlToQueueOwner(owner, {
		type: "set_model",
		requestId: randomUUID(),
		ownerGeneration: owner.ownerGeneration,
		modelId,
		timeoutMs
	}, (message) => message.type === "set_model_result", assertDispatch);
}
async function submitSetConfigOptionToQueueOwner(owner, configId, value, timeoutMs, assertDispatch, normalizeModelSelector) {
	return (await submitControlToQueueOwner(owner, {
		type: "set_config_option",
		requestId: randomUUID(),
		ownerGeneration: owner.ownerGeneration,
		configId,
		value,
		timeoutMs,
		...normalizeModelSelector ? { normalizeModelSelector: true } : {}
	}, (message) => message.type === "set_config_option_result", assertDispatch))?.response;
}
async function submitCloseSessionToQueueOwner(owner, timeoutMs) {
	return (await submitControlToQueueOwner(owner, {
		type: "close_session",
		requestId: randomUUID(),
		ownerGeneration: owner.ownerGeneration,
		timeoutMs
	}, (message) => message.type === "close_session_result"))?.closed;
}
function queueOwnerMcpConfigMatches(owner, options) {
	return owner.mcpConfigPath === options.mcpConfigPath && owner.mcpConfigFingerprint === options.mcpConfigFingerprint;
}
function assertQueueOwnerMcpConfigMatches(owner, options) {
	if (queueOwnerMcpConfigMatches(owner, options)) return;
	throw new QueueConnectionError("Session queue owner uses a different MCP config; close the session before retrying", {
		detailCode: "QUEUE_MCP_CONFIG_CONFLICT",
		origin: "queue",
		retryable: false
	});
}
function assertSharedRuntimeOwner(owner) {
	if (owner.sharedRuntime === true) return;
	throw new QueueConnectionError("The running queue owner predates shared runtime support. Wait for its idle expiry or close the session before retrying.", {
		detailCode: "QUEUE_SHARED_RUNTIME_UNSUPPORTED",
		origin: "queue",
		retryable: false
	});
}
async function trySubmitToRunningOwner(options) {
	options.signal?.throwIfAborted();
	const observed = await readQueueOwnerRecord(options.sessionId);
	if (!observed) return;
	const owner = await resolveUsableQueueOwner(options.sessionId, observed);
	if (!owner) return;
	if (options.requireSharedRuntime) assertSharedRuntimeOwner(owner);
	assertQueueOwnerMcpConfigMatches(owner, options);
	const submitted = await submitToQueueOwner(owner, options);
	if (submitted) {
		if (options.verbose) process.stderr.write(`[acpx] queued prompt on active owner pid ${owner.pid} for session ${options.sessionId}\n`);
		return submitted;
	}
	if (!(await probeQueueOwnerHealth(options.sessionId)).hasLease) return;
	throw new QueueConnectionError("Session queue owner is running but not accepting queue requests", {
		detailCode: "QUEUE_NOT_ACCEPTING_REQUESTS",
		origin: "queue",
		retryable: true
	});
}
async function tryControlOnRunningOwner(options) {
	const owner = await readQueueOwnerRecord(options.sessionId);
	if (!owner) return;
	const response = await options.submit(owner);
	if (response !== void 0) {
		if (options.verbose) process.stderr.write(`${options.logPrefix} ${owner.pid} for session ${options.sessionId}\n`);
		return response;
	}
	if (!(await probeQueueOwnerHealth(options.sessionId)).hasLease) return;
	throw new QueueConnectionError(`Session queue owner is running but not accepting ${options.requestName} requests`, {
		detailCode: "QUEUE_NOT_ACCEPTING_REQUESTS",
		origin: "queue",
		retryable: true
	});
}
async function tryCloseSessionOnRunningOwner(options) {
	return await tryControlOnRunningOwner({
		sessionId: options.sessionId,
		verbose: options.verbose,
		requestName: "close_session",
		logPrefix: "[acpx] requested session/close on active owner pid",
		submit: (owner) => {
			options.onOwnerSelected?.(owner);
			return submitCloseSessionToQueueOwner(owner, options.timeoutMs);
		}
	});
}
async function tryCancelOnRunningOwner(options) {
	return await tryControlOnRunningOwner({
		sessionId: options.sessionId,
		verbose: options.verbose,
		requestName: "cancel",
		logPrefix: "[acpx] requested cancel on active owner pid",
		submit: (owner) => submitCancelToQueueOwner(owner, options.targetRequestId)
	});
}
async function trySteerOnRunningOwner(options) {
	return await tryControlOnRunningOwner({
		sessionId: options.sessionId,
		verbose: options.verbose,
		requestName: "steer",
		logPrefix: "[acpx] steered the active turn on owner pid",
		submit: async (owner) => {
			return (await submitControlToQueueOwner(owner, {
				type: "steer_prompt",
				requestId: randomUUID(),
				ownerGeneration: owner.ownerGeneration,
				prompt: options.prompt
			}, (message) => message.type === "steer_result"))?.steered;
		}
	});
}
async function withOwnerControlPersistence(owner, operation) {
	const persistsControlState = owner.persistsControlState === true;
	const value = await operation;
	return value === void 0 ? void 0 : {
		value,
		persistsControlState
	};
}
async function trySetModeOnRunningOwner(sessionId, modeId, timeoutMs, verbose, assertDispatch) {
	return await tryControlOnRunningOwner({
		sessionId,
		verbose,
		requestName: "set_mode",
		logPrefix: "[acpx] requested session/set_mode on owner pid",
		submit: (owner) => withOwnerControlPersistence(owner, submitSetModeToQueueOwner(owner, modeId, timeoutMs, assertDispatch))
	});
}
async function trySetModelOnRunningOwner(sessionId, modelId, timeoutMs, verbose, assertDispatch) {
	return await tryControlOnRunningOwner({
		sessionId,
		verbose,
		requestName: "set_model",
		logPrefix: "[acpx] requested a model config update on owner pid",
		submit: (owner) => withOwnerControlPersistence(owner, submitSetModelToQueueOwner(owner, modelId, timeoutMs, assertDispatch))
	});
}
async function trySetConfigOptionOnRunningOwner(sessionId, configId, value, timeoutMs, verbose, assertDispatch, normalizeModelSelector) {
	return await tryControlOnRunningOwner({
		sessionId,
		verbose,
		requestName: "set_config_option",
		logPrefix: "[acpx] requested session/set_config_option on owner pid",
		submit: (owner) => withOwnerControlPersistence(owner, submitSetConfigOptionToQueueOwner(owner, configId, value, timeoutMs, assertDispatch, normalizeModelSelector))
	});
}
// src/runtime/engine/reconnect.ts
const SESSION_LOAD_UNSUPPORTED_CODES = /* @__PURE__ */ new Set([-32601, -32602]);
function createReplayState(authority) {
	let failure;
	return {
		acknowledged: false,
		authority: authority ? { assertActive() {
			try {
				assertControlAuthority(authority);
			} catch (error) {
				failure = { error };
				throw error;
			}
		} } : void 0,
		isAuthorityFailure: (error) => failure !== void 0 && failure.error === error
	};
}
function rethrowAuthorityFailure(replay, error) {
	if (replay.isAuthorityFailure(error)) throw error;
}
function shouldFallbackToNewSession(error, record) {
	if (isHardReconnectFailure(error)) return false;
	const acp = extractAcpError(error);
	if (isAcpResourceNotFoundError(error) || isUnsupportedSessionLoadAcpError(acp)) return true;
	return !sessionHasAgentMessages(record) && acp?.code === -32603;
}
function isHardReconnectFailure(error) {
	return error instanceof TimeoutError || error instanceof InterruptedError;
}
function isUnsupportedSessionLoadAcpError(acp) {
	return !!acp && SESSION_LOAD_UNSUPPORTED_CODES.has(acp.code);
}
function requiresSameSession(options) {
	return options.resumePolicy === "same-session-only" || Boolean(options.record.importedFrom) || options.strictResume === true;
}
function makeSessionResumeRequiredError(params) {
	return new SessionResumeRequiredError(`Persistent ACP session ${params.record.acpSessionId} could not be resumed: ${params.reason}`, { cause: params.cause instanceof Error ? params.cause : void 0 });
}
/**
* A fresh session always receives the saved mode. A loaded or resumed session
* keeps the mode it reports unless it dropped the explicit choice: it reports
* another mode while the last mode seen before reconnect was that choice, or
* no mode was seen. A mode the agent switched to on its own is kept.
*/
function resolveModeToReplay(params) {
	const { desiredModeId, reportedModeId } = params;
	if (!desiredModeId || params.createdFreshSession) return desiredModeId;
	if (reportedModeId === void 0 || reportedModeId === desiredModeId) return;
	const observedModeId = normalizeModeId(params.originalAcpx?.current_mode_id);
	return observedModeId === void 0 || observedModeId === desiredModeId ? desiredModeId : void 0;
}
function modeReplayMetadataSnapshot(record) {
	return {
		models: advertisedModelState(record.acpx),
		configOptions: record.acpx?.config_options
	};
}
async function replayDesiredMode(params) {
	if (!params.desiredModeId) return;
	const before = modeReplayMetadataSnapshot(params.record);
	try {
		await withTimeout(params.client.setSessionMode(params.sessionId, params.desiredModeId, params.replay.authority), params.timeoutMs);
		params.replay.acknowledged = true;
		params.record.acpx = {
			...params.record.acpx,
			current_mode_id: params.desiredModeId
		};
		if (params.verbose) process.stderr.write(`[acpx] replayed desired mode ${params.desiredModeId} on ACP session ${params.sessionId} (previous ${params.previousSessionId})\n`);
		const after = modeReplayMetadataSnapshot(params.record);
		if (!params.createdFreshSession && isDeepStrictEqual(before, after)) return;
		return {
			models: after.models,
			configOptionsPresent: after.configOptions !== void 0
		};
	} catch (error) {
		rethrowAuthorityFailure(params.replay, error);
		throw new SessionModeReplayError(`Failed to replay saved session mode ${params.desiredModeId} on ACP session ${params.sessionId}: ${formatErrorMessage(error)}`, {
			cause: error instanceof Error ? error : void 0,
			retryable: true
		});
	}
}
function canReplayModel(desiredModelId, models, createdFreshSession) {
	return Boolean(desiredModelId) && (createdFreshSession || models !== void 0);
}
async function replayDesiredModel(params) {
	if (!canReplayModel(params.desiredModelId, params.models, params.createdFreshSession)) return { replayed: false };
	try {
		emitModelSupportWarning(assertRequestedModelSupported({
			requestedModel: params.desiredModelId,
			models: params.models,
			agentCommand: params.record.agentCommand,
			context: "replay"
		}), params.suppressWarnings);
		if (!params.models) return { replayed: false };
		const resolvedModelId = resolveRequestedModelId({
			requestedModel: params.desiredModelId,
			models: params.models,
			agentCommand: params.record.agentCommand
		});
		// XMD exact-model replay: a resumed session already reporting the identical saved id needs no write.
		if (!params.createdFreshSession && params.models.currentModelId === params.desiredModelId) return { replayed: false };
		const response = await withTimeout(params.client.setSessionModel(params.sessionId, params.desiredModelId, params.models, params.replay.authority), params.timeoutMs);
		params.replay.acknowledged = true;
		params.record.acpx = applyModelSelection(params.record.acpx, params.desiredModelId, response, resolvedModelId);
		const models = advertisedModelState(params.record.acpx);
		if (params.verbose) process.stderr.write(`[acpx] replayed desired model ${params.desiredModelId} on ACP session ${params.sessionId} (previous ${params.previousSessionId})\n`);
		return {
			replayed: true,
			models,
			configOptions: response?.configOptions
		};
	} catch (error) {
		rethrowAuthorityFailure(params.replay, error);
		throw new SessionModelReplayError(`Failed to replay saved session model ${params.desiredModelId} on ACP session ${params.sessionId}: ${formatErrorMessage(error)}`, {
			cause: error instanceof Error ? error : void 0,
			retryable: true
		});
	}
}
function emitModelSupportWarning(warning, suppressWarnings) {
	if (warning && !suppressWarnings) process.stderr.write(`[acpx] warning: ${warning}\n`);
}
function configReplayFailureMessage(configId, value, sessionId, error) {
	const reason = formatErrorMessage(error).trimEnd();
	return `Failed to replay saved session config option ${configId} = ${JSON.stringify(value)} on ACP session ${sessionId}: ${reason.endsWith(".") ? reason.slice(0, -1) : reason}. If the agent no longer accepts this saved value, every reconnect fails the same way until you replace it: set ${configId} to a value the agent advertises, or start a new session.`;
}
async function replayDesiredConfigOptions(params) {
	let result = { replayed: false };
	let acceptedConfigOptions = params.acceptedConfigOptions;
	const replacingKey = params.replacingKey;
	for (const [configId, value] of Object.entries(params.desiredConfigOptions)) {
		if (configId === replacingKey || acceptedConfigOptions && !acceptsSavedConfigValue(acceptedConfigOptions.find((option) => option.id === configId), value)) continue;
		try {
			const models = advertisedModelState(params.record.acpx);
			const { modelConfigId, resolvedValue } = resolveRequestedConfigOption({
				configId,
				value,
				models,
				agentCommand: params.record.agentCommand
			});
			const response = await withTimeout(params.client.setSessionConfigOption(params.sessionId, configId, value, models, params.replay.authority), params.timeoutMs);
			params.replay.acknowledged = true;
			params.record.acpx = applyConfigOptionSelection(params.record.acpx, configId, value, response, modelConfigId, resolvedValue);
			acceptedConfigOptions = params.record.acpx.config_options;
			result = {
				replayed: true,
				models: advertisedModelState(params.record.acpx)
			};
			if (params.verbose) process.stderr.write(`[acpx] replayed desired config option ${configId} on ACP session ${params.sessionId} (previous ${params.previousSessionId})\n`);
		} catch (error) {
			rethrowAuthorityFailure(params.replay, error);
			throw new SessionConfigOptionReplayError(configReplayFailureMessage(configId, value, params.sessionId, error), {
				cause: error instanceof Error ? error : void 0,
				retryable: true
			});
		}
	}
	return result;
}
function restoreOriginalSessionState(params) {
	params.record.acpSessionId = params.sessionId;
	params.record.agentSessionId = params.agentSessionId;
}
async function connectAndLoadSession(options) {
	const record = options.record;
	const client = options.client;
	assertControlAuthority(options.authority);
	// XMD verified resume: an identity-bearing load never permits replacement.
	const strictResume = options.strictResume || options.expectedAgentSessionId !== void 0;
	const sameSessionOnly = strictResume || requiresSameSession(options);
	const originalSessionId = record.acpSessionId;
	const originalAgentSessionId = record.agentSessionId;
	const originalAcpx = cloneSessionAcpxState(record.acpx);
	const desiredModeId = options.replacingMode ? void 0 : getDesiredModeId(record.acpx);
	const desiredModelId = getDesiredModelId(record.acpx);
	const desiredConfigOptions = getDesiredConfigOptions(record.acpx);
	const storedProcessAlive = isProcessAlive(record.pid);
	logReconnectAttempt(record, storedProcessAlive, Boolean(record.pid) && !storedProcessAlive, options.verbose);
	const reusingLoadedSession = client.hasReusableSession(record.acpSessionId);
	if (reusingLoadedSession) incrementPerfCounter("runtime.connect_and_load.reused_session");
	else await withTimeout(client.start(options.authority, { sessionOptions: mergeSessionOptions(options.sessionOptions, sessionOptionsFromRecord(record)) }), options.timeoutMs);
	assertControlAuthority(options.authority);
	options.onClientAvailable?.(options.activeController);
	applyLifecycleSnapshotToRecord(record, client.getAgentLifecycleSnapshot());
	record.closed = false;
	record.closedAt = void 0;
	options.onConnectedRecord?.(record);
	const loadState = await loadOrCreateRuntimeSession({
		client,
		record,
		reusingLoadedSession,
		sameSessionOnly,
		timeoutMs: options.timeoutMs,
		authority: options.authority,
		promptRecorded: options.promptRecorded,
		strictResume,
		// XMD verified resume: read the live response, not the stored assertion.
		expectedAgentSessionId: options.expectedAgentSessionId,
		onSessionReplacement: options.onSessionReplacement
	});
	const { resumed, loadError, sessionId, createdFreshSession, pendingAgentSessionId, sessionModels } = loadState;
	applyReconnectedModelState(record, sessionModels, loadState.configOptionsPresent, loadState.legacyModelMetadataPresent, createdFreshSession);
	const preferenceReplay = await replaySessionPreferences({
		client,
		record,
		createdFreshSession,
		reusingLoadedSession,
		replacingConfigOption: options.replacingConfigOption,
		sessionId,
		pendingAgentSessionId,
		originalSessionId,
		originalAgentSessionId,
		originalAcpx,
		desiredModeId,
		reportedModeId: loadState.reportedModeId,
		configOptionsPresent: loadState.configOptionsPresent,
		desiredModelId,
		desiredConfigOptions,
		sessionModels,
		timeoutMs: options.timeoutMs,
		verbose: options.verbose,
		suppressWarnings: options.suppressWarnings,
		authority: options.authority
	});
	applyReconnectedModelState(record, resolveModelsAfterReplay(preferenceReplay, sessionModels), resolveConfigOptionsPresenceAfterReplay(preferenceReplay, loadState.configOptionsPresent), loadState.legacyModelMetadataPresent, createdFreshSession);
	options.onSessionIdResolved?.(sessionId);
	return {
		reusingLoadedSession,
		sessionId,
		agentSessionId: record.agentSessionId,
		resumed,
		loadError
	};
}
function resolveModelsAfterReplay(replay, initialModels) {
	const models = resolveModeReplayModels(replay.modeMetadata, initialModels);
	if (replay.configReplay.replayed) return replay.configReplay.models ?? preserveLegacyModels(replay.modelReplay.replayed ? replay.modelReplay.models : models);
	return replay.modelReplay.replayed ? replay.modelReplay.models : models;
}
function resolveModeReplayModels(modeMetadata, initialModels) {
	return modeMetadata ? modeMetadata.models : initialModels;
}
function preserveLegacyModels(models) {
	return models && !models.configId ? models : void 0;
}
function resolveConfigOptionsPresenceAfterReplay(replay, initiallyPresent) {
	return initiallyPresent || replay.modeMetadata?.configOptionsPresent === true || replay.configReplay.replayed || replay.modelReplay.configOptions !== void 0;
}
function applyReconnectedModelState(record, sessionModels, configOptionsPresent, legacyModelMetadataPresent, createdFreshSession) {
	clearOmittedFreshSessionConfigOptions(record, createdFreshSession, configOptionsPresent);
	if (sessionModels) {
		if (legacyModelMetadataPresent && !sessionModels.configId && record.acpx) removeModelConfigOptions(record.acpx);
		syncAdvertisedModelState(record, sessionModels);
	} else clearRemovedModelState(record, legacyModelMetadataPresent || createdFreshSession);
}
function clearOmittedFreshSessionConfigOptions(record, createdFreshSession, configOptionsPresent) {
	if (createdFreshSession && !configOptionsPresent && record.acpx) delete record.acpx.config_options;
}
function clearRemovedModelState(record, shouldClear) {
	if (shouldClear && record.acpx) clearAdvertisedModelState(record.acpx);
}
function logReconnectAttempt(record, storedProcessAlive, shouldReconnect, verbose) {
	if (!verbose) return;
	if (storedProcessAlive) {
		process.stderr.write(`[acpx] saved session pid ${record.pid} is running; reconnecting to saved ACP session\n`);
		return;
	}
	if (shouldReconnect) process.stderr.write(`[acpx] saved session pid ${record.pid} is dead; respawning agent and attempting session reconnect\n`);
}
function replacesModel(replacingConfigOption, models, originalAcpx) {
	const key = replacingConfigOption?.key;
	return key !== void 0 && (key === "model" || key === models?.configId || key === advertisedModelState(originalAcpx)?.configId);
}
function acceptsSavedConfigValue(option, value) {
	if (!option || option.type !== "select") return false;
	return option.currentValue === value || option.options.some((entry) => "options" in entry ? entry.options.some((choice) => choice.value === value) : entry.value === value);
}
function resolveReplacingConfigOptionId(replacement, record) {
	return replacement?.resolve?.(record) ?? replacement?.key;
}
function replayCatalog(params, modeMetadata, modelReplay) {
	return modelReplay.configOptions ?? (params.configOptionsPresent || modeMetadata?.configOptionsPresent ? params.record.acpx?.config_options : void 0);
}
function isSpeedReplacement(key) {
	return key === "fast-mode" || key === "ultrafast-mode";
}
function configForReplay(params, modelReplay, modeMetadata, replacingModel) {
	const replacingKey = replacingModel ? void 0 : resolveReplacingConfigOptionId(params.replacingConfigOption, params.record);
	const liveOptions = replayCatalog(params, modeMetadata, modelReplay);
	// XMD bridged codex speed: a reopen replays preferences before the record is refreshed, so
	// the live answer and the saved record state the dialect through one reader (#1834).
	const dialect = codexConfigDialect(params.client.initializeResult);
	const original = params.originalAcpx ?? {};
	return {
		replacingKey,
		...codexSpeedForReplay(dialect, replacingModel ? void 0 : liveOptions, params.desiredConfigOptions, {
			previous: original.config_options,
			pending: original.pending_codex_speed,
			// XMD bridged codex speed: the saved record states its own dialect.
			previousDialect: codexConfigDialect({ agentInfo: params.record.agentInfo, _meta: params.record.initializeMeta }),
			replacingSpeed: isSpeedReplacement(replacingKey),
			modelAcknowledged: replacingModel || modelReplay.configOptions !== void 0
		})
	};
}
async function replaySessionPreferences(params) {
	if (params.reusingLoadedSession) return {
		modelReplay: { replayed: false },
		configReplay: { replayed: false }
	};
	let modelReplay = { replayed: false };
	let configReplay = { replayed: false };
	let modeMetadata;
	const replay = createReplayState(params.authority);
	try {
		assertControlAuthority(replay.authority);
		modeMetadata = await replayDesiredMode({
			client: params.client,
			record: params.record,
			sessionId: params.sessionId,
			desiredModeId: resolveModeToReplay(params),
			createdFreshSession: params.createdFreshSession,
			replay,
			previousSessionId: params.originalSessionId,
			timeoutMs: params.timeoutMs,
			verbose: params.verbose
		});
		const effectiveModels = resolveModeReplayModels(modeMetadata, params.sessionModels);
		const replacingModel = replacesModel(params.replacingConfigOption, effectiveModels, params.originalAcpx);
		modelReplay = await replayDesiredModel({
			client: params.client,
			sessionId: params.sessionId,
			desiredModelId: replacingModel ? void 0 : params.desiredModelId,
			replay,
			previousSessionId: params.originalSessionId,
			record: params.record,
			models: effectiveModels,
			createdFreshSession: params.createdFreshSession,
			timeoutMs: params.timeoutMs,
			verbose: params.verbose,
			suppressWarnings: params.suppressWarnings
		});
		const config = configForReplay(params, modelReplay, modeMetadata, replacingModel);
		configReplay = await replayDesiredConfigOptions({
			client: params.client,
			record: params.record,
			sessionId: params.sessionId,
			desiredConfigOptions: replacingModel ? {} : config.desired,
			replay,
			acceptedConfigOptions: modelReplay.configOptions,
			replacingKey: config.replacingKey,
			previousSessionId: params.originalSessionId,
			timeoutMs: params.timeoutMs,
			verbose: params.verbose
		});
		reconcileReplayOptions(params.record, config);
	} catch (error) {
		settleFailedReplay(params, replay, error);
		if (params.verbose) process.stderr.write(`[acpx] ${formatErrorMessage(error)}\n`);
		throw error;
	}
	params.record.acpSessionId = params.sessionId;
	params.record.agentSessionId = params.pendingAgentSessionId;
	return {
		modelReplay,
		configReplay,
		modeMetadata
	};
}
function deferredSpeedKey(deferred, fastDisable) {
	if (fastDisable || deferred["fast-mode"] === "on") return "fast-mode";
	if (deferred["ultrafast-mode"] !== void 0) return "ultrafast-mode";
	return "selector";
}
function reconcileReplayOptions(record, { deferred, retireSpeedToggle, pendingFastDisable }) {
	if (retireSpeedToggle && record.acpx) {
		delete record.acpx.pending_codex_speed;
		clearDesiredConfigOption(record.acpx, "fast-mode");
		clearDesiredConfigOption(record.acpx, "ultrafast-mode");
	}
	if (deferred && record.acpx) {
		clearDesiredConfigOption(record.acpx, "fast-mode");
		clearDesiredConfigOption(record.acpx, "ultrafast-mode");
		record.acpx.pending_codex_speed = deferredSpeedKey(deferred, pendingFastDisable);
		record.acpx.desired_config_options = {
			...record.acpx.desired_config_options,
			...deferred
		};
	}
}
function settleFailedReplay(params, replay, error) {
	if (replay.isAuthorityFailure(error) && replay.acknowledged) {
		params.record.acpSessionId = params.sessionId;
		params.record.agentSessionId = params.pendingAgentSessionId;
	} else {
		restoreOriginalSessionState({
			record: params.record,
			sessionId: params.originalSessionId,
			agentSessionId: params.originalAgentSessionId
		});
		params.record.acpx = cloneSessionAcpxState(params.originalAcpx);
	}
}
async function loadOrCreateRuntimeSession(params) {
	if (params.reusingLoadedSession) return {
		sessionId: params.record.acpSessionId,
		pendingAgentSessionId: params.record.agentSessionId,
		sessionModels: void 0,
		configOptionsPresent: false,
		legacyModelMetadataPresent: false,
		resumed: true,
		createdFreshSession: false
	};
	if (isOpenClawAcpAgent(params.record.agentCommand, params.record.agentArgv, params.client.initializeResult?.agentInfo?.name)) return await loadRuntimeSession({
		...params,
		sameSessionOnly: true,
		strictResume: true
	}, true);
	if (params.client.supportsResumeSession()) return await loadRuntimeSession(params, true);
	if (params.client.supportsLoadSession()) return await loadRuntimeSession(params, false);
	if (params.sameSessionOnly) throw makeSessionResumeRequiredError({
		record: params.record,
		reason: "agent does not support session/resume or session/load"
	});
	return await createFreshRuntimeSession(params.client, params.record, params.timeoutMs, params.authority, params.onSessionReplacement);
}
async function loadRuntimeSession(params, resume) {
	// XMD verified resume: separate the protocol failure from the identity refusal.
	let loadResult;
	try {
		loadResult = await withTimeout(resume ? params.client.resumeSession(params.record.acpSessionId, params.record.cwd, params.authority) : params.client.loadSessionWithOptions(params.record.acpSessionId, params.record.cwd, {
			suppressReplayUpdates: true,
			...params.authority ? { authority: params.authority } : {}
		}), params.timeoutMs);
	} catch (error) {
		rethrowCancelledLoad(error, params.authority);
		return await recoverRuntimeSessionLoadFailure(params, error);
	}
	// XMD verified resume: omission must not inherit the record's old identity.
	if (params.expectedAgentSessionId !== void 0 && loadResult.agentSessionId !== params.expectedAgentSessionId) {
		throw Object.assign(new Error(loadResult.agentSessionId === void 0 ? "The provider did not confirm the retained native conversation." : "The provider reopened a different native conversation."), { detailCode: "NATIVE_SESSION_IDENTITY_UNAVAILABLE" });
	}
	reconcileAgentSessionId(params.record, loadResult.agentSessionId);
	applyConfigOptionsToRecord(params.record, loadResult);
	return {
		sessionId: params.record.acpSessionId,
		pendingAgentSessionId: params.record.agentSessionId,
		sessionModels: loadResult.models,
		configOptionsPresent: loadResult.configOptionsPresent,
		legacyModelMetadataPresent: loadResult.legacyModelMetadataPresent,
		reportedModeId: loadResult.currentModeId,
		resumed: true,
		createdFreshSession: false
	};
}
function rethrowCancelledLoad(error, authority) {
	const signal = authority?.signal;
	if (signal?.aborted && (error instanceof AgentDisconnectedError || error === signal.reason)) throw signal.reason;
}
async function recoverRuntimeSessionLoadFailure(params, error) {
	const loadError = formatErrorMessage(error);
	if (!canRecoverLoadWithFreshSession(params, error)) {
		if (params.sameSessionOnly) throw makeSessionResumeRequiredError({
			record: params.record,
			reason: loadError,
			cause: error
		});
		throw error;
	}
	return {
		...await createFreshRuntimeSession(params.client, params.record, params.timeoutMs, params.authority, params.onSessionReplacement),
		loadError
	};
}
function canRecoverLoadWithFreshSession(params, error) {
	if (params.strictResume) return false;
	if (!params.sameSessionOnly) return shouldFallbackToNewSession(error, params.record);
	const code = extractAcpError(error)?.code;
	return isUnpromptedNewSession(params.record, params.promptRecorded) && (code === -32603 || code === -32002);
}
function isUnpromptedNewSession(record, promptRecorded = false) {
	return record.acpx?.session_origin === "new" && !record.importedFrom && !sessionHasAgentMessages(record) && !record.messages.includes("Resume") && (promptRecorded ? sessionHasAtMostOneUserMessage(record) : !sessionHasUserMessages(record));
}
async function createFreshRuntimeSession(client, record, timeoutMs, authority, onSessionReplacement) {
	onSessionReplacement?.();
	const createdSession = await withTimeout(client.createSession(record.cwd, authority), timeoutMs);
	onSessionReplacement?.(createdSession.sessionId);
	record.acpx = {
		...record.acpx,
		session_origin: "new"
	};
	applyConfigOptionsToRecord(record, createdSession);
	return {
		sessionId: createdSession.sessionId,
		pendingAgentSessionId: createdSession.agentSessionId,
		sessionModels: createdSession.models,
		configOptionsPresent: createdSession.configOptionsPresent,
		legacyModelMetadataPresent: createdSession.legacyModelMetadataPresent,
		resumed: false,
		createdFreshSession: true
	};
}
// src/runtime/engine/connected-session.ts
function createActiveSessionController(params) {
	const getActiveSessionId = () => params.getActiveSessionId();
	return {
		hasActivePrompt: () => params.client.hasActivePrompt(),
		requestCancelActivePrompt: async () => await params.client.requestCancelActivePrompt(),
		setSessionMode: async (modeId) => {
			await params.client.setSessionMode(getActiveSessionId(), modeId);
		},
		setSessionModel: async (modelId) => {
			const models = advertisedModelState(params.record.acpx);
			const response = await params.client.setSessionModel(getActiveSessionId(), modelId, models);
			applyConfigOptionsToRecord(params.record, response);
			return response;
		},
		setSessionConfigOption: async (configId, value) => {
			return await params.client.setSessionConfigOption(getActiveSessionId(), configId, value, advertisedModelState(params.record.acpx));
		}
	};
}
async function withConnectedSession(options) {
	const record = await options.loadRecord(options.sessionRecordId);
	assertControlAuthority(options.authority);
	const clientOptions = {
		agentCommand: record.agentCommand,
		agentArgv: record.agentArgv,
		cwd: absolutePath(record.cwd),
		mcpServers: options.mcpServers,
		permissionMode: options.permissionMode ?? "approve-reads",
		nonInteractivePermissions: options.nonInteractivePermissions,
		permissionPolicy: options.permissionPolicy,
		onPermissionRequest: options.onPermissionRequest,
		...options.agentProcessEnvironment,
		authCredentials: options.authCredentials,
		authPolicy: options.authPolicy,
		fs: options.fs,
		terminal: options.terminal,
		elicitationModes: options.elicitationModes,
		verbose: options.verbose,
		sessionOptions: sessionOptionsFromRecord(record)
	};
	const client = options.createClient?.(clientOptions) ?? new AcpClient(clientOptions);
	let activeSessionIdForControl = record.acpSessionId;
	let notifiedClientAvailable = false;
	let retained = false;
	const activeController = createActiveSessionController({
		client,
		record,
		getActiveSessionId: () => activeSessionIdForControl
	});
	try {
		const result = await withInterrupt(async () => {
			const { sessionId, resumed, loadError } = await connectAndLoadSession({
				client,
				record,
				resumePolicy: options.resumePolicy,
				strictResume: options.strictResume,
				// XMD verified resume: apply the same check on cold configuration.
				expectedAgentSessionId: options.expectedAgentSessionId,
				replacingMode: options.replacingMode,
				replacingConfigOption: options.replacingConfigOption,
				authority: options.authority,
				timeoutMs: options.timeoutMs,
				verbose: options.verbose,
				activeController,
				onClientAvailable: (controller) => {
					options.onClientAvailable?.(controller);
					notifiedClientAvailable = true;
				},
				onConnectedRecord: options.onConnectedRecord,
				onSessionIdResolved: (sessionIdValue) => {
					activeSessionIdForControl = sessionIdValue;
				}
			});
			assertControlAuthority(options.authority);
			const value = await options.run({
				record,
				client,
				activeController,
				sessionId,
				resumed,
				loadError
			});
			const now = isoNow$1();
			record.lastUsedAt = now;
			record.closed = false;
			record.closedAt = void 0;
			applyInitializeResultToRecord(record, client.initializeResult);
			applyLifecycleSnapshotToRecord(record, client.getAgentLifecycleSnapshot());
			await options.saveRecord(record);
			return {
				value,
				record,
				resumed,
				loadError
			};
		}, async () => {
			if (options.onInterrupt) await options.onInterrupt({
				client,
				record
			});
			else await client.cancelActivePrompt(2500);
			applyLifecycleSnapshotToRecord(record, client.getAgentLifecycleSnapshot());
			record.lastUsedAt = isoNow$1();
			await options.saveRecord(record).catch(() => {});
			await client.close();
		});
		retained = await options.retainConnection?.() === true;
		return result;
	} finally {
		if (notifiedClientAvailable) options.onClientClosed?.();
		if (!retained) {
			await client.close();
			applyLifecycleSnapshotToRecord(record, client.getAgentLifecycleSnapshot());
			await options.saveRecord(record).catch(() => {});
		}
	}
}
// src/session/execution/prompt-runner.ts
function buildDirectConnectedSessionOptions(options, run) {
	return {
		sessionRecordId: options.sessionRecordId,
		replacingMode: options.replacingMode,
		replacingConfigOption: options.replacingConfigOption,
		loadRecord: resolveSessionRecord,
		saveRecord: writeSessionRecord,
		mcpServers: options.mcpServers,
		nonInteractivePermissions: options.nonInteractivePermissions,
		agentProcessEnvironment: options.agentProcessEnvironment,
		authCredentials: options.authCredentials,
		authPolicy: options.authPolicy,
		fs: options.fs,
		terminal: options.terminal,
		timeoutMs: options.timeoutMs,
		verbose: options.verbose,
		onClientAvailable: options.onClientAvailable,
		onClientClosed: options.onClientClosed,
		run
	};
}
function toSessionMutationResult(result) {
	return {
		record: result.record,
		resumed: result.resumed,
		loadError: result.loadError
	};
}
async function withOwnedDirectSession(options) {
	const waiting = new AbortController();
	const timeoutMs = options.timeoutMs;
	const timer = timeoutMs != null && timeoutMs > 0 ? setTimeout(() => waiting.abort(new TimeoutError(timeoutMs)), timeoutMs) : void 0;
	let ownership;
	let recordId;
	try {
		recordId = (await options.loadRecord(options.sessionRecordId)).acpxRecordId;
		ownership = await acquireSessionTurn(recordId, waiting.signal);
	} catch (error) {
		waiting.signal.throwIfAborted();
		throw error;
	} finally {
		clearTimeout(timer);
	}
	try {
		return await withConnectedSession({
			...options,
			sessionRecordId: recordId
		});
	} finally {
		await ownership[Symbol.asyncDispose]();
	}
}
async function runSessionSetModeDirect(options) {
	return toSessionMutationResult(await withOwnedDirectSession(buildDirectConnectedSessionOptions({
		...options,
		replacingMode: true
	}, async ({ client, sessionId, record }) => {
		await withTimeout(client.setSessionMode(sessionId, options.modeId), options.timeoutMs);
		setDesiredModeId(record, options.modeId);
	})));
}
async function runSessionSetModelDirect(options) {
	const result = await withOwnedDirectSession(buildDirectConnectedSessionOptions({
		...options,
		replacingConfigOption: { key: "model" }
	}, async ({ client, sessionId, record }) => {
		const models = advertisedModelState(record.acpx);
		const resolvedModelId = resolveRequestedModelId({
			requestedModel: options.modelId,
			models,
			agentCommand: record.agentCommand
		});
		const response = await withTimeout(client.setSessionModel(sessionId, options.modelId, models), options.timeoutMs);
		record.acpx = applyModelSelection(record.acpx, options.modelId, response, resolvedModelId);
		return response;
	}));
	return {
		...toSessionMutationResult(result),
		response: result.value
	};
}
async function runSessionSetConfigOptionDirect(options) {
	const result = await withOwnedDirectSession(buildDirectConnectedSessionOptions({
		...options,
		replacingConfigOption: { key: options.configId }
	}, async ({ client, sessionId, record }) => {
		const models = advertisedModelState(record.acpx);
		const value = modelSelectorValue({
			configId: options.configId,
			value: options.value,
			modelConfigId: models?.configId,
			normalizeModelSelector: options.normalizeModelSelector
		});
		const { modelConfigId, resolvedValue } = resolveRequestedConfigOption({
			configId: options.configId,
			value,
			models,
			agentCommand: record.agentCommand
		});
		const response = await withTimeout(client.setSessionConfigOption(sessionId, options.configId, value, models), options.timeoutMs);
		record.acpx = applyConfigOptionSelection(record.acpx, options.configId, value, response, modelConfigId, resolvedValue);
		return response;
	}));
	return {
		record: result.record,
		response: result.value,
		resumed: result.resumed,
		loadError: result.loadError
	};
}
// src/session/execution/windows-process-command.ts
function skipSeparators(value) {
	return value.replace(/^[ \t]+/u, "");
}
function readQuote(commandLine, state, executable) {
	if (!executable && state.quoted && commandLine[state.index + 1] === "\"") {
		state.value += "\"";
		state.index += 2;
	} else {
		state.quoted = !state.quoted;
		state.index += 1;
	}
}
function readBackslashes(commandLine, state, executable) {
	const start = state.index;
	while (commandLine[state.index] === "\\") state.index += 1;
	const count = state.index - start;
	if (executable || commandLine[state.index] !== "\"") state.value += "\\".repeat(count);
	else {
		state.value += "\\".repeat(Math.floor(count / 2));
		if (count % 2 === 1) {
			state.value += "\"";
			state.index += 1;
		} else readQuote(commandLine, state, false);
	}
}
function readArgument(commandLine, start, executable) {
	const state = {
		value: "",
		index: start,
		quoted: false
	};
	while (state.index < commandLine.length) {
		const char = commandLine[state.index];
		if (!state.quoted && /[ \t]/u.test(char)) break;
		if (char === "\\") readBackslashes(commandLine, state, executable);
		else if (char === "\"") readQuote(commandLine, state, executable);
		else {
			state.value += char;
			state.index += 1;
		}
	}
	return state.quoted ? void 0 : state;
}
function readBatchCommand(commandLine) {
	const body = commandLine.match(/^[ \t]+\/d[ \t]+\/s[ \t]+\/c[ \t]+"([\s\S]*)"$/iu)?.[1];
	if (!body) return;
	return readBatchExecutable(body);
}
function readBatchExecutable(body) {
	let command = "";
	for (let index = 0; index < body.length; index += 1) {
		const char = body[index];
		if (char === "^") {
			index += 1;
			if (index === body.length) return;
			command += body[index];
		} else if (/[ \t]/u.test(char)) break;
		else if (/["\r\n]/u.test(char)) return;
		else command += char;
	}
	return /\.(?:cmd|bat)$/iu.test(command) ? command : void 0;
}
/** Decode process observations, not saved command identities or POSIX launch strings. */
function splitWindowsProcessCommandLine(commandLine) {
	const line = skipSeparators(commandLine);
	const executable = readArgument(line, 0, true);
	if (!executable?.value) return [];
	const argv = [executable.value];
	if (path.win32.basename(executable.value).toLowerCase() === "cmd.exe") {
		const batch = readBatchCommand(line.slice(executable.index));
		return batch ? [...argv, batch] : argv;
	}
	let rest = skipSeparators(line.slice(executable.index));
	while (rest) {
		const argument = readArgument(rest, 0, false);
		if (!argument) return [];
		argv.push(argument.value);
		rest = skipSeparators(rest.slice(argument.index));
	}
	return argv;
}
// src/session/execution/session-control.ts
async function cancelSessionPrompt(options) {
	const cancelled = await tryCancelOnRunningOwner(options);
	return {
		sessionId: options.sessionId,
		cancelled: cancelled === true
	};
}
/**
* Dispatches the mode change to a running queue owner. Returns `undefined`
* when no owner holds the session, leaving the direct-connection decision to
* the caller.
*
* An owner advertising `persistsControlState` saves the accepted state itself.
* Only the older caller-save path still reloads and rewrites the record here,
* which is not serialized against another process doing the same.
*/
async function setSessionModeOnOwner(options) {
	const submittedToOwner = await trySetModeOnRunningOwner(options.sessionId, options.modeId, options.timeoutMs, options.verbose, options.assertDispatch);
	if (!submittedToOwner?.value) return;
	const record = await resolveSessionRecord(options.sessionId);
	if (!submittedToOwner.persistsControlState) {
		setDesiredModeId(record, options.modeId);
		await writeSessionRecord(record);
	}
	return {
		record,
		resumed: false
	};
}
async function setSessionMode(options) {
	const onOwner = await setSessionModeOnOwner(options);
	if (onOwner) return onOwner;
	return await runSessionSetModeDirect({
		...options,
		sessionRecordId: options.sessionId
	});
}
/** Owner-only counterpart of {@link setSessionMode} for the model control. */
async function setSessionModelOnOwner(options) {
	const submittedToOwner = await trySetModelOnRunningOwner(options.sessionId, options.modelId, options.timeoutMs, options.verbose, options.assertDispatch);
	if (!submittedToOwner) return;
	const record = await resolveSessionRecord(options.sessionId);
	if (!submittedToOwner.persistsControlState) {
		record.acpx = applyModelSelection(record.acpx, options.modelId, submittedToOwner.value.response, resolveRequestedModelId({
			requestedModel: options.modelId,
			models: advertisedModelState(record.acpx),
			agentCommand: record.agentCommand
		}));
		await writeSessionRecord(record);
	}
	return {
		record,
		response: submittedToOwner.value.response,
		resumed: false
	};
}
async function setSessionModel(options) {
	const onOwner = await setSessionModelOnOwner(options);
	if (onOwner) return onOwner;
	return await runSessionSetModelDirect({
		...options,
		sessionRecordId: options.sessionId
	});
}
/** Owner-only counterpart of {@link setSessionMode} for the config option control. */
async function setSessionConfigOptionOnOwner(options) {
	const ownerResponse = await trySetConfigOptionOnRunningOwner(options.sessionId, options.configId, options.value, options.timeoutMs, options.verbose, options.assertDispatch, options.normalizeModelSelector);
	if (!ownerResponse) return;
	const record = await resolveSessionRecord(options.sessionId);
	if (!ownerResponse.persistsControlState) {
		const models = advertisedModelState(record.acpx);
		const { modelConfigId, resolvedValue } = resolveRequestedConfigOption({
			configId: options.configId,
			value: options.value,
			models,
			agentCommand: record.agentCommand
		});
		record.acpx = applyConfigOptionSelection(record.acpx, options.configId, options.value, ownerResponse.value, modelConfigId, resolvedValue);
		await writeSessionRecord(record);
	}
	return {
		record,
		response: ownerResponse.value,
		resumed: false
	};
}
async function setSessionConfigOption(options) {
	const onOwner = await setSessionConfigOptionOnOwner(options);
	if (onOwner) return onOwner;
	return await runSessionSetConfigOptionDirect({
		...options,
		sessionRecordId: options.sessionId
	});
}
function firstAgentCommandToken(command, argv) {
	if (argv) return argv[0] || void 0;
	try {
		return splitCommandLine(command).command || void 0;
	} catch {
		return;
	}
}
async function isLikelyMatchingProcess(pid, record) {
	const expectedToken = firstAgentCommandToken(record.agentCommand, record.agentArgv);
	if (!expectedToken) return false;
	const argv = await readProcessArgv(pid);
	if (argv.length === 0) return false;
	const executableBase = path.basename(argv[0]);
	const expectedBase = path.basename(expectedToken);
	return executableBase === expectedBase || argv.some((entry) => path.basename(entry) === expectedBase);
}
async function readProcessArgv(pid) {
	const procArgv = await readProcCmdline(pid);
	if (procArgv) return procArgv;
	return splitCommandLineLike(process.platform === "win32" ? await readWindowsCommandLine(pid) : await readPosixCommandLine(pid));
}
async function readProcCmdline(pid) {
	try {
		return (await fs$1.readFile(`/proc/${pid}/cmdline`, "utf8")).split("\0").map((entry) => entry.trim()).filter((entry) => entry.length > 0);
	} catch {
		return;
	}
}
async function readPosixCommandLine(pid) {
	try {
		return (await runTimedExecFile("ps", [
			"-p",
			String(pid),
			"-o",
			"command="
		])).trim() || void 0;
	} catch {
		return;
	}
}
async function readWindowsCommandLine(pid) {
	try {
		return (await runTimedExecFile("powershell.exe", [
			"-NoProfile",
			"-NonInteractive",
			"-Command",
			`(Get-CimInstance Win32_Process -Filter "ProcessId = ${pid}").CommandLine`
		], { windowsHide: true })).replace(/\r?\n$/u, "") || void 0;
	} catch {
		return;
	}
}
function splitCommandLineLike(commandLine, platform = process.platform) {
	if (!commandLine) return [];
	if (platform === "win32") return splitWindowsProcessCommandLine(commandLine);
	try {
		const parsed = splitCommandLine(commandLine);
		return [parsed.command, ...parsed.args];
	} catch {
		return commandLine.split(/\s+/u).map((entry) => entry.trim()).filter((entry) => entry.length > 0);
	}
}
const sessionControlTestInternals = {
	firstAgentCommandToken,
	splitCommandLineLike
};
async function closeSession(sessionId) {
	const record = await resolveSessionRecord(sessionId);
	let selectedOwner;
	await tryCloseSessionOnRunningOwner({
		sessionId: record.acpxRecordId,
		onOwnerSelected: (owner) => {
			selectedOwner = owner;
		}
	}).catch(() => {});
	if (selectedOwner) await terminateQueueOwnerForSession(record.acpxRecordId, selectedOwner);
	if (record.pid != null && isProcessAlive(record.pid) && await isLikelyMatchingProcess(record.pid, record)) await terminateProcess(record.pid);
	const ownership = await acquireSessionTurn(record.acpxRecordId);
	try {
		const current = await resolveSessionRecord(record.acpxRecordId);
		current.pid = void 0;
		current.closed = true;
		current.closedAt = isoNow$1();
		await writeSessionRecord(current);
		return current;
	} finally {
		await ownership[Symbol.asyncDispose]();
	}
}
// src/session/execution/session-management.ts
async function createSessionRecordWithClient(client, options, resumedRecordId) {
	const cwd = absolutePath(options.cwd);
	await withTimeout(client.start({ signal: options.signal }), options.timeoutMs);
	assertControlAuthority({ signal: options.signal });
	const createdState = options.resumeSessionId ? await resumeSessionRecordWithClient(client, options, cwd) : await createFreshSessionState(client, options, cwd);
	const { sessionId, agentSessionId } = createdState;
	assertControlAuthority({ signal: options.signal });
	const lifecycle = client.getAgentLifecycleSnapshot();
	const record = {
		...createInitialSessionRecord({
			recordId: resumedRecordId ?? randomUUID(),
			sessionId,
			agentSessionId,
			sessionOrigin: options.resumeSessionId ? "resume" : "new",
			agentCommand: options.agentCommand,
			agentArgv: options.agentArgv,
			cwd,
			name: normalizeName(options.name)
		}),
		lastRequestId: void 0,
		pid: lifecycle.running ? lifecycle.pid : void 0,
		agentStartedAt: lifecycle.startedAt,
		protocolVersion: client.initializeResult?.protocolVersion,
		agentCapabilities: client.initializeResult?.agentCapabilities
	};
	persistSessionOptions(record, options.sessionOptions);
	applyConfigOptionsToRecord(record, createdState.sessionResult);
	applyInitialModelSelection(record, createdState.sessionResult.models, createdState.modelApplication);
	await configureCreatedSession(client, options, record, createdState.modelApplication.applied);
	assertControlAuthority({ signal: options.signal });
	await writeSessionRecord(record);
	assertControlAuthority({ signal: options.signal });
	return record;
}
async function configureCreatedSession(client, options, record, modelApplied) {
	const configured = await applySessionConfigOptions({
		client,
		sessionId: record.acpSessionId,
		agentCommand: options.agentCommand,
		getState: () => record.acpx,
		setState: (state) => {
			record.acpx = state;
		},
		configOptions: options.configOptions,
		timeoutMs: options.timeoutMs,
		authority: { signal: options.signal }
	});
	record.acpx = configured.state;
	options.onSessionConfigured?.(describeSessionConfiguration({
		requestedModel: options.sessionOptions?.model,
		modelApplied,
		state: record.acpx,
		selections: configured.selections
	}));
}
async function createFreshSessionState(client, options, cwd) {
	const createdSession = await withTimeout(client.createSession(cwd, { signal: options.signal }), options.timeoutMs);
	assertControlAuthority({ signal: options.signal });
	const modelApplication = await applyRequestedModelIfAdvertised({
		client,
		sessionId: createdSession.sessionId,
		requestedModel: options.sessionOptions?.model,
		models: createdSession.models,
		agentCommand: options.agentCommand,
		timeoutMs: options.timeoutMs,
		onWarning: options.onModelWarning,
		authority: { signal: options.signal }
	});
	return {
		sessionId: createdSession.sessionId,
		agentSessionId: normalizeAgentSessionId(createdSession.agentSessionId),
		sessionResult: createdSession,
		modelApplication
	};
}
async function resumeSessionRecordWithClient(client, options, cwd) {
	if (!options.resumeSessionId) throw new Error("resumeSessionId is required");
	const resumeMethod = client.supportsResumeSession() ? "session/resume" : client.supportsLoadSession() ? "session/load" : void 0;
	if (!resumeMethod) throw new Error(`Agent command "${options.agentCommand}" does not support session/resume or session/load; cannot resume session ${options.resumeSessionId}`);
	try {
		const resumedSession = await withTimeout(resumeMethod === "session/resume" ? client.resumeSession(options.resumeSessionId, cwd, { signal: options.signal }) : client.loadSessionWithOptions(options.resumeSessionId, cwd, { authority: { signal: options.signal } }), options.timeoutMs);
		const sessionModels = resumedSession.models;
		assertControlAuthority({ signal: options.signal });
		const modelApplication = await applyRequestedModelIfAdvertised({
			client,
			sessionId: options.resumeSessionId,
			requestedModel: options.sessionOptions?.model,
			models: sessionModels,
			agentCommand: options.agentCommand,
			timeoutMs: options.timeoutMs,
			onWarning: options.onModelWarning,
			authority: { signal: options.signal }
		});
		return {
			sessionId: options.resumeSessionId,
			agentSessionId: normalizeAgentSessionId(resumedSession.agentSessionId),
			sessionResult: resumedSession,
			modelApplication
		};
	} catch (error) {
		throw new Error(`Failed to resume ACP session ${options.resumeSessionId}: ${formatErrorMessage(error)}`, { cause: error });
	}
}
async function createSessionWithClient(options) {
	assertControlAuthority({ signal: options.signal });
	let resumedRecordId;
	if (options.resumeSessionId) {
		const resumedRecord = await readSessionRecord(options.resumeSessionId);
		assertControlAuthority({ signal: options.signal });
		if (resumedRecord && resumedRecord.agentCommand === options.agentCommand) {
			resumedRecordId = resumedRecord.acpxRecordId;
			if (!resumedRecord.closed) await closeSession(resumedRecord.acpxRecordId);
			options = {
				...options,
				resumeSessionId: resumedRecord.acpSessionId
			};
			assertControlAuthority({ signal: options.signal });
		}
	}
	const client = new AcpClient({
		agentCommand: options.agentCommand,
		agentArgv: options.agentArgv,
		cwd: absolutePath(options.cwd),
		mcpServers: options.mcpServers,
		permissionMode: options.permissionMode,
		nonInteractivePermissions: options.nonInteractivePermissions,
		permissionPolicy: options.permissionPolicy,
		...options.agentProcessEnvironment,
		authCredentials: options.authCredentials,
		authPolicy: options.authPolicy,
		fs: options.fs,
		terminal: options.terminal,
		verbose: options.verbose,
		sessionOptions: options.sessionOptions
	});
	const closeOwnedClient = ownDirectClient(client, options.signal);
	try {
		const create = async () => {
			assertControlAuthority({ signal: options.signal });
			const record = await createSessionRecordWithClient(client, options, resumedRecordId);
			assertControlAuthority({ signal: options.signal });
			return record;
		};
		return {
			record: options.handleProcessInterrupts === false ? await create() : await withInterrupt(create, async () => {
				await closeOwnedClient();
			}),
			client
		};
	} catch (error) {
		await closeOwnedClient();
		throw directExecutionError(error, options.signal);
	} finally {
		closeOwnedClient.release();
	}
}
async function createSession(options) {
	const { record, client } = await createSessionWithClient(options);
	try {
		return record;
	} finally {
		await client.close();
		applyLifecycleSnapshotToRecord(record, client.getAgentLifecycleSnapshot());
		await writeSessionRecord(record);
	}
}
async function listAgentSessions(options) {
	const client = new AcpClient({
		agentCommand: options.agentCommand,
		agentArgv: options.agentArgv,
		cwd: absolutePath(options.cwd),
		mcpServers: options.mcpServers,
		permissionMode: options.permissionMode,
		nonInteractivePermissions: options.nonInteractivePermissions,
		permissionPolicy: options.permissionPolicy,
		...options.agentProcessEnvironment,
		authCredentials: options.authCredentials,
		authPolicy: options.authPolicy,
		fs: options.fs,
		terminal: options.terminal,
		verbose: options.verbose
	});
	try {
		return await withInterrupt(async () => {
			await withTimeout(client.start(), options.timeoutMs);
			if (!client.supportsListSessions()) return;
			const cwd = options.filterCwd ? absolutePath(options.filterCwd) : void 0;
			const response = await withTimeout(client.listSessions({
				...cwd ? { cwd } : {},
				...options.cursor ? { cursor: options.cursor } : {}
			}), options.timeoutMs);
			return {
				_meta: response._meta,
				source: "agent",
				sessions: response.sessions,
				cursor: options.cursor,
				cwd,
				nextCursor: response.nextCursor
			};
		}, async () => {
			await client.close();
		});
	} finally {
		await client.close();
	}
}
async function ensureSession(options) {
	const cwd = absolutePath(options.cwd);
	const ownership = await acquireSessionScope({
		agentCommand: options.agentCommand,
		cwd,
		name: normalizeName(options.name)
	}, options.signal);
	try {
		return await ensureSessionWithOwnership(options, cwd);
	} finally {
		await ownership[Symbol.asyncDispose]();
	}
}
async function ensureSessionWithOwnership(options, cwd) {
	assertControlAuthority({ signal: options.signal });
	const gitRoot = findGitRepositoryRoot(cwd);
	const walkBoundary = options.walkBoundary ?? gitRoot ?? cwd;
	const existing = await findSessionByDirectoryWalk({
		agentCommand: options.agentCommand,
		cwd,
		name: options.name,
		boundary: walkBoundary
	});
	if (existing) {
		const requestedModel = options.sessionOptions?.model;
		if (requestedModel && options.applyModelOnReuse !== false) return {
			record: (await setSessionModel({
				sessionId: existing.acpxRecordId,
				modelId: requestedModel,
				mcpServers: options.mcpServers,
				nonInteractivePermissions: options.nonInteractivePermissions,
				agentProcessEnvironment: options.agentProcessEnvironment,
				authCredentials: options.authCredentials,
				authPolicy: options.authPolicy,
				fs: options.fs,
				terminal: options.terminal,
				timeoutMs: options.timeoutMs,
				verbose: options.verbose
			})).record,
			created: false
		};
		return {
			record: existing,
			created: false
		};
	}
	return {
		record: await createSession({
			signal: options.signal,
			handleProcessInterrupts: options.handleProcessInterrupts,
			agentCommand: options.agentCommand,
			agentArgv: options.agentArgv,
			cwd,
			name: options.name,
			resumeSessionId: options.resumeSessionId,
			mcpServers: options.mcpServers,
			permissionMode: options.permissionMode,
			nonInteractivePermissions: options.nonInteractivePermissions,
			permissionPolicy: options.permissionPolicy,
			agentProcessEnvironment: options.agentProcessEnvironment,
			authCredentials: options.authCredentials,
			authPolicy: options.authPolicy,
			fs: options.fs,
			terminal: options.terminal,
			timeoutMs: options.timeoutMs,
			verbose: options.verbose,
			sessionOptions: options.sessionOptions
		}),
		created: true
	};
}
// src/perf-metrics-capture.ts
const PERF_METRICS_FILE_ENV = "ACPX_PERF_METRICS_FILE";
let installed = false;
let flushed = false;
let captureFilePath;
let captureRole = "cli";
let captureArgv = [];
let captureSequence = 0;
function shouldCapture() {
	return typeof captureFilePath === "string" && captureFilePath.trim().length > 0;
}
function buildPayload(reason) {
	return {
		timestamp: (/* @__PURE__ */ new Date()).toISOString(),
		pid: process.pid,
		ppid: process.ppid,
		role: captureRole,
		argv: captureArgv,
		cwd: process.cwd(),
		sequence: captureSequence,
		reason,
		metrics: getPerfMetricsSnapshot()
	};
}
function payloadHasMetrics(payload) {
	const metrics = payload.metrics;
	return [
		metrics.counters,
		metrics.gauges,
		metrics.timings
	].some((entries) => Object.keys(entries ?? {}).length > 0);
}
function appendPerfMetricsPayload(payload) {
	fs.mkdirSync(path.dirname(captureFilePath), { recursive: true });
	appendRegularFileSync({
		filePath: captureFilePath,
		content: `${JSON.stringify(payload)}\n`,
		mode: 384
	});
	captureSequence += 1;
}
function writePerfMetricsCapture(reason, resetAfterWrite) {
	if (!shouldCapture()) return false;
	const payload = buildPayload(reason);
	if (!payloadHasMetrics(payload)) return false;
	try {
		appendPerfMetricsPayload(payload);
		if (resetAfterWrite) resetPerfMetrics();
		return true;
	} catch {
		return false;
	}
}
function checkpointPerfMetricsCapture() {
	flushed = false;
	writePerfMetricsCapture("checkpoint", true);
}
function flushPerfMetricsCapture(reason = "exit") {
	if (flushed || !shouldCapture()) return;
	flushed = true;
	writePerfMetricsCapture(reason, false);
}
function installPerfMetricsCapture(options = {}) {
	captureFilePath = options.filePath ?? process.env[PERF_METRICS_FILE_ENV];
	if (!shouldCapture()) return;
	resetPerfMetrics();
	captureRole = options.role ?? captureRole;
	captureArgv = options.argv ?? [];
	captureSequence = 0;
	flushed = false;
	if (installed) return;
	installed = true;
	process.once("exit", () => {
		flushPerfMetricsCapture("exit");
	});
	for (const signal of ["SIGINT", "SIGTERM"]) {
		const handler = () => {
			flushPerfMetricsCapture("signal");
			process.removeListener(signal, handler);
			process.kill(process.pid, signal);
		};
		process.once(signal, handler);
	}
}
// src/session/queue/control-admission.ts
var QueueControlDeadline = class {
	controller = new AbortController();
	admissionSignal;
	expiresAt;
	expired;
	timeoutError;
	rejectExpiry;
	timer;
	nativeSettled = false;
	admitted = false;
	constructor(timeoutMs, ownerSignal) {
		this.admissionSignal = ownerSignal ? AbortSignal.any([this.controller.signal, ownerSignal]) : this.controller.signal;
		this.expiresAt = timeoutMs != null && timeoutMs > 0 ? performance.now() + timeoutMs : void 0;
		this.timeoutError = this.expiresAt === void 0 ? void 0 : new TimeoutError(timeoutMs);
		this.expired = new Promise((_resolve, reject) => {
			this.rejectExpiry = reject;
			if (this.expiresAt !== void 0) this.timer = setTimeout(() => this.expire(), timeoutMs);
		});
		this.expired.catch(() => {});
	}
	get signal() {
		return this.admissionSignal;
	}
	get timeoutSignal() {
		return this.controller.signal;
	}
	get remainingMs() {
		this.assertActive();
		return this.expiresAt === void 0 || this.nativeSettled ? void 0 : Math.max(1, this.expiresAt - performance.now());
	}
	get nativeAdmitted() {
		return this.admitted;
	}
	get authority() {
		return {
			signal: this.signal,
			assertActive: () => {
				this.assertActive();
				this.admitted = true;
			}
		};
	}
	assertActive() {
		if (this.expiresAt !== void 0 && performance.now() >= this.expiresAt) this.expire();
		this.signal.throwIfAborted();
	}
	expire() {
		if (this.nativeSettled || this.timeoutSignal.aborted || !this.timeoutError) return;
		this.controller.abort(this.timeoutError);
		this.rejectExpiry(this.timeoutError);
	}
	responseSettled() {
		this.nativeSettled = true;
		clearTimeout(this.timer);
		this.timer = void 0;
	}
	isExpired(error) {
		return this.timeoutSignal.aborted && error === this.timeoutSignal.reason;
	}
	async wait(operation) {
		return await Promise.race([operation, this.expired]);
	}
};
function deferred() {
	let resolve;
	let reject;
	const promise = new Promise((accept, fail) => {
		resolve = accept;
		reject = fail;
	});
	promise.catch(() => {});
	return {
		promise,
		resolve,
		reject
	};
}
function drained(operation) {
	return operation.then(() => {}, () => {});
}
var QueueOwnerControlAdmission = class {
	options;
	idleTail = Promise.resolve();
	ticket;
	stopped = new AbortController();
	pending = 0;
	constructor(options) {
		this.options = options;
	}
	get hasPending() {
		return this.pending > 0;
	}
	beginPrompt() {
		const ticket = {
			ready: deferred(),
			released: deferred(),
			rawTail: Promise.resolve(),
			sealed: false
		};
		this.ticket = ticket;
		return {
			ticket,
			priorIdle: this.idleTail
		};
	}
	publish(ticket, controls) {
		if (!ticket.sealed) ticket.ready.resolve(controls);
	}
	seal(ticket) {
		ticket.sealed = true;
		ticket.ready.reject(new QueueConnectionError("Prompt ended before controls became ready", {
			detailCode: "QUEUE_CONTROL_REQUEST_FAILED",
			origin: "queue",
			retryable: true
		}));
		return ticket.rawTail;
	}
	release(ticket) {
		if (this.ticket === ticket) this.ticket = void 0;
		ticket.released.resolve();
	}
	stopAdmission() {
		this.stopped.abort(new QueueConnectionError("Queue owner is closing", {
			detailCode: "QUEUE_OWNER_SHUTTING_DOWN",
			origin: "queue",
			retryable: true
		}));
	}
	async drainAdmitted() {
		await Promise.all([this.idleTail, this.ticket?.rawTail]);
	}
	async run(invoke, timeoutMs, replacement) {
		const deadline = new QueueControlDeadline(timeoutMs, this.stopped.signal);
		this.pending += 1;
		const operation = this.enqueue(invoke, {
			...replacement,
			deadline
		});
		operation.finally(() => {
			this.pending -= 1;
			deadline.responseSettled();
		}).catch(() => {});
		return await deadline.wait(operation);
	}
	async enqueue(invoke, options) {
		options.deadline.assertActive();
		const ticket = this.ticket;
		if (ticket?.sealed) return ticket.released.promise.then(() => this.enqueue(invoke, options));
		if (ticket) {
			const operation = ticket.rawTail.then(async () => {
				const controls = await ticket.ready.promise.catch((error) => {
					options.deadline.assertActive();
					throw error;
				});
				options.deadline.assertActive();
				return await invoke(controls, options.deadline);
			});
			ticket.rawTail = drained(operation);
			return operation;
		}
		const operation = this.idleTail.then(async () => {
			options.deadline.assertActive();
			return await this.options.runIdle(invoke, options);
		});
		this.idleTail = drained(operation);
		return operation;
	}
};
// src/session/queue/owner-turn-controller.ts
function steeringRefusedError(detailCode, message) {
	return new AcpxOperationalError(message, {
		outputCode: "RUNTIME",
		detailCode,
		origin: "queue",
		retryable: false
	});
}
var QueueOwnerTurnController = class {
	pendingCancel = false;
	activeController;
	waitingTurn;
	beginTurn() {
		this.pendingCancel = false;
		this.waitingTurn = new AbortController();
		return this.waitingTurn.signal;
	}
	endTurn() {
		this.pendingCancel = false;
		this.waitingTurn = void 0;
	}
	beginClosing() {
		this.endTurn();
		this.activeController = void 0;
	}
	setActiveController(controller) {
		this.activeController = controller;
	}
	clearActiveController() {
		this.activeController = void 0;
	}
	async requestCancel() {
		const activeController = this.activeController;
		if (activeController?.hasActivePrompt()) return await this.cancelActivePrompt(activeController);
		if (this.waitingTurn) {
			this.pendingCancel = true;
			this.waitingTurn.abort();
			return true;
		}
		return false;
	}
	async requestSteer(prompt, requestId) {
		const activeController = this.activeController;
		if (this.pendingCancel || this.waitingTurn?.signal.aborted !== false || !activeController?.hasActivePrompt()) throw steeringRefusedError("ACP_TURN_NOT_ACTIVE", "No running turn to steer; nothing was sent. Send a prompt instead.");
		await activeController.steerActivePrompt(prompt, requestId);
	}
	async applyPendingCancel() {
		const activeController = this.activeController;
		if (!this.pendingCancel || !activeController || !activeController.hasActivePrompt()) return false;
		return await this.cancelActivePrompt(activeController);
	}
	async cancelActivePrompt(activeController) {
		const turn = this.waitingTurn;
		const cancellation = activeController.requestCancelActivePrompt();
		turn?.abort();
		const cancelled = await cancellation;
		if (cancelled && this.waitingTurn === turn) this.pendingCancel = false;
		return cancelled;
	}
};
// src/session/execution/owned-controls.ts
async function acceptControl(options, invoke, apply, deadline = new QueueControlDeadline()) {
	deadline.assertActive();
	const raw = invoke(deadline.authority).then(async (response) => {
		deadline.responseSettled();
		apply(response);
		await options.checkpoint();
		return response;
	}, (error) => {
		deadline.responseSettled();
		throw error;
	});
	try {
		return await deadline.wait(raw);
	} catch (error) {
		if (deadline.isExpired(error) && deadline.nativeAdmitted) {
			const [retired] = await Promise.allSettled([options.retire(), raw]);
			if (retired.status === "rejected") throw retired.reason;
		}
		throw error;
	}
}
function createOwnedSessionControls(options) {
	return {
		setSessionMode: async (modeId, deadline) => {
			await acceptControl(options, (authority) => options.client.setSessionMode(options.sessionId(), modeId, authority), () => setDesiredModeId(options.record, modeId), deadline);
		},
		setSessionModel: async (modelId, deadline) => {
			const models = advertisedModelState(options.record.acpx);
			const resolvedModelId = resolveRequestedModelId({
				requestedModel: modelId,
				models,
				agentCommand: options.record.agentCommand
			});
			return await acceptControl(options, (authority) => options.client.setSessionModel(options.sessionId(), modelId, models, authority), (response) => {
				options.record.acpx = applyModelSelection(options.record.acpx, modelId, response, resolvedModelId);
			}, deadline);
		},
		setSessionConfigOption: async (configId, requestedValue, deadline, normalizeModelSelector) => {
			const models = advertisedModelState(options.record.acpx);
			const value = modelSelectorValue({
				configId,
				value: requestedValue,
				modelConfigId: models ? models.configId : options.client.liveModelConfigId(options.sessionId()),
				normalizeModelSelector
			});
			const { modelConfigId, resolvedValue } = resolveRequestedConfigOption({
				configId,
				value,
				models,
				agentCommand: options.record.agentCommand
			});
			return await acceptControl(options, (authority) => options.client.setSessionConfigOption(options.sessionId(), configId, value, models, authority), (response) => {
				options.record.acpx = applyConfigOptionSelection(options.record.acpx, configId, value, response, modelConfigId, resolvedValue);
			}, deadline);
		}
	};
}
async function runIdleControlWithRecord(options, record, invoke) {
	const { client, deadline } = options;
	deadline.assertActive();
	let retirement;
	const retire = () => {
		retirement ??= client.close().catch((error) => {
			options.onRetirementFailure();
			throw error;
		});
		return retirement;
	};
	const onAbort = () => {
		retire().catch(() => {});
	};
	const checkpoint = async () => {
		record.lastUsedAt = isoNow$1();
		applyLifecycleSnapshotToRecord(record, client.getAgentLifecycleSnapshot());
		await writeSessionRecord(record);
	};
	let sessionId = record.acpSessionId;
	const controls = createOwnedSessionControls({
		client,
		record,
		sessionId: () => sessionId,
		checkpoint,
		retire
	});
	client.setEventHandlers({ onSessionUpdate: (notification) => {
		record.acpx = recordSessionUpdate(record, record.acpx, notification);
	} });
	deadline.timeoutSignal.addEventListener("abort", onAbort, { once: true });
	let connected = false;
	let skippedReplay = false;
	let completed = false;
	try {
		const loaded = await connectAndLoadSession({
			client,
			record,
			resumePolicy: "same-session-only",
			replacingMode: options.replacingMode,
			replacingConfigOption: options.replacingConfigOption,
			timeoutMs: deadline.remainingMs,
			authority: deadline.authority,
			verbose: options.verbose,
			activeController: {
				...controls,
				hasActivePrompt: () => client.hasActivePrompt(),
				requestCancelActivePrompt: () => client.requestCancelActivePrompt()
			},
			onSessionIdResolved: (value) => {
				sessionId = value;
			}
		});
		connected = true;
		skippedReplay = !loaded.reusingLoadedSession && (options.replacingMode === true || options.replacingConfigOption !== void 0);
		deadline.assertActive();
		const value = await invoke(controls, deadline);
		completed = true;
		return value;
	} finally {
		deadline.timeoutSignal.removeEventListener("abort", onAbort);
		try {
			if (!connected || skippedReplay && !completed) await retire();
			await retirement;
			if (!completed || retirement) await checkpoint().catch(() => {});
		} finally {
			client.clearEventHandlers();
		}
	}
}
async function runIdleOwnerControl(options, invoke) {
	const { acpxRecordId } = await resolveSessionRecord(options.sessionId);
	const ownership = await acquireSessionTurn(acpxRecordId, options.deadline.signal).catch((error) => {
		options.deadline.assertActive();
		throw error;
	});
	try {
		return await runIdleControlWithRecord(options, await resolveSessionRecord(acpxRecordId), invoke);
	} finally {
		await ownership[Symbol.asyncDispose]();
	}
}
// src/session/execution/queue-owner-process.ts
function isNonEmptyStringArray(value) {
	return Array.isArray(value) && value.length > 0 && value.every((entry) => typeof entry === "string" && entry.length > 0);
}
const NODE_TEST_FLAGS = /* @__PURE__ */ new Set([
	"--experimental-test-coverage",
	"--test",
	"--test-name-pattern",
	"--test-reporter",
	"--test-reporter-destination"
]);
const NODE_TEST_FLAGS_WITH_VALUE = /* @__PURE__ */ new Set([
	"--test-name-pattern",
	"--test-reporter",
	"--test-reporter-destination"
]);
const INSPECTOR_FLAGS = /* @__PURE__ */ new Set([
	"--inspect",
	"--inspect-brk",
	"--inspect-wait"
]);
const INSPECTOR_FLAGS_WITH_VALUE = /* @__PURE__ */ new Set([
	"--inspect-port",
	"--inspect-publish-uid",
	"--debug-port"
]);
function classifyExecArgv(value) {
	if (NODE_TEST_FLAGS_WITH_VALUE.has(value)) return "drop-with-value";
	if (NODE_TEST_FLAGS.has(value) || value.startsWith("--test-")) return "drop";
	return classifyInspectorArgv(value);
}
function classifyInspectorArgv(value) {
	const [name] = value.split("=", 1);
	if (!name?.startsWith("--")) return "keep";
	const flag = name.replaceAll("_", "-");
	if (INSPECTOR_FLAGS_WITH_VALUE.has(flag)) return value.includes("=") ? "drop" : "drop-with-value";
	return INSPECTOR_FLAGS.has(flag) ? "drop" : "keep";
}
function sanitizeQueueOwnerExecArgv(execArgv = process.execArgv) {
	const sanitized = [];
	for (let index = 0; index < execArgv.length; index += 1) {
		const value = execArgv[index] ?? "";
		const decision = classifyExecArgv(value);
		if (decision === "drop") continue;
		if (decision === "drop-with-value") {
			index += 1;
			continue;
		}
		sanitized.push(value);
	}
	return sanitized;
}
function buildQueueOwnerArgOverride(entryPath, execArgv = process.execArgv) {
	const sanitized = sanitizeQueueOwnerExecArgv(execArgv);
	if (sanitized.length === 0) return null;
	return JSON.stringify([
		...sanitized,
		entryPath,
		"__queue-owner"
	]);
}
function resolveQueueOwnerSpawnArgs(argv = process.argv) {
	const override = process.env.ACPX_QUEUE_OWNER_ARGS;
	if (override) {
		const parsed = JSON.parse(override);
		if (isNonEmptyStringArray(parsed)) return [...parsed];
		throw new Error("acpx self-spawn failed: invalid ACPX_QUEUE_OWNER_ARGS");
	}
	const entry = argv[1];
	if (!entry || entry.trim().length === 0) throw new Error("acpx self-spawn failed: missing CLI entry path");
	return [realpathSync(entry), "__queue-owner"];
}
function queueOwnerRuntimeOptionsFromSend(options) {
	return {
		sessionId: options.sessionId,
		mcpServers: options.mcpServers,
		...options.mcpConfigPath ? { mcpConfigPath: options.mcpConfigPath } : {},
		...options.mcpConfigFingerprint ? { mcpConfigFingerprint: options.mcpConfigFingerprint } : {},
		permissionMode: options.permissionMode,
		nonInteractivePermissions: options.nonInteractivePermissions,
		agentProcessEnvironment: options.agentProcessEnvironment,
		authCredentials: options.authCredentials,
		authPolicy: options.authPolicy,
		fs: options.fs,
		terminal: options.terminal,
		suppressSdkConsoleErrors: options.suppressSdkConsoleErrors,
		verbose: options.verbose,
		ttlMs: options.ttlMs,
		maxQueueDepth: options.maxQueueDepth,
		promptRetries: options.promptRetries,
		sessionOptions: options.sessionOptions
	};
}
/** Max stderr bytes retained for cold-start diagnostics. */
const QUEUE_OWNER_STARTUP_STDERR_MAX_BYTES = 4e3;
function formatQueueOwnerStartupFailure(params) {
	const parts = [`Session queue owner failed to start for session ${params.sessionId}`];
	if (params.exit.spawnError) parts.push(`spawn error: ${params.exit.spawnError.message}`);
	else if (params.exit.exited) {
		const codePart = params.exit.code === null ? "null" : String(params.exit.code);
		const signalPart = params.exit.signal ? `, signal ${params.exit.signal}` : "";
		parts.push(`exited with code ${codePart}${signalPart} before binding its socket`);
	}
	if (params.exit.inputError) parts.push(`startup input failed: ${params.exit.inputError.message}`);
	const tail = params.logTail.trim();
	if (tail.length > 0) parts.push(`stderr:\n${tail}`);
	return parts.join(": ");
}
function spawnQueueOwnerProcess(options, queueOwnerArgs) {
	const payload = JSON.stringify(options);
	let exited = false;
	let code = null;
	let signal = null;
	let spawnError;
	let inputError;
	let capturing = true;
	let stderrTail = Buffer.alloc(0);
	const child = spawn(process.execPath, queueOwnerArgs ?? resolveQueueOwnerSpawnArgs(), {
		detached: true,
		stdio: [
			"pipe",
			"ignore",
			"pipe"
		],
		windowsHide: true
	});
	child.stdin.on("error", (error) => {
		inputError = error;
	});
	child.stdin.end(payload);
	const stopStartupCapture = () => {
		if (!capturing) return;
		capturing = false;
		const stderr = child.stderr;
		if (!stderr) return;
		stderr.removeAllListeners("data");
		stderr.on("data", () => {});
		stderr.resume();
		stderr.unref();
	};
	child.stderr?.on("data", (chunk) => {
		if (!capturing) return;
		const buf = typeof chunk === "string" ? Buffer.from(chunk) : chunk;
		const combined = Buffer.concat([stderrTail, buf]);
		stderrTail = combined.length > 4e3 ? combined.subarray(combined.length - QUEUE_OWNER_STARTUP_STDERR_MAX_BYTES) : combined;
	});
	child.stderr?.on("error", () => {});
	child.on("error", (error) => {
		spawnError = error;
	});
	child.on("close", (exitCode, exitSignal) => {
		exited = true;
		code = exitCode;
		signal = exitSignal;
		stopStartupCapture();
	});
	child.unref();
	return {
		pid: child.pid,
		getExitState: () => ({
			exited,
			code,
			signal,
			...spawnError ? { spawnError } : {},
			...inputError ? { inputError } : {}
		}),
		readLogTail: (maxBytes = QUEUE_OWNER_STARTUP_STDERR_MAX_BYTES) => {
			const start = Math.max(0, stderrTail.length - maxBytes);
			return stderrTail.subarray(start).toString("utf8");
		},
		stopStartupCapture
	};
}
// src/runtime/engine/prompt-turn.ts
const SESSION_REPLY_IDLE_MS = 1e3;
const SESSION_REPLY_DRAIN_TIMEOUT_MS = 5e3;
function responseMetaField(meta) {
	return meta === void 0 ? {} : { _meta: meta };
}
function recoveredSessionResult(response, conversation, promptMessageId) {
	recordPromptResponseUsage(conversation, response.usage, promptMessageId);
	return {
		stopReason: response.stopReason,
		source: "session",
		...responseMetaField(response._meta),
		// XMD prompt usage: the recovered response's own usage, for the runtime to select.
		...response.usage === void 0 ? {} : { usage: response.usage }
	};
}
function abortTimedOutRequests(error, lifetime) {
	if (error instanceof TimeoutError) lifetime.abort(error);
}
function promptRequestAuthority(lifetime, authority) {
	return {
		signal: authority?.signal ? AbortSignal.any([authority.signal, lifetime.signal]) : lifetime.signal,
		assertActive: () => assertControlAuthority(authority)
	};
}
function releasePromptRequests(lifetime, releaseAfter) {
	const release = () => lifetime.abort();
	const pending = releaseAfter?.();
	if (pending) pending.then(release, release);
	else release();
}
async function runPromptTurn(params) {
	let settledResponse;
	const lifetime = new AbortController();
	try {
		const promptPromise = params.client.prompt(params.sessionId, params.prompt, params.onPromptRequestWritten, params.onElicitation, params.onPermissionRequest, promptRequestAuthority(lifetime, params.authority), { steer: params.steer === true });
		promptPromise.then((response) => {
			settledResponse = response;
		}, () => {});
		await params.onPromptStarted?.();
		const response = await withTimeout(promptPromise, params.timeoutMs);
		await params.client.waitForSessionUpdatesIdle?.({
			idleMs: SESSION_REPLY_IDLE_MS,
			timeoutMs: SESSION_REPLY_DRAIN_TIMEOUT_MS
		}).catch(() => {});
		recordPromptResponseUsage(params.conversation, response.usage, params.promptMessageId);
		return {
			stopReason: response.stopReason,
			source: "rpc",
			...responseMetaField(response._meta),
			// XMD prompt usage: the response's own usage, for the runtime to select.
			...response.usage === void 0 ? {} : { usage: response.usage }
		};
	} catch (error) {
		abortTimedOutRequests(error, lifetime);
		if (!(error instanceof TimeoutError) || !params.promptMessageId) throw error;
		await params.client.waitForSessionUpdatesIdle?.({
			idleMs: SESSION_REPLY_IDLE_MS,
			timeoutMs: SESSION_REPLY_DRAIN_TIMEOUT_MS
		}).catch(() => {});
		if (settledResponse) return recoveredSessionResult(settledResponse, params.conversation, params.promptMessageId);
		throw error;
	} finally {
		releasePromptRequests(lifetime, params.releaseRequestsAfter);
	}
}
// src/session/live-checkpoint.ts
const DEFAULT_LIVE_CHECKPOINT_INTERVAL_MS = 500;
var LiveSessionCheckpoint = class {
	save;
	intervalMs;
	onError;
	dirty = false;
	flushing;
	timer;
	constructor(options) {
		this.save = options.save;
		this.intervalMs = options.intervalMs ?? DEFAULT_LIVE_CHECKPOINT_INTERVAL_MS;
		this.onError = options.onError;
	}
	request() {
		this.dirty = true;
		if (this.timer) return;
		this.timer = setTimeout(() => {
			this.timer = void 0;
			this.flush().catch((error) => {
				this.onError?.(error);
			});
		}, this.intervalMs);
		this.timer.unref?.();
	}
	async checkpoint() {
		this.dirty = true;
		await this.flush();
	}
	async flush() {
		if (this.timer) {
			clearTimeout(this.timer);
			this.timer = void 0;
		}
		// A materialization waiter can acquire the writer before a flush resumes.
		while (this.flushing) {
			await this.flushing;
			if (!this.dirty) return;
		}
		this.flushing = this.flushDirty();
		try {
			await this.flushing;
		} finally {
			this.flushing = void 0;
		}
	}
	async runMaterializationExclusive(operation) {
		while (this.flushing) await this.flushing.catch(() => {});
		const running = operation();
		this.flushing = running.then(() => {}, () => {});
		try {
			return await running;
		} finally {
			this.flushing = void 0;
		}
	}
	async flushDirty() {
		while (this.dirty) {
			this.dirty = false;
			try {
				await this.save();
			} catch (error) {
				this.dirty = true;
				throw error;
			}
		}
	}
};
// src/session/execution/discard-output.ts
const DISCARD_OUTPUT_FORMATTER = {
	setContext() {},
	onAcpMessage() {},
	onError() {},
	onPermissionEscalation() {},
	flush() {}
};
// src/session/execution/runtime.ts
const INTERRUPT_CANCEL_WAIT_MS = 2500;
var QueueTaskOutputFormatter = class {
	requestId;
	send;
	constructor(task) {
		this.requestId = task.requestId;
		this.send = task.send;
	}
	setContext(_context) {}
	onAcpMessage(message, direction) {
		this.send({
			type: "event",
			requestId: this.requestId,
			...direction === void 0 ? {} : { direction },
			message
		});
	}
	onError(params) {
		this.send({
			type: "error",
			requestId: this.requestId,
			code: params.code,
			detailCode: params.detailCode,
			origin: params.origin,
			message: params.message,
			retryable: params.retryable,
			acp: params.acp
		});
	}
	onPermissionEscalation(event) {
		this.send({
			type: "permission_escalation",
			requestId: this.requestId,
			event
		});
	}
	flush() {}
};
function markOutputAlreadyEmitted(error, outputAlreadyEmitted) {
	if (!error || typeof error !== "object") return;
	error.outputAlreadyEmitted = outputAlreadyEmitted && error.detailCode !== "SESSION_CONFIG_OPTION_REPLAY_FAILED";
}
async function runWithOptionalInterrupt(options) {
	if (options.handleProcessInterrupts === false) return await options.run();
	return await withInterrupt(options.run, options.handleInterrupt);
}
function attachAcpErrorPayload(error, acp) {
	if (!acp || !error || typeof error !== "object") return;
	error.acp = acp;
}
function rendersAcpErrors(policy) {
	return policy?.queueErrorAlreadyEmitted ?? true;
}
function normalizedErrorText(value) {
	return value.trim().toLowerCase();
}
function outboundAcpErrorMatches(error, acp) {
	const errorText = normalizedErrorText(formatErrorMessage(error));
	const details = acp.data?.details;
	const candidateText = normalizedErrorText(typeof details === "string" && details.trim().length > 0 ? details : acp.message);
	return errorText === candidateText || errorText.includes(candidateText);
}
var AcpErrorTracker = class {
	latestInbound;
	outbound = [];
	reset() {
		this.latestInbound = void 0;
		this.outbound.length = 0;
	}
	observe(output, direction, message) {
		output.onAcpMessage(message, direction);
		const acp = extractAcpError(message);
		if (!acp) return;
		if (direction === "inbound") {
			this.latestInbound = acp;
			return;
		}
		this.outbound.push(acp);
	}
	match(error) {
		return this.latestInbound ?? this.outbound.findLast((acp) => outboundAcpErrorMatches(error, acp));
	}
};
function toPromptResult(stopReason, sessionId, client, before, meta) {
	const after = client.getPermissionStats();
	return {
		stopReason,
		sessionId,
		permissionStats: {
			requested: after.requested - before.requested,
			approved: after.approved - before.approved,
			denied: after.denied - before.denied,
			cancelled: after.cancelled - before.cancelled
		},
		...meta === void 0 ? {} : { _meta: meta }
	};
}
function requestedModelId(value) {
	return typeof value === "string" ? value.trim() : "";
}
async function applyPromptModelIfAdvertised(params) {
	const requestedModel = requestedModelId(params.requestedModel);
	if (!requestedModel) return false;
	const result = await applyRequestedModelIfAdvertised({
		client: params.client,
		sessionId: params.sessionId,
		requestedModel,
		models: advertisedModelState(params.record.acpx),
		agentCommand: params.record.agentCommand,
		timeoutMs: params.timeoutMs,
		authority: { signal: params.signal },
		onWarning: params.suppressWarnings ? void 0 : (message) => process.stderr.write(`[acpx] warning: ${message}\n`)
	});
	if (result.applied) params.record.acpx = applyModelSelection(params.record.acpx, requestedModel, result.response, result.resolvedModelId);
	return result.applied;
}
async function applyPromptConfiguration(client, activeSessionId, record, options) {
	const modelApplied = await applyPromptModelIfAdvertised({
		client,
		sessionId: activeSessionId,
		requestedModel: options.sessionOptions?.model,
		record,
		timeoutMs: options.timeoutMs,
		suppressWarnings: options.suppressSdkConsoleErrors,
		signal: options.ownedSignal
	});
	const configured = await applySessionConfigOptions({
		client,
		sessionId: activeSessionId,
		agentCommand: record.agentCommand,
		getState: () => record.acpx,
		setState: (state) => {
			record.acpx = state;
		},
		configOptions: options.configOptions,
		timeoutMs: options.timeoutMs,
		authority: { signal: options.ownedSignal }
	});
	record.acpx = configured.state;
	options.onSessionConfigured?.(describeSessionConfiguration({
		requestedModel: options.sessionOptions?.model,
		modelApplied,
		state: record.acpx,
		selections: configured.selections
	}));
}
function jsonRpcIdKey(message) {
	if (!("id" in message)) return;
	const value = message.id;
	if (typeof value === "string") return `s:${value}`;
	if (typeof value === "number" && Number.isFinite(value)) return `n:${value}`;
}
const SESSION_RECONNECT_METHODS = /* @__PURE__ */ new Set(["session/load", "session/resume"]);
function isReconnectRequest(direction, message) {
	return direction === "outbound" && "method" in message && typeof message.method === "string" && SESSION_RECONNECT_METHODS.has(message.method);
}
function isInboundResponse(direction, message) {
	return direction === "inbound" && ("result" in message || "error" in message);
}
function filterBufferedConnectOutput(messages, loadError) {
	if (loadError == null) return messages;
	const pending = /* @__PURE__ */ new Map();
	const suppressed = /* @__PURE__ */ new Set();
	for (const [index, { direction, message }] of messages.entries()) {
		const id = jsonRpcIdKey(message);
		if (!id) continue;
		if (isReconnectRequest(direction, message)) pending.set(id, index);
		else if (isInboundResponse(direction, message)) {
			const requestIndex = pending.get(id);
			if (requestIndex !== void 0 && "error" in message) {
				suppressed.add(requestIndex);
				suppressed.add(index);
			}
			pending.delete(id);
		}
	}
	return messages.filter((_message, index) => !suppressed.has(index));
}
function emitPromptRetryNotice(params) {
	if (params.suppressSdkConsoleErrors) return;
	process.stderr.write(`[acpx] prompt failed (${formatErrorMessage(params.error)}), retrying in ${params.delayMs}ms (attempt ${params.attempt}/${params.maxRetries})\n`);
}
function emitConnectPerfMetric(startedAt, verbose) {
	if (!verbose) return;
	process.stderr.write(`[acpx] ${formatPerfMetric("prompt.connect_and_load", Date.now() - startedAt)}\n`);
}
function emitPromptPerfMetric(startedAt, verbose) {
	if (!verbose) return;
	process.stderr.write(`[acpx] ${formatPerfMetric("prompt.agent_turn", Date.now() - startedAt)}\n`);
}
function emitPromptHookError(error, verbose) {
	if (!verbose) return;
	process.stderr.write("[acpx] onPromptActive hook failed: " + formatErrorMessage(error) + "\n");
}
function emitPromptDisconnectNotice(snapshot, verbose) {
	const lastExit = snapshot.lastExit;
	if (!lastExit?.unexpectedDuringPrompt || !verbose) return;
	process.stderr.write("[acpx] agent disconnected during prompt (" + lastExit.reason + ", exit=" + lastExit.exitCode + ", signal=" + (lastExit.signal ?? "none") + ")\n");
}
async function preparePromptRetry(error, attempt, maxRetries, hasSideEffects, suppressSdkConsoleErrors, signal) {
	if (attempt < maxRetries && !hasSideEffects() && isRetryablePromptError(error)) {
		signal?.throwIfAborted();
		const delayMs = Math.min(1e3 * 2 ** attempt, 1e4);
		emitPromptRetryNotice({
			error,
			delayMs,
			attempt: attempt + 1,
			maxRetries,
			suppressSdkConsoleErrors
		});
		await setTimeout$1(delayMs, void 0, { signal }).catch((error) => {
			signal?.throwIfAborted();
			throw error;
		});
		signal?.throwIfAborted();
		return !hasSideEffects();
	}
	return false;
}
function isTurnCancellation(error, signal) {
	return signal?.aborted === true && error === signal.reason;
}
function buildQueuedTaskRunOptions(sessionRecordId, task, options, outputFormatter) {
	return {
		sessionRecordId,
		requestId: task.requestId,
		mcpServers: options.mcpServers,
		prompt: task.prompt ?? textPrompt(task.message),
		permissionMode: task.permissionMode,
		resumePolicy: task.resumePolicy,
		nonInteractivePermissions: task.nonInteractivePermissions ?? options.nonInteractivePermissions,
		permissionPolicy: task.permissionPolicy,
		agentProcessEnvironment: options.agentProcessEnvironment,
		authCredentials: options.authCredentials,
		authPolicy: options.authPolicy,
		outputFormatter,
		errorEmissionPolicy: { queueErrorAlreadyEmitted: true },
		timeoutMs: task.timeoutMs,
		suppressSdkConsoleErrors: task.suppressSdkConsoleErrors ?? options.suppressSdkConsoleErrors,
		verbose: options.verbose,
		promptRetries: task.promptRetries ?? options.promptRetries ?? 0,
		sessionOptions: task.sessionOptions,
		onClientAvailable: options.onClientAvailable,
		onClientClosed: options.onClientClosed,
		onClientCloseFailure: options.onClientCloseFailure,
		onPromptActive: options.onPromptActive,
		onPromptFinalizing: options.onPromptFinalizing,
		onPromptRequestWritten: () => {
			if (task.reportPromptStarted) task.send({
				type: "prompt_started",
				requestId: task.requestId
			});
		},
		handleProcessInterrupts: options.handleProcessInterrupts,
		waitSignal: options.waitSignal,
		client: options.sharedClient
	};
}
function sendQueuedTaskResult(task, result) {
	if (!task.waitForCompletion) return;
	task.send({
		type: "result",
		requestId: task.requestId,
		result
	});
}
function sendQueuedTaskError(task, error) {
	if (!task.waitForCompletion) return;
	const normalizedError = normalizeOutputError(error, {
		origin: "runtime",
		detailCode: "QUEUE_RUNTIME_PROMPT_FAILED"
	});
	const alreadyEmitted = error.outputAlreadyEmitted === true;
	task.send({
		type: "error",
		requestId: task.requestId,
		code: normalizedError.code,
		detailCode: normalizedError.detailCode,
		origin: normalizedError.origin,
		message: normalizedError.message,
		retryable: normalizedError.retryable,
		acp: normalizedError.acp,
		outputAlreadyEmitted: alreadyEmitted
	});
}
async function runQueuedTask(sessionRecordId, task, options) {
	const outputFormatter = task.waitForCompletion ? new QueueTaskOutputFormatter(task) : DISCARD_OUTPUT_FORMATTER;
	try {
		sendQueuedTaskResult(task, await runSessionPrompt(buildQueuedTaskRunOptions(sessionRecordId, task, options, outputFormatter)));
	} catch (error) {
		sendQueuedTaskError(task, error);
		if (error instanceof InterruptedError) throw error;
	} finally {
		task.close();
	}
}
async function waitForSessionTurn(options) {
	const waiting = new AbortController();
	const onInterrupt = () => waiting.abort(new InterruptedError());
	const signals = [
		"SIGINT",
		"SIGTERM",
		"SIGHUP"
	];
	if (options.handleProcessInterrupts !== false) for (const signal of signals) process.once(signal, onInterrupt);
	const timeoutMs = options.timeoutMs;
	const timeout = timeoutMs != null && timeoutMs > 0 ? setTimeout(() => waiting.abort(new TimeoutError(timeoutMs)), timeoutMs) : void 0;
	const signal = options.waitSignal ? AbortSignal.any([waiting.signal, options.waitSignal]) : waiting.signal;
	try {
		const { acpxRecordId } = await resolveSessionRecord(options.sessionRecordId);
		return {
			recordId: acpxRecordId,
			ownership: await acquireSessionTurn(acpxRecordId, signal)
		};
	} catch (error) {
		return throwTurnAcquisitionError(error, signal);
	} finally {
		clearTimeout(timeout);
		for (const signal of signals) process.off(signal, onInterrupt);
	}
}
function throwTurnAcquisitionError(error, signal) {
	if (signal.aborted && error instanceof Error && error.name === "AbortError" && error.cause === signal.reason) throw signal.reason;
	throw error;
}
async function runSessionPrompt(options) {
	let turn;
	try {
		turn = await waitForSessionTurn(options);
	} catch (error) {
		if (options.ownedSignal) throw error;
		if (options.waitSignal?.aborted && error === options.waitSignal.reason) {
			const record = await resolveSessionRecord(options.sessionRecordId);
			return {
				sessionId: record.acpxRecordId,
				stopReason: "cancelled",
				permissionStats: {
					requested: 0,
					approved: 0,
					denied: 0,
					cancelled: 0
				},
				record,
				resumed: false
			};
		}
		throw error;
	}
	try {
		return await runOwnedSessionPrompt({
			...options,
			sessionRecordId: turn.recordId
		});
	} finally {
		await turn.ownership[Symbol.asyncDispose]();
	}
}
function preparePromptConversation(record, options) {
	const conversation = cloneSessionConversation(record);
	record.acpx = cloneSessionAcpxState(record.acpx);
	const promptStartedAt = isoNow$1();
	const promptMessageId = recordPromptSubmission(conversation, options.prompt, promptStartedAt, options.requestId);
	record.lastPromptAt = promptStartedAt;
	record.lastUsedAt = promptStartedAt;
	if (options.requestId !== void 0) record.lastRequestId = options.requestId;
	applyConversation(record, conversation);
	return {
		conversation,
		promptMessageId
	};
}
function failedWatchResult(error) {
	const { message, code, detailCode, retryable } = normalizeOutputError(error, {
		origin: "runtime",
		detailCode: "QUEUE_RUNTIME_PROMPT_FAILED"
	});
	return {
		status: "failed",
		error: {
			message,
			code,
			detailCode,
			retryable
		}
	};
}
async function writeTurnMarker(write) {
	try {
		await write();
	} catch (error) {
		throw new AcpxOperationalError(`Session journal write failed: ${formatErrorMessage(error)}`, {
			outputCode: "RUNTIME",
			detailCode: "SESSION_JOURNAL_WRITE_FAILED",
			origin: "runtime",
			retryable: false,
			cause: error
		});
	}
}
async function settleOperation(run) {
	try {
		return {
			status: "fulfilled",
			value: await run()
		};
	} catch (error) {
		return {
			status: "rejected",
			error
		};
	}
}
function settledWatchResult(outcome) {
	if (outcome.status === "rejected") return failedWatchResult(outcome.error);
	const result = outcome.value;
	return {
		status: result.stopReason === "cancelled" ? "cancelled" : "completed",
		stopReason: result.stopReason,
		...result._meta !== void 0 ? { _meta: result._meta } : {}
	};
}
async function runFinalizedSessionPrompt(options) {
	let journalStarted = false;
	const attempt = await settleOperation(async () => {
		const requestId = options.requestId;
		if (requestId !== void 0) {
			await writeTurnMarker(() => options.writer.beginTurn(requestId));
			journalStarted = true;
		}
		return await options.run();
	});
	const cleanup = await settleOperation(() => options.cleanup(attempt));
	const outcome = cleanup.status === "rejected" ? cleanup : attempt;
	const journal = await settleOperation(async () => {
		const requestId = options.requestId;
		if (journalStarted && requestId !== void 0) await writeTurnMarker(() => options.writer.finishTurn(requestId, settledWatchResult(outcome)));
	});
	const closing = await settleOperation(() => writeTurnMarker(() => options.writer.close({ checkpoint: false })));
	if (journal.status === "rejected") throw journal.error;
	if (outcome.status === "rejected") throw outcome.error;
	if (closing.status === "rejected") throw closing.error;
	return outcome.value;
}
async function runOwnedSessionPrompt(options) {
	const stopTotalTimer = startPerfTimer("runtime.prompt.total");
	const output = options.outputFormatter;
	const shouldMarkAcpErrorsEmitted = rendersAcpErrors(options.errorEmissionPolicy);
	const record = await measurePerf("session.resolve_prompt_record", async () => {
		return await resolveSessionRecord(options.sessionRecordId);
	});
	options.ownedSignal?.throwIfAborted();
	const { conversation, promptMessageId } = preparePromptConversation(record, options);
	await writeSessionRecord(record);
	options.ownedSignal?.throwIfAborted();
	output.setContext({ sessionId: record.acpxRecordId });
	const eventWriter = await measurePerf("session.events.open", async () => {
		return await SessionEventWriter.open(record);
	});
	const pendingMessages = [];
	const pendingConnectOutputMessages = [];
	const sessionOptions = mergeSessionOptions(options.sessionOptions, sessionOptionsFromRecord(record));
	let bufferingConnectOutput = true;
	let promptTurnActive = false;
	let promptTurnHadSideEffects = false;
	const acpErrors = new AcpErrorTracker();
	const flushPendingMessages = async (checkpoint = false) => {
		if (pendingMessages.length === 0) return;
		const batch = pendingMessages.splice(0);
		await measurePerf("session.events.flush_pending", async () => {
			await eventWriter.appendMessages(batch, { checkpoint });
		});
		if (options.requestId !== void 0) record.lastRequestId = options.requestId;
	};
	const preserveClosedState = async () => {
		const latest = await resolveSessionRecord(record.acpxRecordId).catch(() => void 0);
		if (!latest?.closed) return;
		record.closed = true;
		record.closedAt = latest.closedAt ?? record.closedAt ?? isoNow$1();
		record.pid = latest.pid;
		if (latest.acpx) record.acpx = {
			...record.acpx,
			...latest.acpx
		};
	};
	const liveCheckpoint = new LiveSessionCheckpoint({
		save: async () => {
			await flushPendingMessages(false);
			record.lastUsedAt = isoNow$1();
			applyConversation(record, conversation);
			await preserveClosedState();
			await eventWriter.checkpoint();
		},
		onError: (error) => {
			if (options.verbose) process.stderr.write("[acpx] live session checkpoint failed: " + formatErrorMessage(error) + "\n");
		}
	});
	let closeClientOnExit = options.client == null || options.ownedSignal !== void 0;
	const client = options.client ?? new AcpClient({
		agentCommand: record.agentCommand,
		agentArgv: record.agentArgv,
		cwd: absolutePath(record.cwd),
		mcpServers: options.mcpServers,
		permissionMode: options.permissionMode,
		nonInteractivePermissions: options.nonInteractivePermissions,
		permissionPolicy: options.permissionPolicy,
		...options.agentProcessEnvironment,
		authCredentials: options.authCredentials,
		authPolicy: options.authPolicy,
		fs: options.fs,
		terminal: options.terminal,
		suppressSdkConsoleErrors: options.suppressSdkConsoleErrors,
		verbose: options.verbose,
		sessionOptions
	});
	const permissionStatsBefore = client.getPermissionStats();
	client.updateRuntimeOptions({
		permissionMode: options.permissionMode,
		nonInteractivePermissions: options.nonInteractivePermissions,
		permissionPolicy: options.permissionPolicy,
		fs: options.fs,
		terminal: options.terminal,
		suppressSdkConsoleErrors: options.suppressSdkConsoleErrors,
		verbose: options.verbose
	});
	const closeOwnedClient = options.closeProvidedClient ?? ownDirectClient(client, options.ownedSignal);
	client.setEventHandlers({
		onAcpMessage: (direction, message) => {
			pendingMessages.push(message);
			options.onAcpMessage?.(direction, message);
		},
		onAcpOutputMessage: (direction, message) => {
			if (bufferingConnectOutput) {
				pendingConnectOutputMessages.push({
					direction,
					message
				});
				return;
			}
			acpErrors.observe(output, direction, message);
		},
		onSessionUpdate: (notification) => {
			if (promptTurnActive) promptTurnHadSideEffects = true;
			record.acpx = recordSessionUpdate(conversation, record.acpx, notification);
			liveCheckpoint.request();
			options.onSessionUpdate?.(notification);
		},
		onClientOperation: (operation) => {
			if (promptTurnActive) promptTurnHadSideEffects = true;
			record.acpx = recordClientOperation(conversation, record.acpx, operation);
			liveCheckpoint.request();
			options.onClientOperation?.(operation);
		},
		onPermissionEscalation: (event) => {
			output.onPermissionEscalation(event);
			options.onPermissionEscalation?.(event);
		}
	});
	let activeSessionIdForControl = record.acpSessionId;
	let notifiedClientAvailable = false;
	let controlRetirement;
	const activeController = {
		hasActivePrompt: () => client.hasActivePrompt(),
		requestCancelActivePrompt: async () => await client.requestCancelActivePrompt(),
		steerActivePrompt: async (prompt, requestId) => {
			if (resolveSteeringMethod(client.initializeResult) !== "_session/steering") throw steeringRefusedError("ACP_STEERING_UNSUPPORTED", `Agent does not advertise ${SESSION_STEERING_METHOD}; nothing was sent.`);
			if (await client.steer(activeSessionIdForControl, prompt) !== "injected") throw steeringRefusedError("ACP_TURN_NOT_ACTIVE", "The turn ended before the agent accepted the input; nothing was delivered.");
			recordPromptSubmission(conversation, prompt, isoNow$1(), requestId);
			liveCheckpoint.request();
		},
		...createOwnedSessionControls({
			client,
			record,
			sessionId: () => activeSessionIdForControl,
			checkpoint: () => liveCheckpoint.checkpoint(),
			retire: () => {
				controlRetirement ??= client.close().catch((error) => {
					options.onClientCloseFailure?.();
					throw error;
				});
				return controlRetirement;
			}
		})
	};
	const flushConnectOutput = (loadError) => {
		bufferingConnectOutput = false;
		const outputMessages = filterBufferedConnectOutput(pendingConnectOutputMessages, loadError);
		for (const { direction, message } of outputMessages) acpErrors.observe(output, direction, message);
		pendingConnectOutputMessages.length = 0;
	};
	const connectForPrompt = async () => {
		const connectStartedAt = Date.now();
		try {
			const connected = await measurePerf("runtime.connect_and_load", async () => {
				return await connectAndLoadSession({
					client,
					record,
					resumePolicy: options.resumePolicy,
					sessionOptions: options.sessionOptions,
					replacingConfigOption: requestedModelId(options.sessionOptions?.model) ? { key: "model" } : void 0,
					timeoutMs: options.timeoutMs,
					verbose: options.verbose,
					suppressWarnings: options.suppressSdkConsoleErrors,
					promptRecorded: true,
					activeController,
					authority: { signal: options.ownedSignal },
					onClientAvailable: () => {
						options.onClientAvailable?.(activeController);
						notifiedClientAvailable = true;
					},
					onConnectedRecord: (connectedRecord) => {
						connectedRecord.lastPromptAt = isoNow$1();
					},
					onSessionIdResolved: (sessionId) => {
						activeSessionIdForControl = sessionId;
					}
				});
			});
			flushConnectOutput(connected.loadError);
			emitConnectPerfMetric(connectStartedAt, options.verbose);
			return connected;
		} catch (error) {
			closeClientOnExit = true;
			flushConnectOutput();
			throw error;
		}
	};
	const buildPromptStartedHook = (attempt) => {
		if (attempt !== 0 || !options.onPromptActive) return;
		return async () => {
			try {
				await options.onPromptActive?.();
			} catch (error) {
				emitPromptHookError(error, options.verbose);
			}
		};
	};
	const runPromptAttempt = async (sessionId, attempt) => {
		acpErrors.reset();
		const promptStartedAt = Date.now();
		const response = await measurePerf("runtime.prompt.agent_turn", async () => {
			return await runPromptTurn({
				client,
				sessionId,
				prompt: options.prompt,
				timeoutMs: options.timeoutMs,
				conversation,
				promptMessageId,
				onPromptRequestWritten: options.onPromptRequestWritten,
				onPromptStarted: buildPromptStartedHook(attempt),
				authority: { signal: options.waitSignal }
			});
		});
		emitPromptPerfMetric(promptStartedAt, options.verbose);
		return response;
	};
	const handlePromptFailure = async (error, attempt) => {
		if (isTurnCancellation(error, options.waitSignal)) throw error;
		const snapshot = client.getAgentLifecycleSnapshot();
		if (snapshot.lastExit?.unexpectedDuringPrompt !== true && await preparePromptRetry(error, attempt, options.promptRetries ?? 0, () => promptTurnHadSideEffects, options.suppressSdkConsoleErrors, options.waitSignal)) return;
		await failRuntimePrompt(error, snapshot);
	};
	const failRuntimePrompt = async (error, snapshot) => {
		promptTurnActive = false;
		applyLifecycleSnapshotToRecord(record, snapshot);
		emitPromptDisconnectNotice(snapshot, options.verbose);
		const matchedAcpError = acpErrors.match(error);
		const normalizedError = normalizeOutputError(error, {
			origin: "runtime",
			acp: matchedAcpError
		});
		await flushPendingMessages(false).catch(() => {});
		output.flush();
		record.lastUsedAt = isoNow$1();
		applyConversation(record, conversation);
		const propagated = error instanceof Error ? error : new Error(formatErrorMessage(error));
		attachAcpErrorPayload(propagated, normalizedError.acp);
		markOutputAlreadyEmitted(propagated, matchedAcpError !== void 0 && shouldMarkAcpErrorsEmitted);
		propagated.normalizedOutputError = normalizedError;
		throw propagated;
	};
	const runPromptWithRetries = async (sessionId) => {
		promptTurnActive = true;
		try {
			for (let attempt = 0;; attempt++) {
				options.waitSignal?.throwIfAborted();
				try {
					return await runPromptAttempt(sessionId, attempt);
				} catch (error) {
					await handlePromptFailure(error, attempt);
				}
			}
		} catch (error) {
			if (isTurnCancellation(error, options.waitSignal)) return { stopReason: "cancelled" };
			throw error;
		}
	};
	const savePromptSuccess = async (response) => {
		await flushPendingMessages(false);
		output.flush();
		const now = isoNow$1();
		record.lastUsedAt = now;
		record.closed = false;
		record.closedAt = void 0;
		if (client.initializeResult) applyInitializeResultToRecord(record, client.initializeResult);
		applyConversation(record, conversation);
		applyLifecycleSnapshotToRecord(record, client.getAgentLifecycleSnapshot());
		stopTotalTimer();
		return response;
	};
	const runPrompt = async () => {
		options.ownedSignal?.throwIfAborted();
		const { sessionId: activeSessionId, resumed, loadError, reusingLoadedSession } = await connectForPrompt();
		options.ownedSignal?.throwIfAborted();
		try {
			if (!options.skipConfigurationForLoadedSession || !reusingLoadedSession) await applyPromptConfiguration(client, activeSessionId, record, options);
		} catch (error) {
			if (error instanceof TimeoutError) closeClientOnExit = true;
			throw error;
		}
		options.ownedSignal?.throwIfAborted();
		output.setContext({ sessionId: record.acpxRecordId });
		await liveCheckpoint.checkpoint();
		const response = await savePromptSuccess(await runPromptWithRetries(activeSessionId));
		promptTurnActive = false;
		return {
			...toPromptResult(response.stopReason, record.acpxRecordId, client, permissionStatsBefore, response._meta),
			record,
			resumed,
			loadError
		};
	};
	const handleInterrupt = async () => {
		await client.cancelActivePrompt(INTERRUPT_CANCEL_WAIT_MS);
		applyLifecycleSnapshotToRecord(record, client.getAgentLifecycleSnapshot());
		record.lastUsedAt = isoNow$1();
		applyConversation(record, conversation);
		await flushPendingMessages(false).catch(() => {});
		if (closeClientOnExit) await closeOwnedClient();
	};
	const runObservedPrompt = async () => {
		try {
			const result = await runWithOptionalInterrupt({
				handleProcessInterrupts: options.handleProcessInterrupts,
				run: runPrompt,
				handleInterrupt
			});
			options.ownedSignal?.throwIfAborted();
			return result;
		} catch (error) {
			const failure = directExecutionError(error, options.ownedSignal);
			const matchedAcpError = acpErrors.match(failure);
			attachAcpErrorPayload(failure, matchedAcpError);
			markOutputAlreadyEmitted(failure, matchedAcpError !== void 0 && shouldMarkAcpErrorsEmitted);
			throw failure;
		}
	};
	const cleanupPrompt = async (attempt) => {
		const controlDrain = options.onPromptFinalizing?.();
		const unresolvedPrompt = client.hasUnresolvedPrompt();
		const steps = [
			async () => {
				if (unresolvedPrompt) await withTimeout(client.cancelActivePrompt(INTERRUPT_CANCEL_WAIT_MS), INTERRUPT_CANCEL_WAIT_MS).catch(() => {});
			},
			async () => {
				const journalFailed = attempt.status === "rejected" && attempt.error instanceof AcpxOperationalError && attempt.error.detailCode === "SESSION_JOURNAL_WRITE_FAILED";
				if (unresolvedPrompt || closeClientOnExit || journalFailed) try {
					await closeOwnedClient();
				} catch (error) {
					options.onClientCloseFailure?.();
					throw error;
				}
			},
			async () => {
				await controlDrain;
			},
			() => {
				const duration = stopTotalTimer();
				if (options.verbose) process.stderr.write(`[acpx] ${formatPerfMetric("prompt.total", duration)}\n`);
			},
			() => {
				if (notifiedClientAvailable) options.onClientClosed?.();
			},
			() => client.clearEventHandlers(),
			() => applyLifecycleSnapshotToRecord(record, client.getAgentLifecycleSnapshot()),
			() => applyConversation(record, conversation)
		];
		const outcomes = [];
		for (const step of steps) outcomes.push(await settleOperation(step));
		for (const checkpoint of [
			() => liveCheckpoint.flush(),
			() => flushPendingMessages(false),
			preserveClosedState,
			() => eventWriter.checkpoint()
		]) await settleOperation(checkpoint);
		const failure = outcomes.find((outcome) => outcome.status === "rejected");
		if (failure) throw failure.error;
	};
	return await runFinalizedSessionPrompt({
		writer: eventWriter,
		requestId: options.requestId,
		run: runObservedPrompt,
		cleanup: cleanupPrompt
	});
}
async function runOnce(options, control) {
	const authority = { signal: control?.signal };
	const output = options.outputFormatter;
	const shouldMarkAcpErrorsEmitted = rendersAcpErrors(options.errorEmissionPolicy);
	let promptTurnActive = false;
	let promptTurnHadSideEffects = false;
	let controlState = {};
	let sawOwnedModelConfig = false;
	const acpErrors = new AcpErrorTracker();
	const client = new AcpClient({
		agentCommand: options.agentCommand,
		agentArgv: options.agentArgv,
		cwd: absolutePath(options.cwd),
		mcpServers: options.mcpServers,
		permissionMode: options.permissionMode,
		nonInteractivePermissions: options.nonInteractivePermissions,
		permissionPolicy: options.permissionPolicy,
		...options.agentProcessEnvironment,
		authCredentials: options.authCredentials,
		authPolicy: options.authPolicy,
		fs: options.fs,
		terminal: options.terminal,
		suppressSdkConsoleErrors: options.suppressSdkConsoleErrors,
		verbose: options.verbose,
		onAcpMessage: options.onAcpMessage,
		onAcpOutputMessage: (direction, message) => {
			acpErrors.observe(output, direction, message);
		},
		onSessionUpdate: (notification) => {
			if (notification.update.sessionUpdate === "config_option_update" && client.hasReusableSession(notification.sessionId)) {
				controlState = applyConfigOptionsToState(controlState, notification.update.configOptions);
				sawOwnedModelConfig ||= controlState.model_control === "config_option";
			}
			if (promptTurnActive) promptTurnHadSideEffects = true;
			options.onSessionUpdate?.(notification);
		},
		onClientOperation: (operation) => {
			if (promptTurnActive) promptTurnHadSideEffects = true;
			options.onClientOperation?.(operation);
		},
		onPermissionEscalation: (event) => {
			output.onPermissionEscalation(event);
			options.onPermissionEscalation?.(event);
		},
		sessionOptions: options.sessionOptions
	});
	const permissionStatsBefore = client.getPermissionStats();
	const closeOwnedClient = ownDirectClient(client, control?.signal);
	const initializeControlState = (createdSession) => {
		const configOptions = controlState.config_options ?? createdSession.configOptions ?? [];
		if (createdSession.models && !sawOwnedModelConfig) applyAdvertisedModelState(controlState, createdSession.models);
		controlState = applyConfigOptionsToState(controlState, configOptions);
	};
	const runExecPromptAttempt = async (sessionId) => {
		assertControlAuthority(authority);
		acpErrors.reset();
		return await measurePerf("runtime.exec.prompt", async () => {
			return await withTimeout(client.prompt(sessionId, options.prompt, void 0, void 0, void 0, { signal: control?.signal }), options.timeoutMs);
		});
	};
	const runExecPromptWithRetries = async (sessionId) => {
		const maxRetries = options.promptRetries ?? 0;
		promptTurnActive = true;
		for (let attempt = 0;; attempt++) try {
			return await runExecPromptAttempt(sessionId);
		} catch (error) {
			if (await preparePromptRetry(error, attempt, maxRetries, () => promptTurnHadSideEffects, options.suppressSdkConsoleErrors, control?.signal)) continue;
			promptTurnActive = false;
			throw error;
		}
	};
	try {
		return await runWithOptionalInterrupt({
			handleProcessInterrupts: control?.handleProcessInterrupts,
			run: async () => {
				assertControlAuthority(authority);
				await measurePerf("runtime.exec.start", async () => {
					await withTimeout(client.start(authority), options.timeoutMs);
				});
				assertControlAuthority(authority);
				const createdSession = await measurePerf("runtime.exec.create_session", async () => {
					return await withTimeout(client.createSession(absolutePath(options.cwd), authority), options.timeoutMs);
				});
				assertControlAuthority(authority);
				const sessionId = createdSession.sessionId;
				initializeControlState(createdSession);
				const modelApplication = await applyRequestedModelIfAdvertised({
					client,
					sessionId,
					requestedModel: options.sessionOptions?.model,
					models: advertisedModelState(controlState),
					agentCommand: options.agentCommand,
					timeoutMs: options.timeoutMs,
					authority,
					onWarning: options.suppressSdkConsoleErrors ? void 0 : (message) => process.stderr.write(`[acpx] warning: ${message}\n`)
				});
				if (modelApplication.applied) controlState = applyModelSelection(controlState, modelApplication.modelId, modelApplication.response, modelApplication.resolvedModelId);
				const configured = await applySessionConfigOptions({
					client,
					sessionId,
					agentCommand: options.agentCommand,
					getState: () => controlState,
					setState: (state) => {
						controlState = state ?? {};
					},
					configOptions: options.configOptions,
					timeoutMs: options.timeoutMs,
					authority
				});
				controlState = configured.state ?? {};
				options.onSessionConfigured?.(describeSessionConfiguration({
					requestedModel: options.sessionOptions?.model,
					modelApplied: modelApplication.applied,
					state: controlState,
					selections: configured.selections
				}));
				assertControlAuthority(authority);
				output.setContext({ sessionId });
				const response = await runExecPromptWithRetries(sessionId);
				promptTurnActive = false;
				return {
					...toPromptResult(response.stopReason, sessionId, client, permissionStatsBefore, response._meta),
					...response.usage == null ? {} : { usage: response.usage }
				};
			},
			handleInterrupt: async () => {
				await client.cancelActivePrompt(INTERRUPT_CANCEL_WAIT_MS);
				await closeOwnedClient();
			}
		});
	} catch (error) {
		const failure = directExecutionError(error, authority.signal);
		const matchedAcpError = acpErrors.match(failure);
		attachAcpErrorPayload(failure, matchedAcpError);
		markOutputAlreadyEmitted(failure, matchedAcpError !== void 0 && shouldMarkAcpErrorsEmitted);
		throw failure;
	} finally {
		try {
			await closeOwnedClient();
		} finally {
			try {
				options.onPermissionStats?.(client.getPermissionStats());
			} catch {}
			output.flush();
		}
	}
}
async function sendSessionDirect(options, control) {
	const closeProvidedClient = control && options.client ? ownDirectClient(options.client, control.signal) : void 0;
	try {
		control?.signal.throwIfAborted();
		return await runSessionPrompt({
			ownedSignal: control?.signal,
			closeProvidedClient,
			waitSignal: control?.signal,
			handleProcessInterrupts: control?.handleProcessInterrupts,
			sessionRecordId: options.sessionId,
			prompt: options.prompt,
			mcpServers: options.mcpServers,
			permissionMode: options.permissionMode,
			resumePolicy: options.resumePolicy,
			nonInteractivePermissions: options.nonInteractivePermissions,
			permissionPolicy: options.permissionPolicy,
			agentProcessEnvironment: options.agentProcessEnvironment,
			authCredentials: options.authCredentials,
			authPolicy: options.authPolicy,
			fs: options.fs,
			terminal: options.terminal,
			outputFormatter: options.outputFormatter,
			errorEmissionPolicy: options.errorEmissionPolicy,
			onAcpMessage: options.onAcpMessage,
			onSessionUpdate: options.onSessionUpdate,
			onClientOperation: options.onClientOperation,
			onPermissionEscalation: options.onPermissionEscalation,
			timeoutMs: options.timeoutMs,
			suppressSdkConsoleErrors: options.suppressSdkConsoleErrors,
			verbose: options.verbose,
			client: options.client,
			skipConfigurationForLoadedSession: options.skipConfigurationForLoadedSession,
			sessionOptions: options.sessionOptions,
			configOptions: options.configOptions,
			onSessionConfigured: options.onSessionConfigured
		});
	} finally {
		await closeProvidedClient?.();
	}
}
// src/session/execution/queue-owner-runtime.ts
const QUEUE_OWNER_STARTUP_TIMEOUT_MS = 6e4;
const QUEUE_OWNER_HEARTBEAT_INTERVAL_MS = 5e3;
const QUEUE_OWNER_ACTIVE_TURN_CANCEL_GRACE_MS = 750;
async function submitToRunningOwner(options, waitForCompletion, extras) {
	return await trySubmitToRunningOwner({
		sessionId: options.sessionId,
		requestId: options.requestId,
		requireSharedRuntime: options.requireSharedRuntime,
		signal: options.signal,
		message: promptToDisplayText(options.prompt),
		prompt: options.prompt,
		mcpConfigPath: options.mcpConfigPath,
		mcpConfigFingerprint: options.mcpConfigFingerprint,
		permissionMode: options.permissionMode,
		resumePolicy: options.resumePolicy,
		nonInteractivePermissions: options.nonInteractivePermissions,
		permissionPolicy: options.permissionPolicy,
		outputFormatter: options.outputFormatter,
		errorEmissionPolicy: options.errorEmissionPolicy,
		timeoutMs: options.timeoutMs,
		suppressSdkConsoleErrors: options.suppressSdkConsoleErrors,
		promptRetries: options.promptRetries,
		waitForCompletion,
		verbose: options.verbose,
		sessionOptions: options.sessionOptions,
		onQueueAccepted: () => {
			extras?.onQueueAccepted?.();
			options.onQueueAccepted?.();
		},
		onPromptStarted: options.onPromptStarted
	});
}
function createQueueOwnerSharedClient(options, sessionRecord) {
	return new AcpClient({
		agentCommand: sessionRecord.agentCommand,
		agentArgv: sessionRecord.agentArgv,
		cwd: absolutePath(sessionRecord.cwd),
		mcpServers: options.mcpServers,
		permissionMode: options.permissionMode,
		nonInteractivePermissions: options.nonInteractivePermissions,
		...options.agentProcessEnvironment,
		authCredentials: options.authCredentials,
		authPolicy: options.authPolicy,
		fs: options.fs,
		terminal: options.terminal,
		suppressSdkConsoleErrors: options.suppressSdkConsoleErrors,
		verbose: options.verbose,
		sessionOptions: mergeSessionOptions(options.sessionOptions, sessionOptionsFromRecord(sessionRecord))
	});
}
function logDeferredCancelFailure(error, verbose) {
	if (!verbose) return;
	process.stderr.write(`[acpx] failed to apply deferred cancel: ${formatErrorMessage(error)}\n`);
}
function queueOwnerExitIsFatal(exit) {
	return exit.exited && (exit.spawnError !== void 0 || exit.inputError !== void 0 || exit.code !== 0 || exit.signal !== null);
}
function logQueueOwnerReady(params) {
	if (!params.verbose) return;
	process.stderr.write(`[acpx] queue owner ready for session ${params.sessionId} (ttlMs=${params.ttlMs}, maxQueueDepth=${params.maxQueueDepth})\n`);
}
async function closeQueueOwnerRuntime(params) {
	params.turnController.beginClosing();
	await params.sharedClient.close().catch(() => {});
	await params.owner?.close();
	await writeQueueOwnerLifecycleSnapshot(params.sessionId, params.sharedClient);
	if (params.verbose) process.stderr.write(`[acpx] queue owner stopped for session ${params.sessionId}\n`);
}
async function writeQueueOwnerLifecycleSnapshot(sessionId, sharedClient) {
	try {
		const record = await resolveSessionRecord(sessionId);
		applyLifecycleSnapshotToRecord(record, sharedClient.getAgentLifecycleSnapshot());
		await writeSessionRecord(record);
	} catch {}
}
async function settlesWithin(promise, timeoutMs) {
	let timer;
	const timeout = new Promise((resolve) => {
		timer = setTimeout(() => resolve(false), timeoutMs);
	});
	try {
		return await Promise.race([promise.then(() => true, () => true), timeout]);
	} finally {
		if (timer) clearTimeout(timer);
	}
}
function createQueueOwnerShutdownController(params) {
	let requested = false;
	let activeTurn;
	let activeTurnShutdown;
	let shutdownPromise;
	const drainActiveTurn = async () => {
		const turn = activeTurn;
		const pending = Promise.allSettled([turn, params.controls.drainAdmitted()]);
		if (turn) params.turnController.requestCancel().catch((error) => {
			logDeferredCancelFailure(error, params.verbose);
		});
		if (!await settlesWithin(pending, QUEUE_OWNER_ACTIVE_TURN_CANCEL_GRACE_MS)) await params.sharedClient.close().catch(() => {});
		await pending;
	};
	const request = () => {
		requested = true;
		params.stopHeartbeat();
		params.controls.stopAdmission();
		params.getOwner()?.beginShutdown();
		activeTurnShutdown ??= drainActiveTurn();
	};
	return {
		get requested() {
			return requested;
		},
		request,
		setActiveTurn: (turn) => {
			activeTurn = turn;
			if (requested) activeTurnShutdown = Promise.all([activeTurnShutdown, drainActiveTurn()]).then(() => {});
		},
		clearActiveTurn: (turn) => {
			if (activeTurn === turn) activeTurn = void 0;
		},
		drain: () => {
			request();
			return activeTurnShutdown;
		},
		shutdown: () => {
			request();
			shutdownPromise ??= (async () => {
				await activeTurnShutdown;
				await params.getBackendClose()?.catch(() => {});
				await closeQueueOwnerRuntime({
					owner: params.getOwner(),
					turnController: params.turnController,
					sharedClient: params.sharedClient,
					sessionId: params.sessionId,
					verbose: params.verbose
				});
			})();
			return shutdownPromise;
		}
	};
}
function applyRequestedShutdown(owner, shutdown) {
	if (shutdown.requested) owner.beginShutdown();
}
function startQueueOwnerHeartbeat(params) {
	if (!params.enabled) return;
	return setInterval(() => {
		params.refresh(params.owner.queueDepth());
	}, QUEUE_OWNER_HEARTBEAT_INTERVAL_MS);
}
function createLeaseHeartbeat(lease, shutdown) {
	let guardFailure;
	return {
		refresh: async (queueDepth) => {
			if (shutdown.requested) return;
			await refreshQueueOwnerLease(lease, { queueDepth }).catch((error) => {
				if (error instanceof QueueLeaseGuardSettlementError) {
					guardFailure ??= error;
					shutdown.request();
				}
			});
		},
		throwIfFailed: () => {
			if (guardFailure) throw guardFailure;
		}
	};
}
async function runSessionQueueOwner(options) {
	const signals = [
		"SIGINT",
		"SIGTERM",
		"SIGHUP"
	];
	let stopRequested = false;
	let requestRuntimeStop;
	const onSignal = () => {
		stopRequested = true;
		requestRuntimeStop?.();
	};
	try {
		for (const signal of signals) process.on(signal, onSignal);
		const lease = await tryAcquireQueueOwnerLease(options.sessionId, {
			path: options.mcpConfigPath,
			fingerprint: options.mcpConfigFingerprint
		});
		if (!lease) return;
		let runtimeFailure;
		try {
			await runQueueOwnerRuntime(options, lease, (requestStop) => {
				requestRuntimeStop = requestStop;
				if (stopRequested) requestStop();
			});
		} catch (error) {
			runtimeFailure = { error };
		}
		try {
			await releaseQueueOwnerLease(lease);
		} catch (error) {
			if (runtimeFailure) throw new AggregateError([runtimeFailure.error, error], "Queue owner shutdown failed", { cause: error });
			throw error;
		}
		if (runtimeFailure) throw runtimeFailure.error;
	} finally {
		for (const signal of signals) process.off(signal, onSignal);
	}
}
async function keepOwnerForPendingControls(controls, shutdown) {
	if (shutdown.requested || !controls.hasPending) return false;
	await controls.drainAdmitted();
	return !shutdown.requested;
}
async function runQueueOwnerRuntime(options, lease, bindStopRequest) {
	const sessionRecord = await resolveSessionRecord(options.sessionId);
	let owner;
	let heartbeatTimer;
	const sharedClient = createQueueOwnerSharedClient(options, sessionRecord);
	const ttlMs = normalizeQueueOwnerTtlMs(options.ttlMs);
	const maxQueueDepth = Math.max(1, Math.round(options.maxQueueDepth ?? 16));
	const taskPollTimeoutMs = ttlMs === 0 ? void 0 : ttlMs;
	const initialTaskPollTimeoutMs = taskPollTimeoutMs == null ? void 0 : Math.max(taskPollTimeoutMs, 1e3);
	const turnController = new QueueOwnerTurnController();
	let activeControls;
	let backendCloseRequest;
	const controls = new QueueOwnerControlAdmission({ runIdle: async (invoke, controlOptions) => await runIdleOwnerControl({
		...controlOptions,
		client: sharedClient,
		sessionId: options.sessionId,
		verbose: options.verbose,
		onRetirementFailure: () => shutdown.request()
	}, invoke) });
	const applyPendingCancel = async () => {
		return await turnController.applyPendingCancel();
	};
	const scheduleApplyPendingCancel = () => {
		applyPendingCancel().catch((error) => {
			logDeferredCancelFailure(error, options.verbose);
		});
	};
	const setActiveController = (controller) => {
		activeControls = controller;
		turnController.setActiveController(controller);
		scheduleApplyPendingCancel();
	};
	const clearActiveController = () => {
		activeControls = void 0;
		turnController.clearActiveController();
	};
	const closeActiveBackendSession = (timeoutMs) => {
		backendCloseRequest ??= Promise.resolve().then(async () => {
			await shutdown.drain();
			const latestRecord = await resolveSessionRecord(options.sessionId);
			if (!sharedClient.supportsCloseSession()) return false;
			await withTimeout(sharedClient.closeSession(latestRecord.acpSessionId), timeoutMs);
			return true;
		});
		return backendCloseRequest;
	};
	const runPromptTurn = async (run) => {
		const waitSignal = turnController.beginTurn();
		const { ticket, priorIdle } = controls.beginPrompt();
		if (shutdown.requested) turnController.requestCancel().catch(() => {});
		try {
			await priorIdle;
			return await run(waitSignal, ticket);
		} finally {
			await controls.seal(ticket);
			controls.release(ticket);
			turnController.endTurn();
		}
	};
	const shutdown = createQueueOwnerShutdownController({
		getOwner: () => owner,
		stopHeartbeat: () => {
			if (heartbeatTimer) {
				clearInterval(heartbeatTimer);
				heartbeatTimer = void 0;
			}
		},
		turnController,
		controls,
		getBackendClose: () => backendCloseRequest,
		sharedClient,
		sessionId: options.sessionId,
		verbose: options.verbose
	});
	bindStopRequest(shutdown.request);
	const heartbeat = createLeaseHeartbeat(lease, shutdown);
	try {
		owner = await SessionQueueOwner.start(lease, {
			cancelPrompt: async () => {
				if (!await turnController.requestCancel()) return false;
				await applyPendingCancel();
				return true;
			},
			steerPrompt: async (prompt, requestId) => await turnController.requestSteer(prompt, requestId),
			closeSession: async (timeoutMs) => await closeActiveBackendSession(timeoutMs),
			setSessionMode: async (modeId, timeoutMs) => {
				await controls.run((context, deadline) => context.setSessionMode(modeId, deadline), timeoutMs, { replacingMode: true });
			},
			setSessionModel: async (modelId, timeoutMs) => await controls.run((context, deadline) => context.setSessionModel(modelId, deadline), timeoutMs, { replacingConfigOption: { key: "model" } }),
			setSessionConfigOption: async (configId, value, timeoutMs, normalizeModelSelector) => {
				return await controls.run((context, deadline) => context.setSessionConfigOption(configId, value, deadline, normalizeModelSelector), timeoutMs, { replacingConfigOption: { key: configId } });
			}
		}, {
			maxQueueDepth,
			onQueueDepthChanged: (queueDepth) => {
				setPerfGauge("queue.owner.depth", queueDepth);
				heartbeat.refresh(queueDepth);
			}
		});
		applyRequestedShutdown(owner, shutdown);
		logQueueOwnerReady({
			sessionId: options.sessionId,
			ttlMs,
			maxQueueDepth,
			verbose: options.verbose
		});
		await heartbeat.refresh(owner.queueDepth());
		heartbeatTimer = startQueueOwnerHeartbeat({
			enabled: !shutdown.requested,
			refresh: heartbeat.refresh,
			owner
		});
		let isFirstTask = true;
		while (true) {
			const pollTimeoutMs = isFirstTask ? initialTaskPollTimeoutMs : taskPollTimeoutMs;
			const task = await owner.nextTask(pollTimeoutMs);
			if (!task) {
				if (await keepOwnerForPendingControls(controls, shutdown)) continue;
				break;
			}
			isFirstTask = false;
			const turnPromise = runPromptTurn(async (waitSignal, ticket) => {
				try {
					await runQueuedTask(options.sessionId, task, {
						sharedClient,
						verbose: options.verbose,
						mcpServers: options.mcpServers,
						nonInteractivePermissions: options.nonInteractivePermissions,
						agentProcessEnvironment: options.agentProcessEnvironment,
						authCredentials: options.authCredentials,
						authPolicy: options.authPolicy,
						suppressSdkConsoleErrors: options.suppressSdkConsoleErrors,
						promptRetries: task.promptRetries ?? 0,
						sessionOptions: options.sessionOptions,
						onClientAvailable: setActiveController,
						onClientClosed: clearActiveController,
						onClientCloseFailure: shutdown.request,
						onPromptFinalizing: () => controls.seal(ticket),
						onPromptActive: async () => {
							if (activeControls) controls.publish(ticket, activeControls);
							await applyPendingCancel();
						},
						handleProcessInterrupts: false,
						waitSignal
					});
				} finally {
					checkpointPerfMetricsCapture();
				}
			});
			shutdown.setActiveTurn(turnPromise);
			try {
				await turnPromise;
			} finally {
				shutdown.clearActiveTurn(turnPromise);
				owner.completeTask(task);
			}
		}
	} finally {
		await shutdown.shutdown();
		await lease.updates;
	}
	heartbeat.throwIfFailed();
}
async function sendSession(options) {
	options.signal?.throwIfAborted();
	const waitForCompletion = options.waitForCompletion !== false;
	const queuedToOwner = await submitToRunningOwner(options, waitForCompletion);
	if (queuedToOwner) return queuedToOwner;
	options.signal?.throwIfAborted();
	const owner = spawnQueueOwnerProcess(queueOwnerRuntimeOptionsFromSend(options), options.queueOwnerArgs);
	const onQueueAccepted = () => {
		owner.stopStartupCapture();
	};
	try {
		const startupDeadline = Date.now() + QUEUE_OWNER_STARTUP_TIMEOUT_MS;
		while (Date.now() < startupDeadline) {
			options.signal?.throwIfAborted();
			const queued = await submitToRunningOwner(options, waitForCompletion, { onQueueAccepted });
			if (queued) return queued;
			const exit = owner.getExitState();
			if (queueOwnerExitIsFatal(exit)) {
				const message = formatQueueOwnerStartupFailure({
					sessionId: options.sessionId,
					exit,
					logTail: owner.readLogTail()
				});
				throw new Error(message);
			}
			await waitMs(50);
		}
		const message = formatQueueOwnerStartupFailure({
			sessionId: options.sessionId,
			exit: owner.getExitState(),
			logTail: owner.readLogTail()
		});
		throw new Error(message);
	} finally {
		owner.stopStartupCapture();
	}
}
const queueOwnerRuntimeTestInternals = { queueOwnerExitIsFatal };
export { AUTH_POLICIES, AcpClient, AcpxOperationalError, AgentSpawnError, DEFAULT_HISTORY_LIMIT, DEFAULT_QUEUE_OWNER_TTL_MS, DISCARD_OUTPUT_FORMATTER, EXIT_CODES, InterruptedError, LiveSessionCheckpoint, NON_INTERACTIVE_PERMISSION_POLICIES, OUTPUT_FORMATS, PERMISSION_MODES, PERMISSION_POLICY_ACTIONS, PromptInputValidationError, REQUESTED_MODEL_UNSUPPORTED_ERROR_CODE, REQUESTED_MODEL_UNSUPPORTED_REASONS, RequestedModelUnsupportedError, SESSION_RECORD_SCHEMA, SESSION_STEERING_METHOD, SessionNotFoundError, SessionResolutionError, SessionWatchError, TimeoutError, __exportAll, _usingCtx, absolutePath, acquireSessionImport, acquireSessionScope, advertisedModelState, agentEnvironmentIdentity, applyConfigOptionSelection, applyConfigOptionsToRecord, applyConversation, applyInitialModelSelection, applyInitializeResultToRecord, applyLifecycleSnapshotToRecord, applyModelSelection, applyRequestedModelIfAdvertised, assertControlAuthority, assertPersistedKeyPolicy, boundedEventMaxSegments, buildQueueOwnerArgOverride, cancelSessionPrompt, canonicalAgentCommand, cloneSessionAcpxState, cloneSessionConversation, closeSession, compactionSummaryText, connectAndLoadSession, createInitialSessionRecord, createSession, createSessionConversation, createSessionWithClient, defaultSessionEventLog, describeSpawnEnoent, ensureSession, exitCodeForOutputErrorCode, extractAcpError, extractSessionUpdateNotification, fileReadError, findGitRepositoryRoot, findSession, findSessionByDirectoryWalk, flushPerfMetricsCapture, getAcpxVersion, installPerfMetricsCapture, ipc_exports, isAcpJsonRpcMessage, isAcpResourceNotFoundError, isAgentProcessEnvEntry, isEnvName, isLegacyZedCodexAcpInvocation, isProcessAlive, isRequestedModelUnsupportedError, listAgentSessions, listSessionEvents, listSessions, listSessionsForAgent, mergePromptSourceWithText, modelStateFromConfigOptions, normalizeAgentSessionId, normalizeName, normalizeOutputError, normalizeQueueOwnerTtlMs, normalizeSessionOptionShape, observeProcessIncarnation, parseJsonRpcErrorMessage, parsePermissionNotice, parsePromptSource, parsePromptStopReason, parseSessionRecord, permissionModeSatisfies, persistSessionOptions, probeQueueOwnerHealth, promptToDisplayText, pruneSessions, queueOwnerRuntimeTestInternals, readQueueOwnerRecord, readSessionRecord, reconcileAgentSessionId, recordClientOperation, recordPromptSubmission, recordSessionUpdate, resolveRequestedConfigOption, resolveRequestedModelId, resolveSessionRecord, resolveSteeringMethod, runOnce, runPromptTurn, runQueuedTask, runSessionQueueOwner, sendSession, sendSessionDirect, serializeSessionRecordForDisk, sessionControlTestInternals, sessionEventActivePath, sessionEventLockPath, sessionOptionsFromRecord, sessionUpdateHasRequiredFields, setDesiredModeId, setSessionConfigOption, setSessionConfigOptionOnOwner, setSessionMode, setSessionModeOnOwner, setSessionModel, setSessionModelOnOwner, snapshotEnvNames, textPrompt, tryCancelOnRunningOwner, watchSession, withConnectedSession, withInterrupt, withTimeout, writePrivateFile, writePrivateJsonFile, writeSessionRecord };
