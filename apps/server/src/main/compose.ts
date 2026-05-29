import { asValue, createContainer, type AwilixContainer } from 'awilix'
import type { AppConfig } from '../shared/config/env'
import { createLogger } from '../shared/observability/logger'
import { registerCaptureModule } from '../features/capture/capture.module'

/**
 * Build the root DI container: register `config` and a fallback root `logger` as values, then wire
 * each feature module. The root `logger` is the fallback for scoped resolutions that have no
 * per-request override (e.g. work outside an HTTP request); inside a request the `onRequest` hook
 * overrides it with the request-scoped pino child (carrying `reqId`).
 *
 * Tests can `composeContainer(testConfig)` and override individual ports (e.g. `browserCapture`)
 * to keep IO out of the test while still exercising the real registration keys.
 */
export function composeContainer(config: AppConfig): AwilixContainer {
  const container = createContainer()
  container.register({
    config: asValue(config),
    logger: asValue(createLogger(config.logLevel)),
  })
  registerCaptureModule(container)
  return container
}
