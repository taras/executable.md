/**
 * The loopback page server: one port, one token, one submission.
 *
 * Serves one caller-supplied HTML page and an optional closed set of declared
 * same-origin assets to one browser tab, accepts one validated JSON submission,
 * and tears down.
 *
 * ## What it will not do
 *
 * The route table is closed. There is no directory listing, no fallback, and no
 * path traversal — a URL either names `/f/<token>/`, one of the caller's
 * declared asset keys beneath `/f/<token>/`, or `POST /f/<token>/submit`.
 * Everything unrecognized gets the same empty 404, so a caller learns nothing
 * about which part it got wrong: a wrong token, an unknown path, a wrong
 * method, and a foreign `Host` are indistinguishable.
 *
 * The port is bound to `127.0.0.1` only, and the token is 256 bits of
 * randomness, so the page is not reachable from another machine and not
 * guessable from this one. `Origin` is checked on the submission, where a
 * hostile local page could otherwise post on the person's behalf; browsers send
 * no `Origin` on same-origin GET, so requiring it on page and asset routes
 * would prevent the page from loading itself.
 *
 * ## One submission
 *
 * Reservation is checked before the media type and before any body is read, so
 * a second submission is refused without the server doing work for it. The
 * reservation itself is a synchronous compare-and-set with no suspension point
 * between the check and the write, which makes two concurrent valid submissions
 * resolve to one winner even when both have already read and validated their
 * bodies.
 *
 * The winner's 204 is *observed* before the submission resolves. A caller
 * typically tears this server down the moment it has an answer, and an
 * unobserved response would let that teardown destroy the connection before the
 * browser learned it had succeeded.
 *
 * ## Failing rather than hanging
 *
 * A caller waits on `submission`, so every way this server can die reaches that
 * operation. Invalid asset keys fail before any port is bound; listener errors
 * before readiness fail acquisition; listener errors afterwards, and any
 * request task that throws, reject a fatal operation that `submission` races
 * against.
 */

import { each, ensure, Err, Ok, race, resource, spawn, withResolvers } from "effection";
import type { Operation, Result, Task } from "effection";
import { fromReadable, on } from "@effectionx/node";
import { createServer } from "node:http";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { Socket } from "node:net";

import type { Json } from "./json.ts";
import { parseJson } from "./json.ts";
import { SECURITY_HEADERS } from "./page.ts";
import { nodeResponseChannel } from "./response-channel.ts";
import type { ResponseChannel } from "./response-channel.ts";

/** The submission ceiling, in bytes, counted as the body streams in. */
const LIMIT = 1024 * 1024;

const HOST = "127.0.0.1";
const ASSET_BASE_ORIGIN = `http://${HOST}`;
const ASSET_BASE_PREFIX = "/f/token/";
const ASSET_BASE = `${ASSET_BASE_ORIGIN}${ASSET_BASE_PREFIX}`;
const HTML_MEDIA_TYPE = "text/html; charset=utf-8";
const JSON_MEDIA_TYPE = "application/json; charset=utf-8";

export interface PageAsset {
  readonly body: string | Uint8Array;
  readonly contentType: string;
}

export interface SubmissionIssue {
  readonly path: string;
  readonly message: string;
}

export interface PageServerInput {
  readonly html: string;
  readonly assets?: Readonly<Record<string, PageAsset>>;
  validate?(value: Json): readonly SubmissionIssue[] | undefined;
}

export interface PageServer {
  /** `http://127.0.0.1:<port>/f/<token>/`, trailing slash included. */
  readonly url: string;
  /** The one accepted submission, or a fatal failure. */
  readonly submission: Operation<Json>;
}

/**
 * Seams for testing lifecycle, teardown, and response-delivery ordering.
 *
 * The protocol itself is never stubbed: routing, precedence, reservation, and
 * validation always run for real.
 */
export interface PageServerSeams {
  responseChannel?(res: ServerResponse): Operation<ResponseChannel>;
  /**
   * Handed every accepted socket as it arrives, before this server attaches its
   * own close listener.
   */
  observeSocket?(socket: Socket): void;
  /**
   * Runs after the listener is up and before `provide()`, receiving the bound
   * address read back from `server.address()`.
   */
  afterListen?(address: { host: string; port: number }): Operation<void>;
  /** Inside a request task, before dispatch. */
  beforeDispatch?(): Operation<void>;
}

type Route =
  | { readonly kind: "page" }
  | { readonly kind: "asset"; readonly asset: PageAsset }
  | { readonly kind: "submit" };

