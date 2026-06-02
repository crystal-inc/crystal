import pino, { type Logger, type LoggerOptions, stdSerializers, destination } from 'pino'
import type { AppConfig } from '../config/env'

/**
 * Secret / PII paths kept out of every log line via pino's fast-redact. Cheap (compiled once) and
 * structural — covers the common shapes our adapters log (request headers, and any object field
 * named like a credential). Extend the list rather than relying on call-site discipline; a logged
 * secret is a security incident, and the BFF/SecretsProvider pattern means tokens flow through here.
 */
const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  'headers.authorization',
  'headers.cookie',
  'password',
  'token',
  'secret',
  'apiKey',
  '*.password',
  '*.token',
  '*.secret',
  '*.apiKey',
  '*.accessToken',
  '*.refreshToken',
]

export interface RootLoggerOptions {
  /** Process identity baked onto every line — `'api'` | `'realtime'` | `'worker'` | …. The monolith
   *  has several entrypoints, so each builds its own root with a distinct `service`. */
  service: string
  config: AppConfig
}

/**
 * The ONE root pino instance for a process. Everything else is a child of this (per-request loggers
 * carry `reqId`, per-module loggers carry `module`), so config — level, redaction, error
 * serializer, base bindings — lives in exactly one place.
 *
 * Production: newline-delimited JSON straight to stdout (12-factor — the platform ships it to the
 * aggregator), async-buffered through SonicBoom (`destination({ sync: false })`) so the hot path
 * only serializes and writes happen in chunks. Flushed on shutdown (see `installGracefulShutdown`).
 *
 * Development: routed through `pino-pretty` (a worker thread) for human-readable output.
 *
 * Deliberately a vanilla pino instance: `@opentelemetry/instrumentation-pino` patches it in place
 * (adding `trace_id` / `span_id` for log↔trace correlation) the day tracing lands — no code change.
 */
export function createRootLogger({ service, config }: RootLoggerOptions): Logger {
  const options: LoggerOptions = {
    level: config.logLevel,
    base: { service, env: config.env },
    redact: { paths: REDACT_PATHS, censor: '[Redacted]' },
    serializers: { err: stdSerializers.err },
  }

  if (config.env === 'development') {
    return pino({
      ...options,
      transport: {
        target: 'pino-pretty',
        options: { colorize: true, translateTime: 'SYS:HH:MM:ss.l' },
      },
    })
  }

  return pino(options, destination({ sync: false }))
}

/**
 * A bare pino logger at `level` — for tests and the rare simple call site that wants a logger
 * without the root's redaction / serializers / transport machinery. Production code builds the
 * process logger with `createRootLogger`.
 */
export function createLogger(level: string): Logger {
  return pino({ level })
}
