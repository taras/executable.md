import { describe, it } from "@executablemd/test-support/bdd";
import { expect } from "@executablemd/test-support/expect";
import { scoped, spawn } from "effection";
import type { Operation } from "effection";

import { SECURITY_HEADERS } from "../src/page.ts";
import { usePageServer } from "../src/server.ts";
import type { PageAsset, PageServer } from "../src/server.ts";
import {
  addressOf,
  APP_CSS,
  APP_JS,
  BINARY_ASSET,
  noteBodyOfBytes,
  PAGE_HTML,
  pageInput,
  validateNote,
  watchSubmission,
} from "./server-support.ts";
import { chunk, chunkedHead, requestBytes, requestText, useConnection } from "./http-client.ts";
import type { HttpConnection, HttpResponse } from "./http-client.ts";

const LIMIT = 1024 * 1024;

/** One request on its own connection, answered. */
function* fetchOnce(
  server: PageServer,
  init: { method: string; path?: string; headers?: Record<string, string>; body?: string },
): Operation<HttpResponse> {
  const { port, prefix } = addressOf(server.url);
  return yield* scoped(function* () {
    const connection = yield* useConnection(port);
    connection.write(
      requestText({
        method: init.method,
        path: `${prefix}${init.path ?? ""}`,
        host: `127.0.0.1:${port}`,
        headers: init.headers,
        body: init.body,
      }),
    );
    return yield* connection.response();
  });
}

function tokenOf(url: string): string {
  const segments = new URL(url).pathname.split("/").filter((segment) => segment.length > 0);
  return segments[segments.length - 1];
}

function decodeBase64Url(token: string): Uint8Array {
  const padded = token.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(padded + "=".repeat((4 - (padded.length % 4)) % 4));
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index++) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

/** A valid submission, with everything the protocol requires. */
function* submit(server: PageServer, body: string): Operation<HttpResponse> {
  const { origin } = addressOf(server.url);
  return yield* fetchOnce(server, {
    method: "POST",
    path: "submit",
    headers: { Origin: origin, "Content-Type": "application/json" },
    body,
  });
}

describe("page server: asset key validation", () => {
  it("refuses invalid asset keys before listening on any port", function* () {
    const invalidKeys = [
      "",
      "submit",
      ".",
      "..",
      "dir/app.js",
      "dir\\app.js",
      "../escape.js",
      "a..b.js",
      "app.js?v=1",
      "app.js#frag",
      "my%20app.js",
      "caf%C3%A9.js",
      "bad\u0000key",
      "bad\nkey",
      "bad\u007fkey",
      "   ",
      " . ",
      " submit ",
      "foo:bar",
    ];

    for (const key of invalidKeys) {
      let listened = false;
      let failure: unknown;
      try {
        yield* scoped(function* () {
          yield* usePageServer(
            {
              html: PAGE_HTML,
              assets: { [key]: { body: "x", contentType: "text/plain" } },
            },
            {
              // deno-lint-ignore require-yield
              *afterListen() {
                listened = true;
              },
            },
          );
        });
      } catch (error) {
        failure = error;
      }

      expect({ key, listened }).toEqual({ key, listened: false });
      expect(failure).toBeInstanceOf(Error);
    }
  });

  it("refuses colliding normalized asset keys before listening on any port", function* () {
    const collisions: Array<Readonly<Record<string, PageAsset>>> = [
      {
        " a.js": { body: "first", contentType: "text/javascript; charset=utf-8" },
        "a.js": { body: "second", contentType: "text/javascript; charset=utf-8" },
      },
      {
        "app.js": { body: "first", contentType: "text/javascript; charset=utf-8" },
        "app.js ": { body: "second", contentType: "text/javascript; charset=utf-8" },
      },
      {
        "http:app.js": { body: "first", contentType: "text/javascript; charset=utf-8" },
        "app.js": { body: "second", contentType: "text/javascript; charset=utf-8" },
      },
    ];

    for (const assets of collisions) {
      let listened = false;
      let failure: unknown;
      try {
        yield* scoped(function* () {
          yield* usePageServer(
            { html: PAGE_HTML, assets },
            {
              // deno-lint-ignore require-yield
              *afterListen() {
                listened = true;
              },
            },
          );
        });
      } catch (error) {
        failure = error;
      }

      expect({ keys: Object.keys(assets), listened }).toEqual({
        keys: Object.keys(assets),
        listened: false,
      });
      expect(failure).toBeInstanceOf(Error);
    }
  });
});

