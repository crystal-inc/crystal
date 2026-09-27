import { z } from 'zod';
import { IdSchema, Sha256Schema } from './identity';

export const RUN_REVIEW_ARTIFACT_SCHEMA_ID = 'design-run-review.v1' as const;
const text = z.string().max(20_000);
const ids = z.array(IdSchema).max(10_000);
const operationKind = z.enum([
  'INSERT',
  'UPDATE',
  'MOVE',
  'DELETE',
  'RESOURCE_WRITE',
]);

export const RunReviewBindingSchema = z
  .object({
    runId: IdSchema,
    candidateId: IdSchema,
    candidateHash: Sha256Schema,
    evaluationId: IdSchema,
    evaluationHash: Sha256Schema,
    transactionHash: Sha256Schema,
  })
  .strict();

/** Actual applicable review evidence. Optional sections are omitted, never filled with invented facts. */
export const RunReviewDataSchema = z
  .object({
    preview: z
      .object({
        sceneSnapshotRef: z
          .object({
            artifactId: IdSchema,
            artifactHash: Sha256Schema,
            schemaId: z.literal('design-agent.decision-scene.v1'),
          })
          .strict(),
        previewHash: Sha256Schema,
        logicalPageId: IdSchema.optional(),
      })
      .strict()
      .optional(),
    manualRequirements: z
      .array(z.object({ requirementId: IdSchema, description: text }).strict())
      .max(1_000)
      .optional(),
    semanticDiff: z
      .array(
        z
          .object({
            operationId: IdSchema,
            operationKind,
            target: text,
            summary: text,
          })
          .strict(),
      )
      .min(1)
      .max(10_000),
    scope: z
      .object({ affectedEntityIds: ids, protectedEntityIds: ids })
      .strict(),
    validation: z
      .array(
        z
          .object({
            construct: text,
            status: z.enum([
              'PASS',
              'FAIL',
              'UNKNOWN',
              'ERROR',
              'MANUAL_REVIEW',
            ]),
            detail: text,
          })
          .strict(),
      )
      .min(1)
      .max(1_000),
    provenance: z
      .array(
        z
          .object({
            referenceId: IdSchema,
            use: text,
            status: z.enum(['VERIFIED', 'UNCERTAIN', 'UNKNOWN']),
            sourceUrl: z.string().url().optional(),
          })
          .strict(),
      )
      .max(1_000),
    budget: z.discriminatedUnion('status', [
      z
        .object({
          status: z.literal('KNOWN'),
          currency: text,
          budget: text,
          spent: text,
        })
        .strict(),
      z.object({ status: z.literal('UNKNOWN'), reason: text }).strict(),
    ]),
    directionAxes: z
      .array(
        z
          .object({
            name: text,
            candidateValues: z.array(
              z.object({ candidateId: IdSchema, value: text }).strict(),
            ),
          })
          .strict(),
      )
      .optional(),
    candidateDifferences: z
      .array(z.object({ candidateId: IdSchema, summary: text }).strict())
      .optional(),
    approval: z
      .object({
        grantId: IdSchema.optional(),
        approvalId: IdSchema,
        approvalHash: Sha256Schema,
        evaluationId: IdSchema,
        evaluationHash: Sha256Schema,
        transactionHash: Sha256Schema,
        expiresAt: z.string().datetime(),
        authority: z.enum(['CURRENT', 'EXPIRED', 'REVOKED', 'UNKNOWN']),
        limitOptions: z.array(
          z
            .object({
              label: text,
              limitedTransactionHash: Sha256Schema,
              allowedEntityIds: ids,
              deniedOperationKinds: z.array(operationKind),
            })
            .strict(),
        ),
      })
      .strict()
      .optional(),
    advisoryAestheticEvidence: z
      .array(
        z
          .object({
            evidenceId: IdSchema,
            label: text,
            status: z.enum(['UNCERTAIN', 'UNKNOWN']),
            detail: text,
          })
          .strict(),
      )
      .optional(),
    partialAcceptance: z
      .object({
        operations: z.array(
          z
            .object({ operationId: IdSchema, label: text, dependencyIds: ids })
            .strict(),
        ),
        exactPatches: z.array(
          z
            .object({ operationIds: ids, acceptedPatchHash: Sha256Schema })
            .strict(),
        ),
      })
      .strict()
      .optional(),
    conflict: z
      .object({
        classification: text,
        liveEntityIds: ids,
        candidateEntityIds: ids,
        overlappingEntityIds: ids,
        preservedChangeSummaries: z.array(text),
        allowedResolutions: z.array(
          z.enum(['USE_REBASED_CANDIDATE', 'KEEP_CANONICAL', 'ABANDON_RUN']),
        ),
        rebasedCandidateId: IdSchema.optional(),
        rebasedCandidateHash: Sha256Schema.optional(),
      })
      .strict()
      .optional(),
    rollbackEligibleEntityIds: ids.optional(),
  })
  .strict();

export const RunReviewArtifactSchema = z
  .object({
    schemaVersion: z.literal(1),
    binding: RunReviewBindingSchema,
    review: RunReviewDataSchema,
  })
  .strict();
export type RunReviewArtifactV1 = z.infer<typeof RunReviewArtifactSchema>;
export type RunReviewBindingV1 = z.infer<typeof RunReviewBindingSchema>;
export type RunReviewDataV1 = z.infer<typeof RunReviewDataSchema>;
