/**
 * Realtime (collaboration) domain types — rooms, connections, presence, and the sync/awareness
 * envelope. This feature is the NEUTRAL transport layer: rooms, presence, connection auth, broadcast,
 * reconnect. Yjs is one possible sync substrate behind a port, NOT the architecture.
 *
 * SKELETON: type definitions only.
 *
 * ── Yjs stays behind the port ────────────────────────────────────────────────────────────────────
 * The Yjs binary sync protocol (`y-protocols`: SyncStep1 / SyncStep2 / Update) and the awareness
 * CRDT are encoded as opaque byte buffers at this boundary. We model them as {@link BinaryUpdate}
 * (`Uint8Array`) so NO Yjs type appears in any port signature — swapping the sync engine (Hocuspocus
 * now; y-sweet/yrs or a custom y-protocol server later) never touches these types. The server can
 * stay "dumb": store + broadcast opaque updates without parsing CRDT internals.
 */

/** Opaque, stable room id. A room corresponds 1:1 to a collaborative document. */
export type RoomId = string & { readonly __brand: 'RoomId' }

/** The document a room hosts (owned by the documents feature; mirrored here as an opaque id). */
export type DocumentId = string & { readonly __brand: 'DocumentId' }

/** A single live client connection within a room. */
export type ConnectionId = string & { readonly __brand: 'ConnectionId' }

/** The Yjs awareness client id (a 32-bit number per the awareness CRDT). */
export type AwarenessClientId = number

/**
 * Opaque binary buffer carrying a Yjs sync message, an update, a state vector, or an awareness
 * update. Deliberately NOT a Yjs type — the realtime ports never parse CRDT internals.
 */
export type BinaryUpdate = Uint8Array

/** Coarse access level a connection holds within a room. Fine permissions live in `documents`. */
export type RoomAccess = 'owner' | 'editor' | 'commenter' | 'viewer'

/** A collaborative room: the server-side coordination unit for one document's live editing. */
export interface Room {
  id: RoomId
  documentId: DocumentId
  createdAt: number
  /** Connections currently joined. */
  connectionCount: number
  /** Monotonic server sequence — the last applied update's ordinal (for resync `lastSeenServerSeq`). */
  serverSeq: number
}

/**
 * Everything known about an inbound connection at authorize-time. The `ConnectionAuthorizer` decides
 * accept/reject from this; downstream use-cases attach it to every message handled on the socket.
 */
export interface ConnectionContext {
  connectionId: ConnectionId
  roomId: RoomId
  documentId: DocumentId
  /** The authenticated actor (resolved by the auth feature's principal hook before the WS upgrade). */
  userId: string
  /** Bearer credential presented in the WS `hello` (verified by the authorizer, not stored). */
  authToken: string
  /** Best-effort connection metadata for presence + audit. */
  userAgent: string | null
  ipHash: string | null
}

/** Outcome of {@link ConnectionAuthorizerPort.authorize}. */
export interface AuthorizationDecision {
  allowed: boolean
  access: RoomAccess | null
  /** Set when `allowed === false` — a stable, client-presentable reason. */
  reason: ConnectionRejectionReason | null
}

export type ConnectionRejectionReason =
  | 'unauthenticated'
  | 'forbidden'
  | 'room-not-found'
  | 'document-not-found'
  | 'room-full'
  | 'rate-limited'

/**
 * One peer's ephemeral awareness slot (cursor, selection, name, color). The awareness CRDT keeps a
 * single entry per `clientId` that only that client may modify, and evicts entries idle > ~30s.
 * The `state` payload is opaque app JSON, encoded by the client; the server relays it untouched.
 */
export interface Presence {
  clientId: AwarenessClientId
  connectionId: ConnectionId
  userId: string
  /** Opaque, app-defined presence JSON (cursor position, selection, display name, color, …). */
  state: Readonly<Record<string, unknown>> | null
  /** Last update timestamp; drives the idle-eviction sweep. */
  updatedAt: number
}

// ── Sync / reconnect envelope (the non-Yjs contract layered over y-protocols) ─────────────────────

/** Client → server opening handshake (mirrors `realtime-protocol` §8.4 client hello). */
export interface ClientHello {
  documentId: DocumentId
  roomId: RoomId
  authToken: string
  /** The client's current Yjs state vector (opaque), so the server can compute the missing diff. */
  stateVector: BinaryUpdate
  /** Last server sequence the client saw; used to detect long offline gaps. */
  lastSeenServerSeq: number
}

/** Server → client response to a {@link ClientHello}. */
export type ServerHelloResponse =
  | { kind: 'accepted'; access: RoomAccess; currentServerSeq: number; sync: BinaryUpdate }
  | { kind: 'rejected'; reason: ConnectionRejectionReason }
  | { kind: 'needsFullSnapshot'; currentServerSeq: number }
  | { kind: 'missingUpdates'; updates: readonly BinaryUpdate[]; currentServerSeq: number }

/** Server → client live messages after the handshake. */
export type ServerMessage =
  | { kind: 'updateAccepted'; serverSeq: number }
  | { kind: 'updateRejected'; reason: UpdateRejectionReason }
  | { kind: 'remoteUpdate'; update: BinaryUpdate; serverSeq: number }
  | { kind: 'snapshotRequired' }
  | { kind: 'permissionChanged'; access: RoomAccess }
  | { kind: 'kicked'; reason: ConnectionRejectionReason }

export type UpdateRejectionReason =
  | 'forbidden'
  | 'too-large'
  | 'rate-limited'
  | 'malformed'
  | 'stale-permission'
