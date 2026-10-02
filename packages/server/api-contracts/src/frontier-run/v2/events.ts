import {
  DesignRunVerificationSchema,
  isDesignRunVerified,
} from './verification';
import { z } from 'zod';
import { RUN_COMMAND_KINDS, RunCommandKindSchema } from './commands';
import { ReviewArtifactRefsSchema } from './review';
import {
  IdSchema,
  RunEventFencesSchema,
  SequenceSchema,
  Sha256Schema,
  VersionSchema,
} from './identity';

export const RunStatusSchema = z.enum([
  'CREATED',
  'AUTHORIZING',
  'NORMALIZING_INTENT',
  'AWAITING_CLARIFICATION',
  'ACQUIRING_CONTEXT',
  'PLANNING',
  'GENERATING',
  'COMPILING',
  'VALIDATING',
  'PREVIEWING',
  'AWAITING_SELECTION',
  'AWAITING_MANUAL_REVIEW',
  'AWAITING_APPROVAL',
  'PAUSE_REQUESTED',
  'PAUSED',
  'REBASING',
  'CONFLICT',
  'READY_TO_COMMIT',
  'COMMITTING',
  'RECONCILING',
]);

export const RunStageSchema = RunStatusSchema;

/**
 * The closed set of recovery actions a user can actually take.
 *
 * Exported because every producer speaks it: a module-local recovery string
 * cannot reach a terminal outcome, and an internal reconciliation step is not a
 * user recovery option — it stays durable evidence on the result's diagnostics.
 */
export const RecoveryOptionSchema = z.enum([
  'RETRY_NEW_RUN',
  'RESUME_NEW_BRANCH',
  'PROVIDE_CONTEXT',
  'SELECT_CANDIDATE',
  'REVIEW',
  'APPROVE',
  'RESOLVE_CONFLICT',
  'REQUEST_ROLLBACK',
  'RECONNECT',
]);

const ResumeInstructionSchema = z
  .object({
    command: z.enum(['START_NEW_RUN', 'RESUME_NEW_BRANCH']),
    sourceRunId: IdSchema,
    checkpointId: IdSchema.nullable(),
    checkpointHash: Sha256Schema.nullable(),
  })
  .strict()
  .superRefine((resume, context) => {
    if ((resume.checkpointId === null) !== (resume.checkpointHash === null)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['checkpointHash'],
        message: 'checkpoint ID and hash must be present together',
      });
    }
  });

const OutcomeCommonFields = {
  schemaVersion: z.literal(1),
  outcomeId: IdSchema,
  runId: IdSchema,
  attemptId: IdSchema,
  resultIds: z.array(IdSchema).min(1).max(10_000),
  candidateIds: z.array(IdSchema).max(256),
  conflictIds: z.array(IdSchema).max(10_000),
  diagnosticIds: z.array(IdSchema).max(10_000),
  humanReviewRequirementIds: z.array(IdSchema).max(10_000),
  recoveryOptions: z.array(RecoveryOptionSchema).max(32),
  auditEventIds: z.array(IdSchema).min(1).max(10_000),
  resumeCommand: ResumeInstructionSchema.nullable(),
  emittedAt: z.string().datetime(),
  outcomeHash: Sha256Schema,
};

/** Receipt for an actual durable incremental document write, not preview readiness. */
export const LiveCheckpointApplicationSchema = z
  .object({
    applicationId: IdSchema,
    runId: IdSchema,
    checkpointId: IdSchema,
    checkpointHash: Sha256Schema,
    branchId: IdSchema,
    documentId: IdSchema,
    logicalPageId: IdSchema,
    serverSequence: SequenceSchema,
    stateHash: Sha256Schema,
    rootIds: z.array(IdSchema).min(1).max(64),
  })
  .strict();
export type LiveCheckpointApplicationV1 = z.infer<
  typeof LiveCheckpointApplicationSchema
>;

export const LiveCanonicalVersionTruthSchema = z
  .object({
    kind: z.literal('LIVE_APPLIED'),
    application: LiveCheckpointApplicationSchema,
  })
  .strict();

const LiveAppliedRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('LIVE_APPLIED'),
    canonicalVersionTruth: LiveCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(true),
    payload: z
      .object({
        kind: z.literal('LIVE_APPLICATION'),
        completion: z.enum(['complete', 'partial', 'unverified']),
        stopReason: z.enum(['completed', 'failed', 'cancelled']),
        verification: DesignRunVerificationSchema.optional(),
      })
      .strict(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (
      value.payload.verification &&
      (value.payload.verification.checkpointHash !==
        value.canonicalVersionTruth.application.checkpointHash ||
        (value.payload.completion === 'complete' &&
          !isDesignRunVerified(value.payload.verification)))
    )
      ctx.addIssue({
        code: 'custom',
        message:
          'Verification must cover the saved checkpoint and required scopes',
      });
    if (value.canonicalVersionTruth.application.runId !== value.runId)
      ctx.addIssue({
        code: 'custom',
        path: ['canonicalVersionTruth'],
        message: 'live application belongs to another run',
      });
    if (
      value.payload.completion === 'complete' &&
      value.payload.stopReason !== 'completed'
    )
      ctx.addIssue({
        code: 'custom',
        path: ['payload'],
        message: 'an interrupted run cannot assert complete design coverage',
      });
  });

export const ChangedCanonicalVersionTruthSchema = z
  .object({
    commitId: IdSchema,
    versionId: IdSchema,
    persistenceReceiptId: IdSchema,
    contentHash: Sha256Schema,
    authoritativeCommitHash: Sha256Schema,
    receiptHash: Sha256Schema,
    patchHash: Sha256Schema,
    committedRevision: IdSchema,
  })
  .strict();

export const LookupCanonicalVersionTruthSchema = z
  .object({
    kind: z.literal('LOOKUP'),
    authoritativeLookupReceiptId: IdSchema,
    checkedAt: z.string().datetime(),
  })
  .strict();

const NotStartedCanonicalVersionTruthSchema = z
  .object({
    kind: z.literal('NOT_STARTED'),
    authoritativeNotStartedReceiptId: IdSchema,
    phase: z.literal('PRE_CANONICAL_COMMIT'),
    knownCommitState: z.literal('NOT_STARTED'),
    checkedAt: z.string().datetime(),
  })
  .strict();

export const UnchangedCanonicalVersionTruthSchema = z.union([
  LookupCanonicalVersionTruthSchema,
  NotStartedCanonicalVersionTruthSchema,
]);

export const UnknownCanonicalVersionTruthSchema = z
  .object({
    reconciliationReceiptIds: z.array(IdSchema).min(1).max(10_000),
    lastCheckedAt: z.string().datetime(),
  })
  .strict();

export const CanonicalVersionTruthSchema = z.union([
  LiveCanonicalVersionTruthSchema,
  ChangedCanonicalVersionTruthSchema,
  UnchangedCanonicalVersionTruthSchema,
  UnknownCanonicalVersionTruthSchema,
]);

/**
 * A crystal-authoring run wrote its patches straight into the document, one
 * `PATCH_APPLIED` at a time, so there is no single authoritative commit to
 * name — the canonical version is established by lookup.
 */
const CrystalAppliedRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('CRYSTAL_APPLIED'),
    canonicalVersionTruth: LookupCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(true),
    payload: z
      .object({
        kind: z.literal('CRYSTAL_APPLICATION'),
        createdRootIds: z.array(IdSchema).max(256),
        steps: z.number().int().min(1).max(10_000),
        lastAppliedServerSequence: SequenceSchema,
        stateHash: Sha256Schema,
        stopReason: z.enum(['completed', 'cancelled', 'failed']),
      })
      .strict(),
  })
  .strict();

const DesignCommitOutcomePayloadSchema = z
  .object({
    kind: z.literal('DESIGN_COMMIT'),
    resultVersionId: IdSchema,
    commitId: IdSchema,
    transactionId: IdSchema,
    persistenceReceiptId: IdSchema,
    authoritativeCommitHash: Sha256Schema,
  })
  .strict();

const DesignCommittedRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('COMMITTED'),
    canonicalVersionTruth: ChangedCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(true),
    payload: DesignCommitOutcomePayloadSchema,
  })
  .strict()
  .superRefine((outcome, context) => {
    const truth = outcome.canonicalVersionTruth;
    const payload = outcome.payload;
    if (
      payload.commitId !== truth.commitId ||
      payload.resultVersionId !== truth.versionId ||
      payload.persistenceReceiptId !== truth.persistenceReceiptId ||
      payload.authoritativeCommitHash !== truth.authoritativeCommitHash
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['payload'],
        message:
          'design commit payload must equal authoritative canonical truth',
      });
    }
  });

const NonDesignResourceCommitOutcomePayloadSchema = z
  .object({
    kind: z.literal('NON_DESIGN_RESOURCE_COMMIT'),
    resourceTruthRef: IdSchema,
    authoritativeLookupReceiptId: IdSchema,
  })
  .strict();

const NonDesignCommittedRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('COMMITTED'),
    canonicalVersionTruth: LookupCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(false),
    payload: NonDesignResourceCommitOutcomePayloadSchema,
  })
  .strict()
  .superRefine((outcome, context) => {
    if (
      outcome.payload.authoritativeLookupReceiptId !==
      outcome.canonicalVersionTruth.authoritativeLookupReceiptId
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['payload', 'authoritativeLookupReceiptId'],
        message: 'resource commit lookup receipt must equal canonical truth',
      });
    }
  });

const PreviewReadyRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('PREVIEW_READY'),
    canonicalVersionTruth: UnchangedCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(false),
    payload: z.object({ previewId: IdSchema }).strict(),
  })
  .strict();

const PartialValidRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('PARTIAL_VALID'),
    canonicalVersionTruth: UnchangedCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(false),
    payload: z
      .object({
        retainedCandidateIds: z.array(IdSchema).min(1).max(256),
        resumeCheckpointIds: z.array(IdSchema).min(1).max(256),
      })
      .strict(),
  })
  .strict();

const RejectedRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('REJECTED'),
    canonicalVersionTruth: UnchangedCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(false),
    payload: z
      .object({ rejectionReasonCode: z.string().min(1).max(1_000) })
      .strict(),
  })
  .strict();

const AbstainedRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('ABSTAINED'),
    canonicalVersionTruth: UnchangedCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(false),
    payload: z
      .object({
        abstentionReasonCode: z.string().min(1).max(1_000),
        evidenceRefs: z.array(IdSchema).min(1).max(10_000),
      })
      .strict(),
  })
  .strict();

const CancelledNoCommitRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('CANCELLED_NO_COMMIT'),
    canonicalVersionTruth: UnchangedCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(false),
    payload: z.object({ cancellationReceiptId: IdSchema }).strict(),
  })
  .strict();

const ConflictOpenRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('CONFLICT_OPEN'),
    canonicalVersionTruth: UnchangedCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(false),
    conflictIds: z.array(IdSchema).min(1).max(10_000),
    payload: z.object({ conflictWorkspaceId: IdSchema }).strict(),
  })
  .strict();

const BlockedRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('BLOCKED'),
    canonicalVersionTruth: UnchangedCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(false),
    diagnosticIds: z.array(IdSchema).min(1).max(10_000),
    payload: z
      .object({ blockerIds: z.array(IdSchema).min(1).max(10_000) })
      .strict(),
  })
  .strict();

const FailedNoCommitRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('FAILED_NO_COMMIT'),
    canonicalVersionTruth: UnchangedCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(false),
    diagnosticIds: z.array(IdSchema).min(1).max(10_000),
    payload: z
      .object({
        failureReceiptIds: z.array(IdSchema).min(1).max(10_000),
      })
      .strict(),
  })
  .strict();

const NeedsContextRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('NEEDS_CONTEXT'),
    canonicalVersionTruth: NotStartedCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(false),
    payload: z
      .object({
        reasonCode: z.literal('NEEDS_CONTEXT'),
        missingRequirementIds: z.array(IdSchema).min(1).max(10_000),
        questionIds: z.array(IdSchema).max(10_000),
      })
      .strict(),
  })
  .strict();

const CanonicalPreIndeterminateRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('INDETERMINATE'),
    canonicalVersionTruth: NotStartedCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(false),
    payload: z
      .object({
        kind: z.literal('CANONICAL_PRE'),
        authoritativeNotStartedReceiptId: IdSchema,
      })
      .strict(),
  })
  .strict()
  .superRefine((outcome, context) => {
    if (
      outcome.payload.authoritativeNotStartedReceiptId !==
      outcome.canonicalVersionTruth.authoritativeNotStartedReceiptId
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['payload', 'authoritativeNotStartedReceiptId'],
        message: 'pre-commit receipt must equal canonical not-started truth',
      });
    }
  });

const CanonicalUnresolvedIndeterminateRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('INDETERMINATE'),
    canonicalVersionTruth: UnknownCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal('UNKNOWN'),
    payload: z
      .object({
        kind: z.literal('CANONICAL_UNRESOLVED'),
        reconciliationReceiptIds: z.array(IdSchema).min(1).max(10_000),
      })
      .strict(),
  })
  .strict()
  .superRefine((outcome, context) => {
    if (
      JSON.stringify(outcome.payload.reconciliationReceiptIds) !==
      JSON.stringify(outcome.canonicalVersionTruth.reconciliationReceiptIds)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['payload', 'reconciliationReceiptIds'],
        message: 'reconciliation receipts must equal canonical unknown truth',
      });
    }
  });

const CanonicalPostIndeterminateRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('INDETERMINATE'),
    canonicalVersionTruth: ChangedCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(true),
    payload: z
      .object({
        kind: z.literal('CANONICAL_POST'),
        commitId: IdSchema,
        versionId: IdSchema,
        persistenceReceiptId: IdSchema,
        contentHash: Sha256Schema,
        authoritativeCommitHash: Sha256Schema,
      })
      .strict(),
  })
  .strict()
  .superRefine((outcome, context) => {
    const truth = outcome.canonicalVersionTruth;
    const payload = outcome.payload;
    if (
      payload.commitId !== truth.commitId ||
      payload.versionId !== truth.versionId ||
      payload.persistenceReceiptId !== truth.persistenceReceiptId ||
      payload.contentHash !== truth.contentHash ||
      payload.authoritativeCommitHash !== truth.authoritativeCommitHash
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['payload'],
        message: 'post-commit indeterminate payload must equal canonical truth',
      });
    }
  });

const NonDesignResourceIndeterminateRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    code: z.literal('INDETERMINATE'),
    canonicalVersionTruth: LookupCanonicalVersionTruthSchema,
    derivedCanonicalVersionChanged: z.literal(false),
    payload: z
      .object({
        kind: z.literal('NON_DESIGN_RESOURCE'),
        resourceTruthRef: IdSchema,
        reconciliationReceiptIds: z.array(IdSchema).min(1).max(10_000),
        authoritativeDesignLookupReceiptId: IdSchema,
      })
      .strict(),
  })
  .strict()
  .superRefine((outcome, context) => {
    if (
      outcome.payload.authoritativeDesignLookupReceiptId !==
      outcome.canonicalVersionTruth.authoritativeLookupReceiptId
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['payload', 'authoritativeDesignLookupReceiptId'],
        message: 'design lookup receipt must equal canonical unchanged truth',
      });
    }
  });

const bridgePartialOutcome = (
  phase:
    | 'NO_LOCAL_COMMIT_EFFECTS_COMMITTED'
    | 'AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED'
    | 'AFTER_LOCAL_COMMIT_RESIDUAL_ONLY'
    | 'PRE_CODE_COMMIT'
    | 'POST_CODE_COMMIT'
    | 'PRE_C_COMMIT'
    | 'POST_C_COMMIT',
  causeCode: 'COMPENSATED_PARTIAL' | 'PARTIAL',
  canonicalVersionTruth:
    | typeof ChangedCanonicalVersionTruthSchema
    | typeof LookupCanonicalVersionTruthSchema
    | typeof NotStartedCanonicalVersionTruthSchema,
  derivedCanonicalVersionChanged: true | false,
) =>
  z
    .object({
      ...OutcomeCommonFields,
      code: z.literal('BRIDGE_PARTIAL'),
      canonicalVersionTruth,
      derivedCanonicalVersionChanged: z.literal(derivedCanonicalVersionChanged),
      payload: z
        .object({
          resourceTruthRef: IdSchema,
          phase: z.literal(phase),
          resourceIds: z.array(IdSchema).min(1).max(10_000),
          causeCode: z.literal(causeCode),
        })
        .strict(),
    })
    .strict();

export const RunOutcomeSchema = z.union([
  LiveAppliedRunOutcomeSchema,
  CrystalAppliedRunOutcomeSchema,
  DesignCommittedRunOutcomeSchema,
  NonDesignCommittedRunOutcomeSchema,
  PreviewReadyRunOutcomeSchema,
  PartialValidRunOutcomeSchema,
  RejectedRunOutcomeSchema,
  AbstainedRunOutcomeSchema,
  CancelledNoCommitRunOutcomeSchema,
  ConflictOpenRunOutcomeSchema,
  BlockedRunOutcomeSchema,
  FailedNoCommitRunOutcomeSchema,
  NeedsContextRunOutcomeSchema,
  CanonicalPreIndeterminateRunOutcomeSchema,
  CanonicalUnresolvedIndeterminateRunOutcomeSchema,
  CanonicalPostIndeterminateRunOutcomeSchema,
  NonDesignResourceIndeterminateRunOutcomeSchema,
  bridgePartialOutcome(
    'NO_LOCAL_COMMIT_EFFECTS_COMMITTED',
    'COMPENSATED_PARTIAL',
    NotStartedCanonicalVersionTruthSchema,
    false,
  ),
  bridgePartialOutcome(
    'AFTER_LOCAL_COMMIT_EFFECTS_COMMITTED',
    'COMPENSATED_PARTIAL',
    ChangedCanonicalVersionTruthSchema,
    true,
  ),
  bridgePartialOutcome(
    'AFTER_LOCAL_COMMIT_RESIDUAL_ONLY',
    'COMPENSATED_PARTIAL',
    ChangedCanonicalVersionTruthSchema,
    true,
  ),
  bridgePartialOutcome(
    'PRE_CODE_COMMIT',
    'PARTIAL',
    LookupCanonicalVersionTruthSchema,
    false,
  ),
  bridgePartialOutcome(
    'POST_CODE_COMMIT',
    'PARTIAL',
    LookupCanonicalVersionTruthSchema,
    false,
  ),
  bridgePartialOutcome(
    'PRE_C_COMMIT',
    'PARTIAL',
    NotStartedCanonicalVersionTruthSchema,
    false,
  ),
  bridgePartialOutcome(
    'POST_C_COMMIT',
    'PARTIAL',
    ChangedCanonicalVersionTruthSchema,
    true,
  ),
]);

