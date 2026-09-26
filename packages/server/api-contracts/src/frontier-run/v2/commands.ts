import { z } from 'zod';
import {
  IdSchema,
  Sha256Schema,
  SequenceSchema,
  VersionSchema,
  MAX_USER_TEXT_LENGTH,
} from './identity';

export const RUN_COMMAND_KINDS = [
  'STEER',
  'PAUSE',
  'RESUME',
  'CANCEL',
  'RECONNECT',
  'TAKE_OVER',
  'CANONICAL_DEPENDENCY_CHANGED',
  'GRANT_OWNERSHIP',
  'SELECT_CANDIDATE',
  'ACCEPT_ALL',
  'ACCEPT_PARTIAL',
  'REJECT',
  'APPROVE',
  'APPROVE_WITH_LIMITS',
  'REAUTHORIZE',
  'RESOLVE_CONFLICT',
  'REQUEST_ROLLBACK',
] as const;

export const RunCommandKindSchema = z.enum(RUN_COMMAND_KINDS);

const CommandFenceFields = {
  schemaVersion: z.literal(1),
  commandId: IdSchema,
  runId: IdSchema,
  expectedRunEpoch: VersionSchema,
  expectedIntentRevision: VersionSchema,
  expectedIntentRevisionId: IdSchema,
  expectedIntentHash: Sha256Schema,
  expectedCancelEpoch: VersionSchema,
  expectedBaseDocumentVersion: VersionSchema,
  expectedBaseDocumentHash: Sha256Schema,
  expectedContextProfileHash: Sha256Schema,
  expectedPolicyVersion: VersionSchema,
  expectedPolicyHash: Sha256Schema,
  expectedBranchVersion: VersionSchema,
  expectedLeaseGeneration: VersionSchema,
};

const CheckpointBindingFields = {
  checkpointId: IdSchema,
  checkpointHash: Sha256Schema,
};

const CandidateBindingFields = {
  candidateId: IdSchema,
  candidateHash: Sha256Schema,
};

export const SteerCommandSchema = z
  .object({
    ...CommandFenceFields,
    kind: z.literal('STEER'),
    userText: z.string().min(1).max(MAX_USER_TEXT_LENGTH),
    nextIntentRevisionId: IdSchema,
    nextIntentHash: Sha256Schema,
  })
  .strict();

export const PauseCommandSchema = z
  .object({
    ...CommandFenceFields,
    kind: z.literal('PAUSE'),
    reason: z.string().min(1).max(10_000),
  })
  .strict();

/**
 * The checkpoint binding a crystal-authoring run's RESUME carries. A crystal
 * run writes straight into the document and has no checkpoint to name, so the
 * server skips the binding checks for it and restarts the agent from its
 * journal; the fields stay present only so RESUME keeps one wire shape. A
 * candidate run's RESUME names the checkpoint it resumes from.
 */
export const CRYSTAL_RESUME_CHECKPOINT_BINDING = Object.freeze({
  checkpointId: 'no-checkpoint',
  checkpointHash: `sha256:${'0'.repeat(64)}`,
});

export const ResumeCommandSchema = z
  .object({
    ...CommandFenceFields,
    ...CheckpointBindingFields,
    kind: z.literal('RESUME'),
  })
  .strict();

export const CancelCommandSchema = z
  .object({
    ...CommandFenceFields,
    kind: z.literal('CANCEL'),
    reason: z.string().min(1).max(10_000),
  })
  .strict();

export const ReconnectCommandSchema = z
  .object({
    ...CommandFenceFields,
    kind: z.literal('RECONNECT'),
    connectionId: IdSchema,
    afterSequence: SequenceSchema,
  })
  .strict();

export const TakeOverCommandSchema = z
  .object({
    ...CommandFenceFields,
    ...CheckpointBindingFields,
    kind: z.literal('TAKE_OVER'),
    connectionId: IdSchema,
  })
  .strict();

export const CanonicalDependencyChangedCommandSchema = z
  .object({
    ...CommandFenceFields,
    kind: z.literal('CANONICAL_DEPENDENCY_CHANGED'),
    observedDocumentVersion: VersionSchema,
    observedDocumentHash: Sha256Schema,
    changedDependencyIds: z.array(IdSchema).min(1).max(10_000),
  })
  .strict();

