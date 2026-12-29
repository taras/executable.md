/**
 * Asking the engine where things go, and drawing one committed frame.
 *
 * The renderer is the only thing that talks to `@bomb.sh/tty`, and it does two
 * jobs that must not be done by one instance. It **measures**: it renders a
 * structural skeleton to read back the geometry the engine gave each region, so
 * how many rows a viewport holds is the engine's answer rather than arithmetic
 * repeated here. And it **draws**: it commits one frame and reports the geometry
 * that came back, so a pointer landing at a column and row can be answered with
 * the exact live node that occupies it.
 *
 * ## Why two engines
 *
 * `Term.render()` diffs against the previous render **on that instance**,
 * whoever asked for it and whatever was done with the bytes. A render taken only
 * to read geometry back is still a render, so on a shared instance it becomes
 * the front buffer the next committed frame is compared against — and the
 * committed frame then emits only the difference from a frame nobody ever saw.
 * Measured: a Sessions reading filtered from twelve rows to two left the
 * thirteenth row still reading `conversation 11`, because the measurement
 * skeleton left that cell blank too and the diff therefore had nothing to say
 * about it.
 *
 * So there are exactly two instances, acquired once with the resource and reused
 * for every frame. Both are told the same size. Only the drawing instance owns
 * committed display state, and only a capacity refusal replaces an instance —
 * the one that refused, at the size the frame was laid out for. That state is
 * discarded whenever the terminal may no longer show it: a resize notification,
 * even one that returns to the same size, and a frame drawn but not presented.
 *
 * ## Why the geometry is copied
 *
 * `render()` hands back a view into WASM memory and an `info` the next render
 * invalidates. Everything a caller may hold — bytes, bounds, the whole target
 * map — is copied out the moment it arrives, so an older frame's answers stay
 * the answers it gave.
 */

import { Err, Ok, type Operation, resource, type Result, until } from "effection";
import {
  createTerm,
  type Op,
  type OpenElement,
  type PointerEvent,
  type SizingAxis,
  type Term,
} from "../../generated/tty/mod.js";
import { env } from "@executablemd/runtime";
import type { ReplInputEvent } from "./description.ts";
import type { ReplBounds } from "./layout.ts";
import type { ReplTerminalSize } from "./terminal.ts";
import { lightFrame } from "./light-palette.ts";

/** The layout-engine failures that a bigger arena would fix. */
const CAPACITY = new Set([
  "ARENA_CAPACITY_EXCEEDED",
  "ELEMENTS_CAPACITY_EXCEEDED",
  "TEXT_MEASUREMENT_CAPACITY_EXCEEDED",
]);

const SYNC_BEGIN = new TextEncoder().encode("\x1b[?2026h");
const SYNC_END = new TextEncoder().encode("\x1b[?2026l");

function synchronizedCopy(bytes: Uint8Array): Uint8Array {
  if (bytes.length === 0) {
    return new Uint8Array(0);
  }
  const framed = new Uint8Array(SYNC_BEGIN.length + bytes.length + SYNC_END.length);
  framed.set(SYNC_BEGIN, 0);
  framed.set(bytes, SYNC_BEGIN.length);
  framed.set(SYNC_END, SYNC_BEGIN.length + bytes.length);
  return framed;
}

/** A render that could not be completed. */
export class ReplRenderError extends Error {
  override name = "ReplRenderError";
}

/** What one measurement answered. Geometry, and nothing that can be drawn. */
export interface ReplMeasured {
  /**
   * The geometry one structural id was given, or none if the engine gave it
   * none.
   *
   * Reported as the engine reported it, fractions included. A caller that turns
   * one of these into a target has to refuse a fractional bound rather than
   * round it, which is what `draw()` does: rounding would name a row that is not
   * a row.
   */
  boundsOf(id: string): ReplBounds | undefined;
}

/** One drawn element and the live node behind it. */
export interface ReplTarget {
  /** The element id the engine measured. */
  readonly id: string;
  /** The live node. Never fabricated. */
  readonly node: string;
  readonly bounds: ReplBounds;
}

