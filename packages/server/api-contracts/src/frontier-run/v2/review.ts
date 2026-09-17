import { z } from 'zod';
import { IdSchema, Sha256Schema } from './identity';

/**
 * An immutable, content-addressed reference to one review artifact body.
 *
 * The bytes are fetched through the authenticated artifact read; the snapshot
 * and the review event publish only this identity, so a client can neither
 * infer a review fact nor read one it was not granted.
 */
const ReviewArtifactRefSchema = z
  .object({
    artifactId: IdSchema,
    artifactHash: Sha256Schema,
    schemaId: z.string().min(1).max(512),
  })
  .strict();

/**
 * The complete review surface the product may render.
 *
 * Category references are present only for actual artifacts. Approval requires
 * the verified complete review and its exact candidate, evaluation and transaction
 * binding; missing optional categories never become synthetic review facts.
 */
export const ReviewArtifactRefsSchema = z
  .object({
    schemaVersion: z.literal(1),
    completeReviewRef: ReviewArtifactRefSchema.optional(),
    previewSceneRef: ReviewArtifactRefSchema.optional(),
    directionsRef: ReviewArtifactRefSchema.nullable(),
    semanticDiffRef: ReviewArtifactRefSchema.nullable(),
    dependencyClosureRef: ReviewArtifactRefSchema.nullable(),
    validationVectorRef: ReviewArtifactRefSchema.nullable(),
    affectedScopeRef: ReviewArtifactRefSchema.nullable(),
    provenanceRef: ReviewArtifactRefSchema.nullable(),
    budgetRef: ReviewArtifactRefSchema.nullable(),
  })
  .strict();

export type ReviewArtifactRefV1 = z.infer<typeof ReviewArtifactRefSchema>;
export type ReviewArtifactRefsV1 = z.infer<typeof ReviewArtifactRefsSchema>;

export * from './review-artifact';