/** Hand a running crystal-authoring run more page roots it may write. */
export const GrantOwnershipCommandSchema = z
  .object({
    ...CommandFenceFields,
    kind: z.literal('GRANT_OWNERSHIP'),
    rootIds: z.array(IdSchema).min(1).max(256),
  })
  .strict();

export const SelectCandidateCommandSchema = z
  .object({
    ...CommandFenceFields,
    ...CheckpointBindingFields,
    ...CandidateBindingFields,
    kind: z.literal('SELECT_CANDIDATE'),
    evaluationId: IdSchema,
    evaluationHash: Sha256Schema,
  })
  .strict();

export const AcceptAllCommandSchema = z
  .object({
    ...CommandFenceFields,
    ...CheckpointBindingFields,
    ...CandidateBindingFields,
    kind: z.literal('ACCEPT_ALL'),
  })
  .strict();

export const AcceptPartialCommandSchema = z
  .object({
    ...CommandFenceFields,
    ...CheckpointBindingFields,
    ...CandidateBindingFields,
    kind: z.literal('ACCEPT_PARTIAL'),
    acceptedOperationIds: z.array(IdSchema).min(1).max(100_000),
    acceptedPatchHash: Sha256Schema,
  })
  .strict();

export const RejectCommandSchema = z
  .object({
    ...CommandFenceFields,
    ...CheckpointBindingFields,
    ...CandidateBindingFields,
    kind: z.literal('REJECT'),
    reason: z.string().min(1).max(10_000),
  })
  .strict();

const ApprovalBindingFields = {
  ...CheckpointBindingFields,
  ...CandidateBindingFields,
  approvalId: IdSchema,
  approvalHash: Sha256Schema,
  evaluationId: IdSchema,
  evaluationHash: Sha256Schema,
  grantId: IdSchema,
};

export const ApproveCommandSchema = z
  .object({
    ...CommandFenceFields,
    ...ApprovalBindingFields,
    kind: z.literal('APPROVE'),
    reviewedRequirementIds: z.array(IdSchema).max(1_000).optional(),
    completeReviewHash: Sha256Schema.optional(),
    transactionHash: Sha256Schema,
  })
  .strict();

const ApprovalLimitsSchema = z
  .object({
    allowedEntityIds: z.array(IdSchema).min(1).max(10_000),
    deniedOperationKinds: z
      .array(z.enum(['INSERT', 'UPDATE', 'MOVE', 'DELETE', 'RESOURCE_WRITE']))
      .max(16),
  })
  .strict();

export const ApproveWithLimitsCommandSchema = z
  .object({
    ...CommandFenceFields,
    ...ApprovalBindingFields,
    kind: z.literal('APPROVE_WITH_LIMITS'),
    reviewedRequirementIds: z.array(IdSchema).max(1_000).optional(),
    completeReviewHash: Sha256Schema.optional(),
    previousTransactionHash: Sha256Schema,
    limitedTransactionHash: Sha256Schema,
    limits: ApprovalLimitsSchema,
  })
  .strict();

export const ReauthorizeCommandSchema = z
  .object({
    ...CommandFenceFields,
    kind: z.literal('REAUTHORIZE'),
    approvalId: IdSchema,
    approvalHash: Sha256Schema,
    evaluationId: IdSchema,
    evaluationHash: Sha256Schema,
    transactionHash: Sha256Schema,
  })
  .strict();

export const ResolveConflictCommandSchema = z
  .object({
    ...CommandFenceFields,
    kind: z.literal('RESOLVE_CONFLICT'),
    conflictId: IdSchema,
    conflictHash: Sha256Schema,
    resolution: z.enum([
      'USE_REBASED_CANDIDATE',
      'KEEP_CANONICAL',
      'ABANDON_RUN',
    ]),
    rebasedCandidateId: IdSchema.optional(),
    rebasedCandidateHash: Sha256Schema.optional(),
  })
  .strict();

export const RequestRollbackCommandSchema = z
  .object({
    ...CommandFenceFields,
    kind: z.literal('REQUEST_ROLLBACK'),
    transactionId: IdSchema,
    authoritativeCommitEventId: IdSchema,
    authoritativeCommitHash: Sha256Schema,
    requestedEntityIds: z.array(IdSchema).max(10_000),
    reason: z.string().min(1).max(10_000),
  })
  .strict();

