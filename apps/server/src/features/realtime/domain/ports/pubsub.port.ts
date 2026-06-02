import type { BinaryUpdate, RoomId } from '../realtime.types'

/**
 * Cross-node fan-out. With more than one server process, an update applied on node A must reach the
 * connections joined to the same room on node B. The `PubSubPort` broadcasts encoded updates/presence
 * per room across the cluster (Redis pub/sub, NATS, etc.). Single-node deployments register a no-op
 * adapter; the use-cases don't care which.
 *
 * SKELETON: interface only.
 */
export interface PubSubPort {
  /** Publish an encoded room message to all subscribed nodes (including, conventionally, self). */
  publish(roomId: RoomId, message: PubSubMessage): Promise<void>

  /**
   * Subscribe to a room's cross-node messages. The returned function unsubscribes. The handler
   * fan-outs to local connections via the `RoomRegistryPort`/socket layer in the adapter.
   */
  subscribe(roomId: RoomId, handler: (message: PubSubMessage) => void): Promise<() => void>
}

/** A cross-node room message: a doc update or an awareness diff, plus the originating node id. */
export interface PubSubMessage {
  kind: 'update' | 'awareness'
  payload: BinaryUpdate
  /** Originating node id — lets a subscriber skip its own echo. */
  originNodeId: string
  serverSeq: number
}
