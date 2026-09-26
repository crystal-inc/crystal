import { NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH } from '@repo/engine/serialization';
import { z } from 'zod';
import {
  RUN_COMMAND_KINDS,
  RunCommandKindSchema,
  RunCommandSchema,
} from './commands';
import { ReviewArtifactRefsSchema } from './review';
import {
  LiveCheckpointApplicationSchema,
  RollbackResultSchema,
  RunOutcomeSchema,
  RunStatusSchema,
} from './events';
import {
  IdSchema,
  RunEventFencesSchema,
  SequenceSchema,
  Sha256Schema,
  VersionSchema,
} from './identity';
import { RunRequestSchema } from './request';

export const AuthoritativeCommitSchema = z
  .object({
    logicalPageId: IdSchema.optional(),
    transactionId: IdSchema,
    commitId: IdSchema,
    resultVersionId: IdSchema,
    canonicalDocumentVersion: VersionSchema,
    canonicalDocumentHash: Sha256Schema,
    persistenceReceiptId: IdSchema,
    authoritativeCommitEventId: IdSchema,
    authoritativeCommitHash: Sha256Schema,
    receiptHash: Sha256Schema,
    patchHash: Sha256Schema,
    committedRevision: IdSchema,
  })
  .strict();

/**
 * Everything a remount needs to recompute the server's checkpoint hash and to
 * check a projection before it touches the scene.
 *
 * `branchId` is part of the server's hash preimage, and the placement and
 * renderer expectations must come from here rather than from the artifact being
 * verified — re-deriving them from that artifact would make the check
 * self-attesting.
 */
export const ActiveCheckpointSchema = z
  .object({
    liveApplication: LiveCheckpointApplicationSchema.optional(),
    checkpointId: IdSchema,
    checkpointHash: Sha256Schema,
    candidateId: IdSchema,
    candidateHash: Sha256Schema,
    branchId: IdSchema,
    artifactId: IdSchema,
    placementHash: Sha256Schema,
    rendererCapabilityId: z.string().min(1).max(512),
  })
  .strict();

const SelectionInteractionSchema = z
  .object({
    kind: z.literal('SELECTION'),
    candidateIds: z.array(IdSchema).min(1).max(256),
    evaluationId: IdSchema,
    evaluationHash: Sha256Schema,
  })
  .strict();

const ManualReviewInteractionSchema = z
  .object({
    kind: z.literal('MANUAL_REVIEW'),
    reviewId: IdSchema,
    evaluationId: IdSchema,
    evaluationHash: Sha256Schema,
  })
  .strict();

const ApprovalInteractionSchema = z
  .object({
    kind: z.literal('APPROVAL'),
    approvalId: IdSchema,
    approvalHash: Sha256Schema,
    evaluationId: IdSchema,
    evaluationHash: Sha256Schema,
    transactionHash: Sha256Schema,
    expiresAt: z.string().datetime(),
  })
  .strict();

const ConflictInteractionSchema = z
  .object({
    kind: z.literal('CONFLICT'),
    conflictId: IdSchema,
    conflictHash: Sha256Schema,
  })
  .strict();

export const PendingInteractionSchema = z.discriminatedUnion('kind', [
  SelectionInteractionSchema,
  ManualReviewInteractionSchema,
  ApprovalInteractionSchema,
  ConflictInteractionSchema,
]);

/**
 * Rollback is a distinct run linked to the original transaction, never a
 * mutation of the terminal run that produced it, so both variants publish the
 * rollback run's own identity.
 */
const PendingRollbackSnapshotSchema = z
  .object({
    kind: z.literal('PENDING'),
    originalTransactionId: IdSchema,
    rollbackRequestId: IdSchema,
    rollbackRunId: IdSchema,
  })
  .strict();

const CompletedRollbackSnapshotSchema = z
  .object({
    kind: z.literal('RESULT'),
    originalTransactionId: IdSchema,
    rollbackRunId: IdSchema,
    result: RollbackResultSchema,
  })
  .strict();

