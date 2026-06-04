import { asValue } from 'awilix'
import { afterEach, describe, expect, it } from 'vitest'
import type { SearchStockPhotosResult } from '@repo/api-contracts'
import type { FastifyInstance } from 'fastify'
import { composeContainer } from '@/main/compose'
import { createServer } from '@/platform/http/server'
import { buildStockPhotosRouter } from '@/features/stock-photos/adapters/inbound/stock-photos.http'
import type { AppConfig } from '@/shared/config/env'

const fakeResult: SearchStockPhotosResult = {
  photos: [{ url: 'https://cdn.example.com/a.jpg', width: 1200, height: 800, provider: 'pexels' }],
}

const testConfig: AppConfig = {
  env: 'test',
  port: 0,
  logLevel: 'error',
  capture: { browserbaseApiKey: 'dummy', browserbaseProjectId: 'dummy' },
  secrets: {},
}

const RPC_URL = '/rpc/searchStockPhotos'

let app: FastifyInstance | undefined

afterEach(async () => {
  await app?.close()
  app = undefined
})

describe('stock-photos composition (real DI wiring)', () => {
  it('composeContainer wires stockPhotoSearch + searchStockPhotosUseCase under the right keys', async () => {
    // Compose the REAL container, then override ONLY the IO boundary (the search port) with a fake.
    // A wrong registration key for either dependency would throw on resolve in the handler.
    const container = composeContainer(testConfig)
    container.register({ stockPhotoSearch: asValue({ search: async () => fakeResult.photos }) })

    expect(container.resolve('searchStockPhotosUseCase')).toBeTypeOf('function')

    app = createServer(testConfig, container, buildStockPhotosRouter())

    const res = await app.inject({
      method: 'POST',
      url: RPC_URL,
      payload: { json: { query: 'mountain' } },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json() as { json: SearchStockPhotosResult }
    expect(body.json.photos[0]?.provider).toBe('pexels')
  })
})