/** Where everything landed. Immutable, and retained with its frame. */
export interface ReplFrameMap {
  /** In draw order, so a later entry is drawn over an earlier one. */
  readonly targets: readonly ReplTarget[];
  readonly scrolls: readonly ReplTarget[];
  scrollAt(x: number, y: number): string | undefined;
  /** The live node at one position, topmost first, or none. */
  at(x: number, y: number): string | undefined;
  /** The geometry one element id was given, or none if it was not drawn. */
  boundsOf(id: string): ReplBounds | undefined;
  /** The live node one element id belongs to. */
  nodeOf(id: string): string | undefined;
  /**
   * The geometry one region or viewport was given, or none.
   *
   * Separate from `boundsOf`, which answers for targets: a region is placed and
   * measured but never activated, so publishing it among the targets would make
   * the whole sidebar a hit box.
   */
  regionOf(id: string): ReplBounds | undefined;
}

/**
 * One box the committed frame may publish a target for.
 *
 * Membership determines eligibility: a target exists because an admitted box mounted a
 * live node and that node is a control. Bounds alone cannot establish it — the
 * engine reports a clipped child's full rectangle, so geometry says nothing
 * about whether anything was painted.
 */
export interface ReplDrawnBox {
  /** The element id this was drawn under, which is its live node id. */
  readonly id: string;
  readonly node: string;
  /** Whether activating it means something. */
  readonly control: boolean;
}

/** Everything one committed frame needs. */
export interface ReplDrawRequest {
  readonly ops: readonly Op[];
  readonly boxes: readonly ReplDrawnBox[];
  readonly scrolls: readonly Pick<ReplTarget, "id" | "node">[];
  /**
   * Structural ids whose geometry this frame publishes beside its targets.
   *
   * The regions and viewports the frame placed. They are not targets — a region
   * is not something a person activates — but where one actually landed is the
   * only honest answer to how much room it had, so it is snapshotted with the
   * frame rather than recomputed by whoever asks later.
   */
  readonly regions: readonly string[];
  /** The tree revision these ops were built from. A pointer travels with it. */
  readonly tree: number;
  readonly size: ReplTerminalSize;
  /** Seconds since the last frame, for the engine's transitions. */
  readonly deltaTime: number;
  readonly pointer: { readonly x: number; readonly y: number; readonly down: boolean } | undefined;
  /**
   * Whether to write whole rows with line breaks between them, rather than what
   * changed at its place on the screen. For a frame drawn under other output,
   * which does not know which row of the screen it starts on.
   */
  readonly lines?: true;
}

/** What one committed render produced. Its bytes and bounds are its own. */
export interface ReplRendered {
  readonly tree: number;
  /** Bytes this result owns. Safe to hold. */
  readonly output: Uint8Array;
  readonly map: ReplFrameMap;
  readonly pointers: readonly PointerEvent[];
  readonly animating: boolean;
  /** Whether the drawing engine had to be rebuilt to fit this frame. */
  readonly recovered: boolean;
  readonly size: ReplTerminalSize;
}

/** How many engines this renderer has built, by role. */
export interface ReplEngineCount {
  readonly measuring: number;
  readonly drawing: number;
}

/** The renderer, for as long as its scope lives. */
export interface ReplRenderer {
  /**
   * Whether frames are drawn in colour.
   *
   * Off while `NO_COLOR` is set to anything but nothing. A terminal that ignores
   * colour without that variable cannot be told from one that shows it.
   */
  readonly colour: boolean;
  /**
   * Ask the engine for geometry.
   *
   * Draws nothing a caller can present, publishes no target, advances no
   * committed display state and does not replace `last()`. Its bytes are
   * discarded here rather than handed out, so there is nothing to present by
   * mistake.
   */
  measure(ops: readonly Op[], size: ReplTerminalSize): Operation<Result<ReplMeasured>>;
  /** Commit one frame. */
  draw(input: ReplDrawRequest): Operation<Result<ReplRendered>>;
  /** Tell both engines the terminal changed size. */
  resize(size: ReplTerminalSize): void;
  /**
   * Say the terminal no longer shows the last committed frame, so the next
   * committed frame repaints every cell rather than its difference from it.
   */
  invalidate(): void;
  /** The last frame committed, for a caller that wants to read it back. */
  last(): ReplRendered | undefined;
  /** How many engines exist, which is two unless a capacity refusal replaced one. */
  engines(): ReplEngineCount;
}

