import { describe, expect, it } from 'vitest';
import type { ReviewArtifactRefsV1 } from '@repo/api-contracts';
import {
  DESIGN_RUN_REVIEW_FACTS,
  DESIGN_RUN_UNKNOWN_REVIEW_FACT_TEXT,
  designRunApprovalReviewGate,
  designRunReviewFactStates,
  unknownDesignRunReviewFacts,
} from '@/features/design-agent/ui/reviewArtifactState';

const digest = (fill: string) => `sha256:${fill.repeat(64)}` as const;

function ref(id: string) {
  return {
    artifactId: id,
    artifactHash: digest('1'),
    schemaId: 'review.v1',
  };
}

function refs(
  override: Partial<Omit<ReviewArtifactRefsV1, 'schemaVersion'>> = {},
): ReviewArtifactRefsV1 {
  return {
    schemaVersion: 1,
    directionsRef: ref('directions'),
    semanticDiffRef: ref('semantic-diff'),
    dependencyClosureRef: ref('dependency-closure'),
    validationVectorRef: ref('validation-vector'),
    affectedScopeRef: ref('affected-scope'),
    provenanceRef: ref('provenance'),
    budgetRef: ref('budget'),
    ...override,
  };
}

describe('design run review artifact state', () => {
  it('enumerates every published fact with its immutable ref', () => {
    const states = designRunReviewFactStates(refs());

    expect(states.map((state) => state.fact)).toEqual([
      ...DESIGN_RUN_REVIEW_FACTS,
    ]);
    expect(states.every((state) => state.status === 'PUBLISHED')).toBe(true);
    expect(unknownDesignRunReviewFacts(refs())).toEqual([]);
    expect(designRunApprovalReviewGate(refs())).toEqual({
      approvable: true,
      reason: null,
    });
  });

  it('names a null ref UNKNOWN and blocks approval on it', () => {
    const published = refs({ validationVectorRef: null });

    expect(
      designRunReviewFactStates(published).find(
        (state) => state.fact === 'validationVectorRef',
      ),
    ).toMatchObject({ status: 'UNKNOWN', ref: null });
    expect(unknownDesignRunReviewFacts(published)).toEqual([
      'validationVectorRef',
    ]);

    const gate = designRunApprovalReviewGate(published);
    expect(gate.approvable).toBe(false);
    expect(gate.reason).toContain(DESIGN_RUN_UNKNOWN_REVIEW_FACT_TEXT);
    expect(gate.reason).toContain('Validation vector');
  });

  it('treats an entirely absent review surface as every fact unknown', () => {
    expect(unknownDesignRunReviewFacts(null)).toEqual([
      ...DESIGN_RUN_REVIEW_FACTS,
    ]);
    expect(designRunApprovalReviewGate(null).approvable).toBe(false);
    expect(
      designRunReviewFactStates(null).every(
        (state) => state.status === 'UNKNOWN',
      ),
    ).toBe(true);
  });
});