describe("page server: the route table", () => {
  it("serves caller-supplied HTML and declared text and binary assets", function* () {
    const server = yield* usePageServer(pageInput());

    const htmlResponse = yield* fetchOnce(server, { method: "GET", path: "" });
    expect(htmlResponse.status).toBe(200);
    expect(htmlResponse.body).toBe(PAGE_HTML);
    expect(htmlResponse.headers.get("content-type")).toBe("text/html; charset=utf-8");

    const jsResponse = yield* fetchOnce(server, { method: "GET", path: "app.js" });
    expect(jsResponse.status).toBe(200);
    expect(jsResponse.body).toBe(APP_JS);
    expect(jsResponse.headers.get("content-type")).toBe("text/javascript; charset=utf-8");

    const cssResponse = yield* fetchOnce(server, { method: "GET", path: "app.css" });
    expect(cssResponse.status).toBe(200);
    expect(cssResponse.body).toBe(APP_CSS);
    expect(cssResponse.headers.get("content-type")).toBe("text/css; charset=utf-8");

    const pngResponse = yield* fetchOnce(server, { method: "GET", path: "logo.png" });
    expect(pngResponse.status).toBe(200);
    expect(pngResponse.headers.get("content-type")).toBe("image/png");
    expect(Array.from(pngResponse.bodyBytes)).toEqual(Array.from(BINARY_ASSET));
  });

  it("serves accepted Unicode and space-bearing asset names at their browser-normalized URLs", function* () {
    const cafeBytes = new TextEncoder().encode("export const label = 'café';\n");
    const spacedBody = "console.log('my app');\n";
    const server = yield* usePageServer({
      html: PAGE_HTML,
      assets: {
        "café.js": { body: cafeBytes, contentType: "text/javascript; charset=utf-8" },
        "my app.js": { body: spacedBody, contentType: "text/javascript; charset=utf-8" },
      },
    });
    const { port } = addressOf(server.url);

    const cafeUrl = new URL("café.js", server.url);
    expect(cafeUrl.pathname.endsWith("/caf%C3%A9.js")).toBe(true);
    const cafeResponse = yield* scoped(function* () {
      const connection = yield* useConnection(port);
      connection.write(requestText({ method: "GET", path: cafeUrl.pathname, host: cafeUrl.host }));
      return yield* connection.response();
    });
    expect(cafeResponse.status).toBe(200);
    expect(cafeResponse.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(Array.from(cafeResponse.bodyBytes)).toEqual(Array.from(cafeBytes));
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      expect(cafeResponse.headers.get(name.toLowerCase())).toBe(value);
    }

    const spacedUrl = new URL("my app.js", server.url);
    expect(spacedUrl.pathname.endsWith("/my%20app.js")).toBe(true);
    const spacedResponse = yield* scoped(function* () {
      const connection = yield* useConnection(port);
      connection.write(
        requestText({ method: "GET", path: spacedUrl.pathname, host: spacedUrl.host }),
      );
      return yield* connection.response();
    });
    expect(spacedResponse.status).toBe(200);
    expect(spacedResponse.headers.get("content-type")).toBe("text/javascript; charset=utf-8");
    expect(spacedResponse.body).toBe(spacedBody);
    expect(Array.from(spacedResponse.bodyBytes)).toEqual(
      Array.from(new TextEncoder().encode(spacedBody)),
    );
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      expect(spacedResponse.headers.get(name.toLowerCase())).toBe(value);
    }
  });

  it("serves only the page and submit when no assets are declared", function* () {
    const server = yield* usePageServer({ html: "<p>minimal</p>" });

    const page = yield* fetchOnce(server, { method: "GET", path: "" });
    expect(page.status).toBe(200);
    expect(page.body).toBe("<p>minimal</p>");

    const missing = yield* fetchOnce(server, { method: "GET", path: "app.js" });
    expect(missing.status).toBe(404);
  });

  it("serves no undeclared routes or prototype keys", function* () {
    const server = yield* usePageServer(pageInput());

    for (const path of [
      "other.png",
      "assets/logo.png",
      "../server.ts",
      "index.html",
      "app.js/",
      "submit",
      "submit/",
      "..%2Fserver.ts",
      "toString",
      "constructor",
      "__proto__",
    ]) {
      const response = yield* fetchOnce(server, { method: "GET", path });

      expect({ path, status: response.status }).toEqual({ path, status: 404 });
    }
  });
});

