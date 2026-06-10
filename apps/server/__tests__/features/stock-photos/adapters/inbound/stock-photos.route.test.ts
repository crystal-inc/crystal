import { asValue, createContainer, type AwilixContainer } from 'awilix'
import { afterEach, describe, expect, it } from 'vitest'
import type { SearchStockPhotosResult } from '@repo/api-contracts'
import type { FastifyInstance } from 'fastify'
import { createServer } from '@/platform/http/server'
import { buildRpcRouter } from '@/main/router'
import { createSearchStockPhotosUseCase } from '@/features/stock-photos/application/search-stock-photos.usecase'
import { NoStockPhotoProviderError } from '@/features/stock-photos/domain/stock-photo.errors'
import { createLogger } from '@/shared/observability/logger'
import type { AppConfig } from '@/shared/config/env'

const fakeResult: SearchStockPhotosResult = {
  photos: [{ url: 'https://cdn.example.com/a.jpg', width: 1200, height: 800, alt: 'mountain', provider: 'pexels' }],
}

const testConfig: AppConfig = {
  env: 'test',
  port: 0,
  logLevel: 'error',
  corsOrigins: [],
  secrets: {},
}

// The root router mounts each feature namespaced (`{ stockPhotos: … }`), so the proc path mirrors
// `apiContract`: `POST /rpc/stockPhotos/searchStockPhotos`.
const RPC_URL = '/rpc/stockPhotos/searchStockPhotos'

const validInput = { query: 'mountain', orientation: 'landscape', perPage: 5 }

function buildTestContainer(): AwilixContainer {
  const container = createContainer()
  container.register({
    config: asValue(testConfig),
    logger: asValue(createLogger('silent')),
  })
  return container
}

let app: FastifyInstance | undefined

afterEach(async () => {
  await app?.close()
  app = undefined
})

describe('stock-photos RPC route', () => {
  it('happy path: returns 200 with the photos (RPC `json` wrapper)', async () => {
    const container = buildTestContainer()
    container.register({ searchStockPhotosUseCase: asValue(async () => fakeResult) })
    app = createServer(container, buildRpcRouter())

    const res = await app.inject({ method: 'POST', url: RPC_URL, payload: { json: validInput } })

    expect(res.statusCode).toBe(200)
    const body = res.json() as { json: SearchStockPhotosResult }
    expect(body.json.photos).toEqual(fakeResult.photos)
  })

  it('error mapping: NoStockPhotoProviderError → 503 with stable code', async () => {
    const container = buildTestContainer()
    container.register({
      searchStockPhotosUseCase: asValue(
        createSearchStockPhotosUseCase({
          stockPhotoSearch: {
            search: async () => {
              throw new NoStockPhotoProviderError('no key')
            },
          },
        }),
      ),
    })
    app = createServer(container, buildRpcRouter())

    const res = await app.inject({ method: 'POST', url: RPC_URL, payload: { json: validInput } })

    expect(res.statusCode).toBe(503)
    const body = res.json() as { json: { code: string; status: number } }
    expect(body.json.code).toBe('NO_STOCK_PHOTO_PROVIDER')
    expect(body.json.status).toBe(503)
  })
})