const RollbackCommittedSchema = z
  .object({
    kind: z.literal('COMMITTED'),
    rollbackTransactionId: IdSchema,
    canonicalDocumentVersion: VersionSchema,
    canonicalDocumentHash: Sha256Schema,
  })
  .strict();

const RollbackPartialCompensationSchema = z
  .object({
    kind: z.literal('PARTIAL_COMPENSATION'),
    compensationReceiptIds: z.array(IdSchema).min(1).max(10_000),
    residualEffectIds: z.array(IdSchema).min(1).max(10_000),
    /** What the causal inverse actually reverted. */
    revertedEffectIds: z.array(IdSchema).min(1).max(10_000),
    /** Later human edits the inverse deliberately preserved. */
    preservedHumanEditIds: z.array(IdSchema).max(10_000),
    /** Overlaps the inverse could not classify and left to the user. */
    unresolvedConflictIds: z.array(IdSchema).max(10_000),
    /**
     * A partial compensation is still a newly committed transaction, so it
     * publishes the same canonical identity a full rollback does.
     */
    rollbackTransactionId: IdSchema,
    canonicalDocumentVersion: VersionSchema,
    canonicalDocumentHash: Sha256Schema,
  })
  .strict();

const RollbackConflictSchema = z
  .object({
    kind: z.literal('CONFLICT'),
    conflictId: IdSchema,
  })
  .strict();

const RollbackImpossibleSchema = z
  .object({
    kind: z.literal('IMPOSSIBLE'),
    irreversibleEffectIds: z.array(IdSchema).min(1).max(10_000),
  })
  .strict();

const RollbackIndeterminateSchema = z
  .object({
    kind: z.literal('INDETERMINATE'),
    reconciliationId: IdSchema,
  })
  .strict();

const RollbackAlreadyReversedSchema = z
  .object({
    kind: z.literal('ALREADY_REVERSED'),
    rollbackTransactionId: IdSchema,
  })
  .strict();

const RollbackDeniedSchema = z
  .object({
    kind: z.literal('DENIED'),
    reason: z.string().min(1).max(10_000),
  })
  .strict();

export const RollbackResultSchema = z.discriminatedUnion('kind', [
  RollbackCommittedSchema,
  RollbackPartialCompensationSchema,
  RollbackConflictSchema,
  RollbackImpossibleSchema,
  RollbackIndeterminateSchema,
  RollbackAlreadyReversedSchema,
  RollbackDeniedSchema,
]);

const StatusChangedEventPayloadSchema = z
  .object({
    kind: z.literal('STATUS_CHANGED'),
    previousStatus: RunStatusSchema.nullable(),
    status: RunStatusSchema,
    reason: z.string().min(1).max(10_000),
  })
  .strict();

/** One `.crystal` patch a crystal-authoring run wrote to the document. */
const PatchAppliedEventPayloadSchema = z
  .object({
    kind: z.literal('PATCH_APPLIED'),
    stepId: IdSchema,
    toolCallId: IdSchema,
    tool: z.enum(['insert', 'replace', 'remove']),
    label: z.string().min(1).max(80),
    affectedIds: z.array(IdSchema).max(4096),
    createdRootIds: z.array(IdSchema).max(256),
    serverSequence: SequenceSchema,
    stateHash: Sha256Schema,
    overriddenByUser: z
      .array(
        z
          .object({ nodeId: IdSchema, attr: z.string().min(1).max(64) })
          .strict(),
      )
      .max(256),
  })
  .strict();
export type PatchAppliedEventPayloadV1 = z.infer<
  typeof PatchAppliedEventPayloadSchema
>;

/** The page roots a crystal-authoring run may write, after a change. */
const OwnershipChangedEventPayloadSchema = z
  .object({
    kind: z.literal('OWNERSHIP_CHANGED'),
    ownedRootIds: z.array(IdSchema).max(256),
    cause: z.enum(['START', 'GRANT', 'CREATED']),
  })
  .strict();
