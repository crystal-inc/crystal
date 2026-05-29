import { asValue, createContainer } from 'awilix'
import { afterEach, describe, expect, it } from 'vitest'
import type { CaptureResult } from '@repo/api-contracts'
import type { FastifyInstance } from 'fastify'
import { createServer } from '../../../platform/http/server'
import { createCaptureWebPageUseCase } from '../application/capture-web-page.usecase'
import type { AppConfig } from '../../../shared/config/env'

// A valid CaptureResult (shape validated against the contract's output schema).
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

const testConfig: AppConfig = {
  env: 'test',
  port: 0,
  logLevel: 'error',
  capture: { browserbaseApiKey: 'dummy', browserbaseProjectId: 'dummy' },
}

// Confirmed against a live RPCHandler: implementing `apiContract.capture` makes the proc key the
// bare `renderWebLayers`, so the RPC URL is `POST /rpc/renderWebLayers` (NOT `capture.renderWebLayers`).
const RPC_URL = '/rpc/renderWebLayers'

const validInput = { url: 'https://example.com', viewport: { width: 1440, fullHeight: true } }

let app: FastifyInstance | undefined

afterEach(async () => {
  await app?.close()
  app = undefined
})

describe('capture RPC route', () => {
  it('(a) happy path: returns 200 with the layer tree (RPC `json` wrapper)', async () => {
    const container = createContainer()
    // Override the use-case with a fake; the route only needs to resolve `captureWebPageUseCase`.
    container.register({ captureWebPageUseCase: asValue(async () => fakeResult) })
    app = createServer(testConfig, container)

    const res = await app.inject({
      method: 'POST',
      url: RPC_URL,
      payload: { json: validInput },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json() as { json: CaptureResult }
    // RPC protocol wraps the output in `json`.
    expect(body.json.layerTree).toEqual(fakeResult.layerTree)
    expect(body.json.layerTree.root.kind).toBe('frame')
  })

  it('(b) error mapping: structural SSRF gate -> 400 with stable code UNSAFE_URL', async () => {
    const container = createContainer()
    // Real use-case so the structural SSRF gate (`assertSafeUrl`) runs; the port is never reached.
    container.register({
      captureWebPageUseCase: asValue(
        createCaptureWebPageUseCase({ browserCapture: { capture: async () => fakeResult } }),
      ),
    })
    app = createServer(testConfig, container)

    const res = await app.inject({
      method: 'POST',
      url: RPC_URL,
      payload: { json: { url: 'http://169.254.169.254/', viewport: { width: 1440, fullHeight: true } } },
    })

    // HTTP status mirrors the ORPCError status (UnsafeUrlError.httpStatus === 400).
    expect(res.statusCode).toBe(400)
    expect(res.statusCode).toBeGreaterThanOrEqual(400)
    expect(res.statusCode).toBeLessThan(500)
    // RPC error body is wrapped in `json` and carries the stable domain code.
    const body = res.json() as { json: { code: string; status: number; message: string } }
    expect(body.json.code).toBe('UNSAFE_URL')
    expect(body.json.status).toBe(400)
  })
})
