import { asValue, createContainer } from 'awilix'
import { describe, expect, it } from 'vitest'
import { createLogger } from '@/shared/observability/logger'
import { parseConfig } from '@/shared/config/env'
import { registerExportsModule } from '@/features/exports/exports.module'
import type { RenderExportUseCase } from '@/features/exports/application/render-export.usecase'

const TEST_ENV = {
  NODE_ENV: 'test',
  BROWSERBASE_API_KEY: 'k',
  BROWSERBASE_PROJECT_ID: 'p',
}

/**
 * The exports module is a SKELETON: registration wires the keys, but every resolved adapter/use-case
 * method throws `not implemented`. These tests assert the wiring is resolvable + inert.
 */
describe('exports module (skeleton)', () => {
  function compose() {
    const config = parseConfig(TEST_ENV)
    const container = createContainer()
    container.register({
      config: asValue(config),
      logger: asValue(createLogger(config.logLevel)),
    })
    registerExportsModule(container)
    return container.createScope()
  }

  it('registers all use-case + adapter keys (resolvable)', () => {
    const scope = compose()
    for (const key of [
      'exportRenderer',
      'exportStore',
      'renderTargetResolver',
      'renderExportUseCase',
      'getExportUseCase',
    ]) {
      expect(() => scope.resolve(key)).not.toThrow()
    }
  })

  it('resolved use-cases are inert stubs (throw not implemented)', () => {
    const scope = compose()
    const render = scope.resolve<RenderExportUseCase>('renderExportUseCase')
    expect(() =>
      render({
        documentId: 'd' as never,
        targets: [],
        format: 'png',
        scale: 1,
      }),
    ).toThrow('renderExport: not implemented')
  })
})
