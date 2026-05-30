import type { ConnectionId, DocumentId, Room, RoomId } from '../../domain/realtime.types'
import type { RoomRegistryPort } from '../../domain/ports/room-registry.port'

/**
 * In-memory `RoomRegistryPort` — the per-node room/connection table. Placeholder for the real
 * implementation (still in-memory per node, but with eviction + metrics + the idle sweep). Kept as a
 * stub so no half-real room lifecycle ships early.
 *
 * SKELETON: throws `not implemented`.
 */
export function createInMemoryRoomRegistry(): RoomRegistryPort {
  return {
    getOrCreate(_documentId: DocumentId): Promise<Room> {
      throw new Error('roomRegistry.getOrCreate: not implemented')
    },
    get(_roomId: RoomId): Promise<Room | null> {
      throw new Error('roomRegistry.get: not implemented')
    },
    addConnection(_roomId: RoomId, _connectionId: ConnectionId): Promise<Room> {
      throw new Error('roomRegistry.addConnection: not implemented')
    },
    removeConnection(_roomId: RoomId, _connectionId: ConnectionId): Promise<void> {
      throw new Error('roomRegistry.removeConnection: not implemented')
    },
    listConnections(_roomId: RoomId): Promise<readonly ConnectionId[]> {
      throw new Error('roomRegistry.listConnections: not implemented')
    },
    bumpServerSeq(_roomId: RoomId): Promise<number> {
      throw new Error('roomRegistry.bumpServerSeq: not implemented')
    },
  }
}
