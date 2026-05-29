import { z } from 'zod'

const Schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3001),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace']).default('info'),
  BROWSERBASE_API_KEY: z.string().min(1),
  BROWSERBASE_PROJECT_ID: z.string().min(1),
})

export interface AppConfig {
  env: 'development' | 'test' | 'production'
  port: number
  logLevel: z.infer<typeof Schema>['LOG_LEVEL']
  capture: { browserbaseApiKey: string; browserbaseProjectId: string }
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
  }
}

export const loadConfig = (): AppConfig => parseConfig(process.env)
