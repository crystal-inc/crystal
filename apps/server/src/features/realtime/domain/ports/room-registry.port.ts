import type { ConnectionId, DocumentId, Room, RoomId } from '../realtime.types'

/**
 * Tracks live rooms + their connections on THIS server node. The authoritative "who is where".
 * In-memory per-node in prod (cross-node fan-out is the `PubSubPort`'s job); a pure map in tests.
 *
 * SKELETON: interface only.
 */
export interface RoomRegistryPort {
  /** Find an existing room for a document, or create one (rooms map 1:1 to documents). */
  getOrCreate(documentId: DocumentId): Promise<Room>

  get(roomId: RoomId): Promise<Room | null>

  /** Register a freshly-joined connection; returns the updated room. */
  addConnection(roomId: RoomId, connectionId: ConnectionId): Promise<Room>

  /** Drop a connection on disconnect; the room is reaped when its last connection leaves. */
  removeConnection(roomId: RoomId, connectionId: ConnectionId): Promise<void>

  /** Connection ids currently joined to a room (broadcast fan-out target on this node). */
  listConnections(roomId: RoomId): Promise<readonly ConnectionId[]>

  /** Advance + return the room's monotonic server sequence (called per accepted update). */
  bumpServerSeq(roomId: RoomId): Promise<number>
}
