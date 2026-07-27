import { hashCanonicalJsonValue } from '@repo/engine/serialization'
import type {
  ContextDegradationV1,
  FrontierOutcomeReasonV1,
  FrontierPaidBranchV1,
  OwnerScopedArtifactRefV1,
} from '@repo/api-contracts'

/**
 * The append-only event stream behind a frontier run (§10.8:2025–2026). The projection is a pure
 * fold over this union, so a run's entire history is replayable and nothing is stored twice.
 *
 * Every event carries `runId` and an ISO `at`. Cost fields are USD at the boundary; the reducer
 * converts through `domain/money.ts`.
 */

type BranchIdentity = {
  readonly runId: string
  readonly at: string
  readonly branchId: string
}

export type FrontierRunEventV1 =
  | {
      readonly type: 'run-started'
      readonly at: string
      readonly runId: string
      readonly tenantId: string
      readonly workspaceId: string
      readonly ownerId: string
      readonly idempotencyKey: string
      readonly taskRef: OwnerScopedArtifactRefV1<'frontier-task'>
      readonly contextRef: OwnerScopedArtifactRefV1<'frontier-context'>
      readonly finalGenerationPathManifestHash: string
      readonly policyHash: string
      readonly maxCostUsd: number
      readonly deadlineAt: string
    }
  | ({
      readonly type: 'branch-reserved'
      readonly branch: Extract<FrontierPaidBranchV1, { state: 'reserved' }>
    } & BranchIdentity)
  | ({ readonly type: 'branch-started' } & BranchIdentity)
  | ({
      readonly type: 'branch-succeeded'
      readonly settledCostUsd: number
      readonly artifactRefs: readonly OwnerScopedArtifactRefV1[]
    } & BranchIdentity)
  | ({
      readonly type: 'branch-failed'
      readonly settledCostUsd: number
      readonly reason: FrontierOutcomeReasonV1
    } & BranchIdentity)
  | ({
      readonly type: 'branch-cancelled'
      readonly settledCostUsd: number
      readonly reason: FrontierOutcomeReasonV1
    } & BranchIdentity)
  | ({
      readonly type: 'branch-outcome-unknown'
      readonly providerRequestId: string | null
    } & BranchIdentity)
  | ({
      readonly type: 'branch-reconciled'
      readonly settledCostUsd: number
      readonly resolution:
        | { readonly kind: 'success' }
        | {
            readonly kind: 'known-failure'
            readonly reason: FrontierOutcomeReasonV1
          }
    } & BranchIdentity)
  | {
      readonly type: 'context-epoch-advanced'
      readonly at: string
      readonly runId: string
      readonly contextRef: OwnerScopedArtifactRefV1<'frontier-context'>
    }
  | {
      readonly type: 'context-required'
      readonly at: string
      readonly runId: string
      readonly degradation: ContextDegradationV1
    }
  | {
      readonly type: 'cancellation-requested'
      readonly at: string
      readonly runId: string
    }
  | {
      readonly type: 'plan-durably-succeeded'
      readonly at: string
      readonly runId: string
      readonly planRef: OwnerScopedArtifactRefV1<'frontier-plan'>
    }
  | {
      readonly type: 'portfolio-recommended'
      readonly at: string
      readonly runId: string
      readonly decisionRef: OwnerScopedArtifactRefV1<'portfolio-decision'>
      readonly candidateRefs: readonly OwnerScopedArtifactRefV1<'frontier-candidate'>[]
      readonly comparisonRefs: readonly OwnerScopedArtifactRefV1<'portfolio-comparison'>[]
    }
  | {
      readonly type: 'acceptance-recorded'
      readonly at: string
      readonly runId: string
      readonly decisionRef: OwnerScopedArtifactRefV1<'portfolio-decision'>
    }
  | {
      readonly type: 'run-terminated'
      readonly at: string
      readonly runId: string
      readonly outcome:
        | { readonly kind: 'succeeded' }
        | {
            readonly kind: 'partial'
            readonly reason: FrontierOutcomeReasonV1
          }
        | { readonly kind: 'failed'; readonly reason: FrontierOutcomeReasonV1 }
        | {
            readonly kind: 'cancelled'
            readonly reason: FrontierOutcomeReasonV1
          }
    }

export type FrontierRunEventTypeV1 = FrontierRunEventV1['type']

/** The head hash of an empty stream. A CAS append against a fresh run compares against this. */
export const GENESIS_EVENT_HASH = hashCanonicalJsonValue({
  frontierRunEventChain: 'genesis',
})

/**
 * Chain one event onto a head. Canonicalization comes from `@repo/engine/serialization`, so key
 * insertion order cannot change a hash and the backend has exactly one canonicalizer.
 */
export function hashEvent(
  previousHash: string,
  event: FrontierRunEventV1,
): string {
  return hashCanonicalJsonValue({ previousHash, event })
}

export function hashEventChain(
  events: readonly FrontierRunEventV1[],
): string {
  return events.reduce<string>(
    (head, event) => hashEvent(head, event),
    GENESIS_EVENT_HASH,
  )
}