export type OwnershipChangedEventPayloadV1 = z.infer<
  typeof OwnershipChangedEventPayloadSchema
>;

const SemanticCheckpointReadyEventPayloadSchema = z
  .object({
    kind: z.literal('SEMANTIC_CHECKPOINT_READY'),
    liveApplication: LiveCheckpointApplicationSchema.optional(),
    checkpointId: IdSchema,
    checkpointHash: Sha256Schema,
    candidateId: IdSchema,
    candidateHash: Sha256Schema,
    artifactId: IdSchema,
  })
  .strict();

const CandidateSetReadyEventPayloadSchema = z
  .object({
    kind: z.literal('CANDIDATE_SET_READY'),
    candidateIds: z.array(IdSchema).min(1).max(256),
    candidateSetHash: Sha256Schema,
  })
  .strict();

const SelectionRequiredEventPayloadSchema = z
  .object({
    kind: z.literal('SELECTION_REQUIRED'),
    candidateIds: z.array(IdSchema).min(2).max(256),
    evaluationId: IdSchema,
    evaluationHash: Sha256Schema,
  })
  .strict();

const ManualReviewRequiredEventPayloadSchema = z
  .object({
    kind: z.literal('MANUAL_REVIEW_REQUIRED'),
    reviewId: IdSchema,
    evaluationId: IdSchema,
    evaluationHash: Sha256Schema,
  })
  .strict();

const ApprovalRequiredEventPayloadSchema = z
  .object({
    kind: z.literal('APPROVAL_REQUIRED'),
    approvalId: IdSchema,
    approvalHash: Sha256Schema,
    evaluationId: IdSchema,
    evaluationHash: Sha256Schema,
    transactionHash: Sha256Schema,
    expiresAt: z.string().datetime(),
  })
  .strict();

const CommandAcceptedEventPayloadSchema = z
  .object({
    kind: z.literal('COMMAND_ACCEPTED'),
    commandId: IdSchema,
    commandKind: RunCommandKindSchema,
  })
  .strict();

const CommandRejectedEventPayloadSchema = z
  .object({
    kind: z.literal('COMMAND_REJECTED'),
    commandId: IdSchema,
    commandKind: RunCommandKindSchema,
    reason: z.enum([
      'STALE_FENCE',
      'ILLEGAL_STATUS',
      'UNAUTHORIZED',
      'INVALID',
    ]),
  })
  .strict();

const ConflictOpenedEventPayloadSchema = z
  .object({
    kind: z.literal('CONFLICT_OPENED'),
    conflictId: IdSchema,
    conflictHash: Sha256Schema,
    affectedEntityIds: z.array(IdSchema).max(10_000),
  })
  .strict();

const CommitPermitAcquiredEventPayloadSchema = z
  .object({
    kind: z.literal('COMMIT_PERMIT_ACQUIRED'),
    transactionId: IdSchema,
    transactionHash: Sha256Schema,
    permitId: IdSchema,
    permitHash: Sha256Schema,
  })
  .strict();

const AuthoritativeCommitObservedEventPayloadSchema = z
  .object({
    kind: z.literal('AUTHORITATIVE_COMMIT_OBSERVED'),
    logicalPageId: IdSchema.optional(),
    transactionId: IdSchema,
    commitId: IdSchema,
    resultVersionId: IdSchema,
    canonicalDocumentVersion: VersionSchema,
    canonicalDocumentHash: Sha256Schema,
    persistenceReceiptId: IdSchema,
    authoritativeCommitHash: Sha256Schema,
    receiptHash: Sha256Schema,
    patchHash: Sha256Schema,
    committedRevision: IdSchema,
  })
  .strict();

const RollbackResultEventPayloadSchema = z
  .object({
    kind: z.literal('ROLLBACK_RESULT'),
    originalTransactionId: IdSchema,
    /**
     * The linked run that produced this result. Rollback never mutates the
     * terminal run it reverses, so the result names its own run.
     */
    rollbackRunId: IdSchema,
    rollbackResultId: IdSchema,
    rollbackResultHash: Sha256Schema,
    result: RollbackResultSchema,
  })
  .strict();

const RunTerminatedEventPayloadSchema = z
  .object({
    kind: z.literal('RUN_TERMINATED'),
    outcome: RunOutcomeSchema,
  })
  .strict();

/**
 * Server-authoritative command legality plus immutable review-artifact refs.
 *
 * The client renders only what this advertises; local binding availability can
 * remove a command but never add one. A null ref renders as a named UNKNOWN and
 * blocks approval rather than reading as a pass.
 */
