// src/acp/jsonrpc.ts
function asRecord$1(value) {
	if (!value || typeof value !== "object" || Array.isArray(value)) return null;
	return value;
}
function isAcpMessageObject(value) {
	return asRecord$1(value) !== null;
}
function hasValidId(value) {
	return value === null || typeof value === "string" || typeof value === "number" && Number.isFinite(value);
}
function isErrorObject(value) {
	const record = asRecord$1(value);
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
	const record = asRecord$1(value);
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
	const block = asRecord$1(value);
	if (block === null || typeof block.type !== "string") return false;
	if (block.type === "resource") return isEmbeddedResource(block.resource);
	return (Object.hasOwn(REQUIRED_BLOCK_FIELDS, block.type) ? REQUIRED_BLOCK_FIELDS[block.type] : []).every((field) => typeof block[field] === "string");
}
/** An embedded resource needs a `uri` and its `text` or `blob` contents. */
function isEmbeddedResource(value) {
	const resource = asRecord$1(value);
	return resource !== null && typeof resource.uri === "string" && (typeof resource.text === "string" || typeof resource.blob === "string");
}
function isChunkContent(value) {
	const content = asRecord$1(value);
	return content !== null && typeof content.type === "string" && (content.type !== "text" || typeof content.text === "string");
}
function isPlanEntry(value) {
	const entry = asRecord$1(value);
	return entry !== null && typeof entry.status === "string" && typeof entry.content === "string";
}
function extractSessionUpdateNotification(message) {
	if (!isSessionUpdateNotification(message)) return;
	const params = asRecord$1(message.params);
	if (!params) return;
	const sessionId = typeof params.sessionId === "string" ? params.sessionId : null;
	if (!sessionId) return;
	const update = asRecord$1(params.update);
	if (!update || !sessionUpdateHasRequiredFields(update)) return;
	return {
		sessionId,
		update
	};
}
function parsePromptStopReason(message) {
	if (!Object.hasOwn(message, "id") || !Object.hasOwn(message, "result")) return;
	const record = asRecord$1(message.result);
	if (!record) return;
	return typeof record.stopReason === "string" ? record.stopReason : void 0;
}
function parsePermissionNotice(message) {
	if (!Object.hasOwn(message, "id") || !Object.hasOwn(message, "result")) return;
	const notice = asRecord$1(asRecord$1(asRecord$1(message.result)?._meta)?.acpx)?.permissionNotice;
	return typeof notice === "string" ? notice : void 0;
}
function parseJsonRpcErrorMessage(message) {
	if (!Object.hasOwn(message, "error")) return;
	const errorRecord = asRecord$1(message.error);
	if (!errorRecord || typeof errorRecord.message !== "string") return;
	return errorRecord.message;
}
// src/prompt-content.ts
var PromptInputValidationError = class extends Error {
	constructor(message) {
		super(message);
		this.name = "PromptInputValidationError";
	}
};
function asRecord(value) {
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
	const record = asRecord(value);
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
	if (!asRecord(record.resource)) return `prompt[${index}] resource block must include a resource object`;
	return isResourcePayload(record.resource) ? void 0 : `prompt[${index}] resource block resource must include a non-empty uri and a string text or blob field`;
}
function getContentBlockValidationError(value, index) {
	const record = asRecord(value);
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
		const record = asRecord(block);
		if (!record || record.type !== "text" || typeof record.text !== "string") continue;
		text = (text ?? "") + record.text;
	}
	return text;
}
export { mergePromptSourceWithText as a, textPrompt as c, isAcpMessageObject as d, isSessionUpdateNotification as f, sessionUpdateHasRequiredFields as g, parsePromptStopReason as h, isPromptInput as i, extractSessionUpdateNotification as l, parsePermissionNotice as m, compactionSummaryText as n, parsePromptSource as o, parseJsonRpcErrorMessage as p, getUnsupportedPromptContentMessage as r, promptToDisplayText as s, PromptInputValidationError as t, isAcpJsonRpcMessage as u };

//# sourceMappingURL=prompt-content-e7639c14.js.map