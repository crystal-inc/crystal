/**
 * Typed, validated, fail-fast environment access for the `server` app.
 *
 * Built on @t3-oss/env-core — the SAME tool as apps/web, one env approach across
 * the monorepo. This is a SERVER-ONLY env: every var is a `server` var, so nothing
 * here can leak into a client bundle (the server is a separate app, and secrets
 * additionally flow through the `SecretsProvider` seam). Validation runs at boot;
 * a missing/invalid var throws `ConfigError` so the process never starts
 * half-configured.
 *
 * The hand-mapped `AppConfig` keeps the structured capture/secrets view consumers
 * + tests already use. `parseConfig(raw)` is the testable seam (inject a custom
 * runtime env); `loadConfig()` is the production entry (reads `process.env`).
 */
import { createEnv } from '@t3-oss/env-core'
import { z } from 'zod'
import { ConfigError } from '../errors/base-error'

// Single source of truth for the closed-set vars — the schema drives both
// runtime validation AND the AppConfig field types (via z.infer below), so the
// union can never drift from the validator.
const NodeEnvSchema = z.enum(['development', 'test', 'production'])
const LogLevelSchema = z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace'])

/** A single pino level — the shared vocabulary for the global default AND per-module overrides. */
export type LogLevel = z.infer<typeof LogLevelSchema>

const serverSchema = {
  NODE_ENV: NodeEnvSchema.default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  // Log level OVERRIDE (optional). Unset → derived from NODE_ENV (see toAppConfig): `debug` in
  // dev/test, `info` in prod. Set it to FORCE a level — e.g. `debug` on prod to investigate an
  // incident without a redeploy. It's the global default every module inherits; also cyclable
  // live via SIGUSR2.
  LOG_LEVEL: LogLevelSchema.optional(),
  // Comma-separated browser origins allowed to call the API (CORS). Deploy-varying — the web dev
  // server in dev, the deployed web origin(s) in prod.
  CORS_ORIGINS: z.string().default('http://localhost:5173'),
  // Provider tokens are server-side ONLY (never VITE_/frontend) and OPTIONAL: a
  // provider proxy is a future feature, so absence must not break boot. Read
  // through `SecretsProvider`.
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  GOOGLE_API_KEY: z.string().min(1).optional(),
  MOONSHOT_API_KEY: z.string().min(1).optional(),
  // Stock-photo provider keys — server-side ONLY (never VITE_/frontend) and OPTIONAL: the
  // stock-photo BFF is a feature, so absence must not break boot. Read through `SecretsProvider`.
  PEXELS_API_KEY: z.string().min(1).optional(),
  UNSPLASH_ACCESS_KEY: z.string().min(1).optional(),
  // Billing (Stripe) secrets are server-side ONLY and OPTIONAL: billing is a future
  // feature, so absence must not break boot. Read through `SecretsProvider`.
  STRIPE_API_KEY: z.string().min(1).optional(),
  STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
} as const

export interface AppConfig {
  env: z.infer<typeof NodeEnvSchema>
  port: number
  /** Effective log level: the `LOG_LEVEL` env override if set, else NODE_ENV-derived (`debug` in
   *  dev/test, `info` in prod). The global default every module inherits unless it has its own
   *  `MODULE_LOG_LEVELS` baseline. */
  logLevel: LogLevel
  /** Browser origins allowed to call the API (CORS). */
  corsOrigins: string[]
  /** Server-side provider secrets (optional until a proxy feature consumes them). */
  secrets: {
    anthropicApiKey?: string
    openaiApiKey?: string
    googleApiKey?: string
    moonshotApiKey?: string
    pexelsApiKey?: string
    unsplashAccessKey?: string
    /** Stripe secrets (optional until the billing feature consumes them). */
    stripeApiKey?: string
    stripeWebhookSecret?: string
  }
}

function validateEnv(runtimeEnv: Record<string, string | undefined>) {
  return createEnv({
    server: serverSchema,
    runtimeEnv,
    // `KEY=` (blank) is treated as absent so optionals + defaults behave and a
    // blank line never becomes an accidental empty secret.
    emptyStringAsUndefined: true,
    // Fail fast with our own error type (maps to 500 via the AppError chain),
    // naming the offending vars — never boot half-configured.
    onValidationError: (issues) => {
      const detail = issues
        .map((issue) => {
          const path = (issue.path ?? [])
            .map((seg) =>
              typeof seg === 'object' && seg !== null
                ? String((seg as { key: PropertyKey }).key)
                : String(seg),
            )
            .join('.')
          return `${path || '(root)'}: ${issue.message}`
        })
        .join('; ')
      throw new ConfigError(`Invalid environment configuration: ${detail}`)
    },
  })
}

function toAppConfig(e: ReturnType<typeof validateEnv>): AppConfig {
  return {
    env: e.NODE_ENV,
    port: e.PORT,
    // Default the level by environment (verbose dev/test, quiet prod) but let an explicit
    // LOG_LEVEL env override win everywhere — INCLUDING prod, so an incident can be debugged
    // without a redeploy. (Prod env is set by the platform/ops, not arbitrary users, so the
    // override is a controlled lever, not a free-for-all.)
    logLevel: e.LOG_LEVEL ?? (e.NODE_ENV === 'production' ? 'info' : 'debug'),
    corsOrigins: e.CORS_ORIGINS.split(',')
      .map((o) => o.trim())
      .filter(Boolean),
    secrets: {
      anthropicApiKey: e.ANTHROPIC_API_KEY,
      openaiApiKey: e.OPENAI_API_KEY,
      googleApiKey: e.GOOGLE_API_KEY,
      moonshotApiKey: e.MOONSHOT_API_KEY,
      pexelsApiKey: e.PEXELS_API_KEY,
      unsplashAccessKey: e.UNSPLASH_ACCESS_KEY,
      stripeApiKey: e.STRIPE_API_KEY,
      stripeWebhookSecret: e.STRIPE_WEBHOOK_SECRET,
    },
  }
}

/** Validate a runtime env (defaults to `process.env`) into the structured config. */
export function parseConfig(
  raw: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
): AppConfig {
  return toAppConfig(validateEnv(raw as Record<string, string | undefined>))
}

export const loadConfig = (): AppConfig => parseConfig(process.env)
