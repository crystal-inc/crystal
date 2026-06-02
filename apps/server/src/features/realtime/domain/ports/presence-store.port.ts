import type {
  AwarenessClientId,
  BinaryUpdate,
  ConnectionId,
  Presence,
  RoomId,
} from '../realtime.types'

/**
 * Holds ephemeral per-connection presence (the awareness CRDT state) for a room. Mirrors the
 * awareness protocol: one entry per `clientId`, only that client mutates it, idle entries evicted
 * after ~30s. The encoded awareness diff (`BinaryUpdate`) is relayed verbatim; the decoded
 * {@link Presence} view is for server-side reads (presence UI, audit) only.
 *
 * SKELETON: interface only.
 */
export interface PresenceStorePort {
  /** Apply an encoded awareness update from a connection; returns the encoded diff to broadcast. */
  applyAwarenessUpdate(
    roomId: RoomId,
    connectionId: ConnectionId,
    update: BinaryUpdate,
  ): Promise<BinaryUpdate>

  /** Current decoded presence entries in a room (server-side read). */
  list(roomId: RoomId): Promise<readonly Presence[]>

  /** Encoded full awareness state for a room — sent to a client on join. */
  encodeState(roomId: RoomId): Promise<BinaryUpdate>

  /** Remove a connection's presence on disconnect (emits a removal awareness diff). */
  remove(roomId: RoomId, clientId: AwarenessClientId): Promise<BinaryUpdate>

  /** Evict entries idle longer than the awareness timeout; returns the removal diff (or null). */
  sweepIdle(roomId: RoomId, now: number): Promise<BinaryUpdate | null>
}
