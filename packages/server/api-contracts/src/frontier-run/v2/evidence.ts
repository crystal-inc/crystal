import { z } from 'zod';
import { IdSchema, Sha256Schema, VersionSchema } from './identity';

const EvidenceUseWithoutPurposeSchema = z
  .object({
    kind: z.enum(['INPUT_CONTEXT', 'DIRECTION', 'ELEMENT_TREATMENT']),
  })
  .strict();

const ExactReproductionEvidenceUseSchema = z
  .object({
    kind: z.literal('EXACT_REPRODUCTION'),
    policyPurpose: z.string().min(1).max(2_000),
  })
  .strict();

export const EvidenceIntendedUseSchema = z.union([
  EvidenceUseWithoutPurposeSchema,
  ExactReproductionEvidenceUseSchema,
]);

export const PrepareEvidenceUploadInputSchema = z
  .object({
    schemaVersion: z.literal(1),
    requestId: IdSchema,
    workspaceId: IdSchema,
    /**
     * The document the upload is scoped to. Membership authority is keyed by
     * document, so the server resolves tenant and workspace from this rather
     * than trusting the claimed workspace alone.
     */
    documentId: IdSchema,
    claimedSha256: Sha256Schema,
    mediaType: z.string().min(1).max(255),
    byteLength: z.number().int().positive().safe(),
    displayName: z.string().min(1).max(1_024),
    intendedUse: EvidenceIntendedUseSchema,
  })
  .strict();

const RequiredUploadHeaderSchema = z
  .object({
    name: z.string().min(1).max(255),
    value: z.string().max(8_192),
  })
  .strict();

export const EvidenceUploadGrantSchema =
  PrepareEvidenceUploadInputSchema.extend({
    grantId: IdSchema,
    uploadUrl: z.string().url(),
    method: z.literal('PUT'),
    requiredHeaders: z.array(RequiredUploadHeaderSchema).max(32),
    expiresAt: z.string().datetime(),
  }).strict();

export const CompleteEvidenceUploadInputSchema = z
  .object({
    schemaVersion: z.literal(1),
    grantId: IdSchema,
    requestId: IdSchema,
    workspaceId: IdSchema,
    documentId: IdSchema,
  })
  .strict();

const EvidenceOwnerScopeSchema = z
  .object({
    requestId: IdSchema,
    workspaceId: IdSchema,
    documentId: IdSchema,
  })
  .strict();

const EvidencePolicyBindingSchema = z
  .object({
    policyVersion: VersionSchema,
    policyHash: Sha256Schema,
  })
  .strict();

const ImmutableEvidenceArtifactSchema = z
  .object({
    artifactId: IdSchema,
    artifactVersion: z.literal(1),
    contentHash: Sha256Schema,
  })
  .strict();

export const RequestEvidenceRefSchema = z
  .object({
    schemaVersion: z.literal(1),
    evidenceId: IdSchema,
    ownerScope: EvidenceOwnerScopeSchema,
    sha256: Sha256Schema,
    mediaType: z.string().min(1).max(255),
    byteLength: z.number().int().positive().safe(),
    displayName: z.string().min(1).max(1_024),
    intendedUse: EvidenceIntendedUseSchema,
    policyBinding: EvidencePolicyBindingSchema,
    artifact: ImmutableEvidenceArtifactSchema,
  })
  .strict()
  .superRefine((evidence, context) => {
    if (evidence.sha256 !== evidence.artifact.contentHash) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['artifact', 'contentHash'],
        message: 'artifact contentHash must equal the verified evidence digest',
      });
    }
  });

export type EvidenceIntendedUseV1 = z.infer<typeof EvidenceIntendedUseSchema>;
export type PrepareEvidenceUploadInputV1 = z.infer<
  typeof PrepareEvidenceUploadInputSchema
>;
export type EvidenceUploadGrantV1 = z.infer<typeof EvidenceUploadGrantSchema>;
export type CompleteEvidenceUploadInputV1 = z.infer<
  typeof CompleteEvidenceUploadInputSchema
>;
export type RequestEvidenceRefV1 = z.infer<typeof RequestEvidenceRefSchema>;