/**
 * Build a renderer owned by the calling scope.
 *
 * Each engine is a WASM instance, so they are resources: two per renderer, torn
 * down with the scope that asked for them, and replaced in place when a frame
 * overflows one's arenas. The installed engine exposes no disposal, so ownership
 * ends by releasing the references with this scope rather than by calling a
 * cleanup API that does not exist.
 */
export function useReplRenderer(
  size: ReplTerminalSize,
  light?: () => boolean,
): Operation<ReplRenderer> {
  return resource(function* (provide) {
    const colour = ((yield* env("NO_COLOR")) ?? "") === "";
    let current: ReplTerminalSize = { columns: size.columns, rows: size.rows };
    let drawing = yield* until(createTerm({ width: current.columns, height: current.rows }));
    let measuring = yield* until(createTerm({ width: current.columns, height: current.rows }));
    let built: ReplEngineCount = { measuring: 1, drawing: 1 };
    let committed: ReplRendered | undefined;

    yield* provide({
      colour,
      *measure(ops, size) {
        const ids = idsOf(ops);
        const bounds = new Map<string, ReplBounds>();
        const attempt = attempted(measuring, ops, ids, undefined, bounds);
        if (attempt.kind === "refused") {
          if (!attempt.capacity) {
            return Err(new ReplRenderError(refusalReason(attempt, ops, ids, size)));
          }
          // Only the instance that refused, and at the size these ops were laid
          // out for. The drawing engine holds the frame a person is looking at,
          // and rebuilding it here would throw that away to answer a question
          // about geometry.
          measuring = yield* until(createTerm({ width: size.columns, height: size.rows }));
          built = { ...built, measuring: built.measuring + 1 };
          bounds.clear();
          const again = attempted(measuring, ops, ids, undefined, bounds);
          if (again.kind === "refused") {
            return Err(
              new ReplRenderError(
                `the layout does not fit the measuring engine even after rebuilding it: ${refusalReason(again, ops, ids, size)}`,
              ),
            );
          }
        }
        return Ok(Object.freeze({ boundsOf: (id: string) => bounds.get(id) }));
      },
      *draw(input) {
        const ops = colour && light?.() ? lightFrame(input.ops) : input.ops;
        const ids = idsOf(ops);
        const published = publishedGeometry(input);
        const { lines } = input;
        let attempt = attempted(drawing, ops, ids, input.pointer, undefined, published, lines);
        let recovered = false;
        if (attempt.kind === "refused") {
          if (!attempt.capacity) {
            return Err(
              new ReplRenderError(refusalReason(attempt, ops, ids, input.size, input.tree)),
            );
          }
          // Sized for the frame in hand: the engine's measurement arenas scale
          // with width and height, so an engine built when the terminal was
          // smaller is exactly the one that overflows.
          drawing = yield* until(
            createTerm({ width: input.size.columns, height: input.size.rows }),
          );
          built = { ...built, drawing: built.drawing + 1 };
          const again = attempted(drawing, ops, ids, input.pointer, undefined, published, lines);
          if (again.kind === "refused") {
            return Err(
              new ReplRenderError(
                `the frame does not fit the layout engine even after rebuilding it: ${refusalReason(again, ops, ids, input.size, input.tree)}`,
              ),
            );
          }
          attempt = again;
          recovered = true;
        }

        const scrollById = new Map(input.scrolls.map((scroll) => [scroll.id, scroll]));
        const scrolls = ids.flatMap((id) => {
          const scroll = scrollById.get(id);
          return scroll === undefined ? [] : [scroll];
        });
        const info = attempt.result.info;
        const geometry: Geometry =
          published === undefined
            ? info
            : {
                get: (id) => published.get(id) ?? info.get(id),
              };
        const map = mapOf(input, scrolls, geometry);
        if (!map.ok) {
          return map;
        }
        const rendered: ReplRendered = Object.freeze({
          tree: input.tree,
          // Copied now: this view points into the engine's memory and the next
          // render invalidates it.
          output: synchronizedCopy(
            colour ? new Uint8Array(attempt.result.output) : withoutColour(attempt.result.output),
          ),
          map: map.value,
          pointers: Object.freeze([...attempt.result.events]),
          animating: attempt.result.animating,
          recovered,
          size: Object.freeze({ ...input.size }),
        });
        committed = rendered;
        return Ok(rendered);
      },
      resize(next) {
        if (next.columns === current.columns && next.rows === current.rows) {
          // Nothing to tell them. The engine emits a complete redraw after any
          // update that is not a no-op, so telling it a size it already has
          // would throw away the diff the next committed frame is computed
          // against — and this is called before every frame, not only on a
          // resize event.
          return;
        }
        current = { columns: next.columns, rows: next.rows };
        drawing.update({ width: next.columns, height: next.rows });
        measuring.update({ width: next.columns, height: next.rows });
      },
      invalidate() {
        // The engine has no other way to drop its front buffer: an update to
        // another size and back is what makes its next render a complete one.
        drawing.update({ width: current.columns, height: current.rows + 1 });
        drawing.update({ width: current.columns, height: current.rows });
      },
      last() {
        return committed;
      },
      engines() {
        return built;
      },
    });
  });
}

/**
 * What one pass at an engine did.
 *
 * Not a `Result`: the caller has to tell a refusal a bigger engine would fix
 * from one it would not, and that is a second question about the same failure
 * rather than a different outcome.
 */
type Attempted = { readonly kind: "drawn"; readonly result: ReturnType<Term["render"]> } | Refused;

interface Refused {
  readonly kind: "refused";
  readonly capacity: boolean;
  readonly reason: string;
  readonly duplicateId?: boolean;
}

type PublishedGeometry = Map<string, { bounds: ReplBounds } | undefined>;

/** Where the engine placed each element of the frame just rendered. */
type Geometry = Pick<ReturnType<Term["render"]>["info"], "get">;

function publishedGeometry(input: ReplDrawRequest): PublishedGeometry | undefined {
  if (input.boxes.length === 0 && input.regions.length === 0 && input.scrolls.length === 0) {
    return undefined;
  }
  const published: PublishedGeometry = new Map();
  for (const box of input.boxes) {
    published.set(box.id, undefined);
  }
  for (const id of input.regions) {
    published.set(id, undefined);
  }
  for (const scroll of input.scrolls) {
    published.set(scroll.id, undefined);
  }
  return published;
}

/** The sequences that set a colour, as the engine writes them. */
// deno-lint-ignore no-control-regex
const COLOUR_SEQUENCE = /\x1b\[[34]8;2;\d+;\d+;\d+m/g;

/**
 * One frame's bytes with every colour taken out.
 *
 * Taken out of the bytes because the engine draws a border in a colour whether
 * or not it is given one.
 */
function withoutColour(output: Uint8Array): Uint8Array {
  return new TextEncoder().encode(new TextDecoder().decode(output).replace(COLOUR_SEQUENCE, ""));
}

/** One pass at an engine, classifying whatever came back. */
function attempted(
  term: Term,
  ops: readonly Op[],
  ids: readonly string[],
  pointer: { readonly x: number; readonly y: number; readonly down: boolean } | undefined,
  measuredBounds?: Map<string, ReplBounds>,
  published?: PublishedGeometry,
  lines?: true,
): Attempted {
  let result;
  try {
    result = term.render([...ops], {
      ...(lines === true ? { mode: "line" as const } : { row: 1 }),
      deltaTime: 0,
      ...(pointer === undefined ? {} : { pointer: { ...pointer } }),
    });
  } catch (error) {
    // `pack` throws rather than reporting when the ops themselves outgrow the
    // transfer buffer, which is the same problem a bigger engine solves.
    const reason = error instanceof Error ? error.message : String(error);
    return { kind: "refused", capacity: error instanceof RangeError, reason };
  }

  const capacity = result.errors.filter((error) => CAPACITY.has(error.type));
  if (capacity.length > 0) {
    return {
      kind: "refused",
      capacity: true,
      reason: capacity.map((error) => `${error.type}: ${error.message}`).join("; "),
    };
  }
  if (result.errors.length > 0) {
    return {
      kind: "refused",
      capacity: false,
      reason: result.errors.map((error) => `${error.type}: ${error.message}`).join("; "),
      duplicateId: result.errors.some((error) => error.type === "DUPLICATE_ID"),
    };
  }
  for (const id of ids) {
    const measured = result.info.get(id);
    if (measured === undefined) {
      // Clipped elements still have bounds. A full id table silently omits
      // geometry for new ids, even when the engine emits their pixels.
      return { kind: "refused", capacity: true, reason: `no geometry for element ${id}` };
    }
    measuredBounds?.set(id, Object.freeze({ ...measured.bounds }));
    // A successful retry visits every explicit id again, replacing any
    // geometry collected before the first refusal.
    if (published?.has(id)) {
      published.set(id, measured);
    }
  }
  return { kind: "drawn", result };
}

/** Every element id one op list opens, which is what measurement can ask about. */
function idsOf(ops: readonly Op[]): readonly string[] {
  const ids: string[] = [];
  for (const op of ops) {
    if ("id" in op && typeof op.id === "string") {
      ids.push(op.id);
    }
  }
  return ids;
}

/**
 * The frame map: what the engine measured, paired with the node that asked.
 *
 * Only an admitted box that mounted a live control becomes a target. A
 * fractional bound is refused rather than rounded: the engine produces them
 * wherever something is centred or sized by a share, and a target rounded into
 * whole cells is a hit box that disagrees with the text underneath it.
 */
function mapOf(
  input: ReplDrawRequest,
  scrolls: readonly Pick<ReplTarget, "id" | "node">[],
  info: Geometry,
): Result<ReplFrameMap> {
  const { boxes, regions } = input;
  const targets: ReplTarget[] = [];
  const placed = new Map<string, ReplBounds>();
  for (const box of boxes) {
    const measured = info.get(box.id);
    if (measured === undefined) {
      continue;
    }
    const checked = integral(box.id, measured.bounds, input, info);
    if (!checked.ok) {
      return checked;
    }
    // Every drawn row's geometry is published; only a control's becomes a
    // target. Where a row landed and whether it can be activated are two
    // different questions, and a line that answered the second one would make
    // the whole transcript a hit box.
    placed.set(box.id, checked.value);
    if (!box.control) {
      continue;
    }
    targets.push(Object.freeze({ id: box.id, node: box.node, bounds: checked.value }));
  }

  for (const id of regions) {
    const measured = info.get(id);
    if (measured === undefined) {
      continue;
    }
    const checked = integral(id, measured.bounds, input, info);
    if (!checked.ok) {
      return checked;
    }
    placed.set(id, checked.value);
  }

  const scrolling: ReplTarget[] = [];
  for (const scroll of scrolls) {
    const measured = info.get(scroll.id);
    if (measured === undefined) {
      continue;
    }
    const checked = integral(scroll.id, measured.bounds, input, info);
    if (!checked.ok) {
      return checked;
    }
    if (checked.value.width > 0 && checked.value.height > 0) {
      scrolling.push(Object.freeze({ ...scroll, bounds: checked.value }));
    }
  }
  const frozenScrolls = Object.freeze(scrolling);
  const frozen = Object.freeze(targets);
  const byId = new Map(frozen.map((target) => [target.id, target]));
  return Ok(
    Object.freeze({
      targets: frozen,
      scrolls: frozenScrolls,
      scrollAt(x: number, y: number) {
        for (let index = frozenScrolls.length - 1; index >= 0; index -= 1) {
          const { bounds, node } = frozenScrolls[index];
          if (
            x >= bounds.x &&
            x < bounds.x + bounds.width &&
            y >= bounds.y &&
            y < bounds.y + bounds.height
          ) {
            return node;
          }
        }
        return undefined;
      },
      at(x: number, y: number) {
        // Back to front: the last thing drawn is the thing on top, which is how
        // a drawer keeps a pointer off the controls it covers. Half-open on both
        // axes — the engine's own hit test includes a box's trailing edge, so
        // every row of a stacked list would otherwise be claimed by two
        // neighbours.
        for (let index = frozen.length - 1; index >= 0; index -= 1) {
          const { bounds, node } = frozen[index];
          if (
            x >= bounds.x &&
            x < bounds.x + bounds.width &&
            y >= bounds.y &&
            y < bounds.y + bounds.height
          ) {
            return node;
          }
        }
        return undefined;
      },
      boundsOf(id: string) {
        return byId.get(id)?.bounds;
      },
      nodeOf(id: string) {
        return byId.get(id)?.node;
      },
      regionOf(id: string) {
        return placed.get(id);
      },
    }),
  );
}

/**
 * One measured rectangle, in whole cells, or the refusal it earns.
 *
 * Refused rather than rounded. The engine produces fractional geometry wherever
 * something is centred or sized by a share, and a rectangle rounded into whole
 * cells is a hit box that disagrees with the text underneath it — so a frame
 * that cannot be placed on cell boundaries is a frame this product does not draw.
 */
function integral(
  id: string,
  bounds: ReplBounds,
  input: ReplDrawRequest,
  geometry: Geometry,
): Result<ReplBounds> {
  const { x, y, width, height } = bounds;
  if (
    !Number.isInteger(x) ||
    !Number.isInteger(y) ||
    !Number.isInteger(width) ||
    !Number.isInteger(height)
  ) {
    return Err(fractionalRefusal(id, bounds, input, geometry));
  }
  return Ok(Object.freeze({ x, y, width, height }));
}

const FIELDS: readonly (keyof ReplBounds)[] = ["x", "y", "width", "height"];

/** Each field that is not a whole cell, with the exact value the engine gave it. */
function fractions(bounds: ReplBounds): readonly string[] {
  return FIELDS.filter((field) => !Number.isInteger(bounds[field])).map(
    (field) => `${field}=${bounds[field]}`,
  );
}

/** The enclosing elements a refusal names, counting the refused element itself. */
const ANCESTRY_LIMIT = 6;
const ID_LIMIT = 64;
const REFUSED_ELEMENT_LIMIT = 64;

/** Identify repeated opens before the engine hashes the ids. Frame text stays in the frame. */
function refusalReason(
  refusal: Refused,
  ops: readonly Op[],
  ids: readonly string[],
  size: ReplTerminalSize,
  tree?: number,
): string {
  if (!refusal.duplicateId) {
    return refusal.reason;
  }
  const unique = new Set<string>();
  const repeated = new Set<string>();
  for (const id of ids) {
    if (unique.has(id)) {
      repeated.add(id);
    }
    unique.add(id);
  }
  const lines = [
    refusal.reason,
    tree === undefined ? "  Pass: measure" : `  Pass: draw (tree revision ${tree})`,
    `  Viewport: ${size.columns}x${size.rows} (requested)`,
    `  Layout: ${ops.length} ops, ${ids.length} explicit opens, ${unique.size} distinct IDs`,
    repeated.size === 0
      ? "  No explicit ID repeats in the frame. Layout ID sample:"
      : "  Repeated explicit IDs and their enclosing layout:",
  ];
  // Reserve two lines per reported ID so a repeated subtree shows both paths.
  const remaining = new Map([...repeated].slice(0, REFUSED_ELEMENT_LIMIT / 2).map((id) => [id, 2]));
  const ancestors: string[] = [];
  let omitted = 0;
  let shown = 0;
  let snapshots = 0;
  for (const [index, op] of ops.entries()) {
    if ("id" in op) {
      if (repeated.size === 0 || repeated.has(op.id)) {
        const left = remaining.get(op.id) ?? 0;
        if (repeated.size === 0 ? shown < REFUSED_ELEMENT_LIMIT : left > 0) {
          const start = Math.max(0, ancestors.length - ANCESTRY_LIMIT + 1);
          const path = [...ancestors.slice(start), op.id].map(displayLayoutId);
          const elision = start > 0 ? "… > " : "";
          lines.push(`    Op ${index + 1}: ${elision}${path.join(" > ")}`);
          if (left > 0) {
            remaining.set(op.id, left - 1);
          }
          shown++;
        } else {
          omitted++;
        }
      }
      ancestors.push(op.id);
    } else if ("data" in op) {
      snapshots++;
    } else if (!("content" in op)) {
      ancestors.pop();
    }
  }
  if (omitted > 0) {
    lines.push(`    … ${omitted} more opens`);
  }
  if (snapshots > 0) {
    lines.push(`  Packed snapshots excluded from the ID listing: ${snapshots}`);
  }
  return lines.join("\n");
}

function displayLayoutId(id: string): string {
  const clipped =
    id.length > ID_LIMIT ? `${id.slice(0, ID_LIMIT / 2)}…${id.slice(-ID_LIMIT / 2)}` : id;
  return JSON.stringify(clipped);
}

/**
 * The fractional refusal, with what locating it needs.
 *
 * Built only once a frame is refused, from the ops and geometry of the render
 * that was refused, so it costs a committed frame nothing. It names the
 * element, its bounds, the fields that are not whole, the size the frame
 * requested, and the refused element's enclosing elements nearest first with
 * their raw bounds and the props that decide placement. Text content is never
 * quoted: a frame carries what a person typed.
 *
 * Only the requested size is reported. The engine exposes no size of its own,
 * and the size last told to the engines is not the size of one rebuilt to fit
 * this frame, so naming it would describe an engine that may not have drawn.
 */
function fractionalRefusal(
  id: string,
  bounds: ReplBounds,
  input: ReplDrawRequest,
  geometry: Geometry,
): ReplRenderError {
  const { x, y, width, height } = bounds;
  const lines = [
    "Layout error · a frame requires whole terminal cells",
    `  Element: ${id}`,
    `  Bounds: x=${x}, y=${y}, width=${width}, height=${height}`,
    `  Fraction: ${fractions(bounds).join(", ")}`,
    `  Viewport: ${input.size.columns}x${input.size.rows} (requested)`,
  ];
  const ancestry = ancestryOf(input.ops, id);
  if (ancestry === undefined) {
    lines.push("  Enclosing layout unavailable");
  } else {
    lines.push("  Enclosing layout, nearest first:");
    const nearest = ancestry.slice(-ANCESTRY_LIMIT).toReversed();
    for (const element of nearest) {
      lines.push(`    ${describeElement(element, geometry)}`);
    }
    const above = ancestry.length - nearest.length;
    if (above > 0) {
      lines.push(`    … ${above} more enclosing`);
    }
  }
  return new ReplRenderError(lines.join("\n"));
}

/** The open elements enclosing one id, outermost first and ending with it. */
function ancestryOf(ops: readonly Op[], id: string): readonly OpenElement[] | undefined {
  const open: OpenElement[] = [];
  for (const op of ops) {
    if ("id" in op) {
      open.push(op);
      if (op.id === id) {
        return open;
      }
    } else if (!("content" in op) && !("data" in op)) {
      open.pop();
    }
  }
  return undefined;
}

function describeElement(element: OpenElement, geometry: Geometry): string {
  const name = element.id.length > ID_LIMIT ? `${element.id.slice(0, ID_LIMIT)}…` : element.id;
  const measured = geometry.get(element.id)?.bounds;
  const parts = [
    measured === undefined
      ? `${name} unmeasured`
      : `${name} (${measured.x}, ${measured.y}) ${measured.width}x${measured.height}`,
  ];
  const layout = element.layout;
  if (layout !== undefined) {
    if (layout.width !== undefined) {
      parts.push(`width ${describeAxis(layout.width)}`);
    }
    if (layout.height !== undefined) {
      parts.push(`height ${describeAxis(layout.height)}`);
    }
    if (layout.direction !== undefined) {
      parts.push(layout.direction);
    }
    if (layout.alignX !== undefined) {
      parts.push(`alignX ${layout.alignX}`);
    }
    if (layout.alignY !== undefined) {
      parts.push(`alignY ${layout.alignY}`);
    }
    const padding = layout.padding;
    if (padding !== undefined) {
      const { top = 0, right = 0, bottom = 0, left = 0 } = padding;
      if (top !== 0 || right !== 0 || bottom !== 0 || left !== 0) {
        parts.push(`padding ${top} ${right} ${bottom} ${left}`);
      }
    }
    if (layout.gap !== undefined && layout.gap !== 0) {
      parts.push(`gap ${layout.gap}`);
    }
  }
  const floating = element.floating;
  if (floating !== undefined) {
    parts.push(
      `floating ${floating.attachTo ?? "none"} offset (${floating.x ?? 0}, ${floating.y ?? 0})`,
    );
  }
  return parts.join(" · ");
}

/**
 * One sizing axis as the engine reads it.
 *
 * A fit or grow bound of zero is the engine's "none": `fit()` and `grow()`
 * default both bounds to zero and the engine encodes an absent maximum as zero,
 * so only a positive bound constrains anything and only a positive bound is
 * named.
 */
function describeAxis(axis: SizingAxis): string {
  switch (axis.type) {
    case "fixed":
    case "percent":
      return `${axis.type}(${axis.value})`;
    case "fit":
    case "grow": {
      const bounds = [
        ...(axis.min !== undefined && axis.min > 0 ? [`min ${axis.min}`] : []),
        ...(axis.max !== undefined && axis.max > 0 ? [`max ${axis.max}`] : []),
      ];
      return bounds.length === 0 ? axis.type : `${axis.type}(${bounds.join(", ")})`;
    }
  }
}

/** The pointer member of the normalized union, which is all this can produce. */
export type ReplPointerInput = Extract<ReplInputEvent, { readonly kind: "pointer" }>;

/**
 * Which node a pointer landed on, according to the frame it was resolved
 * against.
 *
 * The frame id travels with the answer, so a pointer resolved against a frame
 * the tree has moved past arrives at `dispatch` carrying that older number and
 * is dropped there. That is why this takes a whole render result rather than a
 * map: a map on its own could be paired with any frame id, and a pointer that
 * borrowed a current number would reach a node from a tree that no longer
 * exists.
 */
export function resolvePointer(
  rendered: ReplRendered,
  at: { readonly column: number; readonly row: number },
): ReplPointerInput | undefined {
  const target = rendered.map.at(at.column, at.row);
  if (target === undefined) {
    return undefined;
  }
  return { kind: "pointer", target, frame: rendered.tree };
}

export function resolveWheel(
  rendered: ReplRendered,
  at: { readonly column: number; readonly row: number },
  direction: "up" | "down",
): Extract<ReplInputEvent, { readonly kind: "wheel" }> | undefined {
  const target = rendered.map.scrollAt(at.column, at.row);
  return target === undefined
    ? undefined
    : { kind: "wheel", direction, target, frame: rendered.tree };
}
