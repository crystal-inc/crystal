export const FRONTIER_EVALUATOR_DEV_MARKER =
  '__FRONTIER_BLINDED_EVALUATOR_DEV_V1__' as const;

export type BlindedRenderViewV1 =
  | Readonly<{ kind: 'image'; dataUrl: string; altText: string }>
  | Readonly<{ kind: 'broken'; altText: string }>;

export type BlindedCandidateViewV1 = Readonly<{
  blindLabel: string;
  floor: Readonly<{ kind: 'not-evaluated' }>;
  canonical: BlindedRenderViewV1;
  contextual: BlindedRenderViewV1 | null;
}>;

export type FrontierEvaluatorViewStateV1 =
  | Readonly<{ kind: 'loading' }>
  | Readonly<{ kind: 'empty' }>
  | Readonly<{ kind: 'error'; message: string }>
  | Readonly<{
      kind: 'ready';
      candidates: readonly BlindedCandidateViewV1[];
    }>;
