import { inspectSource, type SourceElement } from "@executablemd/core";
import type { ReplEntry, ReplScope } from "./model.ts";
import type { ReplLifecycleReading, ReplOccurrence } from "./lifecycle.ts";

interface RoundCrumb {
  readonly name: string;
  readonly key: string;
  readonly scopes: readonly string[];
  readonly source: string;
  readonly inspection: "Markdown definition" | "Invocation";
}

interface Region {
  readonly source: string;
  readonly elements: ReadonlyMap<number, SourceElement>;
  readonly start: number;
  readonly end: number;
  readonly scope: ReplScope;
}

export function roundSources() {
  return new WeakMap<ReplScope, Region>();
}

function document(sources: ReturnType<typeof roundSources>, scope: ReplScope): Region {
  const saved = sources.get(scope);
  if (saved !== undefined) {
    return saved;
  }
  const read = inspectSource(scope.source, "document");
  const region = {
    source: scope.source,
    elements: new Map(read.ok ? read.value.map((element) => [element.opening.start, element]) : []),
    start: 0,
    end:
      scope.source.length -
      (scope.kind === "component" ? (scope.source.match(/\r?\n$/)?.[0].length ?? 0) : 0),
    scope,
  };
  sources.set(scope, region);
  return region;
}

function site(region: Region, call: ReplOccurrence): SourceElement | undefined {
  const position = call.position;
  if (
    position === undefined ||
    position.generatedSource !== undefined ||
    (position.path !== undefined && position.path !== region.scope.path)
  ) {
    return undefined;
  }
  const element = region.elements.get(position.offset);
  return element?.name === call.name &&
    element.opening.start >= region.start &&
    (element.closing ?? element.opening).end <= region.end
    ? element
    : undefined;
}

/** The unique invocation a catalog scope can identify, including the entry itself. */
export function scopeOccurrence(scope: ReplScope, reading: ReplLifecycleReading) {
  if (scope.kind === "entry") {
    return scope.key;
  }
  const matches = reading.occurrences.filter(
    (call) =>
      call.name === scope.name &&
      call.position?.path === scope.position?.path &&
      call.position?.offset === scope.position?.offset,
  );
  return matches.length === 1 ? matches[0].key : undefined;
}

function indentation(source: string, offset: number): string {
  const prefix = source.slice(source.lastIndexOf("\n", offset - 1) + 1, offset);
  return /^[ \t]*$/.test(prefix) ? prefix : "";
}

function pairedContent(region: Region, afterOpen: number, beforeClose: number): Region {
  const { source } = region;
  const start =
    afterOpen + (source.startsWith("\r\n", afterOpen) ? 2 : Number(source[afterOpen] === "\n"));
  const last = beforeClose - indentation(source, beforeClose).length;
  const end = last - (source.endsWith("\r\n", last) ? 2 : Number(source[last - 1] === "\n"));
  return { ...region, start, end: Math.max(start, end) };
}

export interface RoundPassage {
  readonly key: string;
  readonly text: string;
  readonly indent: string;
  readonly lineKeys?: readonly string[];
  readonly invocation?: ReplOccurrence;
  /** The call a closing delimiter belongs to, which colours its brackets. */
  readonly closes?: ReplOccurrence;
  readonly instruction?: boolean;
  readonly reply?: true;
}

