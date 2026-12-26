/**
 * One live browser page, from listener to single submission.
 *
 * Validates the page input before opening any port, starts the loopback page
 * server, prints and opens its URL through `FormOpener`, spawns the contextual
 * `FormResponder` with that URL, awaits the single accepted submission, and
 * tears everything down in one scope.
 *
 * Returning or failing dismantles every part of the scope: the listener, its
 * sockets, the launch task, and the responder. The server's own contract means
 * the browser has been told its submission was accepted before teardown begins.
 */

import { scoped, spawn } from "effection";
import type { Operation } from "effection";

import type { Json } from "./json.ts";
import { announceForm } from "./opener.ts";
import { respond } from "./responder.ts";
import { usePageServer, validateAssets } from "./server.ts";
import type { PageServerInput } from "./server.ts";

export type LivePageInput = PageServerInput;

/** Serve a caller-supplied page on loopback and wait for one accepted submission. */
export function livePage(input: LivePageInput): Operation<Json> {
  return scoped(function* () {
    validateAssets(input.assets);

    const server = yield* usePageServer(input);

    yield* announceForm(server.url);

    // Spawned rather than awaited: production answers nothing, and a responder
    // that blocked would hold the page open against its own answer. The scope
    // owns it, so leaving halts it.
    yield* spawn(function* () {
      yield* respond(server.url);
    });

    return yield* server.submission;
  });
}
