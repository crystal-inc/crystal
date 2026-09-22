import { z } from 'zod';
import { IdSchema, Sha256Schema, VersionSchema } from './identity';

export const CHECKPOINT_OBSERVATION_LIMITS = Object.freeze({
  maxPixels: 4_000_000,
  maxBytes: 2_097_152,
  maxMs: 8_000,
  maxAxis: 2_000,
});
export const CheckpointObservationRequestSchema = z
  .object({
    runId: IdSchema,
    checkpointHash: Sha256Schema,
    documentId: IdSchema,
    logicalPageId: IdSchema,
    artifactId: IdSchema,
    scopeId: IdSchema,
    intentRevision: VersionSchema,
    cancelEpoch: VersionSchema,
    deadlineAtMs: z.number().int().nonnegative().safe(),
  })
  .strict();
export const CheckpointObservationUnavailableSchema = z
  .object({
    status: z.literal('UNAVAILABLE'),
    reason: z.enum([
      'NO_RENDERER',
      'STALE_CHECKPOINT',
      'CAPTURE_TIMEOUT',
      'LIMIT_EXCEEDED',
      'CAPTURE_FAILED',
      'CANCELLED',
      'PROVIDER_UNSUPPORTED',
      'EGRESS_UNAVAILABLE',
      'CLIENT_UNAVAILABLE',
    ]),
  })
  .strict();
/** Metadata contains no document/owner identifiers or image bytes. */
export const CheckpointObservationAvailableSchema = z
  .object({
    status: z.literal('AVAILABLE'),
    artifactId: IdSchema,
    checkpointHash: Sha256Schema,
    scopeId: IdSchema,
    observationHash: Sha256Schema,
    mediaType: z.literal('image/png'),
    width: z.number().int().min(1).max(CHECKPOINT_OBSERVATION_LIMITS.maxAxis),
    height: z.number().int().min(1).max(CHECKPOINT_OBSERVATION_LIMITS.maxAxis),
    byteLength: z
      .number()
      .int()
      .min(33)
      .max(CHECKPOINT_OBSERVATION_LIMITS.maxBytes),
  })
  .strict();
export const CheckpointObservationSchema = z.discriminatedUnion('status', [
  CheckpointObservationAvailableSchema,
  CheckpointObservationUnavailableSchema,
]);
export const ReadCheckpointObservationsInputSchema = z
  .object({ runId: IdSchema })
  .strict();
export const PendingCheckpointObservationsSchema = z
  .array(CheckpointObservationRequestSchema)
  .max(8);
export const CompleteCheckpointObservationInputSchema = z
  .object({
    runId: IdSchema,
    artifactId: IdSchema,
    result: z.union([
      CheckpointObservationUnavailableSchema,
      z
        .object({
          status: z.literal('AVAILABLE'),
          body: z
            .string()
            .min(44)
            .max(Math.ceil(CHECKPOINT_OBSERVATION_LIMITS.maxBytes / 3) * 4)
            .regex(/^[A-Za-z0-9+/]+={0,2}$/),
        })
        .strict(),
    ]),
  })
  .strict();
export type CheckpointObservationRequestV1 = z.infer<
  typeof CheckpointObservationRequestSchema
>;
export type CheckpointObservationV1 = z.infer<
  typeof CheckpointObservationSchema
>;
export type CheckpointObservationAvailableV1 = z.infer<
  typeof CheckpointObservationAvailableSchema
>;
export type CompleteCheckpointObservationInputV1 = z.infer<
  typeof CompleteCheckpointObservationInputSchema
>;
