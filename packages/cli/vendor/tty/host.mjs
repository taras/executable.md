/**
 * What the upstream payload generator gets from Deno, for Bun.
 *
 * `scripts/prepare-tty-bun.ts` puts this file beside the generator, the compiled
 * engine and `encoder.wasm`, and points the generator's one `node:zlib` import
 * here. Bun's own Brotli is a different encoder: it would write another stream than
 * the recipe pins. Anything the generator does not do today is refused, so an
 * upgraded one cannot be served quietly.
 */
import { constants } from "node:zlib";

export { constants };

const binary = await Bun.file(new URL("encoder.wasm", import.meta.url)).bytes();

export const Deno = {
  readFile(path) {
    if (path !== "clayterm.wasm") {
      throw new Error(`unexpected generator input: ${path}`);
    }
    return Bun.file(path).bytes();
  },
  writeTextFile(path, text) {
    if (path !== "wasm.ts") {
      throw new Error(`unexpected generator output: ${path}`);
    }
    return Bun.write(path, text);
  },
};

export function brotliCompressSync(data, options) {
  const { params } = options;
  const quality = params[constants.BROTLI_PARAM_QUALITY];
  const window = params[constants.BROTLI_PARAM_LGWIN];
  if (
    !(data instanceof Uint8Array) ||
    Object.keys(options).length !== 1 ||
    Object.keys(params).length !== 3 ||
    quality !== 11 ||
    window !== 24 ||
    params[constants.BROTLI_PARAM_SIZE_HINT] !== data.length
  ) {
    throw new Error("unexpected encoder parameters");
  }
  const encoder = new WebAssembly.Instance(new WebAssembly.Module(binary)).exports;
  const start = encoder.input(data.length);
  new Uint8Array(encoder.memory.buffer, start, data.length).set(data);
  const length = encoder.compress(quality, window);
  return new Uint8Array(encoder.memory.buffer, encoder.output(), length).slice();
}
