import type { ClientHello, ServerHelloResponse } from '../domain/realtime.types'
import type { RoomRegistryPort } from '../domain/ports/room-registry.port'
import type { SyncTransportPort } from '../domain/ports/sync-transport.port'

export interface SyncDocumentDeps {
  sync: SyncTransportPort
  rooms: RoomRegistryPort
}

/**
 * Reconnect / resync: given a client `hello` carrying `stateVector` + `lastSeenServerSeq`, decide
 * whether to send a missing-updates diff, a full snapshot (`needsFullSnapshot`), or accept the
 * incremental sync. Handles the edge cases plain Yjs sync doesn't: compacted snapshots + long
 * offline gaps. The client treats a rejection as an authority divergence and resyncs.
 *
 * SKELETON: throws `not implemented`.
 */
export type SyncDocumentUseCase = (hello: ClientHello) => Promise<ServerHelloResponse>

export function createSyncDocumentUseCase(_deps: SyncDocumentDeps): SyncDocumentUseCase {
  return () => {
    throw new Error('syncDocument: not implemented')
  }
}