export const RollbackSnapshotSchema = z.discriminatedUnion('kind', [
  PendingRollbackSnapshotSchema,
  CompletedRollbackSnapshotSchema,
]);

export const RunSnapshotSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: IdSchema,
    requestId: IdSchema,
    workspaceId: IdSchema,
    documentId: IdSchema,
    /** Optional for historical snapshots; new runs publish their mode at admission. */
    applicationMode: z.enum(['REVIEW', 'LIVE']).optional(),
    /** Optional for historical snapshots, which were all candidate runs. */
    authoring: z.enum(['candidate', 'crystal']).optional(),
    /** Page roots a crystal-authoring run may currently write. */
    ownedRootIds: z.array(IdSchema).max(256).default([]),
    /** Server sequence of the last `PATCH_APPLIED`; null before the first one. */
    lastAppliedServerSequence: SequenceSchema.nullable().default(null),
    status: RunStatusSchema,
    fences: RunEventFencesSchema,
    snapshotSequence: SequenceSchema,
    durableEventHeadSequence: SequenceSchema,
    durableEventHeadHash: Sha256Schema,
    acknowledgedSequence: SequenceSchema,
    lastCheckpointSequence: SequenceSchema.nullable(),
    terminalSequence: SequenceSchema.nullable(),
    commitSequence: SequenceSchema.nullable(),
    activeCheckpoint: ActiveCheckpointSchema.nullable(),
    candidateIds: z.array(IdSchema).max(256),
    pendingInteraction: PendingInteractionSchema.nullable(),
    rollback: RollbackSnapshotSchema.nullable(),
    /**
     * The commands the server will currently accept. The client intersects this
     * with local binding availability, which can only remove a command.
     */
    allowedCommands: z
      .array(RunCommandKindSchema)
      .max(RUN_COMMAND_KINDS.length),
    reviewArtifacts: ReviewArtifactRefsSchema.nullable(),
    authoritativeCommit: AuthoritativeCommitSchema.nullable(),
    outcome: RunOutcomeSchema.nullable(),
    capturedAt: z.string().datetime(),
  })
  .strict()
  .superRefine((snapshot, context) => {
    const cursorChecks: [string, number | null, number][] = [
      [
        'snapshotSequence',
        snapshot.snapshotSequence,
        snapshot.durableEventHeadSequence,
      ],
      [
        'acknowledgedSequence',
        snapshot.acknowledgedSequence,
        snapshot.durableEventHeadSequence,
      ],
      [
        'lastCheckpointSequence',
        snapshot.lastCheckpointSequence,
        snapshot.snapshotSequence,
      ],
      [
        'terminalSequence',
        snapshot.terminalSequence,
        snapshot.snapshotSequence,
      ],
      ['commitSequence', snapshot.commitSequence, snapshot.snapshotSequence],
    ];

    for (const [field, value, upperBound] of cursorChecks) {
      if (value !== null && value > upperBound) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [field],
          message: `${field} cannot exceed its durable upper bound`,
        });
      }
    }

    if ((snapshot.outcome === null) !== (snapshot.terminalSequence === null)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['terminalSequence'],
        message:
          'terminal outcome and terminal cursor must be present together',
      });
    }

    if (
      (snapshot.authoritativeCommit === null) !==
      (snapshot.commitSequence === null)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['commitSequence'],
        message:
          'authoritative commit identity and commit cursor must be present together',
      });
    }

    if (
      snapshot.commitSequence !== null &&
      snapshot.terminalSequence !== null &&
      snapshot.commitSequence >= snapshot.terminalSequence
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['commitSequence'],
        message:
          'authoritative commit observation must precede terminal outcome observation',
      });
    }

    if (snapshot.activeCheckpoint !== null) {
      const checkpoint = snapshot.activeCheckpoint;
      const application = checkpoint.liveApplication;
      if (
        application &&
        (application.runId !== snapshot.runId ||
          application.documentId !== snapshot.documentId ||
          application.branchId !== checkpoint.branchId ||
          application.checkpointId !== checkpoint.checkpointId ||
          application.checkpointHash !== checkpoint.checkpointHash)
      ) {
        context.addIssue({
          code: 'custom',
          path: ['activeCheckpoint', 'liveApplication'],
          message: 'live application does not match the checkpoint scope',
        });
      }
      if (
        snapshot.fences.checkpointHash !== checkpoint.checkpointHash ||
        snapshot.fences.candidateId !== checkpoint.candidateId ||
        snapshot.fences.candidateHash !== checkpoint.candidateHash
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['activeCheckpoint'],
          message: 'active checkpoint identity must match the snapshot fences',
        });
      }
    }

    if (snapshot.outcome !== null) {
      const outcome = snapshot.outcome;

      if (
        snapshot.fences.outcomeId !== outcome.outcomeId ||
        snapshot.fences.outcomeHash !== outcome.outcomeHash
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['fences', 'outcomeId'],
          message: 'terminal outcome identity must match the snapshot fences',
        });
      }

      const canonicalChanged = outcome.derivedCanonicalVersionChanged === true;
      const liveChanged = outcome.code === 'LIVE_APPLIED';
      if (
        liveChanged &&
        outcome.canonicalVersionTruth.application.documentId !==
          snapshot.documentId
      ) {
        context.addIssue({
          code: 'custom',
          path: ['outcome'],
          message: 'live application belongs to another document',
        });
      }
      // Live and crystal runs write incrementally, so neither names one
      // authoritative commit even though the canonical version changed.
      const appliedIncrementally =
        liveChanged || outcome.code === 'CRYSTAL_APPLIED';
      if (
        (appliedIncrementally && snapshot.authoritativeCommit !== null) ||
        (!appliedIncrementally &&
          canonicalChanged !== (snapshot.authoritativeCommit !== null))
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['authoritativeCommit'],
          message:
            'authoritative commit presence must equal the terminal canonical-version truth',
        });
      }

      if (
        canonicalChanged &&
        snapshot.authoritativeCommit !== null &&
        'commitId' in outcome.canonicalVersionTruth
      ) {
        const truth = outcome.canonicalVersionTruth;
        const commit = snapshot.authoritativeCommit;
        if (
          commit.commitId !== truth.commitId ||
          commit.resultVersionId !== truth.versionId ||
          commit.persistenceReceiptId !== truth.persistenceReceiptId ||
          commit.canonicalDocumentHash !== truth.contentHash ||
          commit.authoritativeCommitHash !== truth.authoritativeCommitHash
        ) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['authoritativeCommit'],
            message:
              'authoritative commit identity must equal terminal canonical truth',
          });
        }

        if (
          outcome.code === 'COMMITTED' &&
          outcome.payload.kind === 'DESIGN_COMMIT' &&
          commit.transactionId !== outcome.payload.transactionId
        ) {
          context.addIssue({
            code: z.ZodIssueCode.custom,
            path: ['authoritativeCommit', 'transactionId'],
            message: 'commit transaction must equal the committed outcome',
          });
        }
      }
    } else if (
      snapshot.fences.outcomeId !== null ||
      snapshot.fences.outcomeHash !== null
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fences', 'outcomeId'],
        message: 'nonterminal snapshots cannot carry terminal outcome fences',
      });
    }

    if (snapshot.authoritativeCommit !== null) {
      if (
        snapshot.fences.authoritativeCommitId !==
          snapshot.authoritativeCommit.commitId ||
        snapshot.fences.authoritativeCommitHash !==
          snapshot.authoritativeCommit.authoritativeCommitHash
      ) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['fences', 'authoritativeCommitId'],
          message:
            'authoritative commit identity must match the snapshot fences',
        });
      }
    } else if (
      snapshot.fences.authoritativeCommitId !== null ||
      snapshot.fences.authoritativeCommitHash !== null
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fences', 'authoritativeCommitId'],
        message: 'snapshots without a commit cannot carry commit fences',
      });
    }
  });