describe("page server: the same bare 404", () => {
  it("answers a wrong token, route, method, and Host identically", function* () {
    const server = yield* usePageServer(pageInput());
    const { port, prefix } = addressOf(server.url);

    const responses: HttpResponse[] = [];
    responses.push(
      yield* scoped(function* () {
        const connection = yield* useConnection(port);
        connection.write(
          requestText({ method: "GET", path: "/f/not-the-token/", host: `127.0.0.1:${port}` }),
        );
        return yield* connection.response();
      }),
    );
    responses.push(yield* fetchOnce(server, { method: "GET", path: "nope" }));
    responses.push(yield* fetchOnce(server, { method: "POST", path: "app.js" }));
    responses.push(
      yield* scoped(function* () {
        const connection = yield* useConnection(port);
        connection.write(requestText({ method: "GET", path: prefix, host: `localhost:${port}` }));
        return yield* connection.response();
      }),
    );

    for (const response of responses) {
      expect(response.status).toBe(404);
      expect(response.body).toBe("");
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
        expect(response.headers.get(name.toLowerCase())).toBe(value);
      }
    }
  });
});

describe("page server: fixed headers", () => {
  it("sets every security header on success and on error, and no CORS", function* () {
    const server = yield* usePageServer(pageInput());
    const { origin } = addressOf(server.url);

    const responses = [
      yield* fetchOnce(server, { method: "GET", path: "" }),
      yield* fetchOnce(server, { method: "GET", path: "app.js" }),
      yield* fetchOnce(server, { method: "GET", path: "missing" }),
      yield* fetchOnce(server, {
        method: "POST",
        path: "submit",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      }),
      yield* fetchOnce(server, {
        method: "POST",
        path: "submit",
        headers: { Origin: origin, "Content-Type": "text/plain" },
        body: "{}",
      }),
    ];

    for (const response of responses) {
      for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
        expect(response.headers.get(name.toLowerCase())).toBe(value);
      }
      for (const header of response.headers.keys()) {
        expect(header.startsWith("access-control-")).toBe(false);
      }
    }
  });
});

describe("page server: Origin", () => {
  it("accepts the exact loopback origin and refuses anything else", function* () {
    const server = yield* usePageServer(pageInput());
    const { origin } = addressOf(server.url);
    const state = yield* watchSubmission(server);

    for (const foreign of [undefined, "http://evil.test", "null", `${origin}.evil.test`]) {
      const headers: Record<string, string> = { "Content-Type": "application/json" };
      if (foreign !== undefined) {
        headers.Origin = foreign;
      }
      const response = yield* fetchOnce(server, {
        method: "POST",
        path: "submit",
        headers,
        body: JSON.stringify({ decision: "approve" }),
      });

      expect({ foreign, status: response.status }).toEqual({ foreign, status: 403 });
      expect(response.body).toBe("");
    }
    expect(state().kind).toBe("pending");

    expect((yield* submit(server, JSON.stringify({ decision: "approve" }))).status).toBe(204);
  });

  it("does not require an Origin on the page or asset routes", function* () {
    const server = yield* usePageServer(pageInput());

    for (const path of ["", "app.js", "app.css", "logo.png"]) {
      expect((yield* fetchOnce(server, { method: "GET", path })).status).toBe(200);
    }
  });
});

