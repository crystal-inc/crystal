import type { CustomerId, Entitlement, EntitlementKey } from '../domain/billing.types'
import type { EntitlementPort } from '../domain/ports/entitlement.port'

export interface CheckEntitlementDeps {
  entitlements: EntitlementPort
}

/**
 * Resolve whether a customer may perform a gated action right now (combines their plan's
 * entitlements with current-period usage for metered caps). Other features gate paid work on this via
 * a DI-injected billing port; a denied entitlement maps to `EntitlementDeniedError` at the call site.
 *
 * SKELETON: throws `not implemented`.
 */
export type CheckEntitlementUseCase = (
  customerId: CustomerId,
  key: EntitlementKey,
) => Promise<Entitlement>

export function createCheckEntitlementUseCase(
  _deps: CheckEntitlementDeps,
): CheckEntitlementUseCase {
  return () => {
    throw new Error('checkEntitlement: not implemented')
  }
}
