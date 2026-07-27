import { oc } from '@orpc/contract'
import { z } from 'zod'
import { FrontierRunProjectionSchema } from './projection'
import {
  FrontierArtifactKindSchema,
  OwnerScopedArtifactRefSchema,
  ownerScopedArtifactRefSchema,
} from './artifact-ref'

export const startFrontierRunContract = oc
  .input(
    z
      .object({
        runId: z.string().min(1),
        tenantId: z.string().min(1),
        workspaceId: z.string().min(1),
        ownerId: z.string().min(1),
        idempotencyKey: z.string().min(1),
        taskRef: ownerScopedArtifactRefSchema('frontier-task'),
        contextRef: ownerScopedArtifactRefSchema('frontier-context'),
        finalGenerationPathManifestHash: z.string().min(1),
        policyHash: z.string().min(1),
        maxCostUsd: z.number().finite().positive(),
        deadlineAt: z.string().datetime(),
      })
      .strict(),
  )
  .output(FrontierRunProjectionSchema)

export const getFrontierRunContract = oc
  .input(z.object({ runId: z.string().min(1) }).strict())
  .output(FrontierRunProjectionSchema)

export const cancelFrontierRunContract = oc
  .input(z.object({ runId: z.string().min(1) }).strict())
  .output(FrontierRunProjectionSchema)

export const readRunArtifactContract = oc
  .input(
    z
      .object({
        runId: z.string().min(1),
        artifactId: z.string().min(1),
        expectedKind: FrontierArtifactKindSchema,
        purpose: z.enum(['read', 'preview', 'commit']).default('read'),
        taskTargetWorkspaceId: z.string().min(1).optional(),
      })
      .strict(),
  )
  .output(OwnerScopedArtifactRefSchema)

export const frontierRunContract = {
  start: startFrontierRunContract,
  get: getFrontierRunContract,
  cancel: cancelFrontierRunContract,
  readArtifact: readRunArtifactContract,
}
