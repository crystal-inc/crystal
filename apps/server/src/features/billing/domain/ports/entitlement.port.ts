import type { CustomerId, Entitlement, EntitlementKey } from '../billing.types'

/**
 * Resolves "may this customer do X right now" by combining their active subscription's plan
 * entitlements with current-period usage (for metered caps). The single seam every OTHER feature
 * gates on — the ai proxy, exports, assets check an {@link Entitlement} before doing paid work. They
 * reach this port via DI (a cross-feature port injection), never a comments/exports → billing source
 * import.
 *
 * SKELETON: interface only.
 */
export interface EntitlementPort {
  /** Resolve one entitlement for a customer (granted + remaining quota when metered). */
  check(customerId: CustomerId, key: EntitlementKey): Promise<Entitlement>

  /** Resolve all of a customer's entitlements at once (used to hydrate the client's feature gates). */
  list(customerId: CustomerId): Promise<readonly Entitlement[]>
}
