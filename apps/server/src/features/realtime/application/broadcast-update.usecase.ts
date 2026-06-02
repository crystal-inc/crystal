import type {
  BinaryUpdate,
  ConnectionContext,
  ServerMessage,
} from '../domain/realtime.types'
import type { PubSubPort } from '../domain/ports/pubsub.port'
import type { RoomRegistryPort } from '../domain/ports/room-registry.port'
import type { SyncTransportPort } from '../domain/ports/sync-transport.port'

export interface BroadcastUpdateDeps {
  sync: SyncTransportPort
  rooms: RoomRegistryPort
  pubsub: PubSubPort
}

/**
 * Receive a raw Yjs update from a connection (the low-level local-edit sync path): run coarse
 * checks (auth/size/rate-limit happen upstream in the adapter), apply it to the authoritative doc,
 * bump the room server seq, then fan the rebroadcast diff out to local connections AND cross-node
 * via pub/sub. Returns the `updateAccepted`/`updateRejected` message for the originating client.
 *
 * SKELETON: throws `not implemented`.
 */
export type BroadcastUpdateUseCase = (
  context: ConnectionContext,
  update: BinaryUpdate,
) => Promise<ServerMessage>

export function createBroadcastUpdateUseCase(_deps: BroadcastUpdateDeps): BroadcastUpdateUseCase {
  return () => {
    throw new Error('broadcastUpdate: not implemented')
  }
}
