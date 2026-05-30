import type { FastifyInstance } from 'fastify'
import type { Logger } from 'pino'
import type { LogLevel } from '../shared/config/env'
import type { LoggerRegistry } from '../shared/observability/loggerRegistry'

const LEVEL_CYCLE: readonly LogLevel[] = ['info', 'debug', 'trace']

/**
 * SIGUSR2 cycles the ROOT log level `info → debug → trace → info` on the running process — bump
 * verbosity live to debug an incident, no redeploy (`kill -USR2 <pid>`). A POSIX signal carries no
 * payload, so this is the GLOBAL knob; per-MODULE runtime control is the drop-in: an authed admin
 * endpoint calling `registry.setLevel(level, module)` (the registry already supports it), added when
 * an admin surface exists. SIGUSR2 specifically — SIGUSR1 is reserved by the Node debugger.
 */
export function installLogLevelSignal(registry: LoggerRegistry, logger: Logger): void {
  process.on('SIGUSR2', () => {
    const current = registry.root.level as LogLevel
    const next = LEVEL_CYCLE[(LEVEL_CYCLE.indexOf(current) + 1) % LEVEL_CYCLE.length] ?? 'info'
    registry.setLevel(next)
    logger.info({ from: current, to: next }, 'log level cycled via SIGUSR2')
  })
}

/**
 * Drain + flush on SIGTERM / SIGINT, THEN exit. A k8s rolling deploy sends SIGTERM; closing Fastify
 * first lets in-flight requests finish, and flushing the async stdout destination before exit means
 * the last buffered log lines aren't lost (pino's worker/destination only auto-flushes on a clean
 * `exit`). Idempotent — a second signal during shutdown is ignored.
 */
export function installGracefulShutdown(app: FastifyInstance, logger: Logger): void {
  let shuttingDown = false
  const shutdown = (signal: NodeJS.Signals): void => {
    if (shuttingDown) return
    shuttingDown = true
    logger.info({ signal }, 'shutting down')
    app
      .close()
      .then(() => {
        // Flush the async SonicBoom buffer, then exit once it has drained.
        logger.flush(() => process.exit(0))
      })
      .catch((err: unknown) => {
        logger.error({ err }, 'error during shutdown')
        process.exit(1)
      })
  }
  process.on('SIGTERM', () => shutdown('SIGTERM'))
  process.on('SIGINT', () => shutdown('SIGINT'))
}
