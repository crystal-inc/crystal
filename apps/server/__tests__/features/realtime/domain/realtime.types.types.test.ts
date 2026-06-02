import { expectTypeOf } from 'vitest'
import type {
  BinaryUpdate,
  ClientHello,
  ConnectionContext,
  Presence,
  Room,
  ServerHelloResponse,
  ServerMessage,
} from '@/features/realtime/domain/realtime.types'
import type { SyncTransportPort } from '@/features/realtime/domain/ports/sync-transport.port'

// Yjs stays behind the port: the sync payloads are opaque bytes, never a Yjs type.
expectTypeOf<BinaryUpdate>().toEqualTypeOf<Uint8Array>()

// The sync transport's signatures expose ONLY BinaryUpdate (no Yjs types leak through the port).
expectTypeOf<SyncTransportPort['computeSync']>().parameters.toEqualTypeOf<
  [Room['id'], BinaryUpdate]
>()
expectTypeOf<SyncTransportPort['applyUpdate']>().returns.resolves.toEqualTypeOf<BinaryUpdate | null>()

// The hello carries the reconnect envelope fields (state vector + last seen seq).
expectTypeOf<ClientHello>().toHaveProperty('stateVector').toEqualTypeOf<BinaryUpdate>()
expectTypeOf<ClientHello>().toHaveProperty('lastSeenServerSeq').toEqualTypeOf<number>()

// ServerHelloResponse is a discriminated union on `kind`.
expectTypeOf<ServerHelloResponse>().toHaveProperty('kind')
expectTypeOf<Extract<ServerHelloResponse, { kind: 'accepted' }>>().toHaveProperty('sync')

// ServerMessage covers the live message variants.
expectTypeOf<Extract<ServerMessage, { kind: 'remoteUpdate' }>>().toHaveProperty('update')

// Presence state is opaque app JSON, relayed verbatim.
expectTypeOf<Presence>()
  .toHaveProperty('state')
  .toEqualTypeOf<Readonly<Record<string, unknown>> | null>()

// ConnectionContext carries the authenticated actor + room linkage.
expectTypeOf<ConnectionContext>().toHaveProperty('userId').toEqualTypeOf<string>()