export const SemanticCheckpointManifestSchema = z
  .object({
    logicalPageId: IdSchema.optional(),
    schemaVersion: z.literal(1),
    runId: IdSchema,
    checkpointId: IdSchema,
    checkpointHash: Sha256Schema,
    candidateId: IdSchema,
    candidateHash: Sha256Schema,
    branchId: IdSchema,
    artifactId: IdSchema,
    artifactHash: Sha256Schema,
    placementHash: Sha256Schema,
    rendererCapabilityId: z.string().min(1).max(512),
    rootIds: z.array(IdSchema).min(1).max(10_000),
    dependencyHashes: z.array(Sha256Schema).max(100_000),
    validationHash: Sha256Schema,
    fences: RunEventFencesSchema,
    createdAt: z.string().datetime(),
  })
  .strict()
  .superRefine((manifest, context) => {
    if (
      manifest.fences.checkpointHash !== manifest.checkpointHash ||
      manifest.fences.candidateId !== manifest.candidateId ||
      manifest.fences.candidateHash !== manifest.candidateHash
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['fences'],
        message:
          'checkpoint manifest identity must match its complete fence bundle',
      });
    }
  });

const CheckpointResourceSchema = z
  .object({
    resourceId: IdSchema,
    contentHash: Sha256Schema,
    mediaType: z.string().min(1).max(255),
    byteLength: z.number().int().nonnegative().safe(),
  })
  .strict();