/**
 * Validate declared asset keys upfront, before any port is bound, and index
 * them by their browser-normalized URL path segments.
 *
 * Rejects empty keys, `"submit"` (reserved for the POST endpoint), dot segments
 * (`"."` and `".."`), keys containing `/`, `\`, `..`, `?`, `#`, `%`, or ASCII
 * control characters, keys that do not resolve via WHATWG URL parsing to a
 * single non-empty segment under `/f/token/` distinct from `"submit"`, and any
 * keys that collide on the same normalized segment.
 */
export function validateAssets(
  assets: Readonly<Record<string, PageAsset>> | undefined,
): ReadonlyMap<string, PageAsset> {
  const table = new Map<string, PageAsset>();
  if (assets === undefined) {
    return table;
  }
  const sources = new Map<string, string>();
  for (const [key, asset] of Object.entries(assets)) {
    if (key.length === 0) {
      throw new Error("page asset key must not be empty");
    }
    if (key === "submit") {
      throw new Error('page asset key "submit" is reserved for the submission route');
    }
    if (
      key === "." ||
      key === ".." ||
      key.includes("/") ||
      key.includes("\\") ||
      key.includes("..") ||
      key.includes("?") ||
      key.includes("#") ||
      key.includes("%") ||
      /[\u0000-\u001f\u007f]/.test(key)
    ) {
      throw new Error(
        `invalid page asset key ${JSON.stringify(key)}: keys must not be "." or ".." or contain /, \\, .., ?, #, %, or control characters`,
      );
    }

    let resolved: URL;
    try {
      resolved = new URL(key, ASSET_BASE);
    } catch {
      throw new Error(
        `invalid page asset key ${JSON.stringify(key)}: must resolve to a single path segment under the page URL`,
      );
    }

    const segment = resolved.pathname.startsWith(ASSET_BASE_PREFIX)
      ? resolved.pathname.slice(ASSET_BASE_PREFIX.length)
      : "";
    if (
      resolved.origin !== ASSET_BASE_ORIGIN ||
      resolved.search !== "" ||
      resolved.hash !== "" ||
      segment.length === 0 ||
      segment.includes("/") ||
      resolved.href !== `${ASSET_BASE}${segment}`
    ) {
      throw new Error(
        `invalid page asset key ${JSON.stringify(key)}: must resolve to a single path segment under the page URL`,
      );
    }
    if (segment === "submit") {
      throw new Error('page asset key "submit" is reserved for the submission route');
    }

    const existing = sources.get(segment);
    if (existing !== undefined) {
      throw new Error(
        `conflicting page asset keys ${JSON.stringify(existing)} and ${JSON.stringify(key)}: both normalize to ${JSON.stringify(segment)}`,
      );
    }
    sources.set(segment, key);
    table.set(segment, asset);
  }
  return table;
}