describe("page server: the submission body", () => {
  it("refuses a non-JSON media type", function* () {
    const server = yield* usePageServer(pageInput());
    const { origin } = addressOf(server.url);
    const state = yield* watchSubmission(server);

    for (const media of ["text/plain", "application/x-www-form-urlencoded", "application/json5"]) {
      const response = yield* fetchOnce(server, {
        method: "POST",
        path: "submit",
        headers: { Origin: origin, "Content-Type": media },
        body: JSON.stringify({ decision: "approve" }),
      });

      expect({ media, status: response.status }).toEqual({ media, status: 415 });
    }
    expect(state().kind).toBe("pending");
  });

  it("accepts a body of exactly the limit", function* () {
    const server = yield* usePageServer(pageInput({ validate: validateNote }));
    const body = noteBodyOfBytes(LIMIT);

    expect(new TextEncoder().encode(body).byteLength).toBe(LIMIT);
    expect((yield* submit(server, body)).status).toBe(204);
  });

  /**
   * The body's UTF-8 length is over the limit while its JavaScript string length
   * is well under, so a server measuring `text.length` would accept it.
   */
  it("counts bytes, not JavaScript string length", function* () {
    const server = yield* usePageServer(pageInput({ validate: validateNote }));
    const body = noteBodyOfBytes(LIMIT + 1, "é");
    const state = yield* watchSubmission(server);

    expect(new TextEncoder().encode(body).byteLength).toBeGreaterThan(LIMIT);
    expect(body.length).toBeLessThan(LIMIT);

    expect((yield* submit(server, body)).status).toBe(413);
    expect(state().kind).toBe("pending");
  });

  it("leaves the page open after every refusal, then accepts a valid submission", function* () {
    const server = yield* usePageServer(pageInput());
    const { origin } = addressOf(server.url);
    const state = yield* watchSubmission(server);

    const refusals: Array<[string, string, number]> = [
      ["malformed JSON", "{ not json", 422],
      ["not an object", '"text"', 422],
      ["validator-rejected", JSON.stringify({ decision: "maybe" }), 422],
      ["unexpected property", JSON.stringify({ decision: "approve", extra: 1 }), 422],
    ];

    for (const [label, body, status] of refusals) {
      const response = yield* fetchOnce(server, {
        method: "POST",
        path: "submit",
        headers: { Origin: origin, "Content-Type": "application/json" },
        body,
      });

      expect({ label, status: response.status }).toEqual({ label, status });
      expect(state().kind).toBe("pending");
    }

    const accepted = yield* submit(server, JSON.stringify({ decision: "approve", note: "ok" }));
    expect(accepted.status).toBe(204);

    const settled = state();
    expect(settled.kind).toBe("resolved");
    if (settled.kind === "resolved") {
      expect(settled.value).toEqual({ decision: "approve", note: "ok" });
    }
  });

  it("reports validation failures as { issues } with path and message", function* () {
    const server = yield* usePageServer(pageInput());
    const response = yield* submit(server, JSON.stringify({ decision: "maybe" }));

    expect(response.status).toBe(422);
    expect(response.headers.get("content-type")).toBe("application/json; charset=utf-8");

    const payload = JSON.parse(response.body);
    expect(payload).toEqual({
      issues: [{ path: "/decision", message: 'must be "approve" or "reject"' }],
    });
  });

  it("accepts any valid JSON when validate is omitted or returns undefined", function* () {
    const withoutValidate = yield* usePageServer({ html: "<p>any json</p>" });
    const first = yield* submit(withoutValidate, JSON.stringify(["ok", 42, true, null]));
    expect(first.status).toBe(204);
    expect(yield* withoutValidate.submission).toEqual(["ok", 42, true, null]);

    const returningUndefined = yield* usePageServer({
      html: "<p>undefined ok</p>",
      validate: () => undefined,
    });
    const second = yield* submit(returningUndefined, JSON.stringify("accepted"));
    expect(second.status).toBe(204);
    expect(yield* returningUndefined.submission).toBe("accepted");
  });
});

describe("page server: the streaming limit", () => {
  /**
   * The discriminating one. The request is chunked, so it carries no length to
   * check up front, and it is never terminated — no zero-length chunk, no end.
   * A server that buffered the request and measured it afterwards would still be
   * waiting; this one answers while the client is still sending.
   */
  it("refuses mid-send, closes that connection, and keeps serving", function* () {
    const server = yield* usePageServer(pageInput({ validate: validateNote }));
    const { port, origin, prefix } = addressOf(server.url);
    const state = yield* watchSubmission(server);

    const refusal = yield* scoped(function* () {
      const connection = yield* useConnection(port);
      connection.write(
        chunkedHead({
          method: "POST",
          path: `${prefix}submit`,
          host: `127.0.0.1:${port}`,
          headers: { Origin: origin, "Content-Type": "application/json" },
        }),
      );

      yield* spawn(function* () {
        const piece = "x".repeat(64 * 1024);
        let sent = 0;
        while (sent < LIMIT + 1) {
          const remaining = LIMIT + 1 - sent;
          const payload = remaining < piece.length ? piece.slice(0, remaining) : piece;
          connection.write(chunk(payload));
          sent += payload.length;
        }
      });

      const response = yield* connection.response();
      const ending = yield* connection.ended;
      return { response, ending };
    });

    expect(refusal.response.status).toBe(413);
    expect(refusal.ending.length).toBeGreaterThan(0);
    expect(state().kind).toBe("pending");

    const accepted = yield* submit(server, noteBodyOfBytes(64));
    expect(accepted.status).toBe(204);
    expect(state().kind).toBe("resolved");
  });
});

