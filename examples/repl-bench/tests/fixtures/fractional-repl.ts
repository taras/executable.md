/**
 * Stands in for a REPL whose frame is refused for fractional geometry.
 *
 * It takes the alternate buffer, draws real fractional ops through the real
 * renderer, releases the buffer and reports the refusal on stderr the way
 * `xmd repl` reports a failed program, then exits 1.
 */
import { exit, main, until } from "effection";
import type { Operation } from "effection";
import { close, fixed, open, text } from "../../../../packages/cli/generated/tty/mod.js";
import { useReplRenderer } from "../../../../packages/cli/src/repl/renderer.ts";

const encoder = new TextEncoder();

function* emit(stream: WritableStream<Uint8Array>, value: string): Operation<void> {
  const writer = stream.getWriter();
  try {
    yield* until(writer.write(encoder.encode(value)));
  } finally {
    writer.releaseLock();
  }
}

main(function* () {
  const size = { columns: 60, rows: 40 };
  yield* emit(Deno.stdout.writable, "\u001b[?1049hXMD REPL");
  const renderer = yield* useReplRenderer(size);
  const drawn = yield* renderer.draw({
    ops: [
      open("root", { layout: { width: fixed(60), height: fixed(40), direction: "ttb" } }),
      open("parent", {
        layout: { width: fixed(29), height: fixed(29), direction: "ttb", alignY: "center" },
      }),
      open("target", { layout: { width: fixed(12), height: fixed(12) } }),
      text("x"),
      close(),
      close(),
      close(),
    ],
    scrolls: [],
    boxes: [{ id: "target", node: "target", control: true }],
    regions: ["parent"],
    tree: 1,
    size,
    deltaTime: 0,
    pointer: undefined,
  });
  yield* emit(Deno.stdout.writable, "\u001b[?1049l");
  if (drawn.ok) {
    yield* emit(Deno.stderr.writable, "xmd repl: the fractional frame was drawn\n");
  } else {
    yield* emit(Deno.stderr.writable, `xmd repl: ${drawn.error.message}\n`);
  }
  yield* exit(1);
});
