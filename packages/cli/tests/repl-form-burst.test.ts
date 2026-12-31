import { beforeEach, describe, it } from "@executablemd/test-support/bdd";
import { journalBeforeEach } from "@executablemd/test-support/failure-journal";
import { expect } from "@executablemd/test-support/expect";
import { useMountedHost } from "./support/mounted-repl.ts";
import { useReplPage } from "./support/repl-page.ts";
import type { ReplPage } from "./support/repl-page.ts";
import { pasteDraft } from "./support/screen-journeys.ts";

const OWNER = "packages/cli/tests/repl-form-burst.test.ts";
const SIZE = { columns: 72, rows: 20 };
const PASTE_START = "\x1b[200~";
const PASTE_END = "\x1b[201~";
const paste = (text: string) => `${PASTE_START}${text}${PASTE_END}`;

function fieldLine(rows: readonly string[], name: string): string | undefined {
  const at = rows.findIndex((row) => row.trim() === name || row.trim() === `${name}  Required`);
  return at < 0 ? undefined : rows[at + 1]?.trim();
}

function* openForm(source: string) {
  const page = yield* useReplPage({ host: yield* useMountedHost(), size: SIZE });
  yield* pasteDraft(page, source);
  yield* page.press("Submit", { onRow: "Discard" });
  yield* page.until("the question waiting", (one) => one.shows("Answer"));
  yield* page.press("Answer");
  yield* page.until("the first field focused", (one) => fieldLine(one.rows, "Harbour") === "▎");
  return page;
}

function* reachQuarry(page: ReplPage, names: readonly string[], values: readonly string[]) {
  for (let at = 0; at < names.length; at += 1) {
    yield* page.type(paste(values[at]));
    yield* page.until(
      `${names[at]} holds its value`,
      (one) => fieldLine(one.rows, names[at]) === `▎ ${values[at]}`,
    );
    if (at + 1 < names.length) {
      yield* page.key("Enter");
      yield* page.until(
        `${names[at + 1]} focused`,
        (one) => fieldLine(one.rows, names[at + 1]) === "▎",
      );
    }
  }
}

describe("form input past the visible window", () => {
  beforeEach(journalBeforeEach(OWNER));

  it("chooses the last option pressed in one mounted pointer batch", function* () {
    const page = yield* openForm(
      '<Elicit as="answer">Which gate?<Form.Input name="harbour" label="Harbour" />' +
        '<Form.Select1 name="gate" label="Gate"><Form.Item label="east" value="east" />' +
        '<Form.Item label="west" value="west" /></Form.Select1></Elicit>',
    );
    const east = page.screen().locate("○ east");
    const west = page.screen().locate("○ west");
    const press = (at: { column: number; row: number }) =>
      `\x1b[<0;${at.column + 1};${at.row + 1}M\x1b[<0;${at.column + 1};${at.row + 1}m`;

    page.repl.terminal.feed(press(east) + press(west));
    yield* page.until(
      "the second batched option selected and focused",
      (one) => one.shows("◉ west") && one.focuses("◉ west"),
    );

    yield* page.click(east);
    yield* page.until("the separate east click selected", (one) => one.shows("◉ east"));
    yield* page.click(west);
    yield* page.until("the separate west click selected", (one) => one.shows("◉ west"));

    page.repl.terminal.feed(press(east) + "\x1b[B ");
    yield* page.until(
      "the key and text after a click reached the next option",
      (one) => one.shows("◉ west") && one.focuses("◉ west"),
    );
  });

  it("puts a number in the next offscreen Round field when Enter and paste share a batch", function* () {
    const names = ["Harbour", "Station", "Market", "Mill", "Quarry"];
    const values = ["4", "7", "9", "2", "1"];
    const source = `<Elicit as="stops">How many parcels?${names
      .concat("Depot")
      .map(
        (name) =>
          `<Form.Input name="${name.toLowerCase()}" label="${name}" type="number" required />`,
      )
      .join("")} </Elicit>`;
    const page = yield* openForm(source);
    yield* reachQuarry(page, names, values);
    expect(fieldLine(page.screen().rows, "Depot")).toBe(undefined);
    yield* page.type(`\r${paste("3")}`);
    const shown = yield* page.until(
      "Depot holding the number",
      (one) => fieldLine(one.rows, "Depot") === "▎ 3",
    );
    expect(fieldLine(shown.rows, "Depot")).toBe("▎ 3");
    expect(fieldLine(shown.rows, "Quarry")).toBe("▎ 1");
  });

  it("masks text sent with Enter to an offscreen Round password", function* () {
    const names = ["Harbour", "Station", "Market", "Mill", "Quarry"];
    const values = ["4", "7", "9", "2", "1"];
    const source = `<Elicit as="stops">Where?${names
      .map((name) => `<Form.Input name="${name.toLowerCase()}" label="${name}" />`)
      .join("")}<Form.Secret name="token" label="Token" /></Elicit>`;
    const page = yield* openForm(source);
    yield* reachQuarry(page, names, values);
    expect(fieldLine(page.screen().rows, "Token")).toBe(undefined);
    const secret = "synthetic-7319";
    yield* page.type(`\r${paste(secret)}`);
    const shown = yield* page.until(
      "Token holding a masked value",
      (one) => fieldLine(one.rows, "Token") === `▎ ${"•".repeat(secret.length)}`,
    );
    expect(shown.rows.join("\n")).not.toContain(secret);
    expect(page.screen().rows.join("\n")).not.toContain(secret);
    expect(
      page.repl.terminal.presented.map((part) => new TextDecoder().decode(part)).join(""),
    ).not.toContain(secret);
  });
});
