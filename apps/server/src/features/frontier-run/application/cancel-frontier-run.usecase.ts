import type { Logger } from 'pino'
import {
  isTerminalRunStateKind,
  type FrontierRunProjectionV1,
} from '../../../contracts/frontier-run'
import { RunNotFoundError } from '../domain/frontier-run.errors'
import type { ClockPort } from '../domain/ports/clock.port'
import type { RunEventStorePort } from '../domain/ports/run-event-store.port'
import { appendToRun } from './append-to-run'

export interface CancelFrontierRunInput {
  readonly runId: string
}

export interface CancelFrontierRunDeps {
  runEventStore: RunEventStorePort
  clock: ClockPort
  logger: Logger
}

export type CancelFrontierRunUseCase = (
  input: CancelFrontierRunInput,
) => Promise<FrontierRunProjectionV1>

/**
 * Portfolio-wide cancellation (§10.8:2246–2247): it "prevents new reservations, requests
 * cancellation for live branches, preserves already durable artifacts, and records the terminal
 * state of every branch".
 *
 * This use-case only appends the request; the reducer decides what it means. §10.8:2234 —
 * "A cancellation request enters `cancelling` WHILE BRANCHES DRAIN; it cannot report `cancelled`
 * PREMATURELY" — is about a run that has live branches. A run with none has nothing to drain, and
 * §10.8:2206's table lists `queued -> cancelled` under "cancellation wins before a branch starts",
 * so that run terminates immediately. Either way the terminal guard is what permits `cancelled`,
 * never this use-case.
 */
export function createCancelFrontierRunUseCase(
  deps: CancelFrontierRunDeps,
): CancelFrontierRunUseCase {
  return async (input) => {
    const current = await deps.runEventStore.readProjection(input.runId)
    if (!current)
      throw new RunNotFoundError(`run ${input.runId} does not exist`)

    // Already draining, or already finished — nothing to append.
    if (
      current.state.kind === 'cancelling' ||
      isTerminalRunStateKind(current.state.kind)
    ) {
      return current
    }

    const projection = await appendToRun(deps.runEventStore, input.runId, [
      {
        type: 'cancellation-requested',
        at: deps.clock.nowIso(),
        runId: input.runId,
      },
    ])

    deps.logger.info(
      {
        runId: projection.runId,
        liveBranches: projection.branches.filter(
          (branch) =>
            branch.state === 'reserved' || branch.state === 'running',
        ).length,
        reservedCostUsd: projection.ledger.reservedCostUsd,
      },
      'frontier run cancellation requested',
    )
    return projection
  }
}
