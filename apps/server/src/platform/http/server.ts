import Fastify, { type FastifyInstance, type FastifyBaseLogger } from 'fastify'
import { RPCHandler } from '@orpc/server/fastify'
import { fastifyAwilixPlugin } from '@fastify/awilix'
import fastifyCors, { type FastifyCorsOptions } from '@fastify/cors'
import { asValue, type AwilixContainer } from 'awilix'
import type { AnyRouter } from '@orpc/server'
import type { AppConfig } from '../../shared/config/env'

/** Matches any loopback origin on any port — `http(s)://localhost|127.0.0.1|[::1][:port]`. */
const LOOPBACK_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/

/**
 * The CORS `origin` option.
 *  - **production**: ONLY the explicitly configured origins (`CORS_ORIGINS`).
 *  - **dev / test**: the configured origins PLUS any loopback origin on any port, so a shifted
 *    Vite dev-server port (5173 → 5174 → 5175 …) never trips CORS again. A missing `Origin`
 *    header (curl / server-to-server) is allowed everywhere.
 */
export function resolveCorsOrigin(config: AppConfig): FastifyCorsOptions['origin'] {
  if (config.env === 'production') return config.corsOrigins
  const allowed = new Set(config.corsOrigins)
  return (origin, cb) => cb(null, !origin || allowed.has(origin) || LOOPBACK_ORIGIN.test(origin))
}

/**
 * Build the Fastify app:
 *  - the shared root pino logger (read from the container, so Fastify and the DI container share ONE
 *    instance); Fastify spawns a per-request child carrying `reqId`,
 *  - request-scoped DI: `@fastify/awilix` is registered with OUR pre-created container, so each
 *    request gets a child scope (`request.diScope`) that inherits the app container,
 *  - a per-request `logger` override (the request-scoped pino child carrying `reqId`), so any
 *    scoped resolution that depends on `logger` logs with request context,
 *  - `GET /health` -> `{ status: 'ok' }`,
 *  - the passed-in oRPC router mounted via `RPCHandler` under `/rpc` (so e.g. `POST /rpc/capture/renderWebLayers`),
 *    handed the request scope as its oRPC context so the handler resolves per-request dependencies.
 *
 * This platform server is feature-agnostic: the composition root (`main/`) builds the feature
 * router(s) and injects the result as `rpcRouter`, so adding a feature never edits this file.
 *
 * `createServer` receives the root `container` to hand to the plugin AND to read the root `logger`;
 * the router itself no longer closes over it (it reads the scope from the oRPC context).
 */
export function createServer(container: AwilixContainer, rpcRouter: AnyRouter): FastifyInstance {
  const config = container.resolve<AppConfig>('config')
  const app = Fastify({ loggerInstance: container.resolve<FastifyBaseLogger>('logger') })

  // Browser clients are a DIFFERENT origin (the web dev server / the deployed web app) than the API,
  // so the oRPC fetch calls to `/rpc/*` need CORS. Prod uses the env-driven allowlist
  // (`CORS_ORIGINS`); dev also accepts any loopback port so a shifted Vite port never trips it.
  app.register(fastifyCors, { origin: resolveCorsOrigin(config) })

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

  const rpcHandler = new RPCHandler(rpcRouter)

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
