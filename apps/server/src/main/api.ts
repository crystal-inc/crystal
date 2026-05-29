import { loadConfig } from '../shared/config/env'
import { composeContainer } from './compose'
import { createServer } from '../platform/http/server'

/** Process entrypoint: load + validate config, compose the container, build and start the server. */
async function main(): Promise<void> {
  const config = loadConfig()
  const container = composeContainer(config)
  const app = createServer(config, container)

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
