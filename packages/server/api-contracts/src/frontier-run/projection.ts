import { z } from 'zod'
import { ownerScopedArtifactRefSchema } from './artifact-ref'
import { FrontierRunLedgerSchema } from './ledger'
import { FrontierPaidBranchSchema } from './paid-branch'
import { FrontierRunStateSchema } from './run-state'

/**
 * The CAS-published projection over the run's append-only event stream (§10.8:2029–2056).
 *
 * `revision` + `eventHeadHash` are the compare-and-swap pair: "Projection publication is
 * compare-and-swap on `revision` plus `eventHeadHash`, so concurrent branch completion,
 * cancellation, and acceptance cannot lose events" (§10.8:2225–2226).
 */
export const FrontierRunProjectionSchema = z
  .object({
    schemaVersion: z.literal(1),
    runId: z.string().min(1),
    revision: z.number().int().nonnegative(),
    eventHeadHash: z.string().min(1),
    previousProjectionHash: z.string().min(1).nullable(),
    tenantId: z.string().min(1),
    workspaceId: z.string().min(1),
    ownerId: z.string().min(1),
    idempotencyKey: z.string().min(1),
    taskRef: ownerScopedArtifactRefSchema('frontier-task'),
    contextRevisionRefs: z.array(
      ownerScopedArtifactRefSchema('frontier-context'),
    ),
    activePortfolioContextRef: ownerScopedArtifactRefSchema('frontier-context'),
    portfolioContextEpoch: z.number().int().nonnegative(),
    finalGenerationPathManifestHash: z.string().min(1),
    policyHash: z.string().min(1),
    state: FrontierRunStateSchema,
    branches: z.array(FrontierPaidBranchSchema),
    candidateRefs: z.array(ownerScopedArtifactRefSchema('frontier-candidate')),
    comparisonRefs: z.array(
      ownerScopedArtifactRefSchema('portfolio-comparison'),
    ),
    portfolioRecommendationRef: ownerScopedArtifactRefSchema(
      'portfolio-decision',
    ).nullable(),
    acceptanceDecisionRefs: z.array(
      ownerScopedArtifactRefSchema('portfolio-decision'),
    ),
    ledger: FrontierRunLedgerSchema,
  })
  .strict()

export type FrontierRunProjectionV1 = z.infer<
  typeof FrontierRunProjectionSchema
>
