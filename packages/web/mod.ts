/**
 * @module
 * Loopback browser page hosting and single-submission wait for executable.md.
 *
 * `livePage()` serves a caller-supplied HTML page and optional same-origin
 * assets on `127.0.0.1` behind an unguessable per-run token, opens it through
 * `FormOpener`, waits for one validated JSON submission to `POST /f/<token>/submit`,
 * and tears down in one scope. `usePageServer()` exposes the underlying server
 * resource directly when a caller manages announcing or responding itself.
 *
 * `FormOpener` is how a live page asks for its URL to be opened; a failed open
 * is a warning because the URL is printed first and the server keeps waiting.
 * `FormResponder` and `submitForm()` let tests and harnesses submit through the
 * real HTTP protocol without bypassing headers, size limits, validation, or
 * single-submission reservation. `renderBody()` turns untrusted Markdown into
 * sanitized HTML safe to embed in a caller-supplied page.
 */

export { livePage } from "./src/live-page.ts";
export type { LivePageInput } from "./src/live-page.ts";
export { usePageServer } from "./src/server.ts";
export type {
  PageAsset,
  PageServer,
  PageServerInput,
  PageServerSeams,
  SubmissionIssue,
} from "./src/server.ts";
export type { ResponseChannel } from "./src/response-channel.ts";
export { FormOpener } from "./src/opener.ts";
export type { FormOpenerApi } from "./src/opener.ts";
export { FormResponder, submitForm } from "./src/responder.ts";
export type { FormResponderApi, FormResponse } from "./src/responder.ts";
export { renderBody } from "./src/markdown.ts";
export { CONTENT_SECURITY_POLICY, SECURITY_HEADERS } from "./src/page.ts";
export { JsonParseError, parseJson, parseJsonObject } from "./src/json.ts";
export type { Json, JsonObject } from "./src/json.ts";
