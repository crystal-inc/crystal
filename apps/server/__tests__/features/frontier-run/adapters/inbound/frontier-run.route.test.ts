import { asValue, createContainer, type AwilixContainer } from 'awilix'
import { afterEach, describe, expect, it } from 'vitest'
import type { FastifyInstance } from 'fastify'
import type { FrontierRunProjectionV1 } from '@/contracts/frontier-run'
import { createServer } from '@/platform/http/server'
import { buildRpcRouter } from '@/main/router'
import { createLogger } from '@/shared/observability/logger'
import { createLoggerRegistry } from '@/shared/observability/loggerRegistry'
import { registerFrontierRunModule } from '@/features/frontier-run/frontier-run.module'
import type { AppConfig } from '@/shared/config/env'

const testConfig: AppConfig = {
  env: 'test',
  port: 0,
  logLevel: 'error',
  corsOrigins: [],
  secrets: {},
}

const ref = (artifactId: string, kind: string) => ({
  tenantId: 't1',
  workspaceId: 'w1',
  ownerId: 'o1',
  runId: 'r1',
  artifactId,
  kind,
  sha256: `sha256:${'a'.repeat(64)}`,
  byteLength: 4,
  expiresAt: '2126-08-01T00:00:00.000Z',
})

const startInput = {
  runId: 'r1',
  tenantId: 't1',
  workspaceId: 'w1',
  ownerId: 'o1',
  idempotencyKey: 'idem-run-1',
  taskRef: ref('task-1', 'frontier-task'),
  contextRef: ref('ctx-1', 'frontier-context'),
  finalGenerationPathManifestHash: 'manifest',
  policyHash: 'policy',
  maxCostUsd: 5,
  deadlineAt: '2126-08-01T00:00:00.000Z',
}

/**
 * The real feature module is registered, so these exercise the production wiring end to end: the
 * route resolves through `req.diScope`, the singleton event store survives across requests, and the
 * domain errors map to their stable codes.
 */
function buildTestContainer(): AwilixContainer {
  const container = createContainer()
  const logger = createLogger('silent')
  container.register({
    config: asValue(testConfig),
    logger: asValue(logger),
    loggerRegistry: asValue(createLoggerRegistry(logger, {})),
  })
  registerFrontierRunModule(container)
  return container
}

let app: FastifyInstance | undefined

afterEach(async () => {
  await app?.close()
  app = undefined
})

describe('frontier-run RPC routes', () => {
  it('starts a run and reads it back through the singleton store', async () => {
    app = createServer(buildTestContainer(), buildRpcRouter())

    const started = await app.inject({
      method: 'POST',
      url: '/rpc/frontierRun/start',
      payload: { json: startInput },
    })
    expect(started.statusCode).toBe(200)
    const startedBody = started.json() as { json: FrontierRunProjectionV1 }
    expect(startedBody.json).toMatchObject({
      runId: 'r1',
      revision: 1,
      state: { kind: 'queued' },
    })

    // A SECOND request must see the run — proof the event store is a singleton, not per-scope.
    const fetched = await app.inject({
      method: 'POST',
      url: '/rpc/frontierRun/get',
      payload: { json: { runId: 'r1' } },
    })
    expect(fetched.statusCode).toBe(200)
    const fetchedBody = fetched.json() as { json: FrontierRunProjectionV1 }
    expect(fetchedBody.json.eventHeadHash).toBe(startedBody.json.eventHeadHash)
  })

  it('maps an unknown run to 404 RUN_NOT_FOUND', async () => {
    app = createServer(buildTestContainer(), buildRpcRouter())

    const res = await app.inject({
      method: 'POST',
      url: '/rpc/frontierRun/get',
      payload: { json: { runId: 'nope' } },
    })

    expect(res.statusCode).toBe(404)
    const body = res.json() as { json: { code: string; status: number } }
    expect(body.json.code).toBe('RUN_NOT_FOUND')
    expect(body.json.status).toBe(404)
  })

  it('cancels a branch-free run straight to the terminal state', async () => {
    app = createServer(buildTestContainer(), buildRpcRouter())
    await app.inject({
      method: 'POST',
      url: '/rpc/frontierRun/start',
      payload: { json: startInput },
    })

    const res = await app.inject({
      method: 'POST',
      url: '/rpc/frontierRun/cancel',
      payload: { json: { runId: 'r1' } },
    })

    expect(res.statusCode).toBe(200)
    const body = res.json() as { json: FrontierRunProjectionV1 }
    expect(body.json.state).toMatchObject({
      kind: 'cancelled',
      reason: 'cancel-requested',
    })
  })

  it('denies an artifact read with no authenticated principal', async () => {
    // The transport supplies `{ scope }` only until the auth slice is wired. An artifact read is the
    // slice's security boundary, so a missing principal fails CLOSED (403) rather than crashing.
    app = createServer(buildTestContainer(), buildRpcRouter())
    await app.inject({
      method: 'POST',
      url: '/rpc/frontierRun/start',
      payload: { json: startInput },
    })

    const res = await app.inject({
      method: 'POST',
      url: '/rpc/frontierRun/readArtifact',
      payload: {
        json: {
          runId: 'r1',
          artifactId: 'task-1',
          expectedKind: 'frontier-task',
        },
      },
    })

    expect(res.statusCode).toBe(403)
    const body = res.json() as { json: { code: string } }
    expect(body.json.code).toBe('ARTIFACT_ACCESS_DENIED')
  })

  it('rejects an unknown input field at the contract boundary', async () => {
    app = createServer(buildTestContainer(), buildRpcRouter())

    const res = await app.inject({
      method: 'POST',
      url: '/rpc/frontierRun/get',
      payload: { json: { runId: 'r1', extra: true } },
    })

    expect(res.statusCode).toBeGreaterThanOrEqual(400)
    expect(res.statusCode).toBeLessThan(500)
  })
})
