// oxlint-disable bombshell-dev/no-generic-error
// oxlint-disable max-params
import {
  type Context,
  createContext,
  createScope,
  type Scope,
} from "effection";
import { createApi } from "effection/experimental";
import type {
  CreateChildOptions,
  JsonValue,
  Node,
  NodeData,
  NodeDataKey,
} from "./types.ts";
import { TreeContext } from "./state.ts";
import { validateJsonValue } from "./validate.ts";

class NodeDataImpl implements NodeData {
  _map: Map<symbol, unknown> = new Map();

  get<T>(key: NodeDataKey<T>): T | undefined {
    return this._map.get(key.symbol) as T | undefined;
  }

  set<T>(key: NodeDataKey<T>, value: T): void {
    this._map.set(key.symbol, value);
  }

  expect<T>(key: NodeDataKey<T>): T {
    const val = this._map.get(key.symbol);
    if (val !== undefined) {
      return val as T;
    } else if (key.defaultValue !== undefined) {
      return key.defaultValue;
    } else {
      throw new Error(`NodeData '${key.symbol.description}' not found`);
    }
  }
}

export class NodeImpl implements Node {
  _props: Record<string, JsonValue> = {};
  _children: Set<NodeImpl> = new Set();
  _sortFn: ((a: Node, b: Node) => number) | undefined = undefined;
  data: NodeData = new NodeDataImpl();
  scope: Scope;
  #dispose: () => Promise<void>;

  // PATCH executablemd/node-ownership-and-batch-placement: `owner` added. Upstream parents a
  // root node's scope to Effection's `global`, so the tree outlives whoever
  // created it, host context never reaches it, and a failure inside node work
  // raises into a no-op boundary. A child still parents to its own parent; only
  // a root has an owner to be given.
  constructor(
    readonly id: string,
    readonly name: string,
    readonly _parent: NodeImpl | undefined,
    owner?: Scope,
  ) {
    const [scope, dispose] = createScope(_parent?.scope ?? owner);
    this.scope = scope;
    this.#dispose = dispose;
    scope.set(NodeContext, this);
  }

  get props(): Record<string, JsonValue> {
    return Object.freeze({ ...this._props });
  }

  get children(): Iterable<Node> {
    if (this._sortFn) {
      const fn = this._sortFn;
      const indexed = [...this._children].map((c, i) => [c, i] as const);
      indexed.sort(([a, ai], [b, bi]) => {
        const result = fn(a, b);
        if (result !== 0) {
          return result;
        } else {
          return ai - bi;
        }
      });
      return indexed.map(([c]) => c);
    } else {
      return this._children;
    }
  }

  get parent(): Node | undefined {
    return this._parent;
  }

  get(key: string): JsonValue | undefined {
    return NodeApi.invoke(this.scope, "get", [this, key]);
  }

  set(key: string, value: JsonValue): void {
    NodeApi.invoke(this.scope, "set", [this, key, value]);
  }

  update(key: string, fn: (prev: JsonValue | undefined) => JsonValue): void {
    NodeApi.invoke(this.scope, "update", [this, key, fn]);
  }

  unset(key: string): void {
    NodeApi.invoke(this.scope, "unset", [this, key]);
  }

  createChild(name = "", options?: CreateChildOptions): Node {
    return NodeApi.invoke(this.scope, "createChild", [this, name, options]);
  }

  sort(fn?: (a: Node, b: Node) => number): void {
    NodeApi.invoke(this.scope, "sort", [this, fn]);
  }

  // Internal scope teardown — not on the public `Node` interface. Used by
  // `remove` and by `root.destroy()`; disposing the scope cascades to all
  // descendants. Removing a non-root node should go through `remove`, which also
  // detaches and notifies.
  destroy(): Promise<void> {
    return this.#dispose();
  }

  remove(): Promise<void> {
    return NodeApi.invoke(this.scope, "remove", [this]);
  }
}

// Synchronous node mutation API. Core methods take the node first; interceptors
// are installed per scope via `node.scope.around(NodeApi, ...)`.
export const NodeApi = createApi("freedom:node", {
  get(node: NodeImpl, key: string): JsonValue | undefined {
    return node._props[key];
  },
  set(node: NodeImpl, key: string, value: JsonValue): void {
    validateJsonValue(value);
    node._props[key] = value;
    node.scope.expect(TreeContext).markDirty();
  },
  update(
    node: NodeImpl,
    key: string,
    fn: (prev: JsonValue | undefined) => JsonValue,
  ): void {
    const value = fn(node._props[key]);
    validateJsonValue(value);
    node._props[key] = value;
    node.scope.expect(TreeContext).markDirty();
  },
  unset(node: NodeImpl, key: string): void {
    if (key in node._props) {
      delete node._props[key];
      node.scope.expect(TreeContext).markDirty();
    }
  },
  createChild(node: NodeImpl, name: string, options?: CreateChildOptions): Node {
    const state = node.scope.expect(TreeContext);
    const child = new NodeImpl(state.nextId(), name, node);
    const before = options?.before;
    if (before) {
      if (!node._children.has(before as NodeImpl)) {
        throw new Error("createChild: `before` is not a child of this node");
      }
      // Set has no positional insert, so rebuild it with `child` spliced in.
      const reordered = new Set<NodeImpl>();
      for (const existing of node._children) {
        if (existing === before) {
          reordered.add(child);
        }
        reordered.add(existing);
      }
      node._children = reordered;
    } else {
      node._children.add(child);
    }
    state.nodes.set(child.id, child);
    state.markDirty();
    return child;
  },
  // PATCH executablemd/node-ownership-and-batch-placement: group appended
  // children by surviving anchor, then rebuild insertion order once.
  placeChildrenBefore(node: NodeImpl, insertions: ReadonlyMap<Node, Node>): void {
    const groups = new Map<Node, NodeImpl[]>();
    for (const [child, anchor] of insertions) {
      if (
        !(child instanceof NodeImpl) || !node._children.has(child) ||
        !(anchor instanceof NodeImpl) || !node._children.has(anchor) ||
        insertions.has(anchor)
      ) {
        throw new Error("placeChildrenBefore: expected direct children and surviving anchors");
      }
      const siblings = groups.get(anchor);
      if (siblings === undefined) {
        groups.set(anchor, [child]);
      } else {
        siblings.push(child);
      }
    }

    const reordered = new Set<NodeImpl>();
    for (const child of node._children) {
      const siblings = groups.get(child);
      if (siblings !== undefined) {
        for (const inserted of siblings) {
          reordered.add(inserted);
        }
      }
      if (!insertions.has(child)) {
        reordered.add(child);
      }
    }
    node._children = reordered;
    node.scope.expect(TreeContext).markDirty();
  },
  sort(node: NodeImpl, fn: ((a: Node, b: Node) => number) | undefined): void {
    node._sortFn = fn;
    node.scope.expect(TreeContext).markDirty();
  },
  remove(node: NodeImpl): Promise<void> {
    if (!node._parent) {
      throw new Error("Cannot remove root node");
    }
    const state = node.scope.expect(TreeContext);
    node._parent._children.delete(node);
    state.nodes.delete(node.id);
    state.markDirty();
    return node.destroy();
  },
});

export function placeChildrenBefore(
  parent: Node,
  insertions: ReadonlyMap<Node, Node>,
): void {
  if (insertions.size === 0) {
    return;
  }
  if (!(parent instanceof NodeImpl)) {
    throw new Error("placeChildrenBefore: expected a Freedom node");
  }
  NodeApi.invoke(parent.scope, "placeChildrenBefore", [parent, insertions]);
}

export const NodeContext: Context<NodeImpl> = createContext<NodeImpl>(
  "freedom:current-node",
);
