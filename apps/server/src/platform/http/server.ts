import Fastify, { type FastifyInstance } from 'fastify'
import { RPCHandler } from '@orpc/server/fastify'
import { fastifyAwilixPlugin } from '@fastify/awilix'
import { asValue, type AwilixContainer } from 'awilix'
import type { AppConfig } from '../../shared/config/env'
import { buildCaptureRouter } from '../../features/capture/adapters/inbound/capture.http'

/**
 * Build the Fastify app:
 *  - pino logging at the configured level,
 *  - request-scoped DI: `@fastify/awilix` is registered with OUR pre-created container, so each
 *    request gets a child scope (`request.diScope`) that inherits the app container,
 *  - a per-request `logger` override (the request-scoped pino child carrying `reqId`), so any
 *    scoped resolution that depends on `logger` logs with request context,
 *  - `GET /health` -> `{ status: 'ok' }`,
 *  - the capture oRPC router mounted via `RPCHandler` under `/rpc` (so `POST /rpc/renderWebLayers`),
 *    handed the request scope as its oRPC context so the handler resolves per-request dependencies.
 *
 * `createServer` still receives the root `container` to hand to the plugin; the router itself no
 * longer closes over it (it reads the scope from the oRPC context).
 */
export function createServer(config: AppConfig, container: AwilixContainer): FastifyInstance {
  const app = Fastify({ logger: { level: config.logLevel } })

  // Use OUR container (not the plugin's global `diContainer`). `disposeOn*` dispose the request
  // scope on response and the container on close. Registered synchronously; Fastify applies it on
  // ready, before the `onRequest` hook below runs (the plugin's own `onRequest` creates the scope).
  app.register(fastifyAwilixPlugin, { container, disposeOnClose: true, disposeOnResponse: true })

  // Override the scoped `logger` with the per-request pino child (`req.log` carries `reqId`). This
  // runs after the plugin's `onRequest` hook, so `req.diScope` already exists.
  app.addHook('onRequest', async (req) => {
    req.diScope.register({ logger: asValue(req.log) })
  })

  app.get('/health', () => ({ status: 'ok' }))

  const captureRouter = buildCaptureRouter()
  const rpcHandler = new RPCHandler(captureRouter)

  app.all('/rpc/*', async (req, reply) => {
    const { matched } = await rpcHandler.handle(req, reply, {
      prefix: '/rpc',
      context: { scope: req.diScope },
    })
    if (!matched) {
      reply.status(404).send({ error: 'Not Found' })
    }
  })

  return app
}
