import { asFunction, type AwilixContainer } from 'awilix'
import type { AppConfig } from '../../shared/config/env'
import type { Logger } from 'pino'
import { createConnectionAuthorizerAdapter } from './adapters/outbound/connection-authorizer.adapter'
import { createHocuspocusSyncTransportAdapter } from './adapters/outbound/hocuspocus-sync-transport.adapter'
import { createInMemoryRoomRegistry } from './adapters/outbound/in-memory-room-registry.adapter'
import { createRedisPubSubAdapter } from './adapters/outbound/redis-pubsub.adapter'
import { createYjsAwarenessPresenceAdapter } from './adapters/outbound/yjs-awareness-presence.adapter'
import { createAuthorizeConnectionUseCase } from './application/authorize-connection.usecase'
import { createBroadcastUpdateUseCase } from './application/broadcast-update.usecase'
import { createJoinRoomUseCase } from './application/join-room.usecase'
import { createSyncDocumentUseCase } from './application/sync-document.usecase'
import { createUpdatePresenceUseCase } from './application/update-presence.usecase'

/**
 * Wire the realtime feature's ports → adapters into the root container.
 *
 * SKELETON + UNWIRED: complete + ready, but intentionally NOT called from `main/compose.ts`, and the
 * WS handler is NOT mounted on any transport. Every adapter/use-case throws `not implemented`.
 *
 * Lifetimes: the sync transport, room registry, presence store, and pub/sub hold per-PROCESS state
 * (open Yjs docs, the room table, awareness CRDTs, the Redis connection), so they are SINGLETON.
 * Use-cases are SCOPED (built per connection/request, pick up the scoped logger). This matches the
 * spec's DI lifetime guidance (outbound resources singleton; use-cases scoped).
 */
// TODO: Add remote sync and presence transport after the collaboration protocol is approved.
export function registerRealtimeModule(container: AwilixContainer): void {
  container.register({
    // outbound adapters — process-lived resources → SINGLETON
    syncTransport: asFunction(({ logger }: { logger: Logger }) =>
      createHocuspocusSyncTransportAdapter({ logger }),
    ).singleton(),
    roomRegistry: asFunction(() => createInMemoryRoomRegistry()).singleton(),
    presenceStore: asFunction(() => createYjsAwarenessPresenceAdapter()).singleton(),
    pubsub: asFunction(({ config }: { config: AppConfig }) =>
      // node id derives from config in the real impl; a placeholder keeps the wiring honest.
      createRedisPubSubAdapter({ nodeId: `node-${config.port}` }),
    ).singleton(),
    connectionAuthorizer: asFunction(() => createConnectionAuthorizerAdapter()).singleton(),

    // use-cases → SCOPED
    authorizeConnectionUseCase: asFunction(({ connectionAuthorizer }) =>
      createAuthorizeConnectionUseCase({ authorizer: connectionAuthorizer }),
    ).scoped(),
    joinRoomUseCase: asFunction(
      ({ connectionAuthorizer, roomRegistry, syncTransport, presenceStore }) =>
        createJoinRoomUseCase({
          authorizer: connectionAuthorizer,
          rooms: roomRegistry,
          sync: syncTransport,
          presence: presenceStore,
        }),
    ).scoped(),
    syncDocumentUseCase: asFunction(({ syncTransport, roomRegistry }) =>
      createSyncDocumentUseCase({ sync: syncTransport, rooms: roomRegistry }),
    ).scoped(),
    broadcastUpdateUseCase: asFunction(({ syncTransport, roomRegistry, pubsub }) =>
      createBroadcastUpdateUseCase({ sync: syncTransport, rooms: roomRegistry, pubsub }),
    ).scoped(),
    updatePresenceUseCase: asFunction(({ presenceStore, pubsub }) =>
      createUpdatePresenceUseCase({ presence: presenceStore, pubsub }),
    ).scoped(),
  })
}
