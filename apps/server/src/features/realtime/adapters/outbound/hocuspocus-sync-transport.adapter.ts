import type { Logger } from 'pino'
import type { BinaryUpdate, ConnectionId, RoomId } from '../../domain/realtime.types'
import type { SyncTransportPort } from '../../domain/ports/sync-transport.port'

export interface HocuspocusSyncTransportDeps {
  logger?: Logger
}

/**
 * Hocuspocus / `yjs`-backed `SyncTransportPort`. This is the ONLY place Yjs would be imported (kept
 * out of the skeleton entirely — no `yjs` dependency is added yet). A future swap to y-sweet (yrs)
 * or a custom y-protocol server is a sibling adapter behind this same port, with no document-model
 * change because the wire is the language-neutral Yjs binary protocol.
 *
 * SKELETON: implements {@link SyncTransportPort} with `not implemented` throws. No Yjs import.
 */
export function createHocuspocusSyncTransportAdapter(
  _deps: HocuspocusSyncTransportDeps,
): SyncTransportPort {
  return {
    openDocument(_roomId: RoomId): Promise<void> {
      throw new Error('syncTransport.openDocument: not implemented')
    },
    computeSync(_roomId: RoomId, _clientStateVector: BinaryUpdate): Promise<BinaryUpdate> {
      throw new Error('syncTransport.computeSync: not implemented')
    },
    encodeStateVector(_roomId: RoomId): Promise<BinaryUpdate> {
      throw new Error('syncTransport.encodeStateVector: not implemented')
    },
    applyUpdate(
      _roomId: RoomId,
      _from: ConnectionId,
      _update: BinaryUpdate,
    ): Promise<BinaryUpdate | null> {
      throw new Error('syncTransport.applyUpdate: not implemented')
    },
    encodeSnapshot(_roomId: RoomId): Promise<BinaryUpdate> {
      throw new Error('syncTransport.encodeSnapshot: not implemented')
    },
    closeDocument(_roomId: RoomId): Promise<void> {
      throw new Error('syncTransport.closeDocument: not implemented')
    },
  }
}
