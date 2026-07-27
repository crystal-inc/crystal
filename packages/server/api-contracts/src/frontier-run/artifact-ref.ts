import { z } from 'zod'

/**
 * Every durable artifact kind a frontier run can reference (§10.7). The list is CLOSED — a new kind
 * is a schema change, never an ad-hoc string, because artifact dereference authorization matches on
 * `kind` exactly (§10.8: "Possession of an artifact ID or a matching `ownerId` alone never
 * authorizes a read.").
 */
export const FRONTIER_ARTIFACT_KINDS = [
  'frontier-task',
  'frontier-context',
  'frontier-plan',
  'frontier-candidate',
  'portfolio-comparison',
  'portfolio-decision',
  'candidate-commit-capability',
  'candidate-commit-receipt',
  'candidate-source',
  'candidate-source-repair',
  'layout-skeleton',
  'candidate-operations',
  'candidate-placement-binding',
  'candidate-steering',
  'copy-risk-policy',
  'copy-risk-rights-manifest',
  'copy-risk-source-evidence',
  'copy-risk-source-result',
  'copy-risk-family-result',
  'copy-risk-review-assignment',
  'copy-risk-review-attestation',
  'copy-risk-evidence',
  'copy-risk-decision',
  'professional-readiness-decision',
  'native-snapshot',
  'native-resources',
  'source-map',
  'decision-manifest',
  'dependency-read-set',
  'canonical-render',
  'contextual-render',
  'diversity-embedding',
  'native-candidate-patch',
] as const

export const FrontierArtifactKindSchema = z.enum(FRONTIER_ARTIFACT_KINDS)
export type FrontierArtifactKindV1 = z.infer<typeof FrontierArtifactKindSchema>

/**
 * Digest format matches the one `@repo/engine`'s native scene resource bundle already uses, so a
 * hash produced there can be carried here without re-encoding.
 */
export const ArtifactDigestSchema = z
  .string()
  .regex(/^sha256:[a-f0-9]{64}$/, 'expected a `sha256:<64 hex>` digest')

export const OwnerScopedArtifactRefSchema = z
  .object({
    tenantId: z.string().min(1),
    workspaceId: z.string().min(1),
    ownerId: z.string().min(1),
    runId: z.string().min(1),
    artifactId: z.string().min(1),
    kind: FrontierArtifactKindSchema,
    sha256: ArtifactDigestSchema,
    byteLength: z.number().int().nonnegative(),
    expiresAt: z.string().datetime(),
  })
  .strict()

export type OwnerScopedArtifactRefV1<
  K extends FrontierArtifactKindV1 = FrontierArtifactKindV1,
> = Omit<z.infer<typeof OwnerScopedArtifactRefSchema>, 'kind'> & {
  readonly kind: K
}

/** Narrow the ref schema to exactly one artifact kind (the typed-slot case in the projection). */
export function ownerScopedArtifactRefSchema<K extends FrontierArtifactKindV1>(
  kind: K,
) {
  return OwnerScopedArtifactRefSchema.extend({ kind: z.literal(kind) })
}
