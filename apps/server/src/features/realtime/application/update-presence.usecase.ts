import type { BinaryUpdate, ConnectionContext } from '../domain/realtime.types'
import type { PresenceStorePort } from '../domain/ports/presence-store.port'
import type { PubSubPort } from '../domain/ports/pubsub.port'

export interface UpdatePresenceDeps {
  presence: PresenceStorePort
  pubsub: PubSubPort
}

/**
 * Apply an encoded awareness update from a connection (cursor/selection/name/color), then relay the
 * resulting diff to other connections locally + cross-node. Awareness is ephemeral: no persistence,
 * no undo, evicted on idle/disconnect.
 *
 * SKELETON: throws `not implemented`.
 */
export type UpdatePresenceUseCase = (
  context: ConnectionContext,
  awarenessUpdate: BinaryUpdate,
) => Promise<void>

export function createUpdatePresenceUseCase(_deps: UpdatePresenceDeps): UpdatePresenceUseCase {
  return () => {
    throw new Error('updatePresence: not implemented')
  }
}
