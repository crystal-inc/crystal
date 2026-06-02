import type {
  RateLimitDecision,
  RateLimitInput,
  RateLimiterPort,
} from '../../domain/ports/rate-limiter.port'

/**
 * Redis-backed token-bucket `RateLimiterPort` for the gateway's own per-actor throttle. Placeholder
 * for the real Redis client wiring (no `redis`/`ioredis` dependency added yet); a single-node
 * deployment can swap this for an in-memory bucket behind the same port.
 *
 * SKELETON: throws `not implemented`.
 */
export function createRedisRateLimiterAdapter(): RateLimiterPort {
  return {
    tryConsume(_input: RateLimitInput): Promise<RateLimitDecision> {
      throw new Error('rateLimiter.tryConsume: not implemented')
    },
  }
}
