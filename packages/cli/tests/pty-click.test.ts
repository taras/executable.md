import { describe, it } from "@executablemd/test-support/bdd";
import { useTempDirectory } from "@executablemd/test-support/temp";
import { allocate, showing } from "./support/pty.ts";
import { click } from "./support/repl-files-journey.ts";

describe("PTY click", () => {
  it("presses a control the frame has not finished painting once it is there", function* () {
    const home = yield* useTempDirectory("xmd-pty-click-");
    // One frame handed over in two parts, as a relay that reads a terminal in
    // pieces hands it over: the row that names the state, and then the control
    // that state offers. The program prints the bytes it was sent, so a press
    // that arrived is on the screen at the cell it was aimed at.
    const pty = yield* allocate(
      [
        "stty raw -echo",
        "printf '\\033[2J\\033[1;1HRound 1 waiting for an answer'",
        "sleep 1",
        "printf '\\033[5;10H[answer]\\033[7;1Hpressed '",
        "head -c 20 | tr '\\033' E",
        "stty sane",
      ].join("; "),
      home,
    );
    yield* showing(pty, "waiting for an answer", 10_000);
    yield* click(pty, "[answer]");
    yield* showing(pty, "pressed E[<0;10;5ME[<0;10;5m", 10_000);
  });
});
