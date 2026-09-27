import type { Bounds } from '@repo/engine/geometry';
import type {
  RunCommandKindV1,
  RunReviewArtifactV1,
  RunDestinationV1,
  RunRequestV1,
  RunStartPolicyV1,
  RunStatusV1,
} from '@repo/api-contracts';
import type { DesignRunDestinationOptionV2 } from '../runtime/designRunRuntime';

export type DesignRunCanonicalSyncStatusV2 = 'SYNCED' | 'SYNCING' | 'UNKNOWN';

export type DesignRunEvidenceStatusV2 = 'UPLOADING' | 'READY' | 'REJECTED';

export type DesignRunEvidenceItemV2 = Readonly<{
  evidenceId: string;
  label: string;
  status: DesignRunEvidenceStatusV2;
  rejectionReason?: string;
}>;

export type DesignRunEvidenceStateV2 = Readonly<{
  selected: readonly DesignRunEvidenceItemV2[];
  available: readonly DesignRunEvidenceItemV2[];
  onSelect(evidenceId: string): void;
  onRemove(evidenceId: string): void;
}>;

export type DesignRunDirectionAxisV2 = Readonly<{
  name: string;
  candidateValues: readonly Readonly<{
    candidateId: string;
    value: string;
  }>[];
}>;

export type DesignRunCandidateDifferenceV2 = Readonly<{
  candidateId: string;
  summary: string;
}>;

export type DesignRunSemanticOperationV2 = Readonly<{
  operationId: string;
  operationKind: 'INSERT' | 'UPDATE' | 'MOVE' | 'DELETE' | 'RESOURCE_WRITE';
  target: string;
  summary: string;
}>;

export type DesignRunValidationStatusV2 =
  | 'PASS'
  | 'FAIL'
  | 'UNKNOWN'
  | 'ERROR'
  | 'MANUAL_REVIEW';

export type DesignRunValidationItemV2 = Readonly<{
  construct: string;
  status: DesignRunValidationStatusV2;
  detail: string;
}>;

export type DesignRunAdvisoryEvidenceV2 = Readonly<{
  evidenceId: string;
  label: string;
  status: 'UNCERTAIN' | 'UNKNOWN';
  detail: string;
}>;

export type DesignRunProvenanceItemV2 = Readonly<{
  referenceId: string;
  use: string;
  status: 'VERIFIED' | 'UNCERTAIN' | 'UNKNOWN';
}>;

export type DesignRunBudgetTruthV2 =
  | Readonly<{
      status: 'KNOWN';
      currency: string;
      budget: string;
      spent: string;
    }>
  | Readonly<{
      status: 'UNKNOWN';
      reason: string;
    }>;

export type DesignRunApprovalLimitOptionV2 = Readonly<{
  label: string;
  limitedTransactionHash: string;
  allowedEntityIds: readonly string[];
  deniedOperationKinds: readonly (
    | 'INSERT'
    | 'UPDATE'
    | 'MOVE'
    | 'DELETE'
    | 'RESOURCE_WRITE'
  )[];
}>;

export type DesignRunApprovalBindingsV2 = Readonly<{
  approvalId: string;
  approvalHash: string;
  evaluationId: string;
  evaluationHash: string;
  transactionHash: string;
  expiresAt: string;
  authority: 'CURRENT' | 'EXPIRED' | 'REVOKED' | 'UNKNOWN';
  limitOptions: readonly DesignRunApprovalLimitOptionV2[];
}>;

export type DesignRunPartialOperationV2 = Readonly<{
  operationId: string;
  label: string;
  dependencyIds: readonly string[];
}>;

export type DesignRunExactPartialPatchV2 = Readonly<{
  operationIds: readonly string[];
  acceptedPatchHash: string;
}>;

export type DesignRunPartialAcceptanceV2 = Readonly<{
  operations: readonly DesignRunPartialOperationV2[];
  exactPatches: readonly DesignRunExactPartialPatchV2[];
}>;

export type DesignRunConflictResolutionV2 =
  | 'USE_REBASED_CANDIDATE'
  | 'KEEP_CANONICAL'
  | 'ABANDON_RUN';

export type DesignRunConflictReviewV2 = Readonly<{
  classification: string;
  liveEntityIds: readonly string[];
  candidateEntityIds: readonly string[];
  overlappingEntityIds: readonly string[];
  preservedChangeSummaries: readonly string[];
  allowedResolutions: readonly DesignRunConflictResolutionV2[];
  rebasedCandidateId?: string;
  rebasedCandidateHash?: string;
}>;

/**
 * Server-materialized review facts. Every field is optional because the frozen
 * run event/snapshot contracts currently carry only the artifact identity. The
 * UI treats absence as named UNKNOWN state; it never infers a pass or authority.
 */
