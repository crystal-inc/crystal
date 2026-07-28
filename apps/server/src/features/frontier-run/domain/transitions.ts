import type { FrontierRunStateKindV1 } from '../../../contracts/frontier-run'
import { InvalidRunTransitionError } from './frontier-run.errors'

/**
 * The allowed aggregate transitions, transcribed from §10.8:2204–2211. Terminal states map to an
 * empty list — "`succeeded`, `partial`, `failed`, `cancelled` → none — terminal and immutable".
 *
 * A self-transition is NOT in any row: re-publishing the same state kind is an event-level no-op,
 * not a transition, and letting it through here would hide a lost update.
 */
export const ALLOWED_RUN_TRANSITIONS: Readonly<
  Record<FrontierRunStateKindV1, readonly FrontierRunStateKindV1[]>
> = Object.freeze({
  queued: Object.freeze([
    'running',
    'needs-context',
    'cancelled',
    'failed',
  ] as const),
  'needs-context': Object.freeze(['queued', 'cancelled', 'failed'] as const),
  running: Object.freeze([
    'needs-context',
    'cancelling',
    'succeeded',
    'partial',
    'failed',
    'outcome-unknown',
  ] as const),
  cancelling: Object.freeze(['cancelled', 'outcome-unknown'] as const),
  'outcome-unknown': Object.freeze([
    'running',
    'cancelling',
    'succeeded',
    'partial',
    'failed',
    'cancelled',
  ] as const),
  succeeded: Object.freeze([] as const),
  partial: Object.freeze([] as const),
  failed: Object.freeze([] as const),
  cancelled: Object.freeze([] as const),
})

export function isRunTransitionAllowed(
  from: FrontierRunStateKindV1,
  to: FrontierRunStateKindV1,
): boolean {
  return ALLOWED_RUN_TRANSITIONS[from].includes(to)
}

export function assertRunTransitionAllowed(
  from: FrontierRunStateKindV1,
  to: FrontierRunStateKindV1,
): void {
  if (!isRunTransitionAllowed(from, to)) {
    throw new InvalidRunTransitionError(
      `run transition ${from} -> ${to} is not allowed`,
    )
  }
}