const ReviewStatePublishedEventPayloadSchema = z
  .object({
    kind: z.literal('REVIEW_STATE_PUBLISHED'),
    allowedCommands: z
      .array(RunCommandKindSchema)
      .max(RUN_COMMAND_KINDS.length),
    reviewArtifacts: ReviewArtifactRefsSchema.nullable(),
  })
  .strict();

export const ReplayableRunEventPayloadSchema = z.discriminatedUnion('kind', [
  ReviewStatePublishedEventPayloadSchema,
  StatusChangedEventPayloadSchema,
  PatchAppliedEventPayloadSchema,
  OwnershipChangedEventPayloadSchema,
  SemanticCheckpointReadyEventPayloadSchema,
  CandidateSetReadyEventPayloadSchema,
  SelectionRequiredEventPayloadSchema,
  ManualReviewRequiredEventPayloadSchema,
  ApprovalRequiredEventPayloadSchema,
  CommandAcceptedEventPayloadSchema,
  CommandRejectedEventPayloadSchema,
  ConflictOpenedEventPayloadSchema,
  CommitPermitAcquiredEventPayloadSchema,
  AuthoritativeCommitObservedEventPayloadSchema,
  RollbackResultEventPayloadSchema,
  RunTerminatedEventPayloadSchema,
]);

const previewPayloadKinds = new Set([
  'REVIEW_STATE_PUBLISHED',
  'SEMANTIC_CHECKPOINT_READY',
  'CANDIDATE_SET_READY',
  'SELECTION_REQUIRED',
  'MANUAL_REVIEW_REQUIRED',
  'APPROVAL_REQUIRED',
]);

export const ReplayableRunEventSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: IdSchema,
    sequence: SequenceSchema,
    eventId: IdSchema,
    eventHash: Sha256Schema,
    causeEventIds: z.array(IdSchema).max(64),
    durable: z.literal(true),
    fences: RunEventFencesSchema,
    branchId: IdSchema.nullable(),
    checkpointId: IdSchema.nullable(),
    classification: z.enum(['PREVIEW', 'DURABLE']),
    emittedAt: z.string().datetime(),
    payload: ReplayableRunEventPayloadSchema,
  })
  .strict()
  .superRefine((event, context) => {
    if (
      event.payload.kind === 'SEMANTIC_CHECKPOINT_READY' &&
      event.payload.liveApplication
    ) {
      const application = event.payload.liveApplication;
      if (
        application.runId !== event.runId ||
        application.branchId !== event.branchId ||
        application.checkpointId !== event.payload.checkpointId ||
        application.checkpointHash !== event.payload.checkpointHash
      )
        context.addIssue({
          code: 'custom',
          path: ['payload', 'liveApplication'],
          message: 'live application does not match checkpoint identity',
        });
    }
    const expectedClassification = previewPayloadKinds.has(event.payload.kind)
      ? 'PREVIEW'
      : 'DURABLE';
    if (event.classification !== expectedClassification) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['classification'],
        message: `${event.payload.kind} requires ${expectedClassification} classification`,
      });
    }

    if (
      (event.checkpointId === null) !==
      (event.fences.checkpointHash === null)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fences', 'checkpointHash'],
        message: 'checkpoint ID and hash fence must be present together',
      });
    }

    const requireFenceEquality = (
      fenceField: keyof typeof event.fences,
      payloadValue: string,
    ) => {
      if (event.fences[fenceField] !== payloadValue) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['fences', fenceField],
          message: `${String(fenceField)} must equal the payload identity`,
        });
      }
    };

    const payload = event.payload;
    if (payload.kind === 'SEMANTIC_CHECKPOINT_READY') {
      if (event.checkpointId !== payload.checkpointId) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['checkpointId'],
          message: 'checkpoint header must equal the payload checkpoint ID',
        });
      }
      requireFenceEquality('checkpointHash', payload.checkpointHash);
      requireFenceEquality('candidateId', payload.candidateId);
      requireFenceEquality('candidateHash', payload.candidateHash);
    }

    if (
      payload.kind === 'SELECTION_REQUIRED' ||
      payload.kind === 'MANUAL_REVIEW_REQUIRED' ||
      payload.kind === 'APPROVAL_REQUIRED'
    ) {
      requireFenceEquality('evaluationId', payload.evaluationId);
      requireFenceEquality('evaluationHash', payload.evaluationHash);
    }

    if (payload.kind === 'APPROVAL_REQUIRED') {
      requireFenceEquality('approvalId', payload.approvalId);
      requireFenceEquality('approvalHash', payload.approvalHash);
    }

    if (payload.kind === 'CONFLICT_OPENED') {
      requireFenceEquality('conflictId', payload.conflictId);
      requireFenceEquality('conflictHash', payload.conflictHash);
    }

    if (payload.kind === 'AUTHORITATIVE_COMMIT_OBSERVED') {
      requireFenceEquality('authoritativeCommitId', payload.commitId);
      requireFenceEquality(
        'authoritativeCommitHash',
        payload.authoritativeCommitHash,
      );
    }

    if (payload.kind === 'ROLLBACK_RESULT') {
      requireFenceEquality('rollbackResultId', payload.rollbackResultId);
      requireFenceEquality('rollbackResultHash', payload.rollbackResultHash);
    }

    if (payload.kind === 'RUN_TERMINATED') {
      const outcome = payload.outcome;
      requireFenceEquality('outcomeId', outcome.outcomeId);
      requireFenceEquality('outcomeHash', outcome.outcomeHash);

      if (outcome.runId !== event.runId) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['payload', 'outcome', 'runId'],
          message: 'terminal outcome run identity must equal the event run',
        });
      }

      if ('commitId' in outcome.canonicalVersionTruth) {
        requireFenceEquality(
          'authoritativeCommitId',
          outcome.canonicalVersionTruth.commitId,
        );
        requireFenceEquality(
          'authoritativeCommitHash',
          outcome.canonicalVersionTruth.authoritativeCommitHash,
        );
      } else if (
        event.fences.authoritativeCommitId !== null ||
        event.fences.authoritativeCommitHash !== null
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['fences', 'authoritativeCommitId'],
          message:
            'unchanged or unknown terminal truth cannot assert an authoritative commit',
        });
      }
    }
  });

