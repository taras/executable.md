import type { ReplPresentationRole } from "../presentation-style.ts";
import type { MessageOrigin } from "./history.ts";

interface OriginPresentation {
  readonly label: string;
  readonly text: string;
  readonly role: ReplPresentationRole;
}

const PERSON: OriginPresentation = Object.freeze({
  label: "you",
  text: "[U] ",
  role: "origin-person",
});
const TODO: OriginPresentation = Object.freeze({
  label: "TODO change",
  text: "[T] TODO change ",
  role: "origin-repl",
});

export function messageOrigin(origin?: MessageOrigin): OriginPresentation {
  switch (origin?.kind) {
    case "todo":
      return TODO;
    case "acp":
      return { label: `ACP (${origin.attachment})`, text: "[C] ", role: "origin-attachment" };
    default:
      return PERSON;
  }
}
