import type {
  BinaryUpdate,
  ConnectionContext,
  ServerHelloResponse,
} from '../domain/realtime.types'
import type { ConnectionAuthorizerPort } from '../domain/ports/connection-authorizer.port'
import type { PresenceStorePort } from '../domain/ports/presence-store.port'
import type { RoomRegistryPort } from '../domain/ports/room-registry.port'
import type { SyncTransportPort } from '../domain/ports/sync-transport.port'

export interface JoinRoomDeps {
  authorizer: ConnectionAuthorizerPort
  rooms: RoomRegistryPort
  sync: SyncTransportPort
  presence: PresenceStorePort
}

/**
 * Handle a client `hello`: authorize → get-or-create the room → open the authoritative doc →
 * register the connection → compute the initial sync diff against the client's state vector →
 * return the `accepted` response (or a `rejected` / `needsFullSnapshot` envelope).
 *
 * SKELETON: throws `not implemented`.
 */
export type JoinRoomUseCase = (
  context: ConnectionContext,
  clientStateVector: BinaryUpdate,
) => Promise<ServerHelloResponse>

export function createJoinRoomUseCase(_deps: JoinRoomDeps): JoinRoomUseCase {
  return () => {
    throw new Error('joinRoom: not implemented')
  }
}
