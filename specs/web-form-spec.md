# Browser Page Server: Specification

`@executablemd/web` hosts a caller-supplied HTML page on loopback and waits for
a single validated JSON submission from the browser.

It owns the loopback server, security headers, single-submission reservation,
browser launch seam, programmatic responder seam, Markdown body sanitization,
and JSON boundary parsing. It ships no `<WebForm>` component, no Elicitation
provider, no JSON Schema form generator, and no browser client bundle: the
caller supplies the page markup, any same-origin assets, and any submission
validation rule.

## Loopback page server (`usePageServer`)

`usePageServer(input, seams?)` is an Effection resource that serves one
caller-supplied page behind a fresh per-server token and resolves one accepted
submission:

- `input.html` — HTML document served at `GET /f/<token>/` as
  `text/html; charset=utf-8`.
- `input.assets` — optional map of single-segment asset keys to
  `{ body: string | Uint8Array; contentType: string }`, served at
  `GET /f/<token>/<normalized-asset>` where `<normalized-asset>` is the key's
  WHATWG URL-normalized path segment.
- `input.validate(value)` — optional synchronous validator run on parsed JSON
  submissions, returning `readonly SubmissionIssue[] | undefined` where each
  issue carries `{ path: string; message: string }`. Returning `undefined` or
  an empty array accepts the submission; a non-empty array refuses it with
  `422`.

### Upfront validation

Asset keys are validated and normalized before any port is bound. An empty key,
`"submit"`, `"."`, `".."`, or any key containing `/`, `\`, `..`, `?`, `#`, `%`,
or ASCII control characters fails immediately with an error before creating or
binding a listener. Each remaining key is resolved against
`http://127.0.0.1/f/token/` with WHATWG URL parsing; it must stay on that origin
with no query or fragment and resolve to a single non-empty path segment under
`/f/token/` distinct from `"submit"`. Two keys whose browser-normalized path
segments collide also fail upfront.

### Closed token-scoped route table

The listener binds `127.0.0.1` on an ephemeral port and mints a 256-bit
cryptographically random unpadded base64url token (`43` characters). Its URL is
`http://127.0.0.1:<port>/f/<token>/`.

Only three kinds of request match:

| Method | Path | Response |
| --- | --- | --- |
| `GET` | `/f/<token>/` | `200`, `input.html`, `text/html; charset=utf-8` |
| `GET` | `/f/<token>/<normalized-asset>` | `200`, declared asset `body` and `contentType` |
| `POST` | `/f/<token>/submit` | Submission protocol below |

Every other request — wrong token, unknown path, undeclared asset, prototype
property name, wrong method, or foreign `Host` header — receives the same bare
empty `404` carrying the fixed security headers.

### Fixed security headers

Every response, including error responses, carries fixed security headers with
no CORS headers and no caller override:

- `Content-Security-Policy`:
  `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self'; connect-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'`
- `Referrer-Policy`: `no-referrer`
- `X-Content-Type-Options`: `nosniff`
- `Cache-Control`: `no-store`

### Submission protocol (`POST /f/<token>/submit`)

Checks run in this fixed order:

1. **Host and route**: mismatch returns bare `404`.
2. **Origin**: `Origin` must exactly equal `http://127.0.0.1:<port>`, or the
   server returns bare `403`. (`GET` page and asset routes do not require
   `Origin`.)
3. **Reservation check**: if a submission has already been accepted, return
   bare `409` before inspecting `Content-Type` or reading any body.
4. **Media type**: `Content-Type` (ignoring parameters) must be
   `application/json`, or the server returns bare `415`.
5. **Streaming size ceiling**: the body is counted in UTF-8 bytes as chunks
   arrive against a `1 MiB` (`1,048,576`-byte) ceiling. Exceeding it stops
   reading immediately, responds `413` with `Connection: close`, destroys that
   socket, and leaves the listener serving.
6. **UTF-8 and JSON parsing**: invalid UTF-8 (fatal decoding) or malformed JSON
   returns `422` with `Content-Type: application/json; charset=utf-8` and
   `{ issues: [{ path: "", message }] }`.
7. **Optional validation**: when `input.validate` returns a non-empty issue
   list, return `422` with `{ issues }`. Every refusal leaves the server open
   for a later valid submission.
8. **Atomic reservation and observed `204`**: a synchronous compare-and-set
   reserves the single submission (concurrent races answer `204` to one winner
   and `409` to every other). The server writes `204`, waits for the response
   to finish sending (`finish` event before `close`), and only then resolves
   `server.submission` with the accepted `Json` value.

### Lifecycle and teardown

Listener errors after readiness, incomplete `204` responses (connection closed
before `finish`), and uncaught errors inside request handlers (including a
throwing `validate` callback) reject a fatal operation raced against
`server.submission` so callers never hang.

Leaving or halting the owning scope detaches listener and socket handlers,
halts request tasks, destroys keep-alive sockets, and awaits listener `close`.

## Live page interaction (`livePage`)

`livePage(input)` runs a complete single-submission browser page interaction in
one Effection scope:

1. validates `input.assets` before opening any port;
2. starts `usePageServer(input)`;
3. announces `server.url` to stderr and spawns `FormOpener.operations.open(server.url)`
   (browser launch failure is reported as a warning and leaves the server
   listening);
4. spawns `FormResponder.operations.respond(server.url)` (a no-op in
   production; tests and harnesses install middleware calling `submitForm(url, data)`
   through the real HTTP protocol);
5. awaits `server.submission` and returns the accepted `Json` value.

Returning, throwing, or halting dismantles the opener task, responder task,
sockets, and listener inside the same scope.

## Sanitized Markdown and JSON helpers

- `renderBody(markdown)` converts Markdown to sanitized HTML with raw HTML
  dropped, a closed allowlist of tags and attributes, `http`/`https`/`mailto`
  links only, and token-relative image sources only (dropping absolute,
  scheme-bearing, backslash, parent-traversing, and whitespace/control-char
  sources in both encoded and decoded forms).
- `parseJson(value)` and `parseJsonObject(value)` validate unknown values into
  strict `Json` / `JsonObject` trees, rejecting non-finite numbers, sparse
  arrays, cycles, non-plain objects, and `undefined` properties while defining
  object keys safely (including `__proto__`).