export type DesignRunReviewDataV2 = Readonly<{
  manualRequirements?: readonly Readonly<{
    requirementId: string;
    description: string;
  }>[];
  directionAxes?: readonly DesignRunDirectionAxisV2[];
  candidateDifferences?: readonly DesignRunCandidateDifferenceV2[];
  semanticDiff?: readonly DesignRunSemanticOperationV2[];
  scope?: Readonly<{
    affectedEntityIds: readonly string[];
    protectedEntityIds: readonly string[];
  }>;
  validation?: readonly DesignRunValidationItemV2[];
  provenance?: readonly DesignRunProvenanceItemV2[];
  budget?: DesignRunBudgetTruthV2;
  approval?: DesignRunApprovalBindingsV2;
  advisoryAestheticEvidence?: readonly DesignRunAdvisoryEvidenceV2[];
  partialAcceptance?: DesignRunPartialAcceptanceV2;
  conflict?: DesignRunConflictReviewV2;
  rollbackEligibleEntityIds?: readonly string[];
}>;

/**
 * What a START surface asks a HUMAN for.
 *
 * Everything else in `RunRequestV1` is derived from current state or published
 * by the server: identity, the verified head, scope, selection, gestures,
 * protections, constraints, references, the budget and the policy digest. What
 * remains here is exactly what only the person can state, and none of it has a
 * arbitrary local default. Published recommendations and unambiguous lawful choices may prefill these fields.
 */
export type DesignRunStartInputV2 = Readonly<{
  authoringMode?: RunRequestV1['authoringMode'];
  canvasInvocation?: RunRequestV1['canvasInvocation'];
  /** Original canvas-work target, checked again at admission. */
  logicalPageId?: string;
  requestedModel?: string;
  applicationMode?: RunRequestV1['applicationMode'];
  /**
   * `crystal`: the run writes `.crystal` patches into the page roots the
   * selection lives under. Absent: a candidate run.
   */
  authoring?: RunRequestV1['authoring'];
  prompt: string;
  evidenceIds: readonly string[];
  destination: RunDestinationV1;
  autonomy: RunRequestV1['autonomy'];
  latencyPriority: RunRequestV1['latencyPriority'];
  requestedDiversity: RunRequestV1['requestedDiversity'];
  explanationDepth: RunRequestV1['explanationDepth'];
}>;

/**
 * The legal choices a start surface may offer.
 *
 * `policy` is the deployment's, published and hash-bound; `destinations` are
 * the ones the OPEN document can accept. Absence of either is a stated blocker,
 * never an invitation to choose a local constant.
 */
export type DesignRunStartOptionsV2 = Readonly<{
  policy: RunStartPolicyV1;
  destinations: readonly DesignRunDestinationOptionV2[];
}>;

export type DesignRunSurfaceV2 = Readonly<{
  durableStatus: RunStatusV1;
  stage: string;
  activity: string;
  activityFresh: boolean;
  canonicalTruth: string;
  checkpoint: string;
  primaryAction: string;
  terminal: string | null;
  rollback: string | null;
}>;

/** The server owns this set. U5 never derives legal commands from local state. */
export type DesignRunAllowedCommandsV2 = readonly RunCommandKindV1[];

export type DesignRunPreviewStateV2 =
  | Readonly<{ status: 'UNAVAILABLE' }>
  | Readonly<{ status: 'LOADING' }>
  | Readonly<{ status: 'FAILED'; message: string }>
  | Readonly<{
      status: 'READY' | 'PRESENTED';
      reviewArtifactHash: string;
      sceneArtifactHash: string;
      image: import('../review/decisionPreview').DesignRunPreviewImageV2;
    }>;

/**
 * What the CANVAS is currently showing of the run: the checkpoint projected onto
 * the document's preview overlay, by identity. `PROJECTED` is the only state an
 * on-canvas approval may be made against; a stale or blocked projection is
 * named rather than read as "the design".
 */
export type DesignRunCheckpointPresentationV2 =
  | Readonly<{ status: 'NONE' }>
  | Readonly<{
      status: 'PROJECTED' | 'STALE';
      nativePresented?: boolean;
      bounds?: Bounds | null;
      regionBounds?: Readonly<Record<string, Bounds>>;
      activityTargets?: import('../checkpoints/checkpointActivityTargets').CheckpointActivityTargets;
      runId: string;
      checkpointId: string;
      checkpointHash: string;
      candidateId: string;
      candidateHash: string;
    }>
  | Readonly<{
      status: 'BLOCKED';
      runId: string;
      checkpointId: string;
      checkpointHash: string;
      candidateId: string;
      candidateHash: string;
      errorCode: string;
    }>;

/** READY means authenticated bytes, content digest, schema, and current proposal binding were verified. */
export type DesignRunReviewStateV2 =
  | Readonly<{ status: 'UNAVAILABLE' | 'LOADING'; message?: string }>
  | Readonly<{ status: 'FAILED'; message: string }>
  | Readonly<{
      status: 'READY';
      artifact: RunReviewArtifactV1;
      artifactHash: string;
    }>;
