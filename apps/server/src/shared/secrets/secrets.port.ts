/**
 * The set of secrets the server may hold. Names mirror the env var keys so adapters stay
 * mechanical; consumers reference these symbols, never raw `process.env`.
 */
export type SecretName =
  | 'ANTHROPIC_API_KEY'
  | 'OPENAI_API_KEY'
  | 'GOOGLE_API_KEY'
  | 'MOONSHOT_API_KEY'
  // Stock-photo provider keys — server-side only, OPTIONAL: the stock-photo BFF is a feature.
  | 'PEXELS_API_KEY'
  | 'UNSPLASH_ACCESS_KEY'
  // Billing (Stripe) secrets — server-side only, OPTIONAL until the billing feature is wired.
  | 'STRIPE_API_KEY'
  | 'STRIPE_WEBHOOK_SECRET'

/** Source-agnostic secret accessor. Env-backed now; a Vault/AWS-SM adapter can drop in later. */
export interface SecretsProvider {
  get(name: SecretName): string | undefined
  require(name: SecretName): string // throws when absent
}
