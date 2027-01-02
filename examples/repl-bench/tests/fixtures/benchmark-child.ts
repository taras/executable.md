/** Writes one line on each stream, then exits 7 for `fail` or runs until it is stopped. */
import process from "node:process";

const [mode, stdoutLine, stderrLine] = process.argv.slice(2);
console.log(stdoutLine);
console.error(stderrLine);
if (mode === "fail") {
  process.exit(7);
}
setInterval(() => {}, 1000);
