/**
 * The set of secrets the server may hold. Names mirror the env var keys so adapters stay
 * mechanical; consumers reference these symbols, never raw `process.env`.
 */
export type SecretName =
  | 'ANTHROPIC_API_KEY'
  | 'OPENAI_API_KEY'
  | 'GOOGLE_API_KEY'
  | 'MOONSHOT_API_KEY'
  | 'BROWSERBASE_API_KEY'
  | 'BROWSERBASE_PROJECT_ID'
  | 'PEXELS_API_KEY'
  | 'UNSPLASH_ACCESS_KEY'

/** Source-agnostic secret accessor. Env-backed now; a Vault/AWS-SM adapter can drop in later. */
export interface SecretsProvider {
  get(name: SecretName): string | undefined
  require(name: SecretName): string // throws when absent
}
