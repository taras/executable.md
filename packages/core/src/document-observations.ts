import { durablePosition } from "@executablemd/durable-streams";
import type { DurablePosition } from "@executablemd/durable-streams";
import { createContext } from "effection";
import type { Context, Operation } from "effection";
import type {
  CodeBlockContext,
  RenderSource,
  Segment,
  SourcePosition,
  TextSegment,
} from "./types.ts";

interface BlockEffect {
  readonly type: "exec" | "eval";
  readonly coordinate: DurablePosition;
}

interface FailureObservation {
  readonly position?: SourcePosition;
  readonly effect?: BlockEffect;
  readonly exitCode?: number;
}

interface CapturedExit {
  readonly position: SourcePosition;
  readonly exitCode: number;
  readonly effect?: BlockEffect;
}

export interface DocumentObservations {
  readonly suppressed: readonly RenderSource[];
  readonly captured: readonly CapturedExit[];
  failure(error: Error): FailureObservation | undefined;
}

export interface ExpansionObservations extends DocumentObservations {
  readonly scannedTextSources: WeakMap<TextSegment, RenderSource>;
  readonly sources: WeakMap<Segment, RenderSource>;
  readonly failures: WeakMap<object, FailureObservation>;
  readonly blockEffects: WeakMap<CodeBlockContext, BlockEffect | null>;
  readonly suppressed: RenderSource[];
  readonly captured: CapturedExit[];
}

export const ExpansionObservations: Context<ExpansionObservations | undefined> = createContext(
  "@executablemd/core:expansion-observations",
);

export function observeDocument(): ExpansionObservations {
  const failures = new WeakMap<object, FailureObservation>();
  return {
    scannedTextSources: new WeakMap(),
    sources: new WeakMap(),
    failures,
    blockEffects: new WeakMap(),
    suppressed: [],
    captured: [],
    failure: (error) => failures.get(error),
  };
}

export function* observeBlockEffect(
  block: CodeBlockContext,
  type: BlockEffect["type"],
): Operation<void> {
  const observations = yield* ExpansionObservations.get();
  if (observations !== undefined) {
    const effects = observations.blockEffects;
    // An override can run the terminal twice and choose either outcome.
    effects.set(block, effects.has(block) ? null : { type, coordinate: yield* durablePosition() });
  }
}

export const OBSERVATION_LIMIT = 8;
