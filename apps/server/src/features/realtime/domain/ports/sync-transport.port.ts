import type { BinaryUpdate, ConnectionId, RoomId } from '../realtime.types'

/**
 * The sync engine seam. Owns the Yjs server-side document lifecycle for a room: load the
 * authoritative doc, compute the initial sync diff against a client's state vector, apply inbound
 * binary updates, and produce the rebroadcast diff. ALL payloads are opaque {@link BinaryUpdate}s —
 * this is the ONLY place Yjs lives, and it lives behind this interface.
 *
 * Concrete adapters: Hocuspocus now; y-sweet (Rust/yrs) or a custom y-protocol server later. Because
 * the wire is the language-neutral Yjs binary protocol, swapping the engine is an adapter change
 * with no document-model impact.
 *
 * SKELETON: interface only.
 */
export interface SyncTransportPort {
  /** Ensure the authoritative server-side doc for a room is loaded/ready. */
  openDocument(roomId: RoomId): Promise<void>

  /**
   * Compute the sync payload a newly-joined client needs, given its state vector (the missing
   * server→client diff). Opaque bytes in, opaque bytes out.
   */
  computeSync(roomId: RoomId, clientStateVector: BinaryUpdate): Promise<BinaryUpdate>

  /** Encode the room doc's current state vector (sent to clients so they can request the diff). */
  encodeStateVector(roomId: RoomId): Promise<BinaryUpdate>

  /**
   * Apply an inbound binary update from a connection to the authoritative doc. Returns the diff to
   * rebroadcast to OTHER connections (or null if the update was a no-op). Post-apply invariant
   * checks happen in the use-case, not here.
   */
  applyUpdate(
    roomId: RoomId,
    from: ConnectionId,
    update: BinaryUpdate,
  ): Promise<BinaryUpdate | null>

  /** Encode the room doc's full state for snapshotting / `needsFullSnapshot` responses. */
  encodeSnapshot(roomId: RoomId): Promise<BinaryUpdate>

  /** Release the server-side doc when the room is reaped. */
  closeDocument(roomId: RoomId): Promise<void>
}
