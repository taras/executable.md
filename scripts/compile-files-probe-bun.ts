/** Compile the Files contract probe with the release build's Windows addon handling. */
import { fileURLToPath } from "node:url";
import process from "node:process";
import { WINDOWS_CONSOLE_ADDON } from "./lib/compile-bun.ts";

interface BuildPlugin {
  onLoad(match: { filter: RegExp }, load: () => Promise<{ contents: string; loader: "js" }>): void;
}

const bun = Reflect.get(globalThis, "Bun") as
  | { build(options: Record<string, unknown>): Promise<{ success: boolean; logs: unknown[] }> }
  | undefined;
if (bun === undefined || typeof bun.build !== "function") {
  throw new Error("the Bun Files probe build runs under Bun");
}

const built = await bun.build({
  entrypoints: [fileURLToPath(new URL("./files-contract-probe.ts", import.meta.url))],
  loader: { ".exe": "file" },
  compile: {
    outfile: fileURLToPath(new URL("../dist/files-contract-probe-bun", import.meta.url)),
    autoloadDotenv: false,
    autoloadBunfig: false,
  },
  plugins: [
    {
      name: "Windows console addon",
      setup(build: BuildPlugin) {
        if (process.platform === "win32") {
          build.onLoad({ filter: /[\\/]ctrlc-windows[\\/]lib[\\/]index\.js$/ }, async () => ({
            contents: WINDOWS_CONSOLE_ADDON,
            loader: "js",
          }));
        }
      },
    },
  ],
});
if (!built.success) {
  throw new Error(["the Bun Files probe build failed", ...built.logs.map(String)].join("\n"));
}
