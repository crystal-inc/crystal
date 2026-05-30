import type { CustomerId, Entitlement, EntitlementKey } from '../../domain/billing.types'
import type { EntitlementPort } from '../../domain/ports/entitlement.port'

/**
 * The default `EntitlementPort`. The real impl composes the subscription repository (what plan the
 * customer is on) + the plan registry (what that plan grants) + the usage meter (remaining metered
 * quota) — all DI-injected billing ports — to answer "may this customer do X right now". Kept as a
 * stub so no half-real gating ships before the plan catalog + quotas exist.
 *
 * SKELETON: throws `not implemented`.
 */
export function createPlanEntitlementAdapter(): EntitlementPort {
  return {
    check(_customerId: CustomerId, _key: EntitlementKey): Promise<Entitlement> {
      throw new Error('entitlement.check: not implemented')
    },
    list(_customerId: CustomerId): Promise<readonly Entitlement[]> {
      throw new Error('entitlement.list: not implemented')
    },
  }
}
