import { asValue, createContainer } from 'awilix'
import { describe, expect, it } from 'vitest'
import { createLogger } from '@/shared/observability/logger'
import { parseConfig } from '@/shared/config/env'
import { registerAssetsModule } from '@/features/assets/assets.module'
import type { UploadAssetUseCase } from '@/features/assets/application/upload-asset.usecase'

const TEST_ENV = {
  NODE_ENV: 'test',
  BROWSERBASE_API_KEY: 'k',
  BROWSERBASE_PROJECT_ID: 'p',
}

/**
 * The assets module is a SKELETON: registration wires the keys, but every resolved adapter/use-case
 * method throws `not implemented`. These tests assert the wiring is resolvable + inert.
 */
describe('assets module (skeleton)', () => {
  function compose() {
    const config = parseConfig(TEST_ENV)
    const container = createContainer()
    container.register({
      config: asValue(config),
      logger: asValue(createLogger(config.logLevel)),
    })
    registerAssetsModule(container)
    return container.createScope()
  }

  it('registers all use-case + adapter keys (resolvable)', () => {
    const scope = compose()
    for (const key of [
      'objectStore',
      'assetRepository',
      'assetValidator',
      'uploadAssetUseCase',
      'createUploadUrlUseCase',
      'getAssetUseCase',
      'deleteAssetUseCase',
    ]) {
      expect(() => scope.resolve(key)).not.toThrow()
    }
  })

  it('resolved use-cases are inert stubs (throw not implemented)', () => {
    const scope = compose()
    const upload = scope.resolve<UploadAssetUseCase>('uploadAssetUseCase')
    expect(() =>
      upload({
        ownerId: 'o' as never,
        mimeType: 'image/png',
        byteSize: 0,
        filename: null,
        bytes: new Uint8Array(),
      }),
    ).toThrow('uploadAsset: not implemented')
  })
})
