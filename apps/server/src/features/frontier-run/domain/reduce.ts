import type {
  FrontierPaidBranchV1,
  FrontierRunProjectionV1,
} from '../../../contracts/frontier-run'
import type { FrontierRunEventV1 } from './events'
import { hashEventChain } from './events'
import { InvalidRunTransitionError } from './frontier-run.errors'
import {
  moveReservationToUnknown,
  reconcileUnknownOnLedger,
  reserveOnLedger,
  settleOnLedger,
} from './ledger'
import { assertAggregateTerminalAllowed, unresolvedBranchIds } from './terminal'
import {
  assertRunTransitionAllowed,
  isRunTransitionAllowed,
} from './transitions'

/**
 * Fold the append-only stream into the published projection (§10.8). This is the aggregate: no
 * other module derives run state. Replaying the same events always yields the same projection,
 * which is what makes recovery "resumes only missing idempotent work" (§10.8:2248) implementable.
 *
 * `revision` is the number of events folded, so it is monotonic and derivable — a CAS comparison on
 * `revision` + `eventHeadHash` cannot pass against a stream that lost or reordered an event.
 */

function requireBranch(
  branches: readonly FrontierPaidBranchV1[],
  branchId: string,
): FrontierPaidBranchV1 {
  const branch = branches.find((candidate) => candidate.branchId === branchId)
  if (!branch) throw new InvalidRunTransitionError(`unknown branch ${branchId}`)
  return branch
}

function replaceBranch(
  branches: readonly FrontierPaidBranchV1[],
  next: FrontierPaidBranchV1,
): FrontierPaidBranchV1[] {
  return branches.map((branch) =>
    branch.branchId === next.branchId ? next : branch,
  )
}

/**
 * Attach the durable plan reference to whatever state the run is in (§10.8:2199–2200 — "`planRef`
 * remains null until the required plan branch durably succeeds").
 *
 * `queued` is the interesting case: the contract forbids it from carrying a `planRef` at all, and a
 * plan branch cannot durably succeed before any work ran, so the event both attaches the ref AND
 * settles the aggregate into `running`. A terminal state is immutable (§10.8:2211), so a late plan
 * event against one is a corrupt stream rather than a silent overwrite.
 */
function withPlanRef(
  state: FrontierRunProjectionV1['state'],
  planRef: NonNullable<FrontierRunProjectionV1['state']['planRef']>,
): FrontierRunProjectionV1['state'] {
  switch (state.kind) {
    case 'queued':
      assertRunTransitionAllowed('queued', 'running')
      return { kind: 'running', planRef }
    case 'running':
      return { kind: 'running', planRef }
    case 'cancelling':
      return { ...state, planRef }
    case 'needs-context':
      return { ...state, planRef }
    case 'outcome-unknown':
      return { ...state, planRef }
    case 'succeeded':
    case 'partial':
    case 'failed':
    case 'cancelled':
      throw new InvalidRunTransitionError(
        `cannot attach a plan reference to the terminal state ${state.kind}`,
      )
  }
}

/** Move the aggregate to `running` when work begins, unless it is already past that point. */
function toRunning(
  projection: FrontierRunProjectionV1,
): FrontierRunProjectionV1 {
  if (projection.state.kind === 'running') return projection
  assertRunTransitionAllowed(projection.state.kind, 'running')
  return {
    ...projection,
    state: { kind: 'running', planRef: projection.state.planRef ?? null },
  }
}

