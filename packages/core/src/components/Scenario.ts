import { content } from "../component-api.ts";
import type { ComponentElement, Json, Segment, SourcePosition } from "../types.ts";

export const scenarioProps = {
  type: "object",
  properties: { title: { type: "string", pattern: "\\S" } },
  required: ["title"],
  additionalProperties: false,
};

export default function Scenario() {
  return content();
}

/** Prepare the authored steps before projecting any of their bodies. Keeping
 * those bodies directly inside Test gives each sibling its ordinary test env. */
export function scenarioContent(
  title: Json,
  children: Segment[],
  position?: SourcePosition,
): Segment[] {
  const steps: ComponentElement[] = [];
  for (const child of children) {
    if (child.type === "text" && child.content.trim() === "") {
      continue;
    }
    const expected = ["Given", "When"][steps.length] ?? "Then";
    if (child.type !== "component" || child.name !== expected) {
      throw new Error(`<Scenario> expects a direct <${expected}> step here.`);
    }
    if (
      typeof child.props.description !== "string" ||
      !child.props.description.trim() ||
      Object.keys(child.props).length !== 1 ||
      Object.keys(child.expressions).length > 0
    ) {
      throw new Error(`<${expected}> needs a literal description and accepts no other props.`);
    }
    if (
      child.children.some(
        (part) => part.type === "component" && ("slot" in part.props || "slot" in part.expressions),
      )
    ) {
      throw new Error(
        `<${expected}> has no named slots. Put the implementation in its default body.`,
      );
    }
    steps.push(child);
  }
  const missing: string[] = [];
  const inventory = [`Scenario: ${title}`];
  for (const [index, step] of steps.entries()) {
    inventory.push(`  ${step.name}: ${step.props.description}`);
    if (
      !step.children.some(
        (part) =>
          part.type === "component" || (part.type === "codeBlock" && part.content.trim() !== ""),
      )
    ) {
      const label = step.name === "Then" && steps.length > 3 ? `Then ${index - 1}` : step.name;
      missing.push(`${label}: ${step.props.description}`);
    }
  }
  missing.push(...["Given", "When", "Then"].slice(steps.length));
  const body: Segment[] = missing.length
    ? [
        {
          type: "error",
          source: "Scenario",
          message: `Missing step implementation: ${missing.join("; ")}`,
        },
      ]
    : steps.flatMap((step) => step.children);
  return [
    { type: "text", content: inventory.join("\n") + "\n" },
    {
      type: "component",
      name: "Test",
      props: { name: title },
      expressions: {},
      children: body,
      selfClosing: false,
      position,
    },
  ];
}
