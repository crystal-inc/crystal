import type { Logger } from 'pino'
import type {
  FrontierArtifactKindV1,
  OwnerScopedArtifactRefV1,
} from '../../../contracts/frontier-run'
import {
  assertArtifactReadable,
  type ArtifactReadPurpose,
  type AuthenticatedPrincipal,
} from '../domain/artifact-access'
import {
  ArtifactAccessDeniedError,
  RunNotFoundError,
} from '../domain/frontier-run.errors'
import type { ClockPort } from '../domain/ports/clock.port'
import type { RunEventStorePort } from '../domain/ports/run-event-store.port'

export interface ReadArtifactInput {
  readonly principal: AuthenticatedPrincipal
  readonly runId: string
  readonly artifactId: string
  readonly expectedKind: FrontierArtifactKindV1
  readonly purpose?: ArtifactReadPurpose
  readonly taskTargetWorkspaceId?: string
}

export interface ReadArtifactDeps {
  runEventStore: RunEventStorePort
  clock: ClockPort
  logger: Logger
}

export type ReadArtifactUseCase = (
  input: ReadArtifactInput,
) => Promise<OwnerScopedArtifactRefV1>

/** Collect every artifact ref the projection knows about, so a read can only resolve what the run owns. */
function allRefs(projection: {
  taskRef: OwnerScopedArtifactRefV1
  contextRevisionRefs: readonly OwnerScopedArtifactRefV1[]
  candidateRefs: readonly OwnerScopedArtifactRefV1[]
  comparisonRefs: readonly OwnerScopedArtifactRefV1[]
  acceptanceDecisionRefs: readonly OwnerScopedArtifactRefV1[]
  portfolioRecommendationRef: OwnerScopedArtifactRefV1 | null
  branches: readonly { artifactRefs: readonly OwnerScopedArtifactRefV1[] }[]
}): readonly OwnerScopedArtifactRefV1[] {
  return [
    projection.taskRef,
    ...projection.contextRevisionRefs,
    ...projection.candidateRefs,
    ...projection.comparisonRefs,
    ...projection.acceptanceDecisionRefs,
    ...(projection.portfolioRecommendationRef
      ? [projection.portfolioRecommendationRef]
      : []),
    ...projection.branches.flatMap((branch) => branch.artifactRefs),
  ]
}

/**
 * Dereference one artifact reference owned by a run. The ref is resolved from the projection rather
 * than trusted from the request, so an unknown or foreign artifact id is denied before any of the
 * §10.8:2251 clauses run — possession of an id resolves nothing on its own.
 */
export function createReadArtifactUseCase(
  deps: ReadArtifactDeps,
): ReadArtifactUseCase {
  return async (input) => {
    const projection = await deps.runEventStore.readProjection(input.runId)
    if (!projection)
      throw new RunNotFoundError(`run ${input.runId} does not exist`)

    const ref = allRefs(projection).find(
      (candidate) => candidate.artifactId === input.artifactId,
    )
    if (!ref) {
      deps.logger.warn(
        {
          runId: input.runId,
          artifactId: input.artifactId,
          principalId: input.principal.principalId,
        },
        'artifact dereference denied: not owned by this run',
      )
      throw new ArtifactAccessDeniedError(
        `artifact ${input.artifactId} is not referenced by run ${input.runId}`,
      )
    }

    assertArtifactReadable({
      principal: input.principal,
      ref,
      runId: input.runId,
      expectedKind: input.expectedKind,
      // No independent digest expectation exists on this path — see the note on
      // `assertArtifactReadable`. P4's commit path supplies a real one.
      expectedSha256: ref.sha256,
      nowIso: deps.clock.nowIso(),
      purpose: input.purpose,
      taskTargetWorkspaceId: input.taskTargetWorkspaceId,
    })

    return ref
  }
}
