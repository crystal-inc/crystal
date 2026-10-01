import { designRunReviewBindingMatches } from '../review/reviewArtifact';
import type { DesignRunViewStateV2 } from '../runtime/designRunReducer';
import type {
  DesignRunCheckpointPresentationV2,
  DesignRunReviewStateV2,
} from './types';
import type {
  ReviewArtifactRefV1,
  ReviewArtifactRefsV1,
} from '@repo/api-contracts';

/**
 * A failed review load blocks approval. The failure's own text is an internal
 * exception message (a transport, schema or verification error), so the gate
 * states the consequence and the retry instead.
 */
const REVIEW_FAILED_REASON =
  'The review of this design could not be loaded. Retry the review.';

/**
 * The review facts the server publishes as immutable, content-hashed refs.
 *
 * The list is the contract's own closed record, restated here as an ordered
 * value so the surface can enumerate what it is missing rather than discovering
 * absence one optional field at a time.
 */
export const DESIGN_RUN_REVIEW_FACTS = Object.freeze([
  'directionsRef',
  'semanticDiffRef',
  'dependencyClosureRef',
  'validationVectorRef',
  'affectedScopeRef',
  'provenanceRef',
  'budgetRef',
] as const);

export type DesignRunReviewFactV2 = (typeof DESIGN_RUN_REVIEW_FACTS)[number];

export const DESIGN_RUN_REVIEW_FACT_LABELS: Readonly<
  Record<DesignRunReviewFactV2, string>
> = Object.freeze({
  directionsRef: 'Directions',
  semanticDiffRef: 'Semantic diff',
  dependencyClosureRef: 'Dependency closure',
  validationVectorRef: 'Validation vector',
  affectedScopeRef: 'Affected scope',
  provenanceRef: 'Provenance',
  budgetRef: 'Budget and cost',
});

/** The one wording for a fact the server did not provide. */
export const DESIGN_RUN_UNKNOWN_REVIEW_FACT_TEXT =
  'UNKNOWN · not provided by server';

export type DesignRunReviewFactStateV2 =
  | Readonly<{
      fact: DesignRunReviewFactV2;
      label: string;
      status: 'PUBLISHED';
      ref: ReviewArtifactRefV1;
    }>
  | Readonly<{
      fact: DesignRunReviewFactV2;
      label: string;
      status: 'UNKNOWN';
      ref: null;
    }>;

export function designRunReviewFactStates(
  refs: ReviewArtifactRefsV1 | null,
): readonly DesignRunReviewFactStateV2[] {
  return Object.freeze(
    DESIGN_RUN_REVIEW_FACTS.map((fact) => {
      const ref = refs === null ? null : refs[fact];
      const label = DESIGN_RUN_REVIEW_FACT_LABELS[fact];
      return ref === null
        ? Object.freeze({ fact, label, status: 'UNKNOWN' as const, ref: null })
        : Object.freeze({ fact, label, status: 'PUBLISHED' as const, ref });
    }),
  );
}

export function unknownDesignRunReviewFacts(
  refs: ReviewArtifactRefsV1 | null,
): readonly DesignRunReviewFactV2[] {
  return Object.freeze(
    designRunReviewFactStates(refs)
      .filter((state) => state.status === 'UNKNOWN')
      .map((state) => state.fact),
  );
}

export type DesignRunApprovalReviewGateV2 =
  | Readonly<{ approvable: true; reason: null }>
  | Readonly<{ approvable: false; reason: string }>;

/**
 * Whether the checkpoint the canvas is showing IS the candidate a review binds.
 *
 * The projected checkpoint is content-addressed and dependency-closed, so its
 * candidate hash matching the review's binding — and the run's own fences — is
 * what makes "what I see on the canvas" the same statement as "what I approve".
 */
export function designRunCanvasPresentationMatches(
  presentation: DesignRunCheckpointPresentationV2 | undefined,
  reviewState: DesignRunReviewStateV2 | undefined,
  view: DesignRunViewStateV2 | undefined,
): boolean {
  return (
    presentation?.status === 'PROJECTED' &&
    presentation.nativePresented === true &&
    reviewState?.status === 'READY' &&
    view !== undefined &&
    presentation.runId === view.runId &&
    presentation.candidateId === view.fences.candidateId &&
    presentation.candidateHash === view.fences.candidateHash &&
    presentation.candidateHash === reviewState.artifact.binding.candidateHash &&
    view.activeCheckpoint !== null &&
    presentation.checkpointId === view.activeCheckpoint.checkpointId &&
    presentation.checkpointHash === view.activeCheckpoint.checkpointHash
  );
}

/**
 * The on-canvas counterpart of {@link designRunApprovalReviewGate}: approval
 * from the canvas is a statement about the checkpoint projected there, verified
 * against the same review artifact the panel would show. It never substitutes
 * for a review the server did not publish.
 */
export function designRunCanvasApprovalGate(
  refs: ReviewArtifactRefsV1 | null,
  reviewState: DesignRunReviewStateV2 | undefined,
  view: DesignRunViewStateV2 | undefined,
  presentation: DesignRunCheckpointPresentationV2 | undefined,
): DesignRunApprovalReviewGateV2 {
  if (
    reviewState?.status === 'READY' &&
    view &&
    refs?.completeReviewRef?.artifactHash === reviewState.artifactHash &&
    designRunReviewBindingMatches(reviewState.artifact.binding, view) &&
    designRunCanvasPresentationMatches(presentation, reviewState, view)
  ) {
    return { approvable: true, reason: null };
  }
  return {
    approvable: false,
    reason:
      reviewState?.status === 'FAILED'
        ? REVIEW_FAILED_REASON
        : presentation?.status === 'STALE'
          ? 'The document changed under this design. Wait for the refreshed preview.'
          : presentation?.status === 'BLOCKED'
            ? 'This design could not be shown on the canvas.'
            : 'Preparing the review of this design…',
  };
}

/**
 * Approval is a statement about facts the approver was shown. A review fact the
 * server did not provide is not a pass, a score or an empty success, so it
 * blocks approval by name instead of being rendered as nothing.
 */
export function designRunApprovalReviewGate(
  refs: ReviewArtifactRefsV1 | null,
  reviewState?: DesignRunReviewStateV2,
  view?: DesignRunViewStateV2,
  previewState?: import('./types').DesignRunPreviewStateV2,
): DesignRunApprovalReviewGateV2 {
  if (
    reviewState?.status === 'READY' &&
    previewState?.status === 'PRESENTED' &&
    previewState.reviewArtifactHash === reviewState.artifactHash &&
    previewState.sceneArtifactHash ===
      reviewState.artifact.review.preview?.sceneSnapshotRef.artifactHash &&
    previewState.sceneArtifactHash === refs?.previewSceneRef?.artifactHash &&
    view &&
    refs?.completeReviewRef?.artifactHash === reviewState.artifactHash &&
    designRunReviewBindingMatches(reviewState.artifact.binding, view)
  ) {
    return { approvable: true, reason: null };
  }
  return {
    approvable: false,
    reason:
      reviewState?.status === 'FAILED'
        ? REVIEW_FAILED_REASON
        : 'Review the verified changes before approving this design.',
  };
}
