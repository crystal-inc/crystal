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
  })
  .strict()
  .superRefine((fences, context) => {
    if ((fences.candidateId === null) !== (fences.candidateHash === null)) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['candidateHash'],
        message: 'candidateId and candidateHash must be present together',
      });
    }
  });

export type IdV1 = z.infer<typeof IdSchema>;
export type Sha256V1 = z.infer<typeof Sha256Schema>;
export type ActorRefV1 = z.infer<typeof ActorRefSchema>;
export type RunEventFencesV1 = z.infer<typeof RunEventFencesSchema>;