export const CheckpointArtifactSchema = z
  .object({
    schemaVersion: z.literal(1),
    manifest: SemanticCheckpointManifestSchema,
    /**
     * The bound is the engine's, not a number chosen here. Both sides of the
     * trust boundary hash this string with that same bound stated to the
     * canonical hasher, so a document this schema admits is one the receiver
     * can re-hash and verify. A wider promise here would be a checkpoint that
     * builds and then fails verification.
     */
    serializedDocument: z
      .string()
      .max(NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH),
    resources: z.array(CheckpointResourceSchema).max(100_000),
  })
  .strict();

export const StartRunInputSchema = RunRequestSchema;

export const RunAcceptedSchema = z
  .object({
    schemaVersion: z.literal(1),
    requestId: IdSchema,
    runId: IdSchema,
    acceptedAt: z.string().datetime(),
    snapshot: RunSnapshotSchema,
  })
  .strict()
  .superRefine((accepted, context) => {
    if (
      accepted.requestId !== accepted.snapshot.requestId ||
      accepted.runId !== accepted.snapshot.runId
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['snapshot'],
        message: 'accepted run identity must match its initial snapshot',
      });
    }
  });

export const CommandRunInputSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: IdSchema,
    command: RunCommandSchema,
  })
  .strict()
  .superRefine((input, context) => {
    if (input.runId !== input.command.runId) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['command', 'runId'],
        message:
          'command run identity must match its authenticated route input',
      });
    }
  });

const RejectedCommandReceiptSchema = z
  .object({
    code: z.enum(['STALE_FENCE', 'ILLEGAL_STATUS', 'UNAUTHORIZED', 'INVALID']),
    message: z.string().min(1).max(10_000),
  })
  .strict();

export const CommandReceiptSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: IdSchema,
    commandId: IdSchema,
    accepted: z.boolean(),
    eventId: IdSchema.nullable(),
    rejection: RejectedCommandReceiptSchema.nullable(),
    /**
     * Non-null exactly for an accepted post-terminal REQUEST_ROLLBACK: the new
     * rollback run this command created. The original run stays immutable.
     */
    linkedRunId: IdSchema.nullable(),
    fences: RunEventFencesSchema,
  })
  .strict()
  .superRefine((receipt, context) => {
    if (receipt.accepted === (receipt.rejection !== null)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['rejection'],
        message:
          'accepted receipts cannot carry rejection and rejected receipts must',
      });
    }
  });

export const ReadRunInputSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: IdSchema,
  })
  .strict();

