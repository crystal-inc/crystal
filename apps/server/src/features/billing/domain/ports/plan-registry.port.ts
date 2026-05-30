import type { Plan, PlanId } from '../billing.types'

/**
 * The catalog of purchasable plans + their entitlements/quota. Config-driven (the plan catalog is
 * product config, not user data), reconciled with the provider's price ids. Reading a plan resolves
 * what a subscriber to it is entitled to do.
 *
 * SKELETON: interface only.
 */
export interface PlanRegistryPort {
  get(id: PlanId): Plan | undefined

  /** Resolve a plan by its provider price id (webhook → which plan was subscribed). */
  getByProviderPriceId(providerPriceId: string): Plan | undefined

  /** The full catalog (the pricing page). */
  list(): readonly Plan[]
}