export const RunCommandSchema = z
  .discriminatedUnion('kind', [
    SteerCommandSchema,
    PauseCommandSchema,
    ResumeCommandSchema,
    CancelCommandSchema,
    ReconnectCommandSchema,
    TakeOverCommandSchema,
    CanonicalDependencyChangedCommandSchema,
    GrantOwnershipCommandSchema,
    SelectCandidateCommandSchema,
    AcceptAllCommandSchema,
    AcceptPartialCommandSchema,
    RejectCommandSchema,
    ApproveCommandSchema,
    ApproveWithLimitsCommandSchema,
    ReauthorizeCommandSchema,
    ResolveConflictCommandSchema,
    RequestRollbackCommandSchema,
  ])
  .superRefine((command, context) => {
    if (
      command.kind === 'STEER' &&
      command.nextIntentRevisionId === command.expectedIntentRevisionId
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['nextIntentRevisionId'],
        message: 'a steered intent must receive a new immutable revision ID',
      });
    }

    if (
      command.kind === 'STEER' &&
      command.nextIntentHash === command.expectedIntentHash
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['nextIntentHash'],
        message: 'a steered intent must receive a new immutable hash',
      });
    }

    if (
      command.kind === 'APPROVE_WITH_LIMITS' &&
      command.limitedTransactionHash === command.previousTransactionHash
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['limitedTransactionHash'],
        message: 'approval limits must create a new transaction hash',
      });
    }

    if (command.kind === 'APPROVE' || command.kind === 'APPROVE_WITH_LIMITS') {
      const ids = command.reviewedRequirementIds;
      if (
        (ids !== undefined) !== (command.completeReviewHash !== undefined) ||
        (ids && new Set(ids).size !== ids.length)
      )
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['reviewedRequirementIds'],
          message:
            'Requirement acknowledgement needs unique identities and the exact verified review hash together',
        });
    }

    if (command.kind === 'RESOLVE_CONFLICT') {
      const needsCandidate = command.resolution === 'USE_REBASED_CANDIDATE';
      const hasCandidate =
        command.rebasedCandidateId !== undefined &&
        command.rebasedCandidateHash !== undefined;
      if (needsCandidate !== hasCandidate) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['rebasedCandidateId'],
          message:
            'rebased candidate identity is required only for USE_REBASED_CANDIDATE',
        });
      }
    }
  });

export type SteerCommandV1 = z.infer<typeof SteerCommandSchema>;
export type PauseCommandV1 = z.infer<typeof PauseCommandSchema>;
export type ResumeCommandV1 = z.infer<typeof ResumeCommandSchema>;
export type CancelCommandV1 = z.infer<typeof CancelCommandSchema>;
export type ReconnectCommandV1 = z.infer<typeof ReconnectCommandSchema>;
export type TakeOverCommandV1 = z.infer<typeof TakeOverCommandSchema>;
export type CanonicalDependencyChangedCommandV1 = z.infer<
  typeof CanonicalDependencyChangedCommandSchema
>;
export type GrantOwnershipCommandV1 = z.infer<
  typeof GrantOwnershipCommandSchema
>;
export type SelectCandidateCommandV1 = z.infer<
  typeof SelectCandidateCommandSchema
>;
export type AcceptAllCommandV1 = z.infer<typeof AcceptAllCommandSchema>;
export type AcceptPartialCommandV1 = z.infer<typeof AcceptPartialCommandSchema>;
export type RejectCommandV1 = z.infer<typeof RejectCommandSchema>;
export type ApproveCommandV1 = z.infer<typeof ApproveCommandSchema>;
export type ApproveWithLimitsCommandV1 = z.infer<
  typeof ApproveWithLimitsCommandSchema
>;
export type ReauthorizeCommandV1 = z.infer<typeof ReauthorizeCommandSchema>;
export type ResolveConflictCommandV1 = z.infer<
  typeof ResolveConflictCommandSchema
>;
export type RequestRollbackCommandV1 = z.infer<
  typeof RequestRollbackCommandSchema
>;
export type RunCommandV1 = z.infer<typeof RunCommandSchema>;
export type RunCommandKindV1 = z.infer<typeof RunCommandKindSchema>;