describe("page server: bytes that are not text", () => {
  it("refuses malformed UTF-8, names the encoding, and stays open", function* () {
    const server = yield* usePageServer(pageInput());
    const { port, origin, prefix } = addressOf(server.url);
    const state = yield* watchSubmission(server);

    const body = new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x7d]);
    expect(() => new TextDecoder("utf-8", { fatal: true }).decode(body)).toThrow();

    const response = yield* scoped(function* () {
      const connection = yield* useConnection(port);
      connection.writeBytes(
        requestBytes({
          method: "POST",
          path: `${prefix}submit`,
          host: `127.0.0.1:${port}`,
          headers: { Origin: origin, "Content-Type": "application/json" },
          body,
        }),
      );
      return yield* connection.response();
    });

    expect(response.status).toBe(422);
    const payload = JSON.parse(response.body);
    expect(payload).toEqual({
      issues: [{ path: "", message: "the request body is not valid UTF-8" }],
    });
    expect(state().kind).toBe("pending");

    expect((yield* submit(server, JSON.stringify({ decision: "approve" }))).status).toBe(204);
    expect(state().kind).toBe("resolved");
  });
});

describe("page server: the token", () => {
  it("is 32 random bytes as unpadded base64url, and differs per server", function* () {
    const first = yield* usePageServer(pageInput());
    const second = yield* usePageServer(pageInput());

    const tokens = [first, second].map((server) => tokenOf(server.url));

    for (const token of tokens) {
      expect(token.length).toBe(43);
      expect(/^[A-Za-z0-9_-]{43}$/.test(token)).toBe(true);
      expect(token.includes("=")).toBe(false);
      expect(decodeBase64Url(token).byteLength).toBe(32);
    }
    expect(tokens[0]).not.toBe(tokens[1]);
  });

  it("is not accepted by another server", function* () {
    const first = yield* usePageServer(pageInput());
    const second = yield* usePageServer(pageInput());

    const foreign = addressOf(second.url).prefix;
    const { port } = addressOf(first.url);

    const response = yield* scoped(function* () {
      const connection = yield* useConnection(port);
      connection.write(requestText({ method: "GET", path: foreign, host: `127.0.0.1:${port}` }));
      return yield* connection.response();
    });

    expect(response.status).toBe(404);
    expect(response.body).toBe("");
  });
});

describe("page server: where it listens", () => {
  it("binds the loopback address, as the listener reports it", function* () {
    let bound: string | undefined;

    yield* scoped(function* () {
      yield* usePageServer(pageInput(), {
        // deno-lint-ignore require-yield
        *afterListen(address) {
          bound = address.host;
        },
      });
    });

    expect(bound).toBe("127.0.0.1");
  });
});

describe("page server: one submission only", () => {
  it("gives exactly one winner when two valid submissions race", function* () {
    const server = yield* usePageServer(pageInput());
    const { port, origin, prefix } = addressOf(server.url);
    const state = yield* watchSubmission(server);

    const responses = yield* scoped(function* (): Operation<HttpResponse[]> {
      const first = yield* useConnection(port);
      const second = yield* useConnection(port);

      const submissions: [HttpConnection, string][] = [
        [first, "approve"],
        [second, "reject"],
      ];
      for (const [connection, decision] of submissions) {
        connection.write(
          requestText({
            method: "POST",
            path: `${prefix}submit`,
            host: `127.0.0.1:${port}`,
            headers: { Origin: origin, "Content-Type": "application/json" },
            body: JSON.stringify({ decision }),
          }),
        );
      }
      return [yield* first.response(), yield* second.response()];
    });

    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([204, 409]);

    const settled = state();
    expect(settled.kind).toBe("resolved");
    if (settled.kind === "resolved") {
      expect([{ decision: "approve" }, { decision: "reject" }]).toContainEqual(settled.value);
    }
  });

  it("refuses a later submission before looking at its content type", function* () {
    const server = yield* usePageServer(pageInput());
    const { origin } = addressOf(server.url);

    expect((yield* submit(server, JSON.stringify({ decision: "approve" }))).status).toBe(204);

    const later = yield* fetchOnce(server, {
      method: "POST",
      path: "submit",
      headers: { Origin: origin, "Content-Type": "text/plain" },
      body: "not even json",
    });

    expect(later.status).toBe(409);
    expect(later.body).toBe("");
  });

  it("still refuses a foreign origin after reservation", function* () {
    const server = yield* usePageServer(pageInput());

    expect((yield* submit(server, JSON.stringify({ decision: "approve" }))).status).toBe(204);

    const later = yield* fetchOnce(server, {
      method: "POST",
      path: "submit",
      headers: { Origin: "http://evil.test", "Content-Type": "application/json" },
      body: JSON.stringify({ decision: "reject" }),
    });

    expect(later.status).toBe(403);
  });
});
