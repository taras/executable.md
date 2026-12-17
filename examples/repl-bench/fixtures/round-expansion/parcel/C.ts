import { content } from "@executablemd/core";

export const props = { type: "object", properties: {}, additionalProperties: false };

export default function C() {
  return content();
}
