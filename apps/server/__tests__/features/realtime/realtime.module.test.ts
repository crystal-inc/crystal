import { asValue, createContainer } from 'awilix'
import { describe, expect, it } from 'vitest'
import { createLogger } from '@/shared/observability/logger'
import { parseConfig } from '@/shared/config/env'
import { registerRealtimeModule } from '@/features/realtime/realtime.module'
import type { JoinRoomUseCase } from '@/features/realtime/application/join-room.usecase'

const TEST_ENV = {
  NODE_ENV: 'test',
  BROWSERBASE_API_KEY: 'k',
  BROWSERBASE_PROJECT_ID: 'p',
}

/**
 * The realtime module is a SKELETON: registration wires the keys, but every resolved adapter/use-case
 * method throws `not implemented`. These tests assert the wiring is resolvable + inert.
 */
describe('realtime module (skeleton)', () => {
  function compose() {
    const config = parseConfig(TEST_ENV)
    const container = createContainer()
    container.register({
      config: asValue(config),
      logger: asValue(createLogger(config.logLevel)),
    })
    registerRealtimeModule(container)
    return container.createScope()
  }

  it('registers all use-case + adapter keys (resolvable)', () => {
    const scope = compose()
    for (const key of [
      'syncTransport',
      'roomRegistry',
      'presenceStore',
      'pubsub',
      'connectionAuthorizer',
      'authorizeConnectionUseCase',
      'joinRoomUseCase',
      'syncDocumentUseCase',
      'broadcastUpdateUseCase',
      'updatePresenceUseCase',
    ]) {
      expect(() => scope.resolve(key)).not.toThrow()
    }
  })

  it('resolved use-cases are inert stubs (throw not implemented)', () => {
    const scope = compose()
    const joinRoom = scope.resolve<JoinRoomUseCase>('joinRoomUseCase')
    expect(() =>
      joinRoom(
        {
          connectionId: 'c' as never,
          roomId: 'r' as never,
          documentId: 'd' as never,
          userId: 'u',
          authToken: 't',
          userAgent: null,
          ipHash: null,
        },
        new Uint8Array(),
      ),
    ).toThrow('joinRoom: not implemented')
  })
})
