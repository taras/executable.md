/**
 * An attached REPL's startup as its terminal shows it: the modes, a blank
 * screen while the Sidekick answers its initialization message, the published
 * attachment, and only then the first frame.
 *
 * The second argument is how long each phase after the modes takes. Without it
 * the initialization message is never answered.
 */
import { writeTextFile } from "@effectionx/fs";
import { main, sleep, suspend } from "effection";
import process from "node:process";

main(function* ([attachment = "", phase]) {
  process.stdout.write("\u001b[?1049h\u001b[?25l");
  if (phase !== undefined) {
    yield* sleep(Number(phase));
    yield* writeTextFile(attachment, "{}");
    yield* sleep(Number(phase));
    process.stdout.write("XMD REPL [exit]");
  }
  yield* suspend();
});
