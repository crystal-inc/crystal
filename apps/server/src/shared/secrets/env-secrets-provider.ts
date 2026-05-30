import type { AppConfig } from '../config/env'
import { ConfigError } from '../errors/base-error'
import type { SecretName, SecretsProvider } from './secrets.port'

/**
 * Env-backed `SecretsProvider`: maps each `SecretName` to its already-validated value on the
 * passed `AppConfig` (provider + Stripe tokens from `config.secrets`, the Browserbase pair from
 * `config.capture`). Pure — it reads the injected config, never `process.env` directly, so the
 * secret SOURCE can be swapped (Vault/AWS-SM) by registering a different adapter without touching
 * consumers. `require` throws a `ConfigError` naming the missing secret.
 */
export function createEnvSecretsProvider(config: AppConfig): SecretsProvider {
  const table: Record<SecretName, string | undefined> = {
    ANTHROPIC_API_KEY: config.secrets.anthropicApiKey,
    OPENAI_API_KEY: config.secrets.openaiApiKey,
    GOOGLE_API_KEY: config.secrets.googleApiKey,
    MOONSHOT_API_KEY: config.secrets.moonshotApiKey,
    BROWSERBASE_API_KEY: config.capture.browserbaseApiKey,
    BROWSERBASE_PROJECT_ID: config.capture.browserbaseProjectId,
    STRIPE_API_KEY: config.secrets.stripeApiKey,
    STRIPE_WEBHOOK_SECRET: config.secrets.stripeWebhookSecret,
  }

  const get = (name: SecretName): string | undefined => table[name]

  return {
    get,
    require(name) {
      const value = get(name)
      if (value === undefined) {
        throw new ConfigError(`Missing required secret: ${name}`)
      }
      return value
    },
  }
}
