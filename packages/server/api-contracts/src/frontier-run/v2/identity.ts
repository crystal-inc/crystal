import { z } from 'zod';

export const IdSchema = z.string().min(1).max(512);

export const Sha256Schema = z
  .string()
  .regex(/^sha256:[a-f0-9]{64}$/, 'expected a sha256 digest');

export const SequenceSchema = z.number().int().nonnegative().safe();
export const VersionSchema = z.number().int().nonnegative().safe();

export const ActorRefSchema = z
  .object({
    actorId: IdSchema,
    principalId: IdSchema,
    workspaceId: IdSchema,
  })
  .strict();

export const RunEventFencesSchema = z
  .object({
    runEpoch: VersionSchema,
    intentRevision: VersionSchema,
    intentRevisionId: IdSchema,
    intentHash: Sha256Schema,
    cancelEpoch: VersionSchema,
    baseDocumentVersion: VersionSchema,
    baseDocumentHash: Sha256Schema,
    contextProfileHash: Sha256Schema,
    policyVersion: VersionSchema,
    policyHash: Sha256Schema,
    branchVersion: VersionSchema,
    leaseGeneration: VersionSchema,
    checkpointHash: Sha256Schema.nullable(),
    candidateId: IdSchema.nullable(),
    candidateHash: Sha256Schema.nullable(),
    evaluationId: IdSchema.nullable(),
    evaluationHash: Sha256Schema.nullable(),
    approvalId: IdSchema.nullable(),
    approvalHash: Sha256Schema.nullable(),
    conflictId: IdSchema.nullable(),
    conflictHash: Sha256Schema.nullable(),
    authoritativeCommitId: IdSchema.nullable(),
    authoritativeCommitHash: Sha256Schema.nullable(),
    rollbackResultId: IdSchema.nullable(),
    rollbackResultHash: Sha256Schema.nullable(),
    outcomeId: IdSchema.nullable(),
    outcomeHash: Sha256Schema.nullable(),
  })
  .strict()
  .superRefine((fences, context) => {
    const identityPairs = [
      ['candidateId', 'candidateHash'],
      ['evaluationId', 'evaluationHash'],
      ['approvalId', 'approvalHash'],
      ['conflictId', 'conflictHash'],
      ['authoritativeCommitId', 'authoritativeCommitHash'],
      ['rollbackResultId', 'rollbackResultHash'],
      ['outcomeId', 'outcomeHash'],
    ] as const;

    for (const [idField, hashField] of identityPairs) {
      if ((fences[idField] === null) !== (fences[hashField] === null)) {
        context.addIssue({
          code: z.ZodIssueCode.custom,
          path: [hashField],
          message: `${idField} and ${hashField} must be present together`,
        });
      }
    }
  });

export type IdV1 = z.infer<typeof IdSchema>;
export type Sha256V1 = z.infer<typeof Sha256Schema>;
export type ActorRefV1 = z.infer<typeof ActorRefSchema>;
export type RunEventFencesV1 = z.infer<typeof RunEventFencesSchema>;

/**
 * How long a user's brief may be, in characters.
 *
 * Not a product preference — it is the longest string every design-run artifact
 * can actually be persisted with. The backend hashes each artifact through a
 * canonical JSON encoder that refuses a string past its own ceiling, and this
 * bound is that ceiling. Promising more here would accept a request the system
 * cannot store, and the refusal would land mid-acceptance as an unnamed throw
 * from a hashing utility rather than here, on a named field.
 *
 * This package deliberately does not depend on the backend's utility package,
 * so the agreement is pinned by a test on the server, where both are visible.
 */
export const MAX_USER_TEXT_LENGTH = 16_384;
