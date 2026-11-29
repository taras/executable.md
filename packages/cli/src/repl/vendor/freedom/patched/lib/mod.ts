export type {
  JsonValue,
  Node,
  NodeData,
  NodeDataKey,
  Root,
} from "./types.ts";

export { createNodeData } from "./types.ts";

// PATCH executablemd/node-ownership-and-batch-placement: `useRoot` added.
export { createRoot, useRoot } from "./root.ts";
export { NodeApi, placeChildrenBefore } from "./node.ts";

export { type Dispatch, DispatchApi } from "./dispatch.ts";

export {
  advance,
  current,
  focus,
  focusable,
  focusPush,
  type PopFocus,
  retreat,
  useFocus,
} from "./focus.ts";
