/**
 * Fixtures and observation helpers for the page-server tests.
 *
 * Supplies realistic caller-provided pages, assets, validators, and a way to
 * inspect whether `submission` has settled without waiting on it so refusal
 * tests can assert that the page stays open.
 */

import { race, spawn } from "effection";
import type { Operation } from "effection";
import { once } from "@effectionx/node/events";
import { connect } from "node:net";

import type { Json } from "../src/json.ts";
import type { PageAsset, PageServer, PageServerInput, SubmissionIssue } from "../src/server.ts";

export const PAGE_HTML = [
  "<!DOCTYPE html>",
  '<html lang="en">',
  "  <head>",
  '    <meta charset="utf-8">',
  "    <title>Review</title>",
  '    <link rel="stylesheet" href="app.css">',
  "  </head>",
  "  <body>",
  "    <h1>Review</h1>",
  "    <p>Please decide.</p>",
  '    <script src="app.js"></script>',
  "  </body>",
  "</html>",
  "",
].join("\n");

export const APP_JS = "/* caller script fixture */\nglobalThis.__APP__ = 1;\n";
export const APP_CSS = ":root { --fixture: 1; }\n";
export const BINARY_ASSET = new Uint8Array([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0xff,
]);

export const DEFAULT_ASSETS: Readonly<Record<string, PageAsset>> = {
  "app.js": { body: APP_JS, contentType: "text/javascript; charset=utf-8" },
  "app.css": { body: APP_CSS, contentType: "text/css; charset=utf-8" },
  "logo.png": { body: BINARY_ASSET, contentType: "image/png" },
};

/** Synchronous validator matching `{ decision: "approve" | "reject", note?: string }`. */
export function validateReview(value: Json): readonly SubmissionIssue[] | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [{ path: "", message: "expected a JSON object" }];
  }
  const issues: SubmissionIssue[] = [];
  const decision = value.decision;
  if (decision !== "approve" && decision !== "reject") {
    issues.push({ path: "/decision", message: 'must be "approve" or "reject"' });
  }
  if ("note" in value && typeof value.note !== "string") {
    issues.push({ path: "/note", message: "must be a string" });
  }
  for (const key of Object.keys(value)) {
    if (key !== "decision" && key !== "note") {
      issues.push({ path: `/${key}`, message: "unexpected property" });
    }
  }
  return issues;
}

/** Synchronous validator matching `{ note: string }`, for size tests. */
export function validateNote(value: Json): readonly SubmissionIssue[] | undefined {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return [{ path: "", message: "expected a JSON object" }];
  }
  if (typeof value.note !== "string") {
    return [{ path: "/note", message: "note must be a string" }];
  }
  return undefined;
}

export function pageInput(overrides: Partial<PageServerInput> = {}): PageServerInput {
  return {
    html: PAGE_HTML,
    assets: DEFAULT_ASSETS,
    validate: validateReview,
    ...overrides,
  };
}

/** The port and origin a URL names, so tests can address the live server. */
export function addressOf(url: string): { port: number; origin: string; prefix: string } {
  const parsed = new URL(url);
  return {
    port: Number(parsed.port),
    origin: `${parsed.protocol}//${parsed.host}`,
    prefix: parsed.pathname,
  };
}

export type SubmissionState =
  | { readonly kind: "pending" }
  | { readonly kind: "resolved"; readonly value: Json }
  | { readonly kind: "rejected"; readonly error: Error };

/**
 * Watch `submission` without waiting on it.
 *
 * The watcher is a spawned task, so the result is observed the moment it settles
 * and a test can read the state at any synchronization point it already has —
 * after a response it read, for instance. No test needs a timer to decide whether
 * something "hasn't happened yet".
 */
export function* watchSubmission(server: PageServer): Operation<() => SubmissionState> {
  let state: SubmissionState = { kind: "pending" };
  yield* spawn(function* () {
    try {
      state = { kind: "resolved", value: yield* server.submission };
    } catch (error) {
      state = {
        kind: "rejected",
        error: error instanceof Error ? error : new Error(String(error)),
      };
    }
  });
  return () => state;
}

/** Whether a fresh connection to this port is refused. */
export function* portRefuses(port: number): Operation<boolean> {
  const socket = connect(port, "127.0.0.1");
  try {
    // Raced inline, in the same synchronous run as `connect`: a spawned race
    // attaches its arms a turn later, and the socket can settle in that turn.
    return yield* race([
      (function* (): Operation<boolean> {
        yield* once(socket, "connect");
        return false;
      })(),
      (function* (): Operation<boolean> {
        yield* once(socket, "error");
        return true;
      })(),
    ]);
  } finally {
    socket.destroy();
  }
}

/** A JSON body whose UTF-8 encoding is exactly `bytes` long. */
export function noteBodyOfBytes(bytes: number, filler = "x"): string {
  const overhead = new TextEncoder().encode(JSON.stringify({ note: "" })).byteLength;
  const fillerBytes = new TextEncoder().encode(filler).byteLength;
  const remaining = bytes - overhead;
  if (remaining < 0 || remaining % fillerBytes !== 0) {
    throw new Error(`cannot build a ${bytes}-byte body from ${fillerBytes}-byte filler`);
  }
  return JSON.stringify({ note: filler.repeat(remaining / fillerBytes) });
}