export const AckRunEventsInputSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: IdSchema,
    acknowledgedSequence: SequenceSchema,
    eventId: IdSchema,
    eventHash: Sha256Schema,
  })
  .strict();

export const AckReceiptSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: IdSchema,
    acknowledgedSequence: SequenceSchema,
    durableEventHeadSequence: SequenceSchema,
    eventId: IdSchema,
    eventHash: Sha256Schema,
  })
  .strict()
  .superRefine((receipt, context) => {
    if (receipt.acknowledgedSequence > receipt.durableEventHeadSequence) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['acknowledgedSequence'],
        message: 'ACK cannot exceed the durable event head',
      });
    }
  });

export const ReadCheckpointInputSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: IdSchema,
    checkpointId: IdSchema,
    checkpointHash: Sha256Schema,
  })
  .strict();

/**
 * Read owner-scoped artifact bytes for one run.
 *
 * One route serves checkpoint resources and review bodies alike. The grant is
 * bound to the run, the artifact and its digest, and additionally to the
 * checkpoint when the artifact is a checkpoint resource.
 */
export const ReadRunArtifactInputSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: IdSchema,
    artifactId: IdSchema,
    artifactHash: Sha256Schema,
    checkpointId: IdSchema.nullable(),
  })
  .strict();

export const RunArtifactBytesSchema = z
  .object({
    schemaVersion: z.literal(1),
    artifactId: IdSchema,
    artifactHash: Sha256Schema,
    schemaId: z.string().min(1).max(512),
    mediaType: z.string().min(1).max(255),
    byteLength: z.number().int().nonnegative().safe(),
    /** Base64 payload; the caller verifies the digest again after transport. */
    body: z.string().max(100_000_000),
  })
  .strict();

export const StreamRunEventsInputSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: IdSchema,
    afterSequence: SequenceSchema,
    connectionId: IdSchema,
  })
  .strict();

export const LocateResumableRunInputSchema = z
  .object({
    schemaVersion: z.literal(1),
    workspaceId: IdSchema,
    documentId: IdSchema,
  })
  .strict();

const ActionableReasonSchema = z.enum([
  'CANONICAL_HANDOFF_PENDING',
  'TERMINAL_DELIVERY_UNREAD',
  'ROLLBACK_ELIGIBLE',
]);

const ResumableRunRecordFields = {
  runId: IdSchema,
  requestId: IdSchema,
  workspaceId: IdSchema,
  documentId: IdSchema,
  snapshot: RunSnapshotSchema,
  durableEventHeadSequence: SequenceSchema,
  durableEventHeadHash: Sha256Schema,
  acknowledgedSequence: SequenceSchema,
  authoritativeCommit: AuthoritativeCommitSchema.nullable(),
  retainedFrom: z.string().datetime(),
  retentionExpiresAt: z.string().datetime(),
};

const ActiveResumableRunRecordSchema = z
  .object({
    kind: z.literal('ACTIVE'),
    ...ResumableRunRecordFields,
    actionableReasons: z.array(ActionableReasonSchema).max(0),
  })
  .strict();

const RecentActionableRunRecordSchema = z
  .object({
    kind: z.literal('RECENT_ACTIONABLE'),
    ...ResumableRunRecordFields,
    actionableReasons: z.array(ActionableReasonSchema).min(1).max(3),
  })
  .strict();

