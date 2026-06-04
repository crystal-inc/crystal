import { z } from 'zod'

const Schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  BROWSERBASE_API_KEY: z.string().min(1),
  BROWSERBASE_PROJECT_ID: z.string().min(1),
  // Provider tokens are server-side ONLY (never VITE_/frontend) and OPTIONAL: a provider proxy
  // is a future feature, so absence must not break boot. Read through `SecretsProvider`.
  ANTHROPIC_API_KEY: z.string().min(1).optional(),
  OPENAI_API_KEY: z.string().min(1).optional(),
  GOOGLE_API_KEY: z.string().min(1).optional(),
  MOONSHOT_API_KEY: z.string().min(1).optional(),
  // Stock-photo provider keys — server-side ONLY (never VITE_/frontend) and OPTIONAL: the
  // stock-photo BFF is a feature, so absence must not break boot. Read through `SecretsProvider`.
  PEXELS_API_KEY: z.string().min(1).optional(),
  UNSPLASH_ACCESS_KEY: z.string().min(1).optional(),
})

export interface AppConfig {
  env: 'development' | 'test' | 'production'
  port: number
  logLevel: z.infer<typeof Schema>['LOG_LEVEL']
  capture: { browserbaseApiKey: string; browserbaseProjectId: string }
  /** Server-side provider secrets (optional until a proxy feature consumes them). */
  secrets: {
    anthropicApiKey?: string
    openaiApiKey?: string
    googleApiKey?: string
    moonshotApiKey?: string
    pexelsApiKey?: string
    unsplashAccessKey?: string
  }
}

export function parseConfig(raw: NodeJS.ProcessEnv | Record<string, unknown>): AppConfig {
  const r = Schema.safeParse(raw)
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
    throw new Error(`Invalid environment configuration: ${issues}`)
  }
  const e = r.data
  return {
    env: e.NODE_ENV,
    port: e.PORT,
    logLevel: e.LOG_LEVEL,
    capture: {
      browserbaseApiKey: e.BROWSERBASE_API_KEY,
      browserbaseProjectId: e.BROWSERBASE_PROJECT_ID,
    },
    secrets: {
      anthropicApiKey: e.ANTHROPIC_API_KEY,
      openaiApiKey: e.OPENAI_API_KEY,
      googleApiKey: e.GOOGLE_API_KEY,
      moonshotApiKey: e.MOONSHOT_API_KEY,
      pexelsApiKey: e.PEXELS_API_KEY,
      unsplashAccessKey: e.UNSPLASH_ACCESS_KEY,
    },
  }
}

export const loadConfig = (): AppConfig => parseConfig(process.env)
