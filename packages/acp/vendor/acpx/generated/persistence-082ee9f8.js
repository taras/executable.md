import { A as splitCommandLine, n as AGENT_REGISTRY, r as BUILT_IN_AGENT_PACKAGES, t as AGENT_ARGV_REGISTRY } from "./agent-registry-a37d3da6.js";
import { J as SessionNotFoundError, M as SESSION_RECORD_SCHEMA, N as AcpxOperationalError, Y as SessionResolutionError, _ as incrementPerfCounter, v as measurePerf } from "./lease-store-ae8fe9bc.js";
import { u as isAcpJsonRpcMessage } from "./prompt-content-e7639c14.js";
import { n as normalizeAgentSessionId } from "./agent-session-id-7a98b9c3.js";
import { statSync } from "node:fs";
import path from "node:path";
import fs$1 from "node:fs/promises";
import os from "node:os";
import { statRegularFile, tempFile } from "@openclaw/fs-safe/advanced";
import { setTimeout } from "node:timers/promises";
import { root } from "@openclaw/fs-safe";
import { z } from "zod";
// \0@oxc-project+runtime@0.162.0/helpers/esm/usingCtx.js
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
		pending: Buffer.alloc(0),
		sequence: 0,
		messageSequence: 0,
		requestId: null
	};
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
			await setTimeout(5, void 0, { signal });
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
			await setTimeout(5, void 0, { signal });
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
				activePartial: active.pending.length > 0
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
					activePartial: active.pending.length > 0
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
		for (;;) {
			signal?.throwIfAborted();
			this.consumePending(state, page);
			if (pageFull(page) || state.offset >= size) return;
			const { bytesRead } = await handle.read(buffer, 0, Math.min(buffer.length, size - state.offset), state.offset);
			if (bytesRead === 0) corrupt("Session journal changed while reading");
			state.offset += bytesRead;
			state.pending = Buffer.concat([state.pending, buffer.subarray(0, bytesRead)]);
		}
	}
	consumePending(state, page) {
		const pending = state.pending;
		let start = 0;
		for (let end = pending.indexOf(10); end >= 0; end = pending.indexOf(10, start)) {
			this.consumeLine(pending.subarray(start, end).toString("utf8"), state, page, end - start + 1);
			start = end + 1;
			if (pageFull(page)) break;
		}
		state.pending = Buffer.from(pending.subarray(start));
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
	await settleUnlessAborted(setTimeout(snapshot.hasMore ? 0 : 100, void 0, { signal: options.signal }), options.signal);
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
		"npx -y --package=@agentclientprotocol/codex-acp@^1.1.5 -- codex-acp"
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
function asRecord(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return;
	return value;
}
function hasOwn(source, key) {
	return Object.prototype.hasOwnProperty.call(source, key);
}
function isStringArray(value) {
	return Array.isArray(value) && value.every((entry) => typeof entry === "string");
}
function parseAgentInfo(value) {
	const info = asRecord(value);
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
		const option = asRecord(entry);
		return option?.category === "model" || option?.id === "model";
	});
}
function parseConfigOptions(raw) {
	if (!Array.isArray(raw) || !raw.every((entry) => asRecord(entry) !== void 0)) return;
	return raw;
}
function parseAvailableCommand(raw) {
	if (typeof raw === "string") {
		const name = raw.trim();
		return name ? { name } : void 0;
	}
	const record = asRecord(raw);
	if (!record) return;
	const name = parseNonEmptyString(record.name);
	if (!name) return;
	const description = parseNonEmptyString(record.description);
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
function parseNonEmptyString(value) {
	if (typeof value !== "string") return;
	const trimmed = value.trim();
	return trimmed ? trimmed : void 0;
}
function parseTokenUsage(raw) {
	if (raw === void 0 || raw === null) return;
	const record = asRecord(raw);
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
	const record = asRecord(raw);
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
	const record = asRecord(raw);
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
	const record = asRecord(size);
	return !!record && isFiniteNumber(record.width) && isFiniteNumber(record.height);
}
function isSessionMessageImage(raw) {
	const record = asRecord(raw);
	if (!record || typeof record.source !== "string" || !isOptionalString(record.mime_type)) return false;
	return isValidImageSize(record.size);
}
function isSessionMessageAudio(raw) {
	const record = asRecord(raw);
	return !!record && typeof record.source === "string" && typeof record.mime_type === "string";
}
function isFiniteNumber(value) {
	return typeof value === "number" && Number.isFinite(value);
}
function isUserContent(raw) {
	const record = asRecord(raw);
	if (!record) return false;
	if (typeof record.Text === "string") return true;
	if (record.Mention !== void 0) {
		const mention = asRecord(record.Mention);
		return !!mention && typeof mention.uri === "string" && typeof mention.content === "string";
	}
	if (record.Image !== void 0) return isSessionMessageImage(record.Image);
	if (record.Audio !== void 0) return isSessionMessageAudio(record.Audio);
	return false;
}
function isToolUse(raw) {
	const record = asRecord(raw);
	return !!record && hasStringFields(record, [
		"id",
		"name",
		"raw_input"
	]) && hasOwn(record, "input") && typeof record.is_input_complete === "boolean" && isOptionalString(record.thought_signature);
}
function hasStringFields(record, keys) {
	return keys.every((key) => typeof record[key] === "string");
}
function isOptionalString(value) {
	return value === void 0 || value === null || typeof value === "string";
}
function isToolResultContent(raw) {
	const record = asRecord(raw);
	if (!record) return false;
	if (typeof record.Text === "string") return true;
	if (record.Image !== void 0) return isSessionMessageImage(record.Image);
	return false;
}
function isToolResult(raw) {
	const record = asRecord(raw);
	return !!record && typeof record.tool_use_id === "string" && typeof record.tool_name === "string" && typeof record.is_error === "boolean" && isToolResultContent(record.content);
}
function isAgentContent(raw) {
	const record = asRecord(raw);
	if (!record) return false;
	if (typeof record.Text === "string") return true;
	if (record.Thinking !== void 0) return isThinkingContent(record.Thinking);
	if (typeof record.RedactedThinking === "string") return true;
	if (record.ToolUse !== void 0) return isToolUse(record.ToolUse);
	return false;
}
function isThinkingContent(raw) {
	const thinking = asRecord(raw);
	return !!thinking && typeof thinking.text === "string" && isOptionalString(thinking.signature);
}
function isUserMessage(raw) {
	const record = asRecord(raw);
	if (!record || record.User === void 0) return false;
	const user = asRecord(record.User);
	return !!user && typeof user.id === "string" && Array.isArray(user.content) && user.content.every((entry) => isUserContent(entry));
}
function isAgentMessage(raw) {
	const record = asRecord(raw);
	if (!record || record.Agent === void 0) return false;
	const agent = asRecord(record.Agent);
	if (!agent || !Array.isArray(agent.content) || !agent.content.every(isAgentContent)) return false;
	const toolResults = asRecord(agent.tool_results);
	if (!toolResults) return false;
	return Object.values(toolResults).every(isToolResult);
}
function isConversationMessage(raw) {
	return raw === "Resume" || isUserMessage(raw) || isAgentMessage(raw);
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
function parseAcpxState(raw) {
	const record = asRecord(raw);
	if (!record) return;
	const state = {};
	if (record.session_origin === "new" || record.session_origin === "resume") state.session_origin = record.session_origin;
	if (record.reset_on_next_ensure === true) state.reset_on_next_ensure = true;
	assignStringState(state, "current_mode_id", record.current_mode_id);
	assignStringState(state, "desired_mode_id", record.desired_mode_id);
	const desiredConfigOptions = parseStringMap(record.desired_config_options);
	if (desiredConfigOptions) state.desired_config_options = desiredConfigOptions;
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
	const record = asRecord(raw);
	if (!record) return;
	const parsed = Object.fromEntries(Object.entries(record).filter((entry) => typeof entry[1] === "string"));
	return Object.keys(parsed).length > 0 || preserveEmpty ? parsed : void 0;
}
function assignParsedSessionOptions(state, raw) {
	const sessionOptions = asRecord(raw);
	if (!sessionOptions) return;
	const parsedSessionOptions = {};
	if (typeof sessionOptions.model === "string") parsedSessionOptions.model = sessionOptions.model;
	if (isStringArray(sessionOptions.allowed_tools)) parsedSessionOptions.allowed_tools = [...sessionOptions.allowed_tools];
	assignSessionOptionDisallowedTools(parsedSessionOptions, sessionOptions.disallowed_tools);
	if (isPositiveInteger(sessionOptions.max_turns)) parsedSessionOptions.max_turns = sessionOptions.max_turns;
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
	const appendRecord = asRecord(value);
	if (appendRecord && typeof appendRecord.append === "string" && appendRecord.append.length > 0) options.system_prompt = { append: appendRecord.append };
}
function parseEventLog(raw, sessionId) {
	const record = asRecord(raw);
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
	return typeof record.active_path === "string" && isPositiveInteger(record.segment_count) && isPositiveInteger(record.max_segment_bytes) && isPositiveInteger(record.max_segments);
}
function isPositiveInteger(value) {
	return typeof value === "number" && Number.isInteger(value) && value > 0;
}
function parseImportedFrom(raw) {
	if (raw == null) return;
	const record = asRecord(raw);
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
	return isPositiveInteger(value) ? value : null;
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
	const record = asRecord(raw);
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
		agentCapabilities: asRecord(record.agent_capabilities),
		agentInfo: parseAgentInfo(record.agent_info),
		initializeMeta: asRecord(record.initialize_meta),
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
	return hasStringFields(record, [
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
function isRecord(value) {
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
	if (!isRecord(value)) return;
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
async function ensureSessionDir() {
	await fs$1.mkdir(sessionBaseDir(), {
		recursive: true,
		mode: 448
	});
}
async function* sessionRecords(readOnly = false) {
	if (!readOnly) await ensureSessionDir();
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
	await ensureSessionDir();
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
function isoNow() {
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
export { sessionEventSegmentPath as A, boundedEventMaxSegments as C, sessionBaseDir as D, retainedEventMaxSegments as E, writePrivateJsonFile as M, _usingCtx as N, sessionEventActivePath as O, DEFAULT_EVENT_SEGMENT_MAX_BYTES as S, existingEventSegmentIndices as T, serializeSessionRecordForDisk as _, findSessionByDirectoryWalk as a, SessionWatchError as b, listSessionsForAgent as c, readSessionRecord as d, resolveSessionRecord as f, canonicalAgentCommand as g, parseSessionRecord as h, findSession as i, writePrivateFile as j, sessionEventLockPath as k, normalizeName as l, assertPersistedKeyPolicy as m, absolutePath as n, isoNow as o, writeSessionRecord as p, findGitRepositoryRoot as r, listSessions as s, DEFAULT_HISTORY_LIMIT as t, pruneSessions as u, SESSION_JOURNAL_SCHEMA as v, defaultSessionEventLog as w, watchSession as x, SessionJournalReader as y };