/** 256 bits, base64url. `crypto` is the web global on all three runtimes. */
function createToken(): string {
  const bytes = new Uint8Array(32);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const byte of bytes) {
    binary += String.fromCharCode(byte);
  }
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export function usePageServer(
  input: PageServerInput,
  seams: PageServerSeams = {},
): Operation<PageServer> {
  return resource(function* (provide) {
    const assetTable = validateAssets(input.assets);

    const token = createToken();
    const sockets = new Set<Socket>();
    const accepted = withResolvers<Json>();
    const fatal = withResolvers<never>();
    const listening = withResolvers<void>();

    let reserved = false;
    let ready = false;
    let acceptor: Task<void> | undefined;

    const server = createServer();
    const channelFor = seams.responseChannel ?? nodeResponseChannel;

    // One close handler per accepted socket, kept so teardown can detach them
    // all before it destroys the connections they are attached to.
    const closers = new Map<Socket, () => void>();
    const onConnection = (socket: Socket): void => {
      // Before this server attaches anything, so a case can measure what the
      // runtime was already holding on the connection.
      seams.observeSocket?.(socket);
      sockets.add(socket);
      const onClose = (): void => {
        sockets.delete(socket);
        closers.delete(socket);
      };
      closers.set(socket, onClose);
      socket.on("close", onClose);
    };
    // One long-lived observer, not a readiness-only one: an error handler that
    // stopped mattering once the server came up would leave a caller waiting on
    // a listener that had since died.
    const onError = (error: unknown): void => {
      const failure = error instanceof Error ? error : new Error(String(error));
      if (ready) {
        fatal.reject(failure);
      } else {
        listening.reject(failure);
      }
    };

    const onListening = (): void => listening.resolve();

    // Registered before anything is attached and before `listen`, so a server
    // that fails to bind is torn down by the same path as one that served for
    // an hour — and so that no instant exists in which this server is observed
    // and the release is not yet armed. `yield* ensure(...)` is itself a
    // suspension, and an owner halted while it registers unwinds with nothing
    // on it.
    yield* ensure(function* () {
      server.off("listening", onListening);
      server.off("connection", onConnection);
      server.off("error", onError);
      // Every accepted socket's close handler comes off in the same
      // uninterrupted run as the listener's own, before this teardown
      // suspends: `connection` is no longer observed, so nothing can be
      // accepted and left untracked after this point.
      for (const [socket, onClose] of closers) {
        socket.off("close", onClose);
      }
      closers.clear();
      // Request tasks end before their connections do, so a response in flight
      // is abandoned by its own scope rather than by a destroyed socket.
      if (acceptor) {
        yield* acceptor.halt();
      }
      // Keep-alive connections outlive `close()` — the listener stops accepting
      // but established sockets keep the process and the port alive.
      for (const socket of sockets) {
        socket.destroy();
      }
      sockets.clear();
      if (server.listening) {
        const closed = withResolvers<void>();
        const onClose = (): void => closed.resolve();
        server.on("close", onClose);
        try {
          server.close();
          yield* closed.operation;
        } finally {
          server.off("close", onClose);
        }
      }
    });

    // Attached before `listen`, not after: an event emitted before its listener
    // exists is simply lost, and readiness is emitted immediately.
    server.on("listening", onListening);
    server.on("connection", onConnection);
    server.on("error", onError);

    server.listen(0, HOST);
    yield* listening.operation;
    ready = true;

    const address = server.address();
    if (!address || typeof address !== "object") {
      throw new Error("the page server bound to an unexpected address");
    }
    const { port, address: boundHost } = address;
    const origin = `http://${HOST}:${port}`;
    const prefix = `/f/${token}/`;

    function* handle(req: IncomingMessage, res: ServerResponse): Operation<void> {
      const channel = yield* channelFor(res);
      const route = routeFor(req, prefix, assetTable);

      if (route === undefined || req.headers.host !== `${HOST}:${port}`) {
        return yield* respond(channel, 404);
      }
      if (route.kind === "page") {
        return yield* respond(channel, 200, input.html, HTML_MEDIA_TYPE);
      }
      if (route.kind === "asset") {
        return yield* respond(channel, 200, route.asset.body, route.asset.contentType);
      }

      if (req.headers.origin !== origin) {
        return yield* respond(channel, 403);
      }
      // Before the media type and before any body: a submission that arrives
      // after the page is spoken for costs this server nothing.
      if (reserved) {
        return yield* respond(channel, 409);
      }
      if (!isJsonMedia(req.headers["content-type"])) {
        return yield* respond(channel, 415);
      }

      const body = yield* readBody(req);
      if (!body.ok) {
        const refused = body.error;
        if (!(refused instanceof BodyRefusal)) {
          throw refused;
        }
        if (refused.status === 413) {
          // Destroying the socket does not disturb the listener, and there is no
          // gentler option: an HTTP/1.1 connection whose request body was
          // abandoned mid-stream cannot be resynchronized.
          yield* respond(channel, 413, undefined, undefined, { Connection: "close" });
          req.socket.destroy();
          return;
        }
        return yield* respond(
          channel,
          422,
          JSON.stringify({ issues: refused.issues }),
          JSON_MEDIA_TYPE,
        );
      }

      if (input.validate !== undefined) {
        const issues = input.validate(body.value);
        if (issues !== undefined && issues.length > 0) {
          return yield* respond(channel, 422, JSON.stringify({ issues }), JSON_MEDIA_TYPE);
        }
      }

      // The reservation. No suspension point between the check and the write, so
      // two concurrent valid submissions cannot both pass it.
      if (reserved) {
        return yield* respond(channel, 409);
      }
      reserved = true;

      yield* respond(channel, 204);
      accepted.resolve(body.value);
    }

    acceptor = yield* spawn(function* () {
      for (const [req, res] of yield* each(
        on<[IncomingMessage, ServerResponse]>(server, "request"),
      )) {
        yield* spawn(function* () {
          try {
            if (seams.beforeDispatch) {
              yield* seams.beforeDispatch();
            }
            yield* handle(req, res);
          } catch (error) {
            // A request task that died is the server failing, not one request
            // failing: nothing else observes this task, so the failure is routed
            // to the operation the caller is waiting on.
            fatal.reject(error instanceof Error ? error : new Error(String(error)));
          }
        });
        yield* each.next();
      }
    });

    if (seams.afterListen) {
      yield* seams.afterListen({ host: boundHost, port });
    }

    yield* provide({
      url: `${origin}${prefix}`,
      submission: {
        *[Symbol.iterator]() {
          return yield* race([accepted.operation, fatal.operation]);
        },
      },
    });
  });
}

