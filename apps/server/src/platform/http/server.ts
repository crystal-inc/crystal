import Fastify, { type FastifyInstance } from 'fastify'
import { RPCHandler } from '@orpc/server/fastify'
import type { AwilixContainer } from 'awilix'
import type { AppConfig } from '../../shared/config/env'
import { buildCaptureRouter } from '../../features/capture/adapters/inbound/capture.http'

/**
 * Build the Fastify app:
 *  - pino logging at the configured level,
 *  - `GET /health` -> `{ status: 'ok' }`,
 *  - the capture oRPC router mounted via `RPCHandler` under `/rpc` (so `POST /rpc/renderWebLayers`).
 */
export function createServer(config: AppConfig, container: AwilixContainer): FastifyInstance {
  const app = Fastify({ logger: { level: config.logLevel } })

  app.get('/health', () => ({ status: 'ok' }))

  const captureRouter = buildCaptureRouter(container)
  const rpcHandler = new RPCHandler(captureRouter)

  app.all('/rpc/*', async (req, reply) => {
    const { matched } = await rpcHandler.handle(req, reply, { prefix: '/rpc', context: {} })
    if (!matched) {
      reply.status(404).send({ error: 'Not Found' })
    }
  })

  return app
}
