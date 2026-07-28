import type { FrontierRunProjectionV1 } from '../../../../contracts/frontier-run'
import type { FrontierRunEventV1 } from '../events'

export interface AppendRunEventsInput {
  readonly runId: string
  /** The revision the caller folded its decision from. */
  readonly expectedRevision: number
  /** The event-chain head the caller folded its decision from. */
  readonly expectedEventHeadHash: string
  readonly events: readonly FrontierRunEventV1[]
}

/**
 * The append-only event stream plus its compare-and-swap projection (§10.8:2025, 2225–2226).
 *
 * `append` is the ONLY mutation. It succeeds only when BOTH `expectedRevision` and
 * `expectedEventHeadHash` still match the stored head — revision alone would accept a stream that
 * lost and re-gained the same count, so "concurrent branch completion, cancellation, and acceptance
 * cannot lose events" needs the pair.
 */
export interface RunEventStorePort {
  /** Append under CAS and return the newly published projection. Throws `ProjectionConflictError`. */
  append(input: AppendRunEventsInput): Promise<FrontierRunProjectionV1>

  /** The current projection, or `null` when the run does not exist. */
  readProjection(runId: string): Promise<FrontierRunProjectionV1 | null>

  /** The full event sequence. Throws `RunNotFoundError` when the run does not exist. */
  readEvents(runId: string): Promise<readonly FrontierRunEventV1[]>

  /** Idempotent run creation: the same key in the same tenant resolves to the same run. */
  findByIdempotencyKey(
    tenantId: string,
    idempotencyKey: string,
  ): Promise<FrontierRunProjectionV1 | null>
}