/**
 * Send one response and wait until it has actually been sent.
 *
 * Every response carries the same fixed security headers, including the empty
 * error ones — a 404 is still a page the browser could be told to treat as
 * something else.
 */
function* respond(
  channel: ResponseChannel,
  status: number,
  body?: string | Uint8Array,
  contentType?: string,
  extra?: Record<string, string>,
): Operation<void> {
  const headers: Record<string, string> = { ...SECURITY_HEADERS, ...extra };
  if (contentType !== undefined) {
    headers["Content-Type"] = contentType;
  }
  // Without this the runtime chunks the response, and a chunked body cannot be
  // read to completion without interpreting transfer framing. 204 is excluded
  // because it carries no body.
  if (status !== 204) {
    const byteLength =
      body === undefined
        ? 0
        : typeof body === "string"
          ? new TextEncoder().encode(body).byteLength
          : body.byteLength;
    headers["Content-Length"] = String(byteLength);
  }
  channel.head(status, headers);
  channel.end(body);
  yield* channel.finished;
}

function routeFor(
  req: IncomingMessage,
  prefix: string,
  assetTable: ReadonlyMap<string, PageAsset>,
): Route | undefined {
  const path = (req.url ?? "").split("?")[0];
  if (!path.startsWith(prefix)) {
    return undefined;
  }
  const rest = path.slice(prefix.length);
  if (rest === "submit") {
    return req.method === "POST" ? { kind: "submit" } : undefined;
  }
  if (req.method !== "GET") {
    return undefined;
  }
  if (rest === "") {
    return { kind: "page" };
  }
  const asset = assetTable.get(rest);
  if (asset === undefined) {
    return undefined;
  }
  return { kind: "asset", asset };
}

function isJsonMedia(value: string | undefined): boolean {
  if (value === undefined) {
    return false;
  }
  return value.split(";")[0].trim().toLowerCase() === "application/json";
}

/**
 * A body the server will not accept, carrying the status that says why.
 *
 * An error rather than a variant of the success type, so reading a body answers
 * with an ordinary `Result` and the refusal travels with its own status and
 * issues instead of being reconstructed by the caller.
 */
class BodyRefusal extends Error {
  override name = "BodyRefusal";
  constructor(
    readonly status: 413 | 422,
    readonly issues: readonly SubmissionIssue[],
  ) {
    super(`the request body was refused with ${status}`);
  }
}

function refusal(status: 413 | 422, message: string): BodyRefusal {
  return new BodyRefusal(status, [{ path: "", message }]);
}

/**
 * Read the request body, counting bytes as they arrive.
 *
 * The ceiling is enforced against the stream, not against a finished request: a
 * chunked upload carries no length to check up front, so a server that waited for
 * the end before measuring would have already accepted whatever was sent. Once
 * the count is exceeded this stops consuming immediately — it does not drain the
 * remainder and does not wait for the terminating chunk — so the refusal reaches
 * the client while it is still sending.
 */
function* readBody(req: IncomingMessage): Operation<Result<Json>> {
  const chunks: Uint8Array[] = [];
  let size = 0;

  // The subscription is driven directly rather than through `each`. `each` is a
  // loop protocol: every iteration owes it an `each.next()`, and leaving early
  // without one abandons it mid-step. Refusing an oversized body *is* leaving
  // early — the whole point is to stop before the request ends — and asking for
  // one more chunk first would wait on a client that may never send another.
  // Advancing the subscription by hand makes stopping an ordinary return, and
  // the surrounding scope releases the subscription and its listeners.
  const subscription = yield* fromReadable(req);

  let next = yield* subscription.next();
  while (!next.done) {
    const chunk = next.value;
    size += chunk.byteLength;
    if (size > LIMIT) {
      return Err(refusal(413, "the request body exceeds the size limit"));
    }
    chunks.push(chunk);
    next = yield* subscription.next();
  }

  const joined = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) {
    joined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(joined);
  } catch {
    return Err(refusal(422, "the request body is not valid UTF-8"));
  }

  try {
    return Ok(parseJson(JSON.parse(text)));
  } catch {
    return Err(refusal(422, "the request body is not JSON"));
  }
}
