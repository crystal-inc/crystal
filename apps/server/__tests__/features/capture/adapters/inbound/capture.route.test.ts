import { asFunction, asValue, createContainer, type AwilixContainer } from 'awilix'
import { afterEach, describe, expect, it } from 'vitest'
import type { CaptureResult } from '@repo/api-contracts'
import type { FastifyInstance } from 'fastify'
import { createServer } from '@/platform/http/server'
import { buildRpcRouter } from '@/main/router'
import { createCaptureWebPageUseCase } from '@/features/capture/application/capture-web-page.usecase'
import { createLogger } from '@/shared/observability/logger'
import type { AppConfig } from '@/shared/config/env'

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

// The root router mounts each feature namespaced (`{ capture: … }`), so the proc path mirrors
// `apiContract`: `POST /rpc/capture/renderWebLayers`.
const RPC_URL = '/rpc/capture/renderWebLayers'

const validInput = { url: 'https://example.com', viewport: { width: 1440, fullHeight: true } }

// Minimal config for the server build — `createServer` reads `config` for CORS. Origins are
// irrelevant under `app.inject` (same-process), so an empty list is fine.
const testConfig: AppConfig = {
  env: 'test',
  port: 0,
  logLevel: 'error',
  corsOrigins: [],
  capture: { browserbaseApiKey: 'dummy', browserbaseProjectId: 'dummy' },
  secrets: {},
}

// A hand-built container for the route tests. `config` + a fallback `logger` are registered so the
// server build (and any SCOPED real build that touches them) resolves — the IO boundary stays
// faked; the route resolves the use-case from `req.diScope`, which inherits this container.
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

describe('capture RPC route', () => {
  it('(a) happy path: returns 200 with the layer tree (RPC `json` wrapper)', async () => {
    const container = buildTestContainer()
    // Override the use-case with a fake; the route only needs to resolve `captureWebPageUseCase`.
    container.register({ captureWebPageUseCase: asValue(async () => fakeResult) })
    app = createServer(container, buildRpcRouter())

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
    const container = buildTestContainer()
    // Real use-case so the structural SSRF gate (`assertSafeUrl`) runs; the port is never reached.
    container.register({
      captureWebPageUseCase: asValue(
        createCaptureWebPageUseCase({ browserCapture: { capture: async () => fakeResult } }),
      ),
    })
    app = createServer(container, buildRpcRouter())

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

  // --- request-scoping proof ---------------------------------------------------------------
  // These assert the handler genuinely resolves through `req.diScope` (a per-request CHILD of the
  // container), not the root container directly. If scoping were broken (e.g. the handler resolved
  // from a captured root container, or the scope didn't inherit registrations), these would fail.

  it('(c) resolves the use-case via the request scope, NOT a build-time-captured container', async () => {
    // The container at createServer time has NO use-case. We register it AFTER building the server.
    // The handler must read `captureWebPageUseCase` from `req.diScope` at request time (which
    // inherits the late registration); a captured root reference would miss it and 500.
    const container = buildTestContainer()
    app = createServer(container, buildRpcRouter())
    container.register({ captureWebPageUseCase: asValue(async () => fakeResult) })

    const res = await app.inject({ method: 'POST', url: RPC_URL, payload: { json: validInput } })

    expect(res.statusCode).toBe(200)
    const body = res.json() as { json: CaptureResult }
    expect(body.json.layerTree.root.kind).toBe('frame')
  })

  it('(d) each request gets its own scope: a SCOPED use-case is rebuilt per request', async () => {
    // A SCOPED registration is cached within a scope but rebuilt for a fresh scope. If both requests
    // shared one scope (broken scoping), the build count would be 1, not 2.
    let builds = 0
    const container = buildTestContainer()
    container.register({
      captureWebPageUseCase: asFunction(() => {
        builds += 1
        return async () => fakeResult
      }).scoped(),
    })
    app = createServer(container, buildRpcRouter())

    const first = await app.inject({ method: 'POST', url: RPC_URL, payload: { json: validInput } })
    const second = await app.inject({ method: 'POST', url: RPC_URL, payload: { json: validInput } })

    expect(first.statusCode).toBe(200)
    expect(second.statusCode).toBe(200)
    // Two distinct request scopes => two builds. (Root-singleton or a single shared scope => 1.)
    expect(builds).toBe(2)
  })

  it('(e) the scoped logger is the per-request pino child (req.log), not the fallback root', async () => {
    // The fallback logger registered on the container:
    const fallbackLogger = createLogger('silent')
    // A use-case that captures the `logger` it was built with. With scoped registration + the
    // onRequest override, the resolved logger must be the per-request `req.log` (a DISTINCT object
    // from the fallback, carrying a `reqId` binding), proving `req.log` flows into the scope.
    let resolvedLogger: { bindings: () => { reqId?: unknown } } | undefined
    const container = buildTestContainer()
    container.register({
      logger: asValue(fallbackLogger),
      captureWebPageUseCase: asFunction(({ logger }: { logger: { bindings: () => { reqId?: unknown } } }) => {
        resolvedLogger = logger
        return async () => fakeResult
      }).scoped(),
    })
    app = createServer(container, buildRpcRouter())

    const res = await app.inject({ method: 'POST', url: RPC_URL, payload: { json: validInput } })

    expect(res.statusCode).toBe(200)
    // The scoped resolution must NOT be the fallback root logger (the onRequest hook overrode it)...
    expect(resolvedLogger).toBeDefined()
    expect(resolvedLogger).not.toBe(fallbackLogger)
    // ...and it must be Fastify's per-request child, which carries a `reqId` binding.
    expect(resolvedLogger?.bindings().reqId).toBeDefined()
  })
})
