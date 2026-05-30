import type { AwilixContainer } from 'awilix'
import type {
  BinaryUpdate,
  ClientHello,
  ConnectionContext,
  ServerHelloResponse,
  ServerMessage,
} from '../../domain/realtime.types'
import type { BroadcastUpdateUseCase } from '../../application/broadcast-update.usecase'
import type { JoinRoomUseCase } from '../../application/join-room.usecase'
import type { SyncDocumentUseCase } from '../../application/sync-document.usecase'
import type { UpdatePresenceUseCase } from '../../application/update-presence.usecase'

/**
 * Per-connection context handed to the WS handler: the request-scoped Awilix scope (from which it
 * resolves the realtime use-cases). The verified `Principal` is attached upstream by the auth
 * feature's principal hook BEFORE the WS upgrade, then folded into each message's `ConnectionContext`.
 *
 * NOTE: realtime is a WEBSOCKET inbound (not oRPC). This file is a transport-neutral handler factory
 * — it does NOT bind to a concrete WS server (Fastify `@fastify/websocket`, `ws`, …); that lives in
 * `platform/realtime/` and is wired from `main/` once realtime is implemented. No WS dependency is
 * added in the skeleton.
 */
export interface RealtimeConnectionContext {
  scope: AwilixContainer
}

/**
 * Build the message dispatcher for one connection. The concrete WS server decodes a frame into one
 * of the union members below and calls `handle`; the handler routes to the matching use-case.
 *
 * SKELETON: handlers resolve use-cases whose methods throw `not implemented`. Not mounted by any
 * transport (see `main/compose.ts` unwired-features note).
 */
export function buildRealtimeConnectionHandler(context: RealtimeConnectionContext) {
  const joinRoom = context.scope.resolve<JoinRoomUseCase>('joinRoomUseCase')
  const syncDocument = context.scope.resolve<SyncDocumentUseCase>('syncDocumentUseCase')
  const broadcastUpdate = context.scope.resolve<BroadcastUpdateUseCase>('broadcastUpdateUseCase')
  const updatePresence = context.scope.resolve<UpdatePresenceUseCase>('updatePresenceUseCase')

  return {
    /** Client `hello` → join + initial sync. */
    onHello(hello: ClientHello): Promise<ServerHelloResponse> {
      return syncDocument(hello)
    },
    /** A raw Yjs document update from the client. */
    onUpdate(message: InboundUpdateMessage): Promise<ServerMessage> {
      return broadcastUpdate(message.context, message.update)
    },
    /** An awareness (presence) update from the client. */
    onPresence(message: InboundPresenceMessage): Promise<void> {
      return updatePresence(message.context, message.awarenessUpdate)
    },
    /** Re-handshake on reconnect (re-uses join-room with a fresh state vector). */
    onRejoin(message: InboundRejoinMessage): Promise<ServerHelloResponse> {
      return joinRoom(message.context, message.stateVector)
    },
  }
}

export type RealtimeConnectionHandler = ReturnType<typeof buildRealtimeConnectionHandler>

interface InboundUpdateMessage {
  context: ConnectionContext
  update: BinaryUpdate
}
interface InboundPresenceMessage {
  context: ConnectionContext
  awarenessUpdate: BinaryUpdate
}
interface InboundRejoinMessage {
  context: ConnectionContext
  stateVector: BinaryUpdate
}