const ResumableRunRecordSchema = z
  .discriminatedUnion('kind', [
    ActiveResumableRunRecordSchema,
    RecentActionableRunRecordSchema,
  ])
  .superRefine((record, context) => {
    if (
      record.runId !== record.snapshot.runId ||
      record.requestId !== record.snapshot.requestId ||
      record.workspaceId !== record.snapshot.workspaceId ||
      record.documentId !== record.snapshot.documentId
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['snapshot'],
        message: 'resumable scope and run identity must match its snapshot',
      });
    }

    if (
      record.durableEventHeadSequence !==
        record.snapshot.durableEventHeadSequence ||
      record.durableEventHeadHash !== record.snapshot.durableEventHeadHash ||
      record.acknowledgedSequence !== record.snapshot.acknowledgedSequence
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['durableEventHeadSequence'],
        message:
          'locator cursors must match the authoritative snapshot cursors',
      });
    }

    const snapshotCommit = record.snapshot.authoritativeCommit;
    if (
      JSON.stringify(record.authoritativeCommit) !==
      JSON.stringify(snapshotCommit)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['authoritativeCommit'],
        message:
          'locator commit identity must match the authoritative snapshot',
      });
    }

    if (
      record.kind === 'ACTIVE' &&
      (record.snapshot.outcome !== null ||
        record.snapshot.terminalSequence !== null)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['snapshot', 'outcome'],
        message: 'active resumable records must be nonterminal',
      });
    }

    if (
      record.kind === 'RECENT_ACTIONABLE' &&
      (record.snapshot.outcome === null ||
        record.snapshot.terminalSequence === null)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['snapshot', 'outcome'],
        message: 'recent actionable records must be terminal',
      });
    }

    const retainedFromMs = Date.parse(record.retainedFrom);
    const retentionExpiresAtMs = Date.parse(record.retentionExpiresAt);
    const maxRetentionMs = 30 * 24 * 60 * 60 * 1_000;
    if (
      retentionExpiresAtMs <= retainedFromMs ||
      retentionExpiresAtMs - retainedFromMs > maxRetentionMs
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['retentionExpiresAt'],
        message: 'resumable retention must be positive and bounded to 30 days',
      });
    }
  });

const NoResumableRunSchema = z
  .object({
    kind: z.literal('NONE'),
    schemaVersion: z.literal(1),
  })
  .strict();

const FoundResumableRunSchema = z
  .object({
    kind: z.literal('FOUND'),
    schemaVersion: z.literal(1),
    record: ResumableRunRecordSchema,
  })
  .strict();

export const ResumableRunLocatorResultSchema = z.discriminatedUnion('kind', [
  NoResumableRunSchema,
  FoundResumableRunSchema,
]);

export type AuthoritativeCommitV1 = z.infer<typeof AuthoritativeCommitSchema>;
export type PendingInteractionV1 = z.infer<typeof PendingInteractionSchema>;
export type RollbackSnapshotV1 = z.infer<typeof RollbackSnapshotSchema>;
export type RunSnapshotV1 = z.infer<typeof RunSnapshotSchema>;
export type SemanticCheckpointManifestV1 = z.infer<
  typeof SemanticCheckpointManifestSchema
>;
export type CheckpointArtifactV1 = z.infer<typeof CheckpointArtifactSchema>;
export type StartRunInputV1 = z.infer<typeof StartRunInputSchema>;
export type RunAcceptedV1 = z.infer<typeof RunAcceptedSchema>;
export type CommandRunInputV1 = z.infer<typeof CommandRunInputSchema>;
export type CommandReceiptV1 = z.infer<typeof CommandReceiptSchema>;
export type ReadRunInputV1 = z.infer<typeof ReadRunInputSchema>;
export type AckRunEventsInputV1 = z.infer<typeof AckRunEventsInputSchema>;
export type AckReceiptV1 = z.infer<typeof AckReceiptSchema>;
export type ReadCheckpointInputV1 = z.infer<typeof ReadCheckpointInputSchema>;
export type StreamRunEventsInputV1 = z.infer<typeof StreamRunEventsInputSchema>;
export type LocateResumableRunInputV1 = z.infer<
  typeof LocateResumableRunInputSchema
>;
export type ResumableRunLocatorResultV1 = z.infer<
  typeof ResumableRunLocatorResultSchema
>;

export type ActiveCheckpointV1 = z.infer<typeof ActiveCheckpointSchema>;
export type ReadRunArtifactInputV1 = z.infer<typeof ReadRunArtifactInputSchema>;
export type RunArtifactBytesV1 = z.infer<typeof RunArtifactBytesSchema>;
