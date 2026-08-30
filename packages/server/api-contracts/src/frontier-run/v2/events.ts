import { z } from 'zod';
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

const RecoveryOptionSchema = z.enum([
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
  resultId: IdSchema.nullable(),
  candidateIds: z.array(IdSchema).max(256),
  conflictId: IdSchema.nullable(),
  diagnosticIds: z.array(IdSchema).max(10_000),
  reviewId: IdSchema.nullable(),
  recoveryOptions: z.array(RecoveryOptionSchema).max(32),
  auditEventIds: z.array(IdSchema).min(1).max(10_000),
  resume: ResumeInstructionSchema.nullable(),
};

const nonCommittingOutcome = <
  T extends
    | 'PREVIEW_READY'
    | 'PARTIAL_VALID'
    | 'REJECTED'
    | 'ABSTAINED'
    | 'CANCELLED_NO_COMMIT'
    | 'CONFLICT_OPEN'
    | 'BLOCKED'
    | 'FAILED_NO_COMMIT'
    | 'NEEDS_CONTEXT',
>(
  kind: T,
) =>
  z
    .object({
      ...OutcomeCommonFields,
      kind: z.literal(kind),
      canonicalVersionChanged: z.literal(false),
    })
    .strict();

const CommittedRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    kind: z.literal('COMMITTED'),
    canonicalVersionChanged: z.literal(true),
    transactionId: IdSchema,
    canonicalDocumentVersion: VersionSchema,
    canonicalDocumentHash: Sha256Schema,
    authoritativeCommitEventId: IdSchema,
  })
  .strict();

const IndeterminateRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    kind: z.literal('INDETERMINATE'),
    canonicalVersionChanged: z.boolean(),
  })
  .strict();

const BridgePartialRunOutcomeSchema = z
  .object({
    ...OutcomeCommonFields,
    kind: z.literal('BRIDGE_PARTIAL'),
    canonicalVersionChanged: z.boolean(),
  })
  .strict();

export const RunOutcomeSchema = z.discriminatedUnion('kind', [
  CommittedRunOutcomeSchema,
  nonCommittingOutcome('PREVIEW_READY'),
  nonCommittingOutcome('PARTIAL_VALID'),
  nonCommittingOutcome('REJECTED'),
  nonCommittingOutcome('ABSTAINED'),
  nonCommittingOutcome('CANCELLED_NO_COMMIT'),
  nonCommittingOutcome('CONFLICT_OPEN'),
  nonCommittingOutcome('BLOCKED'),
  nonCommittingOutcome('FAILED_NO_COMMIT'),
  nonCommittingOutcome('NEEDS_CONTEXT'),
  IndeterminateRunOutcomeSchema,
  BridgePartialRunOutcomeSchema,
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

const SemanticCheckpointReadyEventPayloadSchema = z
  .object({
    kind: z.literal('SEMANTIC_CHECKPOINT_READY'),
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
    commandKind: z.string().min(1).max(128),
  })
  .strict();

const CommandRejectedEventPayloadSchema = z
  .object({
    kind: z.literal('COMMAND_REJECTED'),
    commandId: IdSchema,
    commandKind: z.string().min(1).max(128),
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
    transactionId: IdSchema,
    canonicalDocumentVersion: VersionSchema,
    canonicalDocumentHash: Sha256Schema,
    commitReceiptHash: Sha256Schema,
  })
  .strict();

const RollbackResultEventPayloadSchema = z
  .object({
    kind: z.literal('ROLLBACK_RESULT'),
    originalTransactionId: IdSchema,
    result: RollbackResultSchema,
  })
  .strict();

const RunTerminatedEventPayloadSchema = z
  .object({
    kind: z.literal('RUN_TERMINATED'),
    outcome: RunOutcomeSchema,
  })
  .strict();

export const ReplayableRunEventPayloadSchema = z.discriminatedUnion('kind', [
  StatusChangedEventPayloadSchema,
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

    if (event.checkpointId !== null && event.fences.checkpointHash === null) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fences', 'checkpointHash'],
        message:
          'checkpoint events require the immutable checkpoint hash fence',
      });
    }
  });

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
