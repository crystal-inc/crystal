import type { ProviderId } from '../ai.types'

/**
 * The gateway's own throttle, independent of any provider's rate limits. Keyed per actor (+ provider)
 * so one user can't exhaust a shared provider quota. Token-bucket/sliding-window in prod (Redis),
 * a stub in tests — both implement this port.
 *
 * SKELETON: interface only.
 */
export interface RateLimiterPort {
  /**
   * Try to consume `cost` from the actor's bucket for a provider. Returns a decision (never throws
   * for a plain "denied" — the use-case maps a denial to `RateLimitError`).
   */
  tryConsume(input: RateLimitInput): Promise<RateLimitDecision>
}

export interface RateLimitInput {
  /** The authenticated actor the limit is scoped to (resolved from the request principal upstream). */
  actorId: string
  provider: ProviderId
  /** Estimated request weight (e.g. prompt token estimate); defaults to 1 where weight is unknown. */
  cost: number
}

export interface RateLimitDecision {
  allowed: boolean
  /** Remaining budget in the current window after this attempt. */
  remaining: number
  /** Epoch ms the bucket refills; surfaced as `Retry-After` when `allowed === false`. */
  resetAt: number
}
