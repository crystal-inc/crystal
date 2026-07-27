import { describe, expect, it, vi } from 'vitest'
import { asValue, createContainer } from 'awilix'
import type { Logger } from 'pino'
import { createLoggerRegistry } from '@/shared/observability/loggerRegistry'
import { registerFrontierRunModule } from '@/features/frontier-run/frontier-run.module'

function makeContainer() {
  const logger = {
    child: vi.fn(() => logger),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    level: 'info',
  }
  const container = createContainer()
  container.register({
    logger: asValue(logger as unknown as Logger),
    loggerRegistry: asValue(
      createLoggerRegistry(logger as unknown as Logger, {}),
    ),
  })
  registerFrontierRunModule(container)
  return container
}

describe('frontier-run module', () => {
  it('registers every use-case and resolves them from a request scope', () => {
    const scope = makeContainer().createScope()
    for (const key of [
      'startFrontierRunUseCase',
      'cancelFrontierRunUseCase',
      'reserveBranchUseCase',
      'settleBranchUseCase',
      'reportUnknownOutcomeUseCase',
      'reconcileBranchUseCase',
      'readArtifactUseCase',
    ]) {
      expect(typeof scope.resolve(key)).toBe('function')
    }
  })

  it('shares ONE event store across request scopes so runs survive between requests', async () => {
    const container = makeContainer()
    const first = container
      .createScope()
      .resolve<{ readProjection: unknown }>('runEventStore')
    const second = container
      .createScope()
      .resolve<{ readProjection: unknown }>('runEventStore')
    expect(first).toBe(second)
  })

  it('builds a fresh use-case per scope', () => {
    const container = makeContainer()
    const a = container.createScope().resolve('startFrontierRunUseCase')
    const b = container.createScope().resolve('startFrontierRunUseCase')
    expect(a).not.toBe(b)
  })
})
