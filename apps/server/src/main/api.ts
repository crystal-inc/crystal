import { loadConfig } from '../shared/config/env'
import { composeContainer } from './compose'
import { createServer } from '../platform/http/server'
import { buildCaptureRouter } from '../features/capture/adapters/inbound/capture.http'
import { buildStockPhotosRouter } from '../features/stock-photos/adapters/inbound/stock-photos.http'

/**
 * Process entrypoint and composition root: load + validate config, compose the container, build the
 * feature router(s), then hand the assembled router to the feature-agnostic platform server. `main/`
 * is the only layer that knows the concrete features, so adding one never touches `platform/`.
 */
async function main(): Promise<void> {
  const config = loadConfig()
  const container = composeContainer(config)
  // Both routers implement flat proc keys (`renderWebLayers`, `searchStockPhotos`), so the RPC
  // routes never collide; merge them into one router for the feature-agnostic platform server.
  const rpcRouter = { ...buildCaptureRouter(), ...buildStockPhotosRouter() }
  const app = createServer(config, container, rpcRouter)

  try {
    await app.listen({ port: config.port, host: '0.0.0.0' })
  } catch (err) {
    app.log.error(err)
    process.exit(1)
  }
}

main().catch((err: unknown) => {
  console.error('fatal: server failed to start', err)
  process.exit(1)
})
