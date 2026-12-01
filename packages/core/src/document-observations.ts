import { createContext } from "effection";
import type { Context } from "effection";
import type { RenderSource, Segment, SourcePosition, TextSegment } from "./types.ts";

interface CapturedExit {
  readonly position: SourcePosition;
  readonly exitCode: number;
}

export interface DocumentObservations {
  readonly suppressed: readonly RenderSource[];
  readonly captured: readonly CapturedExit[];
  failure(error: Error): SourcePosition | undefined;
}

export interface ExpansionObservations extends DocumentObservations {
  readonly scannedTextSources: WeakMap<TextSegment, RenderSource>;
  readonly sources: WeakMap<Segment, RenderSource>;
  readonly failures: WeakMap<object, SourcePosition>;
  readonly suppressed: RenderSource[];
  readonly captured: CapturedExit[];
}

export const ExpansionObservations: Context<ExpansionObservations | undefined> = createContext(
  "@executablemd/core:expansion-observations",
);

export function observeDocument(): ExpansionObservations {
  const failures = new WeakMap<object, SourcePosition>();
  return {
    scannedTextSources: new WeakMap(),
    sources: new WeakMap(),
    failures,
    suppressed: [],
    captured: [],
    failure: (error) => failures.get(error),
  };
}

export const OBSERVATION_LIMIT = 8;
