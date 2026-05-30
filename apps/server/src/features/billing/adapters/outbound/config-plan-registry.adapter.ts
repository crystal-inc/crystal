import type { Plan, PlanId } from '../../domain/billing.types'
import type { PlanRegistryPort } from '../../domain/ports/plan-registry.port'

/**
 * Config-driven `PlanRegistryPort` — the plan catalog is product config (tiers, prices, entitlements,
 * quota), reconciled with the provider's price ids. Future impl loads the catalog from `AppConfig` /
 * a config file. Placeholder kept as a stub (NOT a working catalog) so no half-real pricing ships
 * before the catalog is defined.
 *
 * SKELETON: throws `not implemented`.
 */
export function createConfigPlanRegistryAdapter(): PlanRegistryPort {
  return {
    get(_id: PlanId): Plan | undefined {
      throw new Error('planRegistry.get: not implemented')
    },
    getByProviderPriceId(_providerPriceId: string): Plan | undefined {
      throw new Error('planRegistry.getByProviderPriceId: not implemented')
    },
    list(): readonly Plan[] {
      throw new Error('planRegistry.list: not implemented')
    },
  }
}
