/**
 * The command line that writes one `<Workflow.*>` element.
 *
 * Suites shell out through it, so what they observe is what a caller of
 * `xmd --plugin=./examples/workflow` observes.
 */

import { fileURLToPath } from "node:url";
import type { Json } from "@executablemd/durable-streams";

/** This directory, selected the way an operator selects it. */
export const PLUGIN = fileURLToPath(new URL("../..", import.meta.url));

/** The document that writes one element, and returns its value when it asks for `json`. */
export function workflowDocument(action: string, props: Record<string, Json> = {}): string {
  const element = `Workflow.${action.slice(0, 1).toUpperCase()}${action.slice(1)}`;
  const written = Object.entries(props).map(
    ([name, value]) => `${name}={${JSON.stringify(value)}}`,
  );
  if (props.json !== true) {
    return `<${[element, ...written].join(" ")} />\n`;
  }
  return [
    "---",
    "returns:",
    '  $schema: "http://json-schema.org/draft-07/schema#"',
    "---",
    "",
    `<${[element, ...written, 'as="answer"'].join(" ")} />`,
    "",
    "<Return value={answer} />",
    "",
  ].join("\n");
}

/** `xmd --plugin=./examples/workflow run --eval '<Workflow.… />'`, as argv. */
export function workflow(
  action: string,
  props: Record<string, Json> = {},
  plugins: readonly string[] = [],
): string[] {
  const selected = [PLUGIN, ...plugins].map((plugin) => `--plugin=${plugin}`);
  return [...selected, "run", "--eval", workflowDocument(action, props)];
}