export function reduceFrontierRun(
  events: readonly FrontierRunEventV1[],
): FrontierRunProjectionV1 {
  const [first, ...rest] = events
  if (!first || first.type !== 'run-started') {
    throw new InvalidRunTransitionError(
      'an event stream must begin with run-started',
    )
  }

  let projection: FrontierRunProjectionV1 = {
    schemaVersion: 1,
    runId: first.runId,
    revision: 0,
    eventHeadHash: '',
    previousProjectionHash: null,
    tenantId: first.tenantId,
    workspaceId: first.workspaceId,
    ownerId: first.ownerId,
    idempotencyKey: first.idempotencyKey,
    taskRef: first.taskRef,
    contextRevisionRefs: [first.contextRef],
    activePortfolioContextRef: first.contextRef,
    portfolioContextEpoch: 0,
    finalGenerationPathManifestHash: first.finalGenerationPathManifestHash,
    policyHash: first.policyHash,
    state: { kind: 'queued', planRef: null },
    branches: [],
    candidateRefs: [],
    comparisonRefs: [],
    portfolioRecommendationRef: null,
    acceptanceDecisionRefs: [],
    ledger: {
      maxCostUsd: first.maxCostUsd,
      reservedCostUsd: 0,
      settledCostUsd: 0,
      unknownCostReserveUsd: 0,
      deadlineAt: first.deadlineAt,
    },
  }

  for (const event of rest) {
    switch (event.type) {
      case 'run-started':
        throw new InvalidRunTransitionError(
          'run-started may appear only once, at the head',
        )

      case 'branch-reserved':
        // Holding budget against a provider IS the start of paid work, which is §10.8:2206's
        // `queued -> running` condition ("policy/preflight starts work"). Settling it here rather
        // than at `branch-started` matters for cancellation: a run with money reserved has
        // something to drain, so it must be able to reach `cancelling`.
        projection = toRunning({
          ...projection,
          branches: [...projection.branches, event.branch],
          ledger: reserveOnLedger(
            projection.ledger,
            event.branch.reservedCostUsd,
          ),
        })
        break

      case 'branch-started': {
        const branch = requireBranch(projection.branches, event.branchId)
        projection = toRunning({
          ...projection,
          branches: replaceBranch(projection.branches, {
            ...branch,
            state: 'running',
            settledCostUsd: null,
            outcome: null,
          } as FrontierPaidBranchV1),
        })
        break
      }

      case 'branch-succeeded': {
        const branch = requireBranch(projection.branches, event.branchId)
        projection = {
          ...projection,
          branches: replaceBranch(projection.branches, {
            ...branch,
            state: 'succeeded',
            settledCostUsd: event.settledCostUsd,
            outcome: { kind: 'success' },
            artifactRefs: [...branch.artifactRefs, ...event.artifactRefs],
          } as FrontierPaidBranchV1),
          ledger: settleOnLedger(
            projection.ledger,
            branch.reservedCostUsd,
            event.settledCostUsd,
          ),
        }
        break
      }

      case 'branch-failed':
      case 'branch-cancelled': {
        const branch = requireBranch(projection.branches, event.branchId)
        projection = {
          ...projection,
          branches: replaceBranch(projection.branches, {
            ...branch,
            state: event.type === 'branch-failed' ? 'failed' : 'cancelled',
            settledCostUsd: event.settledCostUsd,
            outcome: { kind: 'known-failure', reason: event.reason },
          } as FrontierPaidBranchV1),
          ledger: settleOnLedger(
            projection.ledger,
            branch.reservedCostUsd,
            event.settledCostUsd,
          ),
        }
        break
      }

      case 'branch-outcome-unknown': {
        const branch = requireBranch(projection.branches, event.branchId)
        const branches = replaceBranch(projection.branches, {
          ...branch,
          state: 'outcome-unknown',
          settledCostUsd: null,
          outcome: {
            kind: 'unknown-provider-side-effect',
            providerRequestId: event.providerRequestId,
          },
        } as FrontierPaidBranchV1)
        const withUnknown: FrontierRunProjectionV1 = {
          ...projection,
          branches,
          ledger: moveReservationToUnknown(
            projection.ledger,
            branch.reservedCostUsd,
          ),
        }
        assertRunTransitionAllowed(projection.state.kind, 'outcome-unknown')
        projection = {
          ...withUnknown,
          state: {
            kind: 'outcome-unknown',
            planRef: projection.state.planRef ?? null,
            branchIds: [...unresolvedBranchIds(withUnknown)],
          },
        }
        break
      }

      case 'branch-reconciled': {
        const branch = requireBranch(projection.branches, event.branchId)
        const settled: FrontierPaidBranchV1 = {
          ...branch,
          state: event.resolution.kind === 'success' ? 'succeeded' : 'failed',
          settledCostUsd: event.settledCostUsd,
          outcome:
            event.resolution.kind === 'success'
              ? { kind: 'success' }
              : { kind: 'known-failure', reason: event.resolution.reason },
        } as FrontierPaidBranchV1
        const reconciled: FrontierRunProjectionV1 = {
          ...projection,
          branches: replaceBranch(projection.branches, settled),
          ledger: reconcileUnknownOnLedger(
            projection.ledger,
            branch.reservedCostUsd,
            event.settledCostUsd,
          ),
        }
        // Reconciliation is the only exit from `outcome-unknown` (§10.8:2210). Once the last ghost
        // resolves the run returns to `running` and normal termination logic applies again.
        projection =
          projection.state.kind === 'outcome-unknown' &&
          unresolvedBranchIds(reconciled).length === 0
            ? toRunning(reconciled)
            : reconciled
        break
      }

      case 'context-epoch-advanced':
        projection = {
          ...projection,
          portfolioContextEpoch: projection.portfolioContextEpoch + 1,
          contextRevisionRefs: [
            ...projection.contextRevisionRefs,
            event.contextRef,
          ],
          activePortfolioContextRef: event.contextRef,
        }
        break

      case 'context-required':
        assertRunTransitionAllowed(projection.state.kind, 'needs-context')
        projection = {
          ...projection,
          state: {
            kind: 'needs-context',
            planRef: projection.state.planRef ?? null,
            degradation: event.degradation,
          },
        }
        break

      case 'cancellation-requested': {
        // `cancelling` means "live branches are draining", and §10.8:2204–2211 makes it reachable
        // only from `running` and `outcome-unknown`. From `queued` / `needs-context` there is
        // nothing to drain — "cancellation wins before a branch starts" (§10.8:2206) — so the
        // request IS the terminal outcome and goes straight to `cancelled`.
        //
        // Driving this off the transition table rather than a hard-coded target keeps the two in
        // lockstep: adding a state that may drain automatically gets the `cancelling` path.
        if (projection.state.kind === 'cancelling') break
        if (isRunTransitionAllowed(projection.state.kind, 'cancelling')) {
          projection = {
            ...projection,
            state: {
              kind: 'cancelling',
              planRef: projection.state.planRef ?? null,
              requestedAt: event.at,
            },
          }
          break
        }
        assertRunTransitionAllowed(projection.state.kind, 'cancelled')
        assertAggregateTerminalAllowed(projection, 'cancelled')
        projection = {
          ...projection,
          state: {
            kind: 'cancelled',
            planRef: projection.state.planRef ?? null,
            reason: 'cancel-requested',
          },
        }
        break
      }

      case 'plan-durably-succeeded':
        projection = {
          ...projection,
          state: withPlanRef(projection.state, event.planRef),
        }
        break

      case 'portfolio-recommended':
        projection = {
          ...projection,
          portfolioRecommendationRef: event.decisionRef,
          candidateRefs: [...projection.candidateRefs, ...event.candidateRefs],
          comparisonRefs: [
            ...projection.comparisonRefs,
            ...event.comparisonRefs,
          ],
        }
        break

      case 'acceptance-recorded':
        // "Later user acceptance appends an event and publishes a new projection revision …; it does
        // not mutate the previous projection, terminal generation state, or recommendation."
        // (§10.8:2223–2225) — so this touches only `acceptanceDecisionRefs`.
        projection = {
          ...projection,
          acceptanceDecisionRefs: [
            ...projection.acceptanceDecisionRefs,
            event.decisionRef,
          ],
        }
        break

      case 'run-terminated': {
        assertRunTransitionAllowed(projection.state.kind, event.outcome.kind)
        assertAggregateTerminalAllowed(projection, event.outcome.kind)
        const planRef = projection.state.planRef ?? null
        if (
          event.outcome.kind === 'succeeded' ||
          event.outcome.kind === 'partial'
        ) {
          if (!planRef || !projection.portfolioRecommendationRef) {
            throw new InvalidRunTransitionError(
              `${event.outcome.kind} requires a durable plan and a portfolio recommendation`,
            )
          }
          projection = {
            ...projection,
            state:
              event.outcome.kind === 'succeeded'
                ? {
                    kind: 'succeeded',
                    planRef,
                    decisionRef: projection.portfolioRecommendationRef,
                  }
                : {
                    kind: 'partial',
                    planRef,
                    decisionRef: projection.portfolioRecommendationRef,
                    reason: event.outcome.reason,
                  },
          }
        } else {
          projection = {
            ...projection,
            state: {
              kind: event.outcome.kind,
              planRef,
              reason: event.outcome.reason,
            },
          }
        }
        break
      }
    }
  }

  return {
    ...projection,
    revision: events.length,
    eventHeadHash: hashEventChain(events),
  }
}
