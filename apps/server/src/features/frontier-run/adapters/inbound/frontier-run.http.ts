import type { AwilixContainer } from 'awilix'
import { implement } from '@orpc/server'
import { frontierRunContract } from '../../../../contracts/frontier-run'
import { withOrpcErrorMapping } from '../../../../platform/http/orpcError'
import type { CancelFrontierRunUseCase } from '../../application/cancel-frontier-run.usecase'
import type { ReadArtifactUseCase } from '../../application/read-artifact.usecase'
import type { StartFrontierRunUseCase } from '../../application/start-frontier-run.usecase'
import type { AuthenticatedPrincipal } from '../../domain/artifact-access'
import {
  ArtifactAccessDeniedError,
  RunNotFoundError,
} from '../../domain/frontier-run.errors'
import type { RunEventStorePort } from '../../domain/ports/run-event-store.port'

export interface FrontierRunRouterContext {
  scope: AwilixContainer
  /** Populated by the authentication layer; P2 reads it, it does not mint it. */
  principal?: AuthenticatedPrincipal
}

const os = implement(frontierRunContract).$context<FrontierRunRouterContext>()

/**
 * Read the authenticated principal, or DENY.
 *
 * `$context` is a type-level assertion only, and the transport
 * (`platform/http/server.ts`) currently supplies `{ scope }` alone because the `auth` slice is not
 * wired. Trusting the type would dereference `undefined` and surface a 500; an artifact read is the
 * slice's security boundary (§10.8:2251 — "Every artifact dereference validates the authenticated
 * principal"), so an absent principal must fail CLOSED with the same 403 a mismatched one gets.
 *
 * When auth lands and the transport populates the field, this stops firing on its own — no caller
 * changes.
 */
function requirePrincipal(
  context: FrontierRunRouterContext,
): AuthenticatedPrincipal {
  if (!context.principal) {
    throw new ArtifactAccessDeniedError(
      'artifact dereference requires an authenticated principal; none was supplied by the transport',
    )
  }
  return context.principal
}

/**
 * Contract-first oRPC router for the frontier-run feature. Resolves each use-case from the
 * per-REQUEST Awilix scope and maps thrown domain `AppError`s onto `ORPCError`s carrying the same
 * stable code and HTTP status.
 *
 * `main/router.ts` nests this under `frontierRun`, so the RPCHandler serves
 * `POST /rpc/frontierRun/start`, `/get`, `/cancel`, `/readArtifact`.
 */
export function buildFrontierRunRouter() {
  return os.router({
    start: os.start.handler(async ({ input, context }) => {
      const startFrontierRun =
        context.scope.resolve<StartFrontierRunUseCase>('startFrontierRunUseCase')
      return withOrpcErrorMapping(() => startFrontierRun(input))
    }),
    get: os.get.handler(async ({ input, context }) => {
      const store = context.scope.resolve<RunEventStorePort>('runEventStore')
      return withOrpcErrorMapping(async () => {
        const projection = await store.readProjection(input.runId)
        if (!projection)
          throw new RunNotFoundError(`run ${input.runId} does not exist`)
        return projection
      })
    }),
    cancel: os.cancel.handler(async ({ input, context }) => {
      const cancelFrontierRun =
        context.scope.resolve<CancelFrontierRunUseCase>(
          'cancelFrontierRunUseCase',
        )
      return withOrpcErrorMapping(() => cancelFrontierRun(input))
    }),
    readArtifact: os.readArtifact.handler(async ({ input, context }) => {
      const readArtifact =
        context.scope.resolve<ReadArtifactUseCase>('readArtifactUseCase')
      return withOrpcErrorMapping(() =>
        readArtifact({
          principal: requirePrincipal(context),
          runId: input.runId,
          artifactId: input.artifactId,
          expectedKind: input.expectedKind,
          purpose: input.purpose,
          taskTargetWorkspaceId: input.taskTargetWorkspaceId,
        }),
      )
    }),
  })
}

export type FrontierRunRouter = ReturnType<typeof buildFrontierRunRouter>
