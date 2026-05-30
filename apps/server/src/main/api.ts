import { loadConfig } from '../shared/config/env'
import { createRootLogger } from '../shared/observability/logger'
import type { LoggerRegistry } from '../shared/observability/loggerRegistry'
import { composeContainer } from './compose'
import { installGracefulShutdown, installLogLevelSignal } from './lifecycle'
import { createServer } from '../platform/http/server'
import { buildCaptureRouter } from '../features/capture/adapters/inbound/capture.http'

/**
 * Process entrypoint and composition root: load + validate config, build the ONE root logger,
 * compose the container, build the feature router(s), then hand the assembled router to the
 * feature-agnostic platform server. `main/` is the only layer that knows the concrete features, so
 * adding one never touches `platform/`.
 *
 * The root logger is created here (with `service: 'api'`) and passed to the container so Fastify and
 * every DI resolution share one pino instance. SIGUSR2 cycles its level live; SIGTERM/SIGINT drain
 * the server and flush logs before exit.
 */
async function main(): Promise<void> {
  const config = loadConfig()
  const logger = createRootLogger({ service: 'api', config })
  const container = composeContainer(config, logger)
  const registry = container.resolve<LoggerRegistry>('loggerRegistry')
  const rpcRouter = buildCaptureRouter()
  const app = createServer(container, rpcRouter)

  installLogLevelSignal(registry, logger)
  installGracefulShutdown(app, logger)

  try {
    await app.listen({ port: config.port, host: '0.0.0.0' })
  } catch (err) {
    logger.error(err)
    process.exit(1)
  }
}

main().catch((err: unknown) => {
  console.error('fatal: server failed to start', err)
  process.exit(1)
})
