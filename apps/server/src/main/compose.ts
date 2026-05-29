import { asValue, createContainer, type AwilixContainer } from 'awilix'
import type { AppConfig } from '../shared/config/env'
import { registerCaptureModule } from '../features/capture/capture.module'

/**
 * Build the root DI container: register `config` as a value, then wire each feature module.
 * Tests can `composeContainer(testConfig)` and override individual ports (e.g. `browserCapture`)
 * to keep IO out of the test while still exercising the real registration keys.
 */
export function composeContainer(config: AppConfig): AwilixContainer {
  const container = createContainer()
  container.register({ config: asValue(config) })
  registerCaptureModule(container)
  return container
}
