import type {
  AwarenessClientId,
  BinaryUpdate,
  ConnectionId,
  Presence,
  RoomId,
} from '../../domain/realtime.types'
import type { PresenceStorePort } from '../../domain/ports/presence-store.port'

/**
 * `y-protocols/awareness`-backed `PresenceStorePort`. The awareness CRDT lives here (kept out of the
 * skeleton — no `y-protocols` dependency added). Encoded diffs are relayed verbatim; the decoded
 * {@link Presence} view is reconstructed for server-side reads.
 *
 * SKELETON: implements {@link PresenceStorePort} with `not implemented` throws. No Yjs import.
 */
export function createYjsAwarenessPresenceAdapter(): PresenceStorePort {
  return {
    applyAwarenessUpdate(
      _roomId: RoomId,
      _connectionId: ConnectionId,
      _update: BinaryUpdate,
    ): Promise<BinaryUpdate> {
      throw new Error('presenceStore.applyAwarenessUpdate: not implemented')
    },
    list(_roomId: RoomId): Promise<readonly Presence[]> {
      throw new Error('presenceStore.list: not implemented')
    },
    encodeState(_roomId: RoomId): Promise<BinaryUpdate> {
      throw new Error('presenceStore.encodeState: not implemented')
    },
    remove(_roomId: RoomId, _clientId: AwarenessClientId): Promise<BinaryUpdate> {
      throw new Error('presenceStore.remove: not implemented')
    },
    sweepIdle(_roomId: RoomId, _now: number): Promise<BinaryUpdate | null> {
      throw new Error('presenceStore.sweepIdle: not implemented')
    },
  }
}
