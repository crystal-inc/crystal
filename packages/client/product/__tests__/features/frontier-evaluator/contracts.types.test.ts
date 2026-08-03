import type { ComponentProps } from 'react';
import { describe, expectTypeOf, it } from 'vitest';
import type {
  BlindedCandidateViewV1,
  BlindedRenderViewV1,
  FrontierEvaluatorViewStateV1,
} from '@/features/frontier-evaluator/contracts';
import type { FrontierEvaluatorPanel } from '@/features/frontier-evaluator/FrontierEvaluatorPanel';

describe('frontier evaluator presentational contracts', () => {
  it('exposes only blinded display data', () => {
    expectTypeOf<BlindedRenderViewV1>().toEqualTypeOf<
      | Readonly<{ kind: 'image'; dataUrl: string; altText: string }>
      | Readonly<{ kind: 'broken'; altText: string }>
    >();
    expectTypeOf<BlindedCandidateViewV1>().toEqualTypeOf<
      Readonly<{
        blindLabel: string;
        floor: Readonly<{ kind: 'not-evaluated' }>;
        canonical: BlindedRenderViewV1;
        contextual: BlindedRenderViewV1 | null;
      }>
    >();
  });

  it('models every view state as a closed discriminated union', () => {
    expectTypeOf<FrontierEvaluatorViewStateV1>().toEqualTypeOf<
      | Readonly<{ kind: 'loading' }>
      | Readonly<{ kind: 'empty' }>
      | Readonly<{ kind: 'error'; message: string }>
      | Readonly<{
          kind: 'ready';
          candidates: readonly BlindedCandidateViewV1[];
        }>
    >();
  });

  it('gives the panel state and no mutation callback', () => {
    expectTypeOf<ComponentProps<typeof FrontierEvaluatorPanel>>().toEqualTypeOf<
      Readonly<{ state: FrontierEvaluatorViewStateV1 }>
    >();
    expectTypeOf<
      Extract<
        keyof BlindedCandidateViewV1,
        | 'candidateId'
        | 'provider'
        | 'model'
        | 'path'
        | 'rank'
        | 'score'
        | 'recommended'
      >
    >().toEqualTypeOf<never>();
  });
});