/** The authored region and the calls that belong to this particular running instance. */
export function roundDocument(
  entry: ReplEntry,
  reading: ReplLifecycleReading,
  pinned: string | undefined,
  selected: ReplScope | undefined,
  sources: ReturnType<typeof roundSources>,
) {
  if (reading.entry !== entry.key || (entry.terminal !== undefined && pinned === undefined)) {
    return undefined;
  }
  const byKey = new Map(reading.occurrences.map((one) => [one.key, one]));
  if (pinned !== entry.key && pinned !== undefined && !byKey.has(pinned)) {
    return undefined;
  }
  const active = reading.occurrences.filter(
    (call) => call.phase === "active" || call.phase === "exit",
  );
  const parents = new Set(active.map((call) => call.parent));
  const leaves = active.filter((call) => !parents.has(call.key));
  if (pinned === undefined && leaves.length > 1) {
    return undefined;
  }
  let leaf = pinned === entry.key ? undefined : (pinned && byKey.get(pinned)) || leaves[0];
  if (pinned === undefined && selected !== undefined && selected.kind !== "entry") {
    leaf = byKey.get(scopeOccurrence(selected, reading) ?? "");
    if (!leaf) {
      return undefined;
    }
  }
  const chain: ReplOccurrence[] = [];
  for (
    let call = leaf;
    call !== undefined;
    call = call.parent === undefined ? undefined : byKey.get(call.parent)
  ) {
    chain.unshift(call);
  }

  const children = new Map<string | undefined, ReplOccurrence[]>();
  for (const call of reading.occurrences) {
    const siblings = children.get(call.parent) ?? [];
    siblings.push(call);
    children.set(call.parent, siblings);
  }

  const crumbs: RoundCrumb[] = [
    {
      name: `Round ${entry.order}`,
      key: entry.key,
      scopes: [entry.key],
      source: entry.source,
      inspection: "Markdown definition",
    },
  ];
  const catalogPaths = new Map([[entry.scope, crumbs[0].scopes]]);
  const entered: {
    region: Region;
    element: SourceElement;
    call: ReplOccurrence;
    content?: Region;
  }[] = [];
  let body: Region | undefined = document(sources, entry.scope);
  for (const [index, current] of chain.entries()) {
    // A definition can forward its caller's content through another pair.
    // Resume at the authored slot while the breadcrumb keeps the full lineage.
    let currentSite: SourceElement | undefined = body && site(body, current);
    if (!currentSite) {
      const owner = entered.findLastIndex((frame) => frame.content && site(frame.content, current));
      if (owner >= 0) {
        body = entered[owner].content;
        currentSite = body && site(body, current);
        entered.length = owner + 1;
      }
    }
    if (!body || !currentSite) {
      return undefined;
    }
    const { opening, closing } = currentSite;
    const content: Region | undefined = closing && pairedContent(body, opening.end, closing.start);
    entered.push({ region: body, element: currentSite, call: current, content });
    const end = (closing ?? opening).end;
    const matches: ReplScope[] = body.scope.scopes.filter(
      (scope) =>
        scope.name === current.name &&
        scope.position?.offset === opening.start &&
        scope.position.path === current.position?.path,
    );
    // Re-entering the same written site can record a fresh definition. Match
    // the retained admission in occurrence order within this caller.
    const ordinal = (children.get(current.parent) ?? [])
      .filter(
        (call) =>
          call.name === current.name &&
          call.position?.path === current.position?.path &&
          call.position?.offset === opening.start,
      )
      .indexOf(current);
    const admitted = matches[ordinal];
    const imported = admitted?.path.endsWith(".md") ? admitted : undefined;
    const scopePath = catalogPaths.get(body.scope) ?? crumbs[0].scopes;
    const scopes = admitted ? [...scopePath, admitted.key] : scopePath;
    if (admitted) {
      catalogPaths.set(admitted, scopes);
    }
    crumbs.push({
      key: current.key,
      name: current.name,
      scopes,
      source: imported?.source ?? body.source.slice(opening.start, end),
      inspection: imported ? "Markdown definition" : "Invocation",
    });
    const definition: Region | undefined = imported && document(sources, imported);
    const next = chain[index + 1];
    // A Markdown pair can execute its own instructions or project the caller’s
    // children. Their recorded positions belong to different source regions.
    body = content && !(definition && next && site(definition, next)) ? content : definition;
  }

  const last = crumbs[crumbs.length - 1];
  const inspecting = pinned !== undefined || (selected !== undefined && selected.kind !== "entry");
  const passages: RoundPassage[] = [];
  if (inspecting) {
    return { crumbs, source: last.source, leaf, inspection: last.inspection, passages };
  }
  const innermost = body;

  function expand(depth: number, indent: string): void {
    const frame = entered[depth];
    const region = frame?.region ?? innermost;
    if (!region) {
      return;
    }
    const parent = entered[depth - 1]?.call;
    const replacements = new Map<number, { end: number; text: string }>();
    const siblings = children.get(parent?.key) ?? [];
    const contributions = [...siblings];
    for (const call of contributions) {
      // A returned projected child may have run below an intervening
      // definition. Only calls written in this paired interval replace text.
      const element = site(region, call);
      if (!element && entered[depth - 1]?.content === region) {
        for (const child of children.get(call.key) ?? []) {
          contributions.push(child);
        }
      }
      if (call.phase !== "settled") {
        continue;
      }
      if (element !== undefined) {
        replacements.set(element.opening.start, {
          end: (element.closing ?? element.opening).end,
          text: (call.rendered ?? "").replaceAll(
            "\n",
            "\n" + indentation(region.source, element.opening.start),
          ),
        });
      }
    }
    const ordered = [...replacements].sort(([a], [b]) => a - b);
    const owner = parent?.key ?? entry.key;

    function prose(start: number, end: number, afterCall: boolean, beforeCall: boolean) {
      const parts: string[] = [];
      const keys: string[] = [];
      function append(value: string, key: string, offset: number) {
        if (!value) {
          return;
        }
        if (!parts.length || parts[parts.length - 1].endsWith("\n")) {
          keys[Math.max(0, keys.length - 1)] = key + ":" + offset;
        }
        for (let at = value.indexOf("\n"); at >= 0; at = value.indexOf("\n", at + 1)) {
          keys.push(key + ":" + (offset + at + 1));
        }
        parts.push(value);
      }
      let cursor = start;
      for (const [at, replacement] of ordered) {
        if (at >= cursor && replacement.end <= end) {
          append(region.source.slice(cursor, at), owner, cursor);
          append(replacement.text, owner + ":return:" + at, 0);
          cursor = replacement.end;
        }
      }
      append(region.source.slice(cursor, end), owner, cursor);
      let text = parts.join("");
      // The invocation occupies its own row. The adjacent newline separates
      // that row from its neighbor, so only further newlines are blank rows.
      if (afterCall && /^\r?\n/.test(text)) {
        keys.shift();
        text = text.replace(/^\r?\n/, "");
      }
      if (beforeCall && /\r?\n$/.test(text)) {
        keys.pop();
        text = text.replace(/\r?\n$/, "");
      }
      if (text.length > 0) {
        passages.push({ key: owner + ":body:" + start, text, indent, lineKeys: keys });
      }
    }

    if (!frame) {
      prose(region.start, region.end, false, false);
      return;
    }
    const {
      element: { opening, closing },
      call: current,
    } = frame;
    const end = (closing ?? opening).end;
    const prefix = indentation(region.source, opening.start);
    prose(region.start, opening.start - prefix.length, false, true);
    const slot = indent + prefix;
    const inner = entered[depth + 1]?.region ?? innermost;
    if (closing || !inner) {
      passages.push({
        key: "instruction:" + current.key,
        instruction: current === leaf,
        text: prefix + region.source.slice(opening.start, opening.end),
        indent,
        invocation: current,
      });
    }
    expand(depth + 1, inner?.scope === region.scope ? indent : slot);
    if (current === leaf && current.name === "Prompt") {
      passages.push({ key: current.key + ":reply", text: "", indent: slot, reply: true });
    }
    if (closing) {
      passages.push({
        key: current.key + ":close",
        text:
          indentation(region.source, closing.start) +
          region.source.slice(closing.start, closing.end),
        indent,
        closes: current,
      });
    }
    prose(end, region.end, true, false);
  }

  expand(0, "");
  return { crumbs, source: last.source, leaf, inspection: undefined, passages };
}
