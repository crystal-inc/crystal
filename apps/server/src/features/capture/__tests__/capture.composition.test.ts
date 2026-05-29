import { asValue } from 'awilix'
import { afterEach, describe, expect, it } from 'vitest'
import type { CaptureResult } from '@repo/api-contracts'
import type { FastifyInstance } from 'fastify'
import { composeContainer } from '../../../main/compose'
import { createServer } from '../../../platform/http/server'
import type { AppConfig } from '../../../shared/config/env'

const fakeResult: CaptureResult = {
  layerTree: {
    root: {
      kind: 'frame',
      name: 'root',
      rect: { x: 0, y: 0, width: 1440, height: 900 },
      opacity: 1,
      fills: [],
      cornerRadius: 0,
      children: [],
    },
    assets: [],
  },
  warnings: [],
  metrics: { captureMs: 1, viewportWidth: 1440 },
}

// Dummy creds are safe: we override `browserCapture`, so Browserbase is never contacted.
const testConfig: AppConfig = {
  env: 'test',
  port: 0,
  logLevel: 'error',
  capture: { browserbaseApiKey: 'dummy', browserbaseProjectId: 'dummy' },
}

const RPC_URL = '/rpc/renderWebLayers'

let app: FastifyInstance | undefined

afterEach(async () => {
  await app?.close()
  app = undefined
})

describe('capture composition (real DI wiring)', () => {
  it('composeContainer wires browserCapture + captureWebPageUseCase under the right keys', async () => {
    // Compose the REAL container, then override ONLY the IO boundary with a fake port. If
    // `capture.module.ts` registered the wrong key for either `browserCapture` or
    // `captureWebPageUseCase`, the resolve in the route handler would throw -> this test fails.
    const container = composeContainer(testConfig)
    container.register({ browserCapture: asValue({ capture: async () => fakeResult }) })

    // Sanity: the use-case resolves and is built from the (overridden) port.
    expect(container.resolve('captureWebPageUseCase')).toBeTypeOf('function')

    app = createServer(testConfig, container)

    const res = await app.inject({
      method: 'POST',
      url: RPC_URL,
      payload: { json: { url: 'https://example.com', viewport: { width: 1440, fullHeight: true } } },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json() as { json: CaptureResult }
    expect(body.json.layerTree.root.kind).toBe('frame')
  })
})
