/**
 * What `packages/cli/vendor/tty/host.mjs` refuses, asked of it as the generator would.
 *
 * Bun runs this in a directory that holds the host, `encoder.wasm` and
 * `clayterm.wasm`. It prints each attempt's outcome, and with `--compress` first
 * writes the stream of the one accepted call to `stream.br`.
 */
import process from "node:process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

const { brotliCompressSync, constants, Deno } = await import(
  pathToFileURL(resolve("host.mjs")).href
);
const {
  BROTLI_PARAM_LGWIN: WINDOW,
  BROTLI_PARAM_MODE: MODE,
  BROTLI_PARAM_QUALITY: QUALITY,
  BROTLI_PARAM_SIZE_HINT: SIZE,
} = constants;

const engine = await Deno.readFile("clayterm.wasm");
const params = { [QUALITY]: 11, [SIZE]: engine.length, [WINDOW]: 24 };
if (process.argv.includes("--compress")) {
  await Bun.write("stream.br", brotliCompressSync(engine, { params }));
}

const altered = (changes) => () => brotliCompressSync(engine, { params: { ...params, ...changes } });
const attempts = {
  "another quality": altered({ [QUALITY]: 10 }),
  "another window": altered({ [WINDOW]: 22 }),
  "another size hint": altered({ [SIZE]: engine.length + 1 }),
  "another parameter": altered({ [MODE]: 0 }),
  "another option": () => brotliCompressSync(engine, { params, chunkSize: 1024 }),
  "another input type": () => brotliCompressSync("text", { params: { ...params, [SIZE]: 4 } }),
  "another file to read": () => Deno.readFile("host.mjs"),
  "another file to write": () => Deno.writeTextFile("other.ts", ""),
};
const outcomes = {};
for (const [name, attempt] of Object.entries(attempts)) {
  try {
    await attempt();
    outcomes[name] = "accepted";
  } catch (error) {
    outcomes[name] = error.message;
  }
}
console.log(JSON.stringify(outcomes));
