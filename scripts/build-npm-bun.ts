import process from "node:process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { assertBunPrepared } from "./lib/preflight-bun.ts";

if (import.meta.main) {
  const [version, destination, ...rest] = process.argv.slice(2);
  if (!version || !destination || rest.length > 0) {
    console.error(
      "usage: bun --no-install --no-env-file scripts/build-npm-bun.ts <version> <new-output-directory>",
    );
    process.exitCode = 1;
  } else {
    try {
      const root = new URL("../", import.meta.url);
      assertBunPrepared({ root: fileURLToPath(root) });
      const { main } = await import("effection");
      const { buildNpmBun } = await import("./lib/build-npm-bun.ts");
      await main(() => buildNpmBun(root, version, resolve(destination)));
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
  }
}
