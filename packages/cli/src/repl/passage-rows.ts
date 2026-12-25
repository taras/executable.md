import type { TerminalPassage } from "@executablemd/core/host";

/** A passage, and where the text after its last row starts. */
export interface PassageRows extends TerminalPassage {
  /** Past the line break that ends the passage's rows, or nothing where the text ends. */
  readonly next: number | undefined;
}

/**
 * The passages that stand on rows of their own, with nothing but whitespace
 * beside them. Only those can be drawn apart from the text around them.
 */
export function passageRows(
  source: string,
  passages: readonly TerminalPassage[],
): readonly PassageRows[] {
  const standing: PassageRows[] = [];
  let at: number | undefined = 0;
  for (const { start, end } of passages) {
    if (at === undefined || start < at) {
      continue;
    }
    const row = Math.max(at, source.lastIndexOf("\n", start - 1) + 1);
    const after = /^[^\S\n]*(?:\n|$)/.exec(source.slice(end));
    if (source.slice(row, start).trim() !== "" || after === null) {
      continue;
    }
    at = after[0].endsWith("\n") ? end + after[0].length : undefined;
    standing.push({ start, end, next: at });
  }
  return standing;
}
