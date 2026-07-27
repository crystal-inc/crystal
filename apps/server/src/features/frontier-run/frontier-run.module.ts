import { asFunction, type AwilixContainer } from 'awilix'
import type { Logger } from 'pino'
import type { LoggerRegistry } from '../../shared/observability/loggerRegistry'
import { createMemoryRunEventStoreAdapter } from './adapters/outbound/memory-run-event-store.adapter'
import { createSystemClockAdapter } from './adapters/outbound/system-clock.adapter'
import type { ClockPort } from './domain/ports/clock.port'
import type { RunEventStorePort } from './domain/ports/run-event-store.port'
import { createCancelFrontierRunUseCase } from './application/cancel-frontier-run.usecase'
import { createReadArtifactUseCase } from './application/read-artifact.usecase'
import { createReconcileBranchUseCase } from './application/reconcile-branch.usecase'
import { createReportUnknownOutcomeUseCase } from './application/report-unknown-outcome.usecase'
import { createReserveBranchUseCase } from './application/reserve-branch.usecase'
import { createSettleBranchUseCase } from './application/settle-branch.usecase'
import { createStartFrontierRunUseCase } from './application/start-frontier-run.usecase'

/**
 * Wire the frontier-run feature's ports -> adapters into the root container.
 *
 * `runEventStore` and `clock` are SINGLETON: the store holds process-lived run state, so a
 * per-request instance would lose every run between requests. Everything else is SCOPED so each
 * use-case receives the request-scoped `logger` (the pino child carrying `reqId`).
 */
export function registerFrontierRunModule(container: AwilixContainer): void {
  type Deps = {
    runEventStore: RunEventStorePort
    clock: ClockPort
    frontierRunLogger: Logger
  }
  const useCaseDeps = ({ runEventStore, clock, frontierRunLogger }: Deps) => ({
    runEventStore,
    clock,
    logger: frontierRunLogger,
  })

  container.register({
    runEventStore: asFunction(createMemoryRunEventStoreAdapter).singleton(),
    clock: asFunction(createSystemClockAdapter).singleton(),
    frontierRunLogger: asFunction(
      ({
        logger,
        loggerRegistry,
      }: {
        logger: Logger
        loggerRegistry: LoggerRegistry
      }) => loggerRegistry.child(logger, 'frontier-run'),
    ).scoped(),
    startFrontierRunUseCase: asFunction((deps: Deps) =>
      createStartFrontierRunUseCase(useCaseDeps(deps)),
    ).scoped(),
    cancelFrontierRunUseCase: asFunction((deps: Deps) =>
      createCancelFrontierRunUseCase(useCaseDeps(deps)),
    ).scoped(),
    reserveBranchUseCase: asFunction((deps: Deps) =>
      createReserveBranchUseCase(useCaseDeps(deps)),
    ).scoped(),
    settleBranchUseCase: asFunction((deps: Deps) =>
      createSettleBranchUseCase(useCaseDeps(deps)),
    ).scoped(),
    reportUnknownOutcomeUseCase: asFunction((deps: Deps) =>
      createReportUnknownOutcomeUseCase(useCaseDeps(deps)),
    ).scoped(),
    reconcileBranchUseCase: asFunction((deps: Deps) =>
      createReconcileBranchUseCase(useCaseDeps(deps)),
    ).scoped(),
    readArtifactUseCase: asFunction((deps: Deps) =>
      createReadArtifactUseCase(useCaseDeps(deps)),
    ).scoped(),
  })
}
