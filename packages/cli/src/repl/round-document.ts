import { inspectSource, type SourceElement } from "@executablemd/core";
import type { ReplEntry, ReplScope } from "./model.ts";
import type { ReplLifecycleReading, ReplOccurrence } from "./lifecycle.ts";

interface RoundCrumb {
  readonly name: string;
  readonly key: string;
  readonly scopes: readonly string[];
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
    end: scope.source.length,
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

/** The authored region and the calls that belong to this particular running instance. */
export function roundDocument(
  entry: ReplEntry,
  reading: ReplLifecycleReading,
  pinned: string | undefined,
  selected: ReplScope | undefined,
  sources: ReturnType<typeof roundSources>,
) {
  if (reading.entry !== entry.key || entry.terminal !== undefined) {
    return undefined;
  }
  const byKey = new Map(reading.occurrences.map((one) => [one.key, one]));
  if (pinned !== entry.key && pinned !== undefined && !byKey.has(pinned)) {
    pinned = undefined;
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

  const crumbs: RoundCrumb[] = [
    { name: `Round ${entry.order}`, key: entry.key, scopes: [entry.key] },
  ];
  let region = document(sources, entry.scope);
  for (const call of chain) {
    const element = site(region, call);
    if (element === undefined) {
      return undefined;
    }
    const imported = region.scope.scopes.find(
      (scope) =>
        scope.name === call.name &&
        scope.position?.offset === element.opening.start &&
        scope.position.path === call.position?.path,
    );
    const scopes = crumbs[crumbs.length - 1].scopes;
    crumbs.push({
      key: call.key,
      name: call.name,
      scopes: imported ? [...scopes, imported.key] : scopes,
    });
    region = imported
      ? document(sources, imported)
      : {
          ...region,
          start:
            element.closing === undefined || call.waiting.length > 0
              ? element.opening.start
              : element.opening.end,
          end:
            call.waiting.length > 0
              ? (element.closing ?? element.opening).end
              : (element.closing?.start ?? element.opening.end),
        };
  }
  const replacements = new Map<number, { end: number; text: string }>();
  for (const call of reading.occurrences) {
    if (call.parent !== leaf?.key || call.phase !== "settled" || call.rendered === undefined) {
      continue;
    }
    const element = site(region, call);
    if (element !== undefined) {
      replacements.set(element.opening.start, {
        end: (element.closing ?? element.opening).end,
        text: call.rendered,
      });
    }
  }
  const parts: string[] = [];
  let cursor = region.start;
  for (const [start, replacement] of [...replacements].sort(([left], [right]) => left - right)) {
    parts.push(region.source.slice(cursor, start), replacement.text);
    cursor = replacement.end;
  }
  parts.push(region.source.slice(cursor, region.end));
  return { crumbs, source: parts.join(""), leaf };
}
