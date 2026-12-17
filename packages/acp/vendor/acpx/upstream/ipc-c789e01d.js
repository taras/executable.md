import { randomUUID } from "node:crypto";
import { D as OUTPUT_ERROR_CODES, H as PermissionPromptUnavailableError, L as AuthPolicyError, O as OUTPUT_ERROR_ORIGINS, T as EXIT_CODES, U as QueueConnectionError, V as PermissionDeniedError, W as QueueProtocolError, Y as SessionResolutionError, c as waitMs, i as resolveUsableQueueOwner, t as readQueueOwnerRecord, u as settlePendingQueueLeaseGuard, v as measurePerf, y as recordPerfDuration } from "./lease-store-ae8fe9bc.js";
import net from "node:net";
import { c as textPrompt, i as isPromptInput, u as isAcpJsonRpcMessage } from "./prompt-content-e7639c14.js";
import fs from "node:fs";
import path from "node:path";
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
// src/acp/error-shapes.ts
const RESOURCE_NOT_FOUND_ACP_CODES = /* @__PURE__ */ new Set([-32001, -32002]);
function asRecord$2(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	return value;
}
function toAcpErrorPayload(value) {
	const record = asRecord$2(value);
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
	const record = asRecord$2(value);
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
	const record = asRecord$2(value);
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
function asRecord$1(value) {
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
	const data = asRecord$1(acp.data);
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
	const record = asRecord$1(error);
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
	return error.name === "CommanderError" || error.name === "InvalidArgumentError" || asRecord$1(error)?.code === "commander.invalidArgument";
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
	constructor(server, controlHandlers, lease, options) {
		this.server = server;
		this.controlHandlers = controlHandlers;
		this.ownerGeneration = lease.ownerGeneration;
		this.maxQueueDepth = Math.max(1, Math.round(options.maxQueueDepth));
		this.maxRequestBytes = queueRequestByteLimit(options.maxRequestBytes?.toString());
		this.onQueueDepthChanged = options.onQueueDepthChanged;
	}
	static async start(lease, controlHandlers, options = { maxQueueDepth: 16 }) {
		const ownerRef = { current: void 0 };
		const server = net.createServer((socket) => {
			ownerRef.current?.handleConnection(socket);
		});
		ownerRef.current = new SessionQueueOwner(server, controlHandlers, lease, options);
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
		return ownerRef.current;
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
		let buffer = "";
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
		socket.on("data", (chunk) => {
			buffer += chunk;
			let index = buffer.indexOf("\n");
			while (index >= 0) {
				const rawLine = buffer.slice(0, index);
				if (this.rejectOversizedRequest(socket, rawLine)) return;
				const line = rawLine.trim();
				buffer = buffer.slice(index + 1);
				if (line.length > 0) processLine(line);
				index = buffer.indexOf("\n");
			}
			this.rejectOversizedRequest(socket, buffer);
		});
		socket.on("error", () => {});
	}
	rejectOversizedRequest(socket, line) {
		if (!queueRequestExceedsLimit(line, this.maxRequestBytes)) return false;
		socket.destroy();
		return true;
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
export { trySetModeOnRunningOwner as a, SessionQueueOwner as c, formatErrorMessage as d, isRetryablePromptError as f, __exportAll as g, isAcpResourceNotFoundError as h, trySetConfigOptionOnRunningOwner as i, probeQueueOwnerHealth as l, extractAcpError as m, tryCancelOnRunningOwner as n, trySetModelOnRunningOwner as o, normalizeOutputError as p, tryCloseSessionOnRunningOwner as r, trySubmitToRunningOwner as s, ipc_exports as t, exitCodeForOutputErrorCode as u };

//# sourceMappingURL=ipc-c789e01d.js.map