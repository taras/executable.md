/**
 * This checkout's source, served as a registry serves it.
 *
 * JSR rewrites every bare specifier it publishes, because a remote module has no
 * import map. This does the same on the way out: a workspace package becomes a
 * URL on this server and an npm package becomes its `npm:` specifier. What is
 * served is otherwise the working tree's own files.
 */

import { createServer } from "node:http";
import { fileURLToPath } from "node:url";
import { readTextFile } from "@effectionx/fs";
import { ensure, resource, until, useScope } from "effection";
import type { Operation } from "effection";
import { z } from "zod";

const ROOT = new URL("../../../../../", import.meta.url);

const ManifestSchema = z.object({
  exports: z.union([z.string(), z.record(z.string(), z.string())]).optional(),
  imports: z.record(z.string(), z.string()).default({}),
});

function* manifest(path: string): Operation<z.infer<typeof ManifestSchema>> {
  return ManifestSchema.parse(JSON.parse(yield* readTextFile(fileURLToPath(new URL(path, ROOT)))));
}

/** `from "x"`, `import "x"` and `import("x")`, for a specifier that is not a path. */
const BARE = /((?:\bfrom|\bimport)\s*\(?\s*)"(@?[a-z][^":]*)"/g;

/** Rewrites one package's source. */
type Rewriter = (source: string) => string;

function* rewriter(origin: string, directory: string): Operation<Rewriter> {
  const shared = (yield* manifest("deno.json")).imports;
  const own = (yield* manifest(`${directory}/deno.json`)).imports;
  const targets = new Map(Object.entries({ ...shared, ...own }));
  for (const name of ["acp", "agent", "core", "durable-streams", "git", "runtime"]) {
    const { exports = {} } = yield* manifest(`packages/${name}/deno.json`);
    const routes = typeof exports === "string" ? { ".": exports } : exports;
    for (const [route, module] of Object.entries(routes)) {
      targets.set(
        `@executablemd/${name}${route.slice(1)}`,
        new URL(`packages/${name}/${module}`, `${origin}/`).href,
      );
    }
  }
  const resolve = (specifier: string): string | undefined => {
    // A subpath is resolved inside the package that is mapped.
    const [name = "", route] = /^((?:@[^/]+\/)?[^/]+)(\/.*)$/.exec(specifier)?.slice(1) ?? [];
    const mapped = targets.get(specifier);
    const parent = targets.get(name);
    return mapped ?? (parent?.startsWith("npm:") ? `${parent}${route}` : undefined);
  };
  return (source) =>
    source.replace(BARE, (whole: string, before: string, specifier: string) => {
      const target = resolve(specifier);
      return target === undefined ? whole : `${before}"${target}"`;
    });
}

/** Serve the checkout on a loopback port, and answer its origin. */
export function useRemoteSource(): Operation<string> {
  return resource(function* (provide) {
    let origin = "";
    const rewriters = new Map<string, Rewriter>();
    const scope = yield* useScope();
    const server = createServer((incoming, outgoing) => {
      scope.run(function* () {
        const path = new URL(incoming.url ?? "/", origin).pathname.slice(1);
        try {
          const directory = path.split("/").slice(0, 2).join("/");
          const rewrite = rewriters.get(directory) ?? (yield* rewriter(origin, directory));
          rewriters.set(directory, rewrite);
          const source = rewrite(yield* readTextFile(fileURLToPath(new URL(path, ROOT))));
          outgoing.writeHead(200, {
            "content-type": path.endsWith(".ts") ? "application/typescript" : "text/javascript",
            connection: "close",
          });
          outgoing.end(source);
        } catch (error) {
          outgoing.writeHead(404, { connection: "close" });
          outgoing.end(String(error));
        }
      });
    });
    yield* until(new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve())));
    yield* ensure(function* () {
      server.closeAllConnections();
      yield* until(new Promise<void>((resolve) => server.close(() => resolve())));
    });
    const address = server.address();
    if (address === null || typeof address === "string") {
      throw new Error("the source server did not listen on a TCP port");
    }
    origin = `http://127.0.0.1:${address.port}`;
    yield* provide(origin);
  });
}