/** Bounded observations, never an estimate of percentage completion or ETA. */
export const DesignRunProgressSchema = z
  .object({
    stage: RunStageSchema,
    message: z.string().max(500),
    workUnits: z
      .array(
        z
          .object({
            workUnitId: IdSchema,
            label: z.string().max(200),
            status: z.enum([
              'QUEUED',
              'RUNNING',
              'WAITING',
              'COMPLETED',
              'FAILED',
              'SKIPPED',
            ]),
            scope: z.string().max(1_000),
            branchId: IdSchema.nullable(),
            targetEntityIds: z.array(IdSchema).max(64).optional(),
          })
          .strict(),
      )
      .max(64),
    completedWorkUnits: z.number().int().nonnegative(),
    totalWorkUnits: z.number().int().nonnegative().nullable(),
    waitingReason: z.string().max(500).nullable(),
    observedAt: z.string().datetime(),
  })
  .strict()
  .refine(
    (value) =>
      value.totalWorkUnits === null ||
      value.completedWorkUnits <= value.totalWorkUnits,
    { message: 'completed work cannot exceed the known total' },
  );
export type DesignRunProgressV1 = z.infer<typeof DesignRunProgressSchema>;

export const PresenceTickSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: IdSchema,
    sequence: SequenceSchema,
    eventId: IdSchema,
    causeEventIds: z.array(IdSchema).max(64),
    durable: z.literal(false),
    connectionId: IdSchema,
    presenceOrdinal: SequenceSchema,
    observedRunSequence: SequenceSchema,
    fences: RunEventFencesSchema,
    branchId: IdSchema.nullable(),
    checkpointId: IdSchema.nullable(),
    classification: z.literal('TELEMETRY'),
    stage: RunStageSchema,
    scope: z.string().max(1_000),
    progress: DesignRunProgressSchema.optional(),
    emittedAt: z.string().datetime(),
  })
  .strict()
  .superRefine((event, context) => {
    if (event.sequence !== event.observedRunSequence) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['sequence'],
        message: 'presence sequence must equal the observed durable run head',
      });
    }

    if (
      (event.checkpointId === null) !==
      (event.fences.checkpointHash === null)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fences', 'checkpointHash'],
        message: 'checkpoint ID and hash fence must be present together',
      });
    }
  });

export const RunEventSchema = z.union([
  ReplayableRunEventSchema,
  PresenceTickSchema,
]);

export type RunStatusV1 = z.infer<typeof RunStatusSchema>;
export type RunStageV1 = z.infer<typeof RunStageSchema>;
export type RunOutcomeV1 = z.infer<typeof RunOutcomeSchema>;
export type RollbackResultV1 = z.infer<typeof RollbackResultSchema>;
export type ReplayableRunEventPayloadV1 = z.infer<
  typeof ReplayableRunEventPayloadSchema
>;
export type ReplayableRunEventV1 = z.infer<typeof ReplayableRunEventSchema>;
export type PresenceTickV1 = z.infer<typeof PresenceTickSchema>;
export type RunEventV1 = z.infer<typeof RunEventSchema>;
