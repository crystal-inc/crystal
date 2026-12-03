import { isWorkspaceSchemaUpgradeOrigin } from '@repo/workspace/migrations';
import {
  createReconnectBackoff,
  type ReconnectBackoff,
} from '@/shared/sync/retryBackoff';
import {
  observeWorkspaceCanonicalApply,
  type WorkspaceCanonicalCommit,
} from './workspaceCanonicalActivity';
import {
  CollaborationServerFrameSchema,
  type CollaborationGestureAssociation,
  type CollaborationState,
} from '@repo/api-contracts';
import { getWorkspaceCollaboration } from './collaboration/documentPresence';
import {
  applyWorkspaceUpdateInParts,
  partedWorkspaceUpdate,
  type PartedWorkspaceApply,
  WorkspaceDestroyedDuringApplyError,
} from './applyWorkspaceUpdateInParts';
import {
  inspectLocalWorkspaceTransaction,
  inspectRawWorkspaceUpdateProtection,
  type RawWorkspaceUpdateProtectionResultV1,
  type WorkspaceDoc,
  type WorkspaceUpdateParts,
} from '@repo/workspace';
import {
  RealtimeAuthorSchema,
  WORKSPACE_REALTIME_CLOSE_CODE,
  isCompactDocumentClose,
  type RealtimeAuthor,
} from '@repo/api-contracts';
import type { AuthorizedFetch } from '@/features/auth/authorizedFetch';
import {
  base64ToBytes as decodeBase64,
  bytesToBase64,
  devTrace,
  sha256,
  sha256Async,
} from '@repo/shared';
import * as Y from 'yjs';
import { z } from 'zod';
import type {
  CoveredState,
  LargeUpdateInput,
  LargeUpdateReceipt,
} from './documentSync/documentSyncRuntime';
import {
  DocumentUpdateRejectedError,
  mayLackServerHistory,
} from './documentSync/documentUpdateRejected';
import {
  CanonicalDocumentIntegrityError,
  CanonicalUpdateHttpError,
  DOCUMENT_UPDATE_INTEGRITY,
  CanonicalUpdateLaggingError,
  CanonicalUpdateTransportError,
  documentHttpOrigin,
  readCanonicalUpdates,
  readDocumentErrorCode,
  transport,
  type CanonicalUpdate,
} from './documentSync/readCanonicalUpdates';
import { parseRetryAfter } from '@/shared/sync/retryAfter';
import { updateCoversServerStateVector } from './documentSync/bootstrapCoverage';
import {
  captureAttachedState,
  encodeAttachedStateMissingFrom,
  type AttachedStateCapture,
} from './attachedStateCapture';
import {
  deleteSetCovers,
  type CatchUpBasis,
} from './documentSync/updateCoverage';
import {
  agentOriginFor,
  isAgentOrigin,
  releaseAgentOrigins,
} from './agentOrigins';
import { rememberPreApplySelection } from './useUndo';
import { MAX_DOCUMENT_BYTES_CEILING } from './documentSync/documentByteCeiling';
import type {
  AppliedWorkspaceAuthorityV1,
  WorkspaceConnectivityV1,
  WorkspaceHeadController,
} from './workspaceHead';

const SHA_256 = /^sha256:[0-9a-f]{64}$/;
// Canonical server commits include embedded resources, and bootstrap frames can
// carry the complete snapshot.
const MAX_DOCUMENT_FRAME_BYTES = MAX_DOCUMENT_BYTES_CEILING;
const MAX_STATE_VECTOR_BYTES = 2_000_000;
const MAX_WEBSOCKET_UPDATE_CHARACTERS = 2_000_000;
const MAX_INLINE_HEAD_UPDATE_BYTES = 1_000_000;
/**
 * The largest update a held atomic action is merged into. Production servers
 * refuse a staged update over their document limit (128 MiB by default, read
 * from upload capabilities), so half of it keeps a merged action sendable; an
 * action that wrote more leaves as consecutive records of at most this size.
 * Without a staged transport the bound is what fits one inline frame.
 */
const MAX_HELD_UPDATE_BYTES = 64 * 1024 * 1024;
const MAX_INLINE_UPDATE_BYTES = (MAX_WEBSOCKET_UPDATE_CHARACTERS / 4) * 3;
const REMOTE_WORKSPACE_ORIGIN = Object.freeze({
  kind: 'workspace-realtime-remote',
});

const idSchema = z.string().regex(/^[A-Za-z0-9_-][A-Za-z0-9._:-]{0,511}$/);
const digestSchema = z.string().regex(SHA_256);
const sequenceSchema = z.number().int().nonnegative().safe();
const documentBinarySchema = z
  .string()
  .max(4 * Math.ceil(MAX_DOCUMENT_FRAME_BYTES / 3));
const stateVectorSchema = z
  .string()
  .max(4 * Math.ceil(MAX_STATE_VECTOR_BYTES / 3));
const accessSchema = z.enum(['owner', 'editor', 'commenter', 'viewer']);
const rejectionReasonSchema = z.enum([
  'unauthenticated',
  'forbidden',
  'room-not-found',
  'document-not-found',
  'room-full',
  'rate-limited',
  'document-integrity',
]);

const authoritativeUpdateSchema = z
  .object({
    documentId: idSchema,
    generation: sequenceSchema,
    updateId: idSchema,
    update: documentBinarySchema,
    serverSeq: sequenceSchema,
    stateHash: digestSchema,
    /** Who wrote the row; absent (an older server) means a user author. */
    author: RealtimeAuthorSchema.optional(),
  })
  .strict();

const serverFrameSchema = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('snapshotPointer'),
      documentId: idSchema,
      access: accessSchema,
      generation: sequenceSchema,
      currentServerSeq: sequenceSchema,
      stateHash: digestSchema,
      snapshotUpdateDigest: digestSchema,
      stateVector: stateVectorSchema,
      digest: digestSchema,
      byteLength: z.number().int().positive().max(MAX_DOCUMENT_FRAME_BYTES),
      url: z.string().max(4096),
    })
    .strict(),
  z
    .object({
      kind: z.literal('accepted'),
      documentId: idSchema,
      access: accessSchema,
      generation: sequenceSchema,
      currentServerSeq: sequenceSchema,
      stateHash: digestSchema,
      /**
       * Nothing reads it: an accepted frame carries the missing diff, not a
       * snapshot to verify. Servers stopped computing it (a full encode and
       * hash of the document per hello); older ones still send one.
       */
      snapshotUpdateDigest: digestSchema.optional(),
      stateVector: stateVectorSchema,
      sync: documentBinarySchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('needsFullSnapshot'),
      documentId: idSchema,
      generation: sequenceSchema,
      currentServerSeq: sequenceSchema,
      stateHash: digestSchema,
      snapshotUpdateDigest: digestSchema,
      stateVector: stateVectorSchema,
      snapshot: documentBinarySchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('missingUpdates'),
      documentId: idSchema,
      access: accessSchema,
      generation: sequenceSchema,
      currentServerSeq: sequenceSchema,
      stateHash: digestSchema,
      updates: z.array(authoritativeUpdateSchema).max(10_000),
    })
    .strict(),
  z
    .object({
      kind: z.literal('rejected'),
      reason: rejectionReasonSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('headAdvanced'),
      documentId: idSchema,
      generation: sequenceSchema,
      serverSeq: sequenceSchema,
      stateHash: digestSchema,
      updateId: idSchema.optional(),
      update: z
        .string()
        .max(4 * Math.ceil(MAX_INLINE_HEAD_UPDATE_BYTES / 3))
        .optional(),
      /** Who wrote the inline update; absent (an older server) means a user author. */
      author: RealtimeAuthorSchema.optional(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('updateAccepted'),
      documentId: idSchema,
      generation: sequenceSchema,
      updateId: idSchema,
      serverSeq: sequenceSchema,
      stateHash: digestSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('updateRejected'),
      documentId: idSchema,
      generation: sequenceSchema,
      updateId: idSchema,
      reason: z.enum([
        'forbidden',
        'too-large',
        'rate-limited',
        'malformed',
        'stale-permission',
        'protected-root',
      ]),
    })
    .strict(),
  z
    .object({
      kind: z.literal('snapshotRequired'),
      documentId: idSchema,
      generation: sequenceSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('permissionChanged'),
      documentId: idSchema,
      generation: sequenceSchema,
      access: accessSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal('kicked'),
      documentId: idSchema,
      generation: sequenceSchema,
      reason: rejectionReasonSchema,
    })
    .strict(),
]);

type ServerFrame = z.infer<typeof serverFrameSchema>;
type AuthoritativeUpdateFrame = z.infer<typeof authoritativeUpdateSchema>;
type RoomAccess = z.infer<typeof accessSchema>;

export type WorkspaceRealtimeClientUpdateFrameV1 = Readonly<{
  kind: 'update';
  documentId: string;
  generation: number;
  updateId: string;
  update: string;
  gesture?: { readonly viewId: string; readonly gestureId: string };
}>;

export type WorkspaceRealtimeServerUpdateFrameV1 =
  | Readonly<{
      kind: 'headAdvanced';
      documentId: string;
      generation: number;
      serverSeq: number;
      stateHash: string;
      updateId?: string;
      update?: string;
      author?: RealtimeAuthor;
    }>
  | Readonly<{
      kind: 'updateAccepted';
      documentId: string;
      generation: number;
      updateId: string;
      serverSeq: number;
      stateHash: string;
    }>;

export interface WorkspaceRealtimeSocket {
  readonly readyState: number;
  readonly bufferedAmount?: number;
  addEventListener(type: string, listener: (event: unknown) => void): void;
  removeEventListener(type: string, listener: (event: unknown) => void): void;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export interface WorkspaceRealtimeClient {
  start(): Promise<void>;
  /** Normal retries join a pending connection; authority invalidation requires a fresh admission. */
  retryConnection(options?: {
    readonly refreshAdmission?: boolean;
  }): Promise<void>;
  dispose(): Promise<void>;
}

export type WorkspaceAccessRefreshReason =
  | 'reconnect'
  | Readonly<{ kind: 'room-permission'; access: RoomAccess }>;

export interface WorkspaceRealtimeClientOptions {
  readonly document: WorkspaceDoc;
  readonly roomId?: string;
  readonly endpoint: string;
  /** Session-bound WebSocket subprotocols. Cookies remain opaque and browser-managed. */
  readonly webSocketProtocols:
    | readonly [string, ...string[]]
    | (() => Promise<readonly [string, ...string[]]>);
  readonly head: WorkspaceHeadController;
  /** Refresh actual current resource capabilities before resuming local publication. */
  readonly refreshAccess?: (
    reason?: WorkspaceAccessRefreshReason,
  ) => Promise<void>;
  /** Compatibility host consumes only authenticated room access; V2 uses current resource reads. */
  readonly onRoomAccess?: (access: RoomAccess) => void;
  readonly webSocketFactory?: (
    endpoint: string,
    protocols: readonly string[],
  ) => WorkspaceRealtimeSocket;
  readonly createUpdateId?: () => string;
  readonly scheduleReconnect?: (reconnect: () => void) => () => void;
  /** Delay policy when `scheduleReconnect` is not supplied. */
  readonly reconnectBackoff?: ReconnectBackoff;
  /** Delay policy for retrying a transiently failed replay on the same socket. */
  readonly replayRetryBackoff?: ReconnectBackoff;
  readonly freezeRealtimeUpdate?: (input: LargeUpdateInput) => Promise<void>;
  readonly acknowledgeRealtimeUpdate?: (
    input: LargeUpdateInput,
    receipt: LargeUpdateReceipt,
  ) => Promise<void>;
  /** Remove a frozen update a durable replacement now carries. */
  readonly discardRealtimeUpdate?: (input: LargeUpdateInput) => Promise<void>;
  readonly enqueueLargeUpdate?: (
    input: LargeUpdateInput,
  ) => Promise<LargeUpdateReceipt>;
  /**
   * Resolves when every image the document had pending is on the server. An
   * update is held until the call made when it was queued resolves, so it
   * never names an image the server cannot yet serve.
   */
  readonly whenImagesPublished?: () => Promise<void>;
  /** Receive while application-owned operations settle before diffing cached state. */
  readonly waitForPendingUpdates?: (signal: AbortSignal) => Promise<void>;
  /**
   * Retire queued durable updates that `state` covers. Called when a catch-up
   * owed to the server turns out to carry nothing it lacks: the server then
   * already holds this document's state, and with it every update the
   * document produced.
   */
  readonly retireCoveredUpdates?: (state: CoveredState) => Promise<void>;
  /**
   * The server refused the credential in `rejected` as unauthenticated. Resolves to the
   * protocols to reconnect with, or `null` when the session is over — it has then already
   * published what it became, and the socket only reports itself revoked. The session decides,
   * not the socket: an expired bearer token refreshes first, a cookie session ends.
   * A rejected lookup is inconclusive and follows the normal reconnect backoff.
   */
  readonly reauthorizeWebSocketProtocols?: (
    rejected: readonly [string, ...string[]],
  ) => Promise<readonly [string, ...string[]] | null>;
  /** Document reads (snapshot, replay); the host passes its session's authorized fetch. */
  readonly fetch?: AuthorizedFetch;
  /** Timer for the stall, dwell and handshake deadlines; defaults to setTimeout. */
  readonly setTimer?: (callback: () => void, delayMs: number) => () => void;
  /**
   * The signed-in user, read when an agent-authored update arrives: only the user a run acts
   * for tracks its updates in undo. Absent or `null`, every update applies as remote.
   */
  readonly currentUserId?: () => string | null;
  /**
   * The server holds this document in the compact format (a v3 hello closed
   * `4426 'document format compact'`). Present: the host reopens the document
   * on the compact store with the v4 client, and this client stops quietly.
   * Absent: the close is terminal, as for every shipped v3 client.
   */
  readonly onCompactDocument?: () => void;
}

export class WorkspaceRealtimeProtocolError extends Error {
  readonly code = 'WORKSPACE_REALTIME_PROTOCOL_VIOLATION' as const;

  constructor(message: string) {
    super(message);
    this.name = 'WorkspaceRealtimeProtocolError';
  }
}

type PendingUpdate = Readonly<{
  updateId: string;
  update: Uint8Array;
  generation: number | null;
  durable: { ready: boolean };
  images: { ready: boolean };
  /** Set on a catch-up computed from the live document. */
  catchUp?: CatchUpBasis;
}>;

type HeldUpdate = {
  readonly update: Uint8Array;
  readonly generation: number | null;
  readonly association: CollaborationGestureAssociation | null;
  /** Its durable copy, made once the hold outlives the task that wrote it. */
  frozen: LargeUpdateInput | null;
};

function sameAssociation(
  a: CollaborationGestureAssociation,
  b: CollaborationGestureAssociation,
): boolean {
  return a.viewId === b.viewId && a.gestureId === b.gestureId;
}

type ReconcileTarget = Readonly<{
  serverSeq: number;
  stateHash: string;
}>;

/** The head this client claims on reconnect; the server verifies it before relying on it. */
type ResumeCursor = Readonly<{
  generation: number;
  serverSeq: number;
  stateHash: string;
}>;

type SeenUpdate = Readonly<{
  serverSequence: number;
  updateHash: string;
  stateHash: string;
}>;

function defaultSocketFactory(
  endpoint: string,
  protocols: readonly string[],
): WorkspaceRealtimeSocket {
  return new WebSocket(endpoint, [
    ...protocols,
  ]) as unknown as WorkspaceRealtimeSocket;
}

// Statuses a repeated request may resolve (RFC 9110 §15, RFC 6585, RFC 8470).
const TRANSIENT_REPLAY_HTTP_STATUSES: ReadonlySet<number> = new Set([
  408, 425, 429, 500, 502, 503, 504,
]);

function isTransientReplayFailure(error: unknown): boolean {
  if (
    error instanceof CanonicalUpdateTransportError ||
    error instanceof CanonicalUpdateLaggingError
  )
    return true;
  return (
    error instanceof CanonicalUpdateHttpError &&
    TRANSIENT_REPLAY_HTTP_STATUSES.has(error.status)
  );
}

function retryAfterMsOf(error: unknown): number {
  return error instanceof CanonicalUpdateHttpError
    ? (error.retryAfterMs ?? 0)
    : 0;
}

// 2 x the 5 s head-reconcile cadence without an applied row.
const REPLAY_DEGRADED_AFTER_MS = 10_000;
// A reconnect costs a bootstrap, so only a connection that stayed settled
// this long counts as accepted and resets the reconnect backoff.
const SETTLED_DWELL_MS = 10_000;
// gRPC MIN_CONNECT_TIMEOUT: socket creation to the WebSocket `open` event,
// which no browser bounds on its own (WHATWG WebSockets defines no timeout).
const CONNECT_TIMEOUT_MS = 20_000;
// `open` to the first valid frame. The server loads a cold document before
// answering `hello`, so a large one must not be cut off and retried forever.
const FIRST_FRAME_TIMEOUT_MS = 120_000;
// Neither a retired protocol nor a frame this build sent in violation of it can
// be helped by reconnecting: the same build would be refused again.
const CLOSE = WORKSPACE_REALTIME_CLOSE_CODE;

function defaultSetTimer(callback: () => void, delay: number): () => void {
  const timeout = setTimeout(callback, delay);
  return () => clearTimeout(timeout);
}

/** Connected states in which local edits keep flowing. */
function isLive(connectivity: WorkspaceConnectivityV1): boolean {
  return connectivity === 'online' || connectivity === 'degraded';
}

function base64ToBytes(
  value: string,
  maxBytes = MAX_DOCUMENT_FRAME_BYTES,
): Uint8Array {
  let bytes: Uint8Array;
  try {
    bytes = decodeBase64(value);
  } catch {
    throw new WorkspaceRealtimeProtocolError('INVALID_BASE64_UPDATE');
  }
  if (bytes.length > maxBytes) {
    throw new WorkspaceRealtimeProtocolError('BINARY_UPDATE_TOO_LARGE');
  }
  if (bytesToBase64(bytes).replace(/=+$/u, '') !== value.replace(/=+$/u, '')) {
    throw new WorkspaceRealtimeProtocolError('NON_CANONICAL_BASE64_UPDATE');
  }
  return bytes;
}

function hashUpdate(update: Uint8Array): string {
  return `sha256:${sha256(update)}`;
}

/** The op-log state chain; twin of the server's `advanceDocumentStateHash`. */
export function chainStateHash(previous: string, updateHash: string): string {
  return `sha256:${sha256(`${previous}\0${updateHash}`)}`;
}

/** Only the cached replay diff: a state vector alone cannot prove known deletions. */
function hasUpdateContent(
  update: Uint8Array,
  serverUpdate: Uint8Array,
): boolean {
  try {
    const decoded = Y.decodeUpdate(update);
    if (decoded.structs.length > 0) return true;
    if (decoded.ds.clients.size === 0) return false;
    // Durable rows and live producer updates are outside this cache-only
    // predicate and retain their original bytes and identities.
    return !deleteSetCovers(Y.decodeUpdate(serverUpdate).ds, decoded.ds);
  } catch (error) {
    throw new WorkspaceRealtimeProtocolError(
      error instanceof Error ? error.message : 'INVALID_YJS_UPDATE',
    );
  }
}

function assertServerStateVectorApplied(
  document: Y.Doc,
  encodedServerStateVector: Uint8Array,
): void {
  let serverStateVector: Map<number, number>;
  let appliedStateVector: Map<number, number>;
  try {
    serverStateVector = Y.decodeStateVector(encodedServerStateVector);
    appliedStateVector = Y.decodeStateVector(Y.encodeStateVector(document));
  } catch (error) {
    throw new WorkspaceRealtimeProtocolError(
      error instanceof Error ? error.message : 'INVALID_YJS_STATE_VECTOR',
    );
  }
  for (const [clientId, serverClock] of serverStateVector) {
    if ((appliedStateVector.get(clientId) ?? 0) < serverClock) {
      throw new WorkspaceRealtimeProtocolError(
        'SERVER_STATE_VECTOR_NOT_APPLIED',
      );
    }
  }
}

function assertBootstrapUpdateCoversServerStateVector(
  document: WorkspaceDoc,
  update: Uint8Array,
  encodedServerStateVector: Uint8Array,
): void {
  // Proven from the update alone, the check needs no copy of the document —
  // which for a large file is a full encode and re-integration on every connect.
  try {
    if (
      updateCoversServerStateVector(
        Y.decodeStateVector(Y.encodeStateVector(document.ydoc)),
        update,
        Y.decodeStateVector(encodedServerStateVector),
      )
    )
      return;
  } catch {
    // Malformed input is the exact check's to reject.
  }
  const verificationDocument = new Y.Doc();
  try {
    Y.applyUpdate(verificationDocument, Y.encodeStateAsUpdate(document.ydoc));
    Y.applyUpdate(verificationDocument, update);
    assertServerStateVectorApplied(
      verificationDocument,
      encodedServerStateVector,
    );
  } finally {
    verificationDocument.destroy();
  }
}

function socketMessageData(event: unknown): string {
  if (
    event === null ||
    typeof event !== 'object' ||
    !('data' in event) ||
    typeof event.data !== 'string'
  ) {
    throw new WorkspaceRealtimeProtocolError('NON_TEXT_REALTIME_FRAME');
  }
  return event.data;
}

function socketCloseReason(event: unknown): string {
  return event !== null &&
    typeof event === 'object' &&
    'reason' in event &&
    typeof event.reason === 'string'
    ? event.reason
    : '';
}

function socketCloseCode(event: unknown): number {
  if (
    event !== null &&
    typeof event === 'object' &&
    'code' in event &&
    typeof event.code === 'number'
  ) {
    return event.code;
  }
  return 1006;
}

function assertDocumentFence(
  frame: { documentId: string; generation: number },
  documentId: string,
  generation: number | null,
): void {
  if (frame.documentId !== documentId) {
    throw new WorkspaceRealtimeProtocolError('DOCUMENT_IDENTITY_MISMATCH');
  }
  if (generation !== null && frame.generation !== generation) {
    throw new WorkspaceRealtimeProtocolError('DOCUMENT_GENERATION_MISMATCH');
  }
}

function appliedAuthority(
  generation: number,
  serverSequence: number,
  stateHash: string,
): AppliedWorkspaceAuthorityV1 {
  return {
    generation,
    serverSequence,
    stateHash,
  };
}

export function createWorkspaceRealtimeClient(
  options: WorkspaceRealtimeClientOptions,
): WorkspaceRealtimeClient {
  const documentId = options.document.id;
  const roomId = options.roomId ?? documentId;
  // This client speaks the Yjs update protocol over `document.ydoc`. On the
  // compact store that Y.Doc holds only resources, so syncing it would publish
  // a document without its pages: refuse rather than corrupt the server copy.
  if (options.document.backend === 'compact') {
    throw new WorkspaceRealtimeProtocolError(
      'COMPACT_DOCUMENT_NEEDS_BATCH_TRANSPORT',
    );
  }
  if (options.head.store.getSnapshot().documentId !== documentId) {
    throw new WorkspaceRealtimeProtocolError('HEAD_DOCUMENT_IDENTITY_MISMATCH');
  }
  if (
    typeof options.webSocketProtocols !== 'function' &&
    options.webSocketProtocols.length === 0
  ) {
    throw new WorkspaceRealtimeProtocolError(
      'SESSION_SUBPROTOCOL_PROOF_REQUIRED',
    );
  }
  const createSocket = options.webSocketFactory ?? defaultSocketFactory;
  const defaultBackoff = options.scheduleReconnect
    ? null
    : (options.reconnectBackoff ?? createReconnectBackoff());
  const scheduleReconnect: ReconnectBackoff['schedule'] =
    options.scheduleReconnect
      ? (reconnect) => options.scheduleReconnect!(reconnect)
      : defaultBackoff!.schedule;
  const replayRetryBackoff =
    options.replayRetryBackoff ?? createReconnectBackoff();
  const createUpdateId = options.createUpdateId ?? (() => crypto.randomUUID());
  const setTimer = options.setTimer ?? defaultSetTimer;
  const fetchDocument: AuthorizedFetch =
    options.fetch ?? ((input, init) => globalThis.fetch(input, init));
  const collaboration = getWorkspaceCollaboration(options.document);
  const flushCollaboration = (): boolean => {
    if (
      !collaborationProtocol ||
      socket?.readyState !== 1 ||
      !handshakeAccepted ||
      latestCollaboration === undefined
    )
      return false;
    if ((socket.bufferedAmount ?? 0) > 64 * 1024) return false;
    const state = latestCollaboration;
    latestCollaboration = undefined;
    socket.send(
      JSON.stringify({ kind: 'collaboration', version: 1, documentId, state }),
    );
    return true;
  };
  const scheduleCollaboration = (): void => {
    if (!collaborationProtocol || disposed || cancelCollaborationTick) return;
    cancelCollaborationTick = setTimer(() => {
      cancelCollaborationTick = null;
      flushCollaboration();
      if (latestCollaboration !== undefined && handshakeAccepted)
        scheduleCollaboration();
    }, 33);
  };
  const detachCollaboration = collaboration.attachTransport(
    (state) => {
      latestCollaboration = state;
      scheduleCollaboration();
    },
    (receipt) => {
      if (
        !collaborationProtocol ||
        socket?.readyState !== 1 ||
        !handshakeAccepted
      )
        return;
      flushCollaboration();
      socket.send(
        JSON.stringify({
          kind: 'collaboration',
          version: 1,
          event: 'finish',
          documentId,
          viewId: receipt.viewId,
          gestureId: receipt.gestureId,
          updateId: receipt.updateId,
          generation: receipt.generation,
          serverSeq: receipt.serverSeq,
          stateHash: receipt.stateHash,
        }),
      );
    },
  );
  const detachCollaborationHead = options.head.store.subscribe(() =>
    collaboration.publishApplied(options.head.store.getSnapshot()),
  );
  const pending: PendingUpdate[] = [];
  // Pending items are frozen, so each large local update is hashed once.
  const pendingHashes = new WeakMap<PendingUpdate, string>();
  const hashOfPending = (item: PendingUpdate): string => {
    let hash = pendingHashes.get(item);
    if (hash === undefined) {
      hash = hashUpdate(item.update);
      pendingHashes.set(item, hash);
    }
    return hash;
  };
  const seenUpdates = new Map<string, SeenUpdate>();
  const stagedUpdates = new Set<string>();
  const stagedReceipts = new Map<string, LargeUpdateReceipt>();
  let socket: WorkspaceRealtimeSocket | null = null;
  /** The protocols the current socket was opened with — the credential the server judges. */
  let socketProtocols: readonly [string, ...string[]] | null = null;
  let detachSocketListeners: (() => void) | null = null;
  let socketEpoch = 0;
  let collaborationProtocol = false;
  let legacyFallback = false;
  let handshakeAccepted = false;
  let latestCollaboration: CollaborationState | null | undefined;
  let cancelCollaborationTick: (() => void) | null = null;
  let access: RoomAccess | null = null;
  let inFlightUpdateId: string | null = null;
  let cancelReconnect: (() => void) | null = null;
  let attached = false;
  let detachOutboundRelease: (() => void) | null = null;
  /** Local updates written while an atomic action holds the document. */
  let heldUpdates: HeldUpdate[] = [];
  let heldFreezeTimer: ReturnType<typeof setTimeout> | null = null;
  /** A bootstrap's catch-up an open hold defers: it would publish held writes. */
  let heldBootstrap: [Uint8Array, number, Uint8Array] | null = null;
  let disposed = false;
  let disposal: Promise<void> | null = null;
  /** The connection (socket epoch) whose stop waits for a row integrating in parts. */
  let stoppingEpoch: number | null = null;
  let connectionPromise: Promise<void> | null = null;
  let resolveConnection: (() => void) | null = null;
  let rejectConnection: ((error: unknown) => void) | null = null;
  let cachedStateAtAttach: AttachedStateCapture | null = null;
  let cachedPendingUpdateId: string | null = null;
  /**
   * The server lacks local state no queued update carries — a queued update
   * was refused for building on it, or a local write never became durable.
   * The next state-vector bootstrap sends everything the LIVE document holds
   * that the server does not, as one update ahead of the queue.
   */
  let catchUpOwed = false;
  let catchUpUpdateId: string | null = null;
  /**
   * Each refusal earns at most one catch-up: the same update refused again
   * after one is not missing history, and retrying it would only loop.
   */
  const catchUpTriggers = new Set<string>();
  let laneCatchUpAttempted = false;
  let outgoingReady = options.waitForPendingUpdates === undefined;
  const outgoingReadinessController = new AbortController();
  let readinessPending = false;
  let bootstrapWhileWaiting = false;
  // Rows up to the welcome head are catch-up, including any fetched over HTTP.
  let liveAfterSequence: number | null = null;
  let reconcileTarget: ReconcileTarget | null = null;
  let reconciliation: AbortController | null = null;
  let cancelReplayRetry: (() => void) | null = null;
  let holdOutgoingUntilReconciled = false;
  let snapshotDownload: AbortController | null = null;
  let cancelStallTimer: (() => void) | null = null;
  let cancelSettledDwell: (() => void) | null = null;
  let cancelHandshakeTimer: (() => void) | null = null;
  let ownRowTarget: ReconcileTarget | null = null;

  // Returns the head a superseded wait for this client's own staged row targeted.
  const stopWaitingForOwnRow = (): ReconcileTarget | null => {
    const target = ownRowTarget;
    ownRowTarget = null;
    return target;
  };

  const clearHandshakeTimer = (): void => {
    cancelHandshakeTimer?.();
    cancelHandshakeTimer = null;
  };

  const clearStallTimer = (): void => {
    cancelStallTimer?.();
    cancelStallTimer = null;
  };

  // Measures time without an applied row, across in-place retries and hangs.
  const armStallTimer = (): void => {
    clearStallTimer();
    const epoch = socketEpoch;
    const activeSocket = socket;
    const cancel = setTimer(() => {
      if (cancelStallTimer !== cancel) return;
      cancelStallTimer = null;
      if (disposed || epoch !== socketEpoch || socket !== activeSocket) return;
      // The receipt for the own staged row never came: replay the row instead.
      if (ownRowTarget !== null) {
        if (options.head.store.getSnapshot().connectivity === 'online')
          options.head.setConnectivity('degraded');
        resumeAfterOwnRow();
        return;
      }
      if (reconcileTarget === null) return;
      if (options.head.store.getSnapshot().connectivity === 'online')
        options.head.setConnectivity('degraded');
    }, REPLAY_DEGRADED_AFTER_MS);
    cancelStallTimer = cancel;
  };

  const abortReconciliation = (): void => {
    stopWaitingForOwnRow();
    clearStallTimer();
    reconcileTarget = null;
    holdOutgoingUntilReconciled = false;
    cancelReplayRetry?.();
    cancelReplayRetry = null;
    const active = reconciliation;
    reconciliation = null;
    active?.abort();
  };

  // Replay requests belong to this socket. A verified row already applying
  // belongs to the document and settles before the next socket's hello.
  const clearSocketListeners = (): void => {
    handshakeAccepted = false;
    liveAfterSequence = null;
    cancelCollaborationTick?.();
    cancelCollaborationTick = null;
    latestCollaboration = undefined;
    collaboration.connectionLost();
    abortReconciliation();
    snapshotDownload?.abort();
    snapshotDownload = null;
    cancelSettledDwell?.();
    cancelSettledDwell = null;
    clearHandshakeTimer();
    const detach = detachSocketListeners;
    detachSocketListeners = null;
    detach?.();
  };

  const rejectHandshake = (error: unknown): void => {
    rejectConnection?.(error);
    resolveConnection = null;
    rejectConnection = null;
    connectionPromise = null;
  };

  // A lost socket cannot deliver its ACK, so its exact queued ID is resent;
  // application-owned staged commits continue independently of the socket.
  const releaseSocketInFlight = (): void => {
    if (inFlightUpdateId !== null && !stagedUpdates.has(inFlightUpdateId))
      inFlightUpdateId = null;
  };

  // Settled = handshake done and nothing left to reconcile. The replay retry
  // resets now; the reconnect backoff only once the settle outlives the dwell.
  const markConnectionSettled = (): void => {
    replayRetryBackoff.reset();
    if (!defaultBackoff || cancelSettledDwell) return;
    const epoch = socketEpoch;
    const activeSocket = socket;
    const cancel = setTimer(() => {
      if (cancelSettledDwell !== cancel) return;
      cancelSettledDwell = null;
      if (!disposed && epoch === socketEpoch && socket === activeSocket)
        defaultBackoff.reset();
    }, SETTLED_DWELL_MS);
    cancelSettledDwell = cancel;
  };

  const resolveHandshake = (serverSequence: number): void => {
    handshakeAccepted = true;
    liveAfterSequence = serverSequence;
    if (collaborationProtocol) {
      latestCollaboration = collaboration.getLocalState();
      scheduleCollaboration();
    }
    resolveConnection?.();
    resolveConnection = null;
    rejectConnection = null;
    connectionPromise = null;
  };

  // The server (or the same check run here) refused the content of a local
  // update. Not a protocol violation and not an access decision: sync stops
  // with a named reason, local edits stay in IndexedDB, and resending the
  // same bytes would only be refused again.
  const stopForRejectedUpdate = (cause: DocumentUpdateRejectedError): void => {
    options.head.setConnectivity('failed', 'update-rejected');
    rejectHandshake(
      new WorkspaceRealtimeProtocolError(
        `UPDATE_REJECTED:${cause.reason ?? 'unspecified'}`,
      ),
    );
    const stoppedSocket = socket;
    socket = null;
    socketProtocols = null;
    clearSocketListeners();
    releaseSocketInFlight();
    stoppedSocket?.close(1000, 'update rejected');
  };

  const failProtocol = (cause: unknown): void => {
    if (cause instanceof DocumentUpdateRejectedError) {
      stopForRejectedUpdate(cause);
      return;
    }
    const error =
      cause instanceof WorkspaceRealtimeProtocolError
        ? cause
        : new WorkspaceRealtimeProtocolError(
            cause instanceof Error ? cause.message : 'INVALID_REALTIME_FRAME',
          );
    options.head.setConnectivity('failed');
    rejectHandshake(error);
    const failedSocket = socket;
    socket = null;
    socketProtocols = null;
    clearSocketListeners();
    failedSocket?.close(
      CLOSE.protocolViolation,
      'workspace protocol violation',
    );
  };

  const currentGeneration = (): number | null =>
    options.head.store.getSnapshot().generation;

  const publishApplied = (
    generation: number,
    serverSequence: number,
    stateHash: string,
  ): void => {
    options.head.publishApplied(
      appliedAuthority(generation, serverSequence, stateHash),
    );
  };

  const assertUpdateIdentity = (
    frame: AuthoritativeUpdateFrame,
    update: Uint8Array,
  ): 'new' | 'duplicate' => {
    const existing = seenUpdates.get(frame.updateId);
    if (!existing) return 'new';
    if (
      existing.serverSequence === frame.serverSeq &&
      existing.updateHash === hashUpdate(update) &&
      existing.stateHash === frame.stateHash
    ) {
      return 'duplicate';
    }
    throw new WorkspaceRealtimeProtocolError('UPDATE_IDENTITY_CONFLICT');
  };

  const enqueueLocalUpdate = (
    update: Uint8Array,
    placement: 'front' | 'back' = 'back',
    capturedGeneration = options.head.store.getSnapshot().generation,
    // A transaction this document committed is judged by its own changed
    // types; bytes from anywhere else are inspected against a clone.
    // `'inspected'`: merged held updates whose transactions each passed.
    transaction?: Y.Transaction | 'inspected',
    catchUp?: CatchUpBasis,
    onDurable?: () => void,
  ): string => {
    const protection: RawWorkspaceUpdateProtectionResultV1 =
      transaction === 'inspected'
        ? { ok: true }
        : transaction
          ? inspectLocalWorkspaceTransaction(transaction)
          : inspectRawWorkspaceUpdateProtection(
              options.document,
              update,
              MAX_DOCUMENT_FRAME_BYTES,
            );
    if (!protection.ok) {
      throw new DocumentUpdateRejectedError('local', protection.code);
    }
    const updateId = createUpdateId();
    if (!idSchema.safeParse(updateId).success) {
      throw new WorkspaceRealtimeProtocolError('UPDATE_ID_INVALID');
    }
    if (
      pending.some((item) => item.updateId === updateId) ||
      seenUpdates.has(updateId)
    ) {
      throw new WorkspaceRealtimeProtocolError('UPDATE_ID_REUSED');
    }
    const generation = capturedGeneration;
    // Refuse before queueing: an item that is queued but never frozen would
    // block every later send.
    if (options.freezeRealtimeUpdate && generation === null)
      throw new WorkspaceRealtimeProtocolError(
        'AUTHORITATIVE_GENERATION_REQUIRED',
      );
    const item: PendingUpdate = {
      updateId,
      update: update.slice(),
      generation,
      durable: { ready: !options.freezeRealtimeUpdate },
      images: { ready: !options.whenImagesPublished },
      ...(catchUp ? { catchUp } : {}),
    };
    if (placement === 'front') pending.unshift(item);
    else pending.push(item);
    if (options.whenImagesPublished) {
      void options.whenImagesPublished().then(
        () => {
          item.images.ready = true;
          if (!disposed) pump();
        },
        (error) => {
          if (!disposed) failProtocol(error);
        },
      );
    }
    if (options.freezeRealtimeUpdate && generation !== null) {
      const frozen = options.freezeRealtimeUpdate({
        workspaceId: documentId,
        generation,
        updateId,
        bytes: item.update.slice(),
        ...(catchUp ? { catchUp } : {}),
      });
      void frozen
        .then(() => {
          item.durable.ready = true;
          onDurable?.();
          if (!disposed) pump();
        })
        .catch((error) => {
          if (disposed) return;
          // Never durable, it cannot be sent; the live document still holds
          // its change, so the next bootstrap's catch-up carries it instead.
          const index = pending.indexOf(item);
          if (index >= 0) pending.splice(index, 1);
          if (catchUpUpdateId === updateId) catchUpUpdateId = null;
          if (cachedPendingUpdateId === updateId) cachedPendingUpdateId = null;
          catchUpOwed = true;
          failProtocol(error);
        });
    }
    return updateId;
  };

  const queueCachedStateMissingFromServer = (
    serverStateVector: Uint8Array,
    generation: number,
    serverUpdate: Uint8Array,
  ): void => {
    if (!outgoingReady) {
      bootstrapWhileWaiting = true;
      return;
    }
    if (options.document.outboundHeld) {
      heldBootstrap = [serverStateVector, generation, serverUpdate];
      return;
    }
    heldBootstrap = null;
    if (catchUpOwed) {
      queueCatchUp(serverStateVector, generation, serverUpdate);
      return;
    }
    if (cachedStateAtAttach === null || cachedPendingUpdateId !== null) return;
    // Only what the attach-time state holds beyond the server's vector is
    // encoded; integrating anything into a document first would cost a full
    // decode and re-encode of every struct the server already has.
    const missing = encodeAttachedStateMissingFrom(
      cachedStateAtAttach,
      serverStateVector,
    );
    if (!hasUpdateContent(missing, serverUpdate)) {
      cachedStateAtAttach = null;
      return;
    }
    cachedPendingUpdateId = enqueueLocalUpdate(missing, 'front', generation);
  };

  /**
   * Everything the live document holds that the server, at
   * `serverStateVector`, lacks — sent as one update ahead of the queue, so the
   * queued updates that build on that history can apply after it. The live
   * document holds every queued update's change, so once the server accepts
   * the catch-up the durable queue retires what it covers by proof.
   */
  const queueCatchUp = (
    serverStateVector: Uint8Array,
    generation: number,
    serverUpdate: Uint8Array,
  ): void => {
    catchUpOwed = false;
    // One already queued was computed from a live state this one only extends.
    if (catchUpUpdateId !== null) return;
    // The live state supersedes the snapshot taken at attach.
    if (cachedPendingUpdateId === null) cachedStateAtAttach = null;
    const stateVector = Y.encodeStateVector(options.document.ydoc);
    const missing = Y.diffUpdate(
      Y.encodeStateAsUpdate(options.document.ydoc),
      serverStateVector,
    );
    devTrace('workspace.realtime-catch-up', () => ({
      documentId,
      bytes: missing.byteLength,
    }));
    if (!hasUpdateContent(missing, serverUpdate)) {
      // The server already holds this whole document, so whatever it refused
      // is covered too. `missing` still carries the document's delete set.
      void options
        .retireCoveredUpdates?.({ stateVector, deletions: missing })
        .catch((error: unknown) =>
          devTrace('workspace.realtime-catch-up-retire-failed', () => ({
            documentId,
            error: error instanceof Error ? error.message : String(error),
          })),
        );
      return;
    }
    catchUpUpdateId = enqueueLocalUpdate(
      missing,
      'front',
      generation,
      undefined,
      { stateVector },
    );
  };

  /**
   * Applies one canonical row. A row an agent wrote for THIS user lands under its run's
   * tracked origin, as its own labelled undo entry; everything else stays remote.
   */
  const applyCanonicalUpdate = (
    update: Uint8Array,
    author: RealtimeAuthor | undefined,
  ): void => {
    const me = options.currentUserId?.() ?? null;
    if (author?.kind !== 'agent' || me === null || author.onBehalfOf !== me) {
      Y.applyUpdate(options.document.ydoc, update, REMOTE_WORKSPACE_ORIGIN);
      return;
    }
    // The unified agent event log does not publish canonical-row step labels.
    // Default labels are immediate; no listener retains old Undo stack items.
    const origin = agentOriginFor(options.document, author.runId, 'Agent');
    rememberPreApplySelection(options.document);
    // Close the capture window on both sides: within it history merges any tracked
    // writes, which would fold a step into the user's own edit or the next step.
    options.document.undo.stopCapturing();
    Y.applyUpdate(options.document.ydoc, update, origin);
    options.document.undo.stopCapturing();
  };

  /** The live write being integrated in parts, if any. */
  let partedApply: PartedWorkspaceApply | null = null;

  type HeldAgentEntry = ReturnType<WorkspaceDoc['undo']['holdAction']>;
  /**
   * The undo entry of an own-agent row whose parted apply stopped midway. The
   * replay of that same row completes it, so one undo takes the whole row.
   */
  let interruptedEntry: {
    readonly origin: object;
    readonly key: string;
    readonly entry: HeldAgentEntry;
  } | null = null;
  const commitKey = (commit: WorkspaceCanonicalCommit) =>
    `${commit.generation}:${commit.serverSequence}`;
  /** The held entry this row completes; any other one lands as it stands. */
  const resumeInterruptedEntry = (
    origin: object,
    commit: WorkspaceCanonicalCommit,
  ): HeldAgentEntry | null => {
    const interrupted = interruptedEntry;
    if (!interrupted) return null;
    interruptedEntry = null;
    if (interrupted.origin === origin && interrupted.key === commitKey(commit))
      return interrupted.entry;
    interrupted.entry.commit();
    return null;
  };

  /**
   * Integrate one verified live write in parts across tasks, each within a
   * budget, presented as one commit and published as applied after the last.
   * Parts end at scene-node boundaries, so no part shows a half-written node.
   */
  const applyCanonicalInParts = (
    parts: WorkspaceUpdateParts,
    commit: WorkspaceCanonicalCommit,
    applied: () => void,
  ): PartedWorkspaceApply => {
    const { author } = commit;
    const me = options.currentUserId?.() ?? null;
    const agent =
      author?.kind === 'agent' && me !== null && author.onBehalfOf === me;
    const origin = agent
      ? agentOriginFor(options.document, author.runId, 'Agent')
      : REMOTE_WORKSPACE_ORIGIN;
    // The commit owns one undo entry even when its parts span the capture window.
    const resumed = agent ? resumeInterruptedEntry(origin, commit) : null;
    const history = agent
      ? (resumed ??
        options.document.undo.holdAction(origin, {
          includeExcluded: false,
          placement: 'first-write',
        }))
      : null;
    if (agent && !resumed) rememberPreApplySelection(options.document);
    try {
      const handle = applyWorkspaceUpdateInParts({
        document: options.document,
        parts,
        origin,
        commit,
        settled: (outcome) => {
          if (partedApply === handle) partedApply = null;
          if (!history) return;
          if (outcome.kind === 'applied') history.commit();
          // A destroyed document has no history left to complete.
          else if (
            disposed ||
            outcome.error instanceof WorkspaceDestroyedDuringApplyError
          )
            history.discard();
          // The rest of the row comes with its replay, into this same entry.
          else interruptedEntry = { origin, key: commitKey(commit), entry: history };
        },
        applied,
      });
      return handle;
    } catch (error) {
      history?.discard();
      throw error;
    }
  };

  const applyVerifiedCanonicalUpdate = (
    update: Uint8Array,
    commit: WorkspaceCanonicalCommit,
    live: boolean,
    applied: () => void,
  ): void | Promise<void> => {
    const parts = live ? partedWorkspaceUpdate(options.document, update) : null;
    if (parts) {
      partedApply = applyCanonicalInParts(parts, commit, applied);
      return partedApply.done;
    }
    const apply = () => {
      const me = options.currentUserId?.() ?? null;
      const { author } = commit;
      const resumed =
        interruptedEntry && author?.kind === 'agent' && me !== null && author.onBehalfOf === me
          ? resumeInterruptedEntry(
              agentOriginFor(options.document, author.runId, 'Agent'),
              commit,
            )
          : null;
      applyCanonicalUpdate(update, commit.author);
      resumed?.commit();
      applied();
    };
    if (live) observeWorkspaceCanonicalApply(options.document, commit, apply);
    else apply();
  };

  const applyAuthoritativeUpdate = (
    frame: AuthoritativeUpdateFrame,
    author?: RealtimeAuthor,
    live = false,
  ): 'applied' | 'duplicate' | 'gap' => {
    const head = options.head.store.getSnapshot();
    assertDocumentFence(frame, documentId, head.generation);
    const update = base64ToBytes(frame.update);
    if (assertUpdateIdentity(frame, update) === 'duplicate') return 'duplicate';
    if (head.serverSequence === null || head.stateHash === null) {
      throw new WorkspaceRealtimeProtocolError('AUTHORITATIVE_HEAD_REQUIRED');
    }
    if (frame.serverSeq !== head.serverSequence + 1) return 'gap';
    // Hashed once: the chain and the replay identity read the same digest.
    const updateHash = hashUpdate(update);
    if (chainStateHash(head.stateHash, updateHash) !== frame.stateHash) {
      throw new WorkspaceRealtimeProtocolError('DOCUMENT_STATE_HASH_MISMATCH');
    }
    const commit = {
      generation: frame.generation,
      serverSequence: frame.serverSeq,
      stateHash: frame.stateHash,
      author,
    };
    const applied = () => {
      seenUpdates.set(frame.updateId, {
        serverSequence: frame.serverSeq,
        updateHash,
        stateHash: frame.stateHash,
      });
      publishApplied(frame.generation, frame.serverSeq, frame.stateHash);
    };
    applyVerifiedCanonicalUpdate(update, commit, live, applied);
    return 'applied';
  };

  const settleLocalUpdate = (
    updateId: string,
    receipt: LargeUpdateReceipt,
  ): void => {
    const index = pending.findIndex((item) => item.updateId === updateId);
    const item = pending[index];
    if (item && options.acknowledgeRealtimeUpdate) {
      void options
        .acknowledgeRealtimeUpdate(
          {
            workspaceId: documentId,
            generation: receipt.generation,
            updateId,
            bytes: item.update.slice(),
          },
          receipt,
        )
        .catch((error) => {
          if (!disposed) failProtocol(error);
        });
    }
    if (item) collaboration.acknowledgeQueuedUpdate({ ...receipt, updateId });
    if (index >= 0) pending.splice(index, 1);
    stagedReceipts.delete(updateId);
    stagedUpdates.delete(updateId);
    if (cachedPendingUpdateId === updateId) {
      cachedPendingUpdateId = null;
      cachedStateAtAttach = null;
    }
    if (catchUpUpdateId === updateId) catchUpUpdateId = null;
    if (inFlightUpdateId === updateId) inFlightUpdateId = null;
  };

  // Replayed rows advance strictly by serverSeq; a row carrying one of our
  // pending update IDs is that edit's acceptance.
  const applyReplayedUpdate = (row: CanonicalUpdate): void | Promise<void> => {
    const head = options.head.store.getSnapshot();
    if (
      head.serverSequence === null ||
      head.stateHash === null ||
      head.generation === null
    ) {
      throw new WorkspaceRealtimeProtocolError('AUTHORITATIVE_HEAD_REQUIRED');
    }
    if (row.generation !== head.generation) {
      throw new WorkspaceRealtimeProtocolError('DOCUMENT_GENERATION_MISMATCH');
    }
    if (row.serverSeq <= head.serverSequence) {
      if (
        row.serverSeq === head.serverSequence &&
        row.stateHash !== head.stateHash
      ) {
        throw new WorkspaceRealtimeProtocolError(
          'DOCUMENT_STATE_HASH_MISMATCH',
        );
      }
      return;
    }
    if (row.serverSeq !== head.serverSequence + 1) {
      throw new WorkspaceRealtimeProtocolError('DOCUMENT_REPLAY_SEQUENCE_GAP');
    }
    // `readCanonicalUpdates` verified `updateHash` against these exact bytes.
    if (chainStateHash(head.stateHash, row.updateHash) !== row.stateHash) {
      throw new WorkspaceRealtimeProtocolError('DOCUMENT_STATE_HASH_MISMATCH');
    }
    const local =
      row.updateId === null
        ? undefined
        : pending.find((item) => item.updateId === row.updateId);
    if (
      row.updateId !== null &&
      (seenUpdates.has(row.updateId) ||
        (local !== undefined && hashOfPending(local) !== row.updateHash))
    ) {
      throw new WorkspaceRealtimeProtocolError('UPDATE_IDENTITY_CONFLICT');
    }
    const commit: WorkspaceCanonicalCommit = {
      generation: row.generation,
      serverSequence: row.serverSeq,
      stateHash: row.stateHash,
      author: row.author,
    };
    const applied = () => {
      if (row.updateId !== null) {
        seenUpdates.set(row.updateId, {
          serverSequence: row.serverSeq,
          updateHash: row.updateHash,
          stateHash: row.stateHash,
        });
        if (local)
          settleLocalUpdate(row.updateId, {
            generation: row.generation,
            updateId: row.updateId,
            serverSeq: row.serverSeq,
            stateHash: row.stateHash,
          });
      }
      publishApplied(row.generation, row.serverSeq, row.stateHash);
    };
    const live = liveAfterSequence !== null && row.serverSeq > liveAfterSequence;
    return applyVerifiedCanonicalUpdate(row.update, commit, live, applied);
  };

  const runReconciliation = async (
    signal: AbortSignal,
    isCurrent: () => boolean,
  ): Promise<void> => {
    for (;;) {
      const target = reconcileTarget;
      const head = options.head.store.getSnapshot();
      if (
        target === null ||
        head.serverSequence === null ||
        head.stateHash === null ||
        head.generation === null
      )
        return;
      if (target.serverSeq <= head.serverSequence) {
        if (
          target.serverSeq === head.serverSequence &&
          target.stateHash !== head.stateHash
        ) {
          throw new WorkspaceRealtimeProtocolError(
            'DOCUMENT_STATE_HASH_MISMATCH',
          );
        }
        if (reconcileTarget === target) {
          reconcileTarget = null;
          return;
        }
        continue;
      }
      for await (const row of readCanonicalUpdates({
        endpoint: options.endpoint,
        documentId,
        generation: head.generation,
        afterSeq: head.serverSequence,
        targetSeq: target.serverSeq,
        fetch: fetchDocument,
        signal,
      })) {
        if (!isCurrent()) return;
        try {
          const applying = applyReplayedUpdate(row);
          if (applying) await applying;
          if (!isCurrent()) return;
          armStallTimer();
        } catch (error) {
          // Verified bytes that cannot be applied are an integrity failure.
          throw error instanceof WorkspaceRealtimeProtocolError
            ? error
            : new WorkspaceRealtimeProtocolError(
                error instanceof Error ? error.message : 'REPLAY_APPLY_FAILED',
              );
        }
      }
      if (!isCurrent()) return;
    }
  };

  /** The one repair path: replay the canonical log up to an advertised head. */
  function reconcileToHead(serverSeq: number, stateHash: string): void {
    // A replay supersedes a wait for the own staged row; both targets merge.
    const waited = stopWaitingForOwnRow();
    if (waited !== null) reconcileToHead(waited.serverSeq, waited.stateHash);
    if (
      reconcileTarget?.serverSeq === serverSeq &&
      reconcileTarget.stateHash !== stateHash
    ) {
      throw new WorkspaceRealtimeProtocolError('DOCUMENT_STATE_HASH_MISMATCH');
    }
    if (reconcileTarget === null || serverSeq > reconcileTarget.serverSeq)
      reconcileTarget = { serverSeq, stateHash };
    if (reconciliation !== null) return;
    if (cancelStallTimer === null) armStallTimer();
    const controller = new AbortController();
    reconciliation = controller;
    const epoch = socketEpoch;
    const activeSocket = socket;
    const isCurrent = (): boolean =>
      !disposed &&
      !controller.signal.aborted &&
      epoch === socketEpoch &&
      socket === activeSocket;
    void runReconciliation(controller.signal, isCurrent)
      .then(() => {
        if (reconciliation === controller) reconciliation = null;
        if (!isCurrent()) return;
        // A hint merged after the loop's last check must still be served.
        const next = reconcileTarget;
        if (next !== null) reconcileToHead(next.serverSeq, next.stateHash);
        else {
          clearStallTimer();
          holdOutgoingUntilReconciled = false;
          markConnectionSettled();
        }
        pump();
      })
      .catch((error: unknown) => {
        if (reconciliation === controller) reconciliation = null;
        if (!isCurrent()) return;
        if (isTransientReplayFailure(error)) {
          // Same socket, same target: retry in place so a transient failure never
          // costs a re-handshake (which may resend the whole document).
          reconciliation = controller;
          cancelReplayRetry = replayRetryBackoff.schedule(() => {
            cancelReplayRetry = null;
            if (reconciliation !== controller || !isCurrent()) return;
            reconciliation = null;
            const next = reconcileTarget;
            if (next !== null) reconcileToHead(next.serverSeq, next.stateHash);
          }, retryAfterMsOf(error));
          return;
        }
        reconcileTarget = null;
        holdOutgoingUntilReconciled = false;
        if (error instanceof CanonicalDocumentIntegrityError) {
          stopForDocumentIntegrity();
        } else if (
          error instanceof CanonicalUpdateHttpError &&
          (error.status === 401 || error.status === 403)
        ) {
          void handleFrame({
            kind: 'rejected',
            reason: error.status === 401 ? 'unauthenticated' : 'forbidden',
          });
        } else if (
          error instanceof CanonicalUpdateHttpError &&
          (error.status === 409 || error.status === 410)
        ) {
          // The head moved or history is gone: re-handshake after the
          // reconnect backoff so the server re-bootstraps the head.
          const lost = socket;
          socket = null;
          socketProtocols = null;
          clearSocketListeners();
          releaseSocketInFlight();
          lost?.close(1000, 'workspace replay retry');
          scheduleReconnectAfterLoss();
        } else {
          // Integrity, protocol, any other status or an unclassified error:
          // retrying cannot help, so stop visibly instead of looping.
          failProtocol(error);
        }
      });
  }

  /** Whether `target` is provably the row of this client's unacknowledged staged upload. */
  const isOwnStagedRow = (
    headStateHash: string,
    target: ReconcileTarget,
  ): boolean => {
    if (
      inFlightUpdateId === null ||
      !stagedUpdates.has(inFlightUpdateId) ||
      stagedReceipts.has(inFlightUpdateId)
    )
      return false;
    const item = pending.find((entry) => entry.updateId === inFlightUpdateId);
    // The server commits a staged row only when its digest matches these bytes.
    return (
      item !== undefined &&
      chainStateHash(headStateHash, hashOfPending(item)) === target.stateHash
    );
  };

  function resumeAfterOwnRow(): void {
    const waited = stopWaitingForOwnRow();
    if (waited === null) return;
    try {
      reconcileToHead(waited.serverSeq, waited.stateHash);
    } catch (error) {
      failProtocol(error);
    }
  }

  // A staged commit hints its head before its receipt arrives, and the receipt
  // proves the row from bytes held here. The stall timer is the fallback.
  const waitForOwnRow = (target: ReconcileTarget): void => {
    ownRowTarget = target;
    if (cancelStallTimer === null) armStallTimer();
  };

  function scheduleReconnectAfterLoss(minDelayMs = 0): void {
    options.head.setConnectivity(
      options.head.store.getSnapshot().serverSequence === null
        ? 'offline'
        : 'reconnecting',
    );
    rejectHandshake(new WorkspaceRealtimeProtocolError('CONNECTION_CLOSED'));
    cancelReconnect?.();
    cancelReconnect = scheduleReconnect(() => {
      cancelReconnect = null;
      void connect().catch(() => undefined);
    }, minDelayMs);
  }

  const pump = (): void => {
    const head = options.head.store.getSnapshot();
    if (
      disposed ||
      stoppingEpoch === socketEpoch ||
      !handshakeAccepted ||
      !outgoingReady ||
      holdOutgoingUntilReconciled ||
      socket?.readyState !== 1 ||
      !isLive(head.connectivity) ||
      head.generation === null ||
      pending.length === 0
    ) {
      return;
    }
    if (access !== 'owner' && access !== 'editor') return;
    const next = pending[0]!;
    if (!next.durable.ready || !next.images.ready) return;
    if (next.generation !== null && next.generation !== head.generation) {
      failProtocol(
        new WorkspaceRealtimeProtocolError('DOCUMENT_GENERATION_MISMATCH'),
      );
      return;
    }
    const receipt = stagedReceipts.get(next.updateId);
    if (receipt) {
      if (partedApply) return;
      handleAcceptedUpdate(
        { kind: 'updateAccepted', documentId, ...receipt },
        true,
      );
      return;
    }
    if (inFlightUpdateId !== null) return;
    if (stagedUpdates.has(next.updateId)) {
      inFlightUpdateId = next.updateId;
      return;
    }
    if (
      4 * Math.ceil(next.update.byteLength / 3) >
      MAX_WEBSOCKET_UPDATE_CHARACTERS
    ) {
      stageUpdate(next, head.generation);
      return;
    }
    let frameGesture: WorkspaceRealtimeClientUpdateFrameV1['gesture'];
    if (collaborationProtocol) {
      const gesture = collaboration.queuedAssociation(next.updateId);
      if (gesture) {
        latestCollaboration = collaboration.getLocalState();
        const advertised = latestCollaboration.views.some(
          (view) =>
            view.viewId === gesture.viewId &&
            (view.gesture?.id === gesture.gestureId ||
              view.pendingGestures?.some(
                (entry) => entry.gesture.id === gesture.gestureId,
              )),
        );
        if (advertised && flushCollaboration()) frameGesture = gesture;
        // Durable correlation survives a dropped transient frame; exact receipt validation owns finish.
      }
    }
    const frame: WorkspaceRealtimeClientUpdateFrameV1 = {
      kind: 'update',
      documentId,
      generation: head.generation,
      updateId: next.updateId,
      update: bytesToBase64(next.update),
      ...(frameGesture ? { gesture: frameGesture } : {}),
    };
    inFlightUpdateId = next.updateId;
    socket.send(JSON.stringify(frame));
  };

  const handleAcceptedUpdate = (
    frame: Extract<ServerFrame, { kind: 'updateAccepted' }>,
    durableReceipt = false,
  ): void => {
    const head = options.head.store.getSnapshot();
    assertDocumentFence(frame, documentId, head.generation);
    const update = pending.find((item) => item.updateId === frame.updateId);
    if (!update) {
      const existing = seenUpdates.get(frame.updateId);
      if (
        existing?.serverSequence === frame.serverSeq &&
        existing.stateHash === frame.stateHash
      ) {
        return;
      }
      throw new WorkspaceRealtimeProtocolError('UNKNOWN_UPDATE_ACCEPTANCE');
    }
    if (head.serverSequence === null || head.stateHash === null) {
      throw new WorkspaceRealtimeProtocolError('AUTHORITATIVE_HEAD_REQUIRED');
    }
    const prior = seenUpdates.get(frame.updateId);
    if (
      prior &&
      (prior.serverSequence !== frame.serverSeq ||
        prior.stateHash !== frame.stateHash ||
        prior.updateHash !== hashOfPending(update))
    ) {
      throw new WorkspaceRealtimeProtocolError('UPDATE_IDENTITY_CONFLICT');
    }
    if (frame.serverSeq <= head.serverSequence && !prior && !durableReceipt) {
      // A snapshot proves the head, not this operation's identity. Recommit
      // the frozen bytes/ID so the durable op-log checks their digest before
      // accepting an old receipt; never infer acceptance from sequence alone.
      stageUpdate(update, frame.generation, frame);
      return;
    }
    if (frame.serverSeq > head.serverSequence + 1) {
      reconcileToHead(frame.serverSeq, frame.stateHash);
      return;
    }
    if (
      (frame.serverSeq === head.serverSequence + 1 &&
        chainStateHash(head.stateHash, hashOfPending(update)) !==
          frame.stateHash) ||
      (frame.serverSeq === head.serverSequence &&
        frame.stateHash !== head.stateHash)
    ) {
      throw new WorkspaceRealtimeProtocolError('DOCUMENT_STATE_HASH_MISMATCH');
    }
    seenUpdates.set(frame.updateId, {
      serverSequence: frame.serverSeq,
      updateHash: hashOfPending(update),
      stateHash: frame.stateHash,
    });
    settleLocalUpdate(frame.updateId, frame);
    inFlightUpdateId = null;
    if (frame.serverSeq > head.serverSequence)
      publishApplied(frame.generation, frame.serverSeq, frame.stateHash);
    pump();
  };

  // HTTP work runs outside the incoming frame chain so remote edits remain live.
  function stageUpdate(
    update: PendingUpdate,
    generation: number,
    expected?: LargeUpdateReceipt,
  ): void {
    if (stagedUpdates.has(update.updateId)) return;
    if (!options.enqueueLargeUpdate)
      throw new WorkspaceRealtimeProtocolError(
        'DURABLE_UPDATE_TRANSPORT_REQUIRED',
      );
    inFlightUpdateId = update.updateId;
    stagedUpdates.add(update.updateId);
    devTrace('workspace.realtime-large-update', () => ({
      documentId,
      bytes: update.update.byteLength,
    }));
    void options
      .enqueueLargeUpdate({
        workspaceId: documentId,
        generation,
        updateId: update.updateId,
        bytes: update.update.slice(),
        ...(update.catchUp ? { catchUp: update.catchUp } : {}),
      })
      .then(async (receipt) => {
        if (
          disposed ||
          !pending.some((item) => item.updateId === update.updateId)
        )
          return;
        if (
          receipt.generation !== generation ||
          receipt.updateId !== update.updateId ||
          !sequenceSchema.safeParse(receipt.serverSeq).success ||
          !digestSchema.safeParse(receipt.stateHash).success ||
          (expected &&
            (expected.serverSeq !== receipt.serverSeq ||
              expected.stateHash !== receipt.stateHash))
        ) {
          throw new WorkspaceRealtimeProtocolError('UPDATE_IDENTITY_CONFLICT');
        }
        stagedReceipts.set(update.updateId, receipt);
        // This receipt arrived outside the socket's incoming frame queue.
        while (partedApply) {
          try {
            await partedApply.done;
          } catch {
            return; // Keep the durable receipt for the next connection.
          }
        }
        if (!disposed && handshakeAccepted && isLive(options.head.store.getSnapshot().connectivity)) {
          handleAcceptedUpdate(
            { kind: 'updateAccepted', documentId, ...receipt },
            true,
          );
          resumeAfterOwnRow();
        }
      })
      .catch((error: unknown) => {
        stagedUpdates.delete(update.updateId);
        stagedReceipts.delete(update.updateId);
        if (inFlightUpdateId === update.updateId) inFlightUpdateId = null;
        if (!disposed) failProtocol(error);
      });
  }

  const handleBootstrap = (
    frame: Extract<
      ServerFrame,
      { kind: 'accepted' | 'needsFullSnapshot' | 'missingUpdates' }
    >,
  ): void => {
    devTrace('workspace.realtime-bootstrap', () => ({
      documentId,
      kind: frame.kind,
      outgoingReady,
    }));
    const existing = options.head.store.getSnapshot();
    if (!outgoingReady) bootstrapWhileWaiting = true;
    assertDocumentFence(frame, documentId, existing.generation);
    if (frame.kind !== 'needsFullSnapshot') access = frame.access;
    if (frame.kind === 'accepted') {
      const sync = base64ToBytes(frame.sync);
      const stateVector = base64ToBytes(
        frame.stateVector,
        MAX_STATE_VECTOR_BYTES,
      );
      assertBootstrapUpdateCoversServerStateVector(
        options.document,
        sync,
        stateVector,
      );
      Y.applyUpdate(options.document.ydoc, sync, REMOTE_WORKSPACE_ORIGIN);
      queueCachedStateMissingFromServer(stateVector, frame.generation, sync);
      publishApplied(frame.generation, frame.currentServerSeq, frame.stateHash);
    } else if (frame.kind === 'needsFullSnapshot') {
      const snapshot = base64ToBytes(frame.snapshot);
      const stateVector = base64ToBytes(
        frame.stateVector,
        MAX_STATE_VECTOR_BYTES,
      );
      if (hashUpdate(snapshot) !== frame.snapshotUpdateDigest) {
        throw new WorkspaceRealtimeProtocolError('SNAPSHOT_DIGEST_MISMATCH');
      }
      assertBootstrapUpdateCoversServerStateVector(
        options.document,
        snapshot,
        stateVector,
      );
      Y.applyUpdate(options.document.ydoc, snapshot, REMOTE_WORKSPACE_ORIGIN);
      queueCachedStateMissingFromServer(
        stateVector,
        frame.generation,
        snapshot,
      );
      publishApplied(frame.generation, frame.currentServerSeq, frame.stateHash);
    } else {
      if (
        existing.serverSequence === null ||
        existing.stateHash === null ||
        existing.generation === null
      ) {
        throw new WorkspaceRealtimeProtocolError(
          'MISSING_UPDATES_WITHOUT_AUTHORITY',
        );
      }
      for (const update of frame.updates) {
        if (applyAuthoritativeUpdate(update, update.author) === 'gap') break;
      }
      const applied = options.head.store.getSnapshot();
      if (
        applied.serverSequence! > frame.currentServerSeq ||
        (applied.serverSequence === frame.currentServerSeq &&
          applied.stateHash !== frame.stateHash)
      ) {
        throw new WorkspaceRealtimeProtocolError('RECONNECT_HEAD_MISMATCH');
      }
      if (applied.serverSequence! < frame.currentServerSeq) {
        resolveHandshake(frame.currentServerSeq);
        // Reconcile first, then retry pending local updates on the new head.
        holdOutgoingUntilReconciled = true;
        reconcileToHead(frame.currentServerSeq, frame.stateHash);
        return;
      }
      // Already at the verified head: nothing to replay, so the socket is live.
      publishApplied(
        applied.generation!,
        applied.serverSequence!,
        applied.stateHash!,
      );
    }
    if (access !== null) options.onRoomAccess?.(access);
    resolveHandshake(frame.currentServerSeq);
    markConnectionSettled();
    pump();
  };

  const handleHeadAdvanced = (
    frame: Extract<ServerFrame, { kind: 'headAdvanced' }>,
  ): void | Promise<void> => {
    const head = options.head.store.getSnapshot();
    if (frame.documentId !== documentId) {
      throw new WorkspaceRealtimeProtocolError('DOCUMENT_IDENTITY_MISMATCH');
    }
    if ((frame.update === undefined) !== (frame.updateId === undefined)) {
      throw new WorkspaceRealtimeProtocolError('HEAD_UPDATE_IDENTITY_INVALID');
    }
    if (head.generation !== null && frame.generation !== head.generation) {
      retryFromServer();
      return;
    }
    // Before bootstrap the handshake itself establishes the head.
    if (head.serverSequence === null || head.stateHash === null) return;
    if (frame.serverSeq <= head.serverSequence) {
      if (
        frame.serverSeq === head.serverSequence &&
        frame.stateHash !== head.stateHash
      ) {
        throw new WorkspaceRealtimeProtocolError(
          'DOCUMENT_STATE_HASH_MISMATCH',
        );
      }
      if (frame.update !== undefined && frame.updateId !== undefined)
        assertUpdateIdentity(
          { ...frame, updateId: frame.updateId, update: frame.update },
          base64ToBytes(frame.update),
        );
      return;
    }
    if (
      frame.update !== undefined &&
      frame.updateId !== undefined &&
      frame.serverSeq === head.serverSequence + 1 &&
      reconciliation === null
    ) {
      applyAuthoritativeUpdate(
        {
          documentId: frame.documentId,
          generation: frame.generation,
          updateId: frame.updateId,
          update: frame.update,
          serverSeq: frame.serverSeq,
          stateHash: frame.stateHash,
        },
        frame.author,
        liveAfterSequence !== null && frame.serverSeq > liveAfterSequence,
      );
      return partedApply?.done;
    }
    const target: ReconcileTarget = {
      serverSeq: frame.serverSeq,
      stateHash: frame.stateHash,
    };
    if (
      frame.update === undefined &&
      frame.serverSeq === head.serverSequence + 1 &&
      reconciliation === null &&
      reconcileTarget === null &&
      isOwnStagedRow(head.stateHash, target)
    ) {
      waitForOwnRow(target);
      return;
    }
    reconcileToHead(frame.serverSeq, frame.stateHash);
  };

  /**
   * The server refused the socket's credential. Whatever the signal — a close, a kick, a
   * rejected hello — the session decides what that means, exactly as it does for a rejected
   * request, and the socket reconnects only with what the session hands back.
   */
  const credentialRejected = (
    rejected: readonly [string, ...string[]] | null,
  ): void => {
    const epoch = socketEpoch;
    const reauthorize = options.reauthorizeWebSocketProtocols;
    const revoked = (): void => {
      if (!disposed && epoch === socketEpoch)
        options.head.setConnectivity('revoked', 'session-ended');
    };
    if (!reauthorize || rejected === null) {
      revoked();
      return;
    }
    options.head.setConnectivity('reconnecting');
    void reauthorize(rejected).then(
      (next) => {
        if (disposed || epoch !== socketEpoch) return;
        // The same credential again would only be refused again.
        if (
          next === null ||
          (next.length === rejected.length &&
            next.every((value, index) => value === rejected[index]))
        ) {
          revoked();
          return;
        }
        void connect().catch(() => undefined);
      },
      () => {
        if (disposed || epoch !== socketEpoch) return;
        // A failed session lookup does not establish that the session ended.
        scheduleReconnectAfterLoss();
      },
    );
  };

  const retryFromServer = (): Promise<void> => {
    devTrace('workspace.realtime-retry', () => ({ documentId }));
    if (disposed) return connect();
    // Supersede even a still-pending bootstrap: it may describe the head from
    // before an application-owned update committed. Preserve the start caller.
    const resolve = resolveConnection;
    const reject = rejectConnection;
    connectionPromise = null;
    resolveConnection = null;
    rejectConnection = null;
    options.head.setConnectivity('reconnecting');
    const pending = connect();
    void pending.then(resolve ?? undefined, reject ?? (() => undefined));
    return pending;
  };

  const handleSnapshotPointer = async (
    frame: Extract<ServerFrame, { kind: 'snapshotPointer' }>,
  ): Promise<void> => {
    assertDocumentFence(frame, documentId, currentGeneration());
    const epoch = socketEpoch;
    const activeSocket = socket;
    const endpoint = documentHttpOrigin(options.endpoint);
    const url = new URL(frame.url, endpoint);
    if (
      url.origin !== endpoint.origin ||
      url.pathname !==
        '/rpc/documents/' + encodeURIComponent(documentId) + '/snapshot' ||
      url.username ||
      url.password ||
      url.hash
    ) {
      throw new WorkspaceRealtimeProtocolError('DOCUMENT_SNAPSHOT_URL_INVALID');
    }
    const isCurrent = (): boolean =>
      !disposed && epoch === socketEpoch && socket === activeSocket;
    // A transient download failure costs a fresh handshake, never `failed`.
    const retryHandshake = (minDelayMs = 0): void => {
      socket = null;
      socketProtocols = null;
      clearSocketListeners();
      releaseSocketInFlight();
      activeSocket?.close(1000, 'workspace snapshot retry');
      scheduleReconnectAfterLoss(minDelayMs);
    };
    const download = new AbortController();
    snapshotDownload = download;
    let buffer: ArrayBuffer;
    try {
      const response = await transport(download.signal, 'request', () =>
        fetchDocument(url.toString(), {
          cache: 'no-store',
          redirect: 'error',
          signal: download.signal,
        }),
      );
      if (!isCurrent()) return;
      if (!response.ok) {
        const code =
          response.status === 500
            ? await readDocumentErrorCode(response)
            : null;
        // A stop or dispose during the body read aborted it; nothing may retry.
        if (!isCurrent()) return;
        if (code === DOCUMENT_UPDATE_INTEGRITY) {
          stopForDocumentIntegrity();
          return;
        }
        if (response.status === 409) {
          // The head moved past the pointer: nothing from it is applied, and
          // the fresh handshake waits out the backoff like any other retry.
          retryHandshake();
          return;
        }
        if (response.status === 401 || response.status === 403) {
          handleFrame({
            kind: 'rejected',
            reason: response.status === 401 ? 'unauthenticated' : 'forbidden',
          });
          return;
        }
        if (TRANSIENT_REPLAY_HTTP_STATUSES.has(response.status)) {
          retryHandshake(
            parseRetryAfter(response.headers.get('retry-after'), Date.now()) ??
              0,
          );
          return;
        }
        throw new WorkspaceRealtimeProtocolError(
          'DOCUMENT_SNAPSHOT_DOWNLOAD_FAILED',
        );
      }
      buffer = await transport(download.signal, 'body', () =>
        response.arrayBuffer(),
      );
    } catch (error) {
      if (!isCurrent()) return;
      if (error instanceof CanonicalUpdateTransportError) {
        retryHandshake();
        return;
      }
      throw error;
    } finally {
      if (snapshotDownload === download) snapshotDownload = null;
    }
    if (!isCurrent()) return;
    const bytes = new Uint8Array(buffer);
    const matches =
      bytes.byteLength === frame.byteLength &&
      frame.digest === frame.snapshotUpdateDigest &&
      `sha256:${await sha256Async(bytes)}` === frame.digest;
    if (!isCurrent()) return;
    if (!matches) {
      throw new WorkspaceRealtimeProtocolError(
        'DOCUMENT_SNAPSHOT_DIGEST_MISMATCH',
      );
    }
    const stateVector = base64ToBytes(
      frame.stateVector,
      MAX_STATE_VECTOR_BYTES,
    );
    assertBootstrapUpdateCoversServerStateVector(
      options.document,
      bytes,
      stateVector,
    );
    Y.applyUpdate(options.document.ydoc, bytes, REMOTE_WORKSPACE_ORIGIN);
    access = frame.access;
    queueCachedStateMissingFromServer(stateVector, frame.generation, bytes);
    publishApplied(frame.generation, frame.currentServerSeq, frame.stateHash);
    if (access !== null) options.onRoomAccess?.(access);
    resolveHandshake(frame.currentServerSeq);
    markConnectionSettled();
    pump();
  };

  // The server quarantined the stored document. Terminal: local edits stay in
  // IndexedDB, and only a user retry rejoins once the room has been reloaded.
  const stopForDocumentIntegrity = (): void => {
    options.head.setConnectivity('failed', 'document-integrity');
    rejectHandshake(
      new WorkspaceRealtimeProtocolError('DOCUMENT_INTEGRITY_FAILED'),
    );
    const stoppedSocket = socket;
    socket = null;
    socketProtocols = null;
    clearSocketListeners();
    releaseSocketInFlight();
    stoppedSocket?.close(1000, 'document integrity');
  };

  const handleFrame = (
    frame: ServerFrame,
    stoppedProtocols: readonly [string, ...string[]] | null = null,
  ): void | Promise<void> => {
    // A stop takes effect once the row already accepted from this connection
    // has integrated, in its parts. The socket is not heard meanwhile, so its
    // close is not taken for a transient loss. The first stop is that
    // connection's: void once another replaced it, and it still wins over a
    // failure of the row it waited for, which keeps the socket's credential.
    if ((frame.kind === 'kicked' || frame.kind === 'rejected') && partedApply) {
      clearSocketListeners();
      if (stoppingEpoch === socketEpoch) return;
      const epoch = socketEpoch;
      const protocols = stoppedProtocols ?? socketProtocols;
      stoppingEpoch = epoch;
      const stop = (): void | Promise<void> => {
        if (stoppingEpoch === epoch) stoppingEpoch = null;
        if (disposed || epoch !== socketEpoch) return;
        return handleFrame(frame, protocols);
      };
      return partedApply.done.then(stop, stop);
    }
    switch (frame.kind) {
      case 'snapshotPointer':
        return handleSnapshotPointer(frame);
      case 'accepted':
      case 'needsFullSnapshot':
      case 'missingUpdates':
        handleBootstrap(frame);
        return;
      case 'headAdvanced':
        return handleHeadAdvanced(frame);
      case 'updateAccepted':
        handleAcceptedUpdate(frame);
        return;
      case 'updateRejected':
        assertDocumentFence(frame, documentId, currentGeneration());
        if (frame.updateId !== inFlightUpdateId) {
          throw new WorkspaceRealtimeProtocolError('UNKNOWN_UPDATE_REJECTION');
        }
        inFlightUpdateId = null;
        if (frame.reason === 'forbidden') {
          access = 'viewer';
          if (options.refreshAccess) {
            const epoch = socketEpoch;
            const activeSocket = socket;
            return options
              .refreshAccess({ kind: 'room-permission', access: 'viewer' })
              .then(() => {
                if (
                  disposed ||
                  epoch !== socketEpoch ||
                  socket !== activeSocket
                )
                  return;
                if (access !== null) options.onRoomAccess?.(access);
              });
          }
          if (access !== null) options.onRoomAccess?.(access);
        } else if (frame.reason === 'stale-permission') retryFromServer();
        else if (
          frame.reason === 'malformed' &&
          frame.updateId !== catchUpUpdateId &&
          frame.updateId !== cachedPendingUpdateId &&
          !catchUpTriggers.has(frame.updateId)
        ) {
          // It may build on history the server never received: send that
          // first (a fresh bootstrap names exactly what the server holds),
          // then this update again.
          catchUpTriggers.add(frame.updateId);
          catchUpOwed = true;
          retryFromServer();
        } else if (
          frame.reason === 'malformed' ||
          frame.reason === 'protected-root' ||
          frame.reason === 'too-large'
        )
          // The server refused this update's content; it is not an access answer.
          failProtocol(new DocumentUpdateRejectedError('server', frame.reason));
        else
          failProtocol(
            new WorkspaceRealtimeProtocolError(
              `UPDATE_REJECTED:${frame.reason}`,
            ),
          );
        return;
      case 'snapshotRequired':
        assertDocumentFence(frame, documentId, currentGeneration());
        retryFromServer();
        return;
      case 'permissionChanged':
        assertDocumentFence(frame, documentId, currentGeneration());
        access = frame.access;
        if (options.refreshAccess) {
          const epoch = socketEpoch;
          const activeSocket = socket;
          return options
            .refreshAccess({ kind: 'room-permission', access: frame.access })
            .then(() => {
              if (disposed || epoch !== socketEpoch || socket !== activeSocket)
                return;
              if (access !== null) options.onRoomAccess?.(access);
              pump();
            });
        }
        if (access !== null) options.onRoomAccess?.(access);
        pump();
        return;
      case 'kicked':
        assertDocumentFence(frame, documentId, currentGeneration());
        if (frame.reason === 'document-integrity') {
          stopForDocumentIntegrity();
          return;
        }
        rejectHandshake(
          new WorkspaceRealtimeProtocolError(`SESSION_REVOKED:${frame.reason}`),
        );
        {
          const rejectedSocket = socket;
          const rejectedProtocols = stoppedProtocols ?? socketProtocols;
          socket = null;
          socketProtocols = null;
          clearSocketListeners();
          rejectedSocket?.close(CLOSE.unauthenticated, 'session revoked');
          if (frame.reason === 'unauthenticated')
            credentialRejected(rejectedProtocols);
          else options.head.setConnectivity('revoked');
        }
        return;
      case 'rejected':
        if (frame.reason === 'document-integrity') {
          stopForDocumentIntegrity();
          return;
        }
        rejectHandshake(
          new WorkspaceRealtimeProtocolError(`HELLO_REJECTED:${frame.reason}`),
        );
        {
          const rejectedSocket = socket;
          const rejectedProtocols = stoppedProtocols ?? socketProtocols;
          socket = null;
          socketProtocols = null;
          clearSocketListeners();
          rejectedSocket?.close(CLOSE.unauthenticated, 'hello rejected');
          if (frame.reason === 'unauthenticated')
            credentialRejected(rejectedProtocols);
          else
            options.head.setConnectivity(
              frame.reason === 'forbidden' ? 'revoked' : 'failed',
            );
        }
    }
  };

  // Only claimed once nothing is owed from the cached-state diff, which only a
  // state-vector bootstrap computes (queueCachedStateMissingFromServer).
  const resumeCursor = (): ResumeCursor | null => {
    const head = options.head.store.getSnapshot();
    if (
      head.generation === null ||
      head.serverSequence === null ||
      head.stateHash === null
    )
      return null;
    if (
      !outgoingReady ||
      catchUpOwed ||
      (cachedStateAtAttach !== null && cachedPendingUpdateId === null)
    )
      return null;
    return {
      generation: head.generation,
      serverSeq: head.serverSequence,
      stateHash: head.stateHash,
    };
  };

  const onLocalUpdate = (
    update: Uint8Array,
    origin: unknown,
    _doc: Y.Doc,
    transaction: Y.Transaction,
  ): void => {
    // A canonical row, agent-authored included, is already on the server. A
    // schema upgrade of authoritative state is this copy's own conversion of
    // it: kept local, never published (the server migrates its stored copy).
    if (
      origin === REMOTE_WORKSPACE_ORIGIN ||
      isAgentOrigin(origin) ||
      isWorkspaceSchemaUpgradeOrigin(origin) ||
      disposed ||
      (!outgoingReady && !options.freezeRealtimeUpdate)
    )
      return;
    if (options.freezeRealtimeUpdate && currentGeneration() === null) {
      // Before the first bootstrap names a generation nothing durable can
      // carry the write. The live document holds it, and that bootstrap's
      // catch-up sends it.
      catchUpOwed = true;
      return;
    }
    const gestureOrigin =
      collaborationProtocol &&
      (origin === options.document ||
        (origin !== null &&
          typeof origin === 'object' &&
          'kind' in origin &&
          (origin.kind === 'local' ||
            origin.kind === 'action' ||
            origin.kind === 'drag')));
    try {
      if (options.document.outboundHeld) {
        // An atomic action is open: its transactions (and any local write
        // made meanwhile, to keep order) leave together on release.
        const protection = inspectLocalWorkspaceTransaction(transaction);
        if (!protection.ok)
          throw new DocumentUpdateRejectedError('local', protection.code);
        const generation = options.head.store.getSnapshot().generation;
        heldUpdates.push({
          update: update.slice(),
          generation,
          association: gestureOrigin
            ? collaboration.resolveQueuedAssociation(origin)
            : null,
          frozen: null,
        });
        scheduleHeldFreeze();
        return;
      }
      const updateId = enqueueLocalUpdate(
        update,
        'back',
        undefined,
        transaction,
      );
      if (gestureOrigin) collaboration.captureQueuedUpdate(updateId, origin);
      pump();
    } catch (error) {
      // The write is in the live document but in no queued update; whatever
      // carries it next must come from the live document.
      catchUpOwed = true;
      failProtocol(error);
    }
  };

  /** A held update's durable copy, so a crash before release keeps it. */
  const freezeHeldUpdate = (
    update: Uint8Array,
    generation: number | null,
  ): LargeUpdateInput | null => {
    if (!options.freezeRealtimeUpdate || generation === null) return null;
    const input: LargeUpdateInput = {
      workspaceId: documentId,
      generation,
      updateId: createUpdateId(),
      bytes: update.slice(),
      held: true,
    };
    options.freezeRealtimeUpdate(input).catch((error: unknown) => {
      if (disposed) return;
      catchUpOwed = true;
      failProtocol(error);
    });
    return input;
  };

  /** A hold released in the task that wrote its updates needs no durable copies. */
  const scheduleHeldFreeze = (): void => {
    if (!options.freezeRealtimeUpdate || heldFreezeTimer !== null) return;
    heldFreezeTimer = setTimeout(() => {
      heldFreezeTimer = null;
      if (disposed || !attached) return;
      for (const entry of heldUpdates)
        entry.frozen ??= freezeHeldUpdate(entry.update, entry.generation);
    }, 0);
  };

  const cancelHeldFreeze = (): void => {
    if (heldFreezeTimer === null) return;
    clearTimeout(heldFreezeTimer);
    heldFreezeTimer = null;
  };

  /** The held copies `entries` replace, once their replacement is durable. */
  const discardHeldCopies = (entries: readonly HeldUpdate[]) => () => {
    for (const { frozen } of entries)
      if (frozen)
        options.discardRealtimeUpdate?.(frozen).catch((error: unknown) =>
          // Kept, it is sent again after a crash; the server holds it already.
          devTrace('workspace.realtime-held-discard-failed', () => ({
            documentId,
            error: error instanceof Error ? error.message : String(error),
          })),
        );
  };

  /**
   * Publish what a released atomic hold collected: one record per run of
   * updates sharing a generation and a gesture, merged and at most
   * {@link MAX_HELD_UPDATE_BYTES} (a lone update leaves byte for byte).
   */
  const flushHeldUpdates = (): void => {
    const held = heldUpdates;
    heldUpdates = [];
    cancelHeldFreeze();
    const bootstrap = heldBootstrap;
    heldBootstrap = null;
    if (disposed) return;
    if (bootstrap) {
      try {
        queueCachedStateMissingFromServer(...bootstrap);
      } catch (error) {
        catchUpOwed = true;
        failProtocol(error);
      }
    }
    if (held.length === 0) {
      if (bootstrap) pump();
      return;
    }
    const maxBytes = options.enqueueLargeUpdate
      ? MAX_HELD_UPDATE_BYTES
      : MAX_INLINE_UPDATE_BYTES;
    const runs: HeldUpdate[][] = [];
    let run: HeldUpdate[] = [];
    let runBytes = 0;
    let runAssociation: CollaborationGestureAssociation | null = null;
    for (const entry of held) {
      const first = run[0];
      const joins =
        first !== undefined &&
        first.generation === entry.generation &&
        runBytes + entry.update.byteLength <= maxBytes &&
        (entry.association === null ||
          runAssociation === null ||
          sameAssociation(entry.association, runAssociation));
      if (!joins && first !== undefined) {
        runs.push(run);
        run = [];
        runBytes = 0;
        runAssociation = null;
      }
      run.push(entry);
      runBytes += entry.update.byteLength;
      runAssociation ??= entry.association;
    }
    runs.push(run);
    const enqueueRun = (entries: readonly HeldUpdate[], update: Uint8Array) => {
      const updateId = enqueueLocalUpdate(
        update,
        'back',
        entries[0]!.generation,
        'inspected',
        undefined,
        discardHeldCopies(entries),
      );
      let association: CollaborationGestureAssociation | null = null;
      for (const entry of entries)
        association = entry.association ?? association;
      if (association)
        collaboration.associateQueuedUpdate(updateId, association);
    };
    try {
      for (const entries of runs) {
        if (entries.length === 1) {
          enqueueRun(entries, entries[0]!.update);
          continue;
        }
        const merged = Y.mergeUpdates(entries.map((entry) => entry.update));
        // Merging rarely grows bytes; if it did past the bound, send as written.
        if (merged.byteLength <= maxBytes) enqueueRun(entries, merged);
        else for (const entry of entries) enqueueRun([entry], entry.update);
      }
      pump();
    } catch (error) {
      catchUpOwed = true;
      failProtocol(error);
    }
  };

  let connectionAttempts = 0;

  const attachDocument = (): void => {
    if (attached) return;
    cachedStateAtAttach =
      outgoingReady || options.freezeRealtimeUpdate
        ? captureAttachedState(options.document.ydoc)
        : null;
    options.document.ydoc.on('update', onLocalUpdate);
    detachOutboundRelease =
      options.document.onOutboundRelease(flushHeldUpdates);
    attached = true;
  };

  const detachDocument = (): void => {
    if (!attached) return;
    options.document.ydoc.off('update', onLocalUpdate);
    detachOutboundRelease?.();
    detachOutboundRelease = null;
    // The live document and its local persistence hold these writes; the
    // next attach's catch-up publishes what the server lacks.
    cancelHeldFreeze();
    heldBootstrap = null;
    // The hold outlives this client, so its writes keep a durable copy.
    for (const entry of heldUpdates)
      entry.frozen ??= freezeHeldUpdate(entry.update, entry.generation);
    heldUpdates = [];
    attached = false;
  };

  function connect(): Promise<void> {
    if (disposed) {
      return Promise.reject(
        new WorkspaceRealtimeProtocolError('REALTIME_CLIENT_DISPOSED'),
      );
    }
    if (connectionPromise) return connectionPromise;
    cancelReconnect?.();
    cancelReconnect = null;
    attachDocument();
    if (!outgoingReady && !readinessPending && options.waitForPendingUpdates) {
      readinessPending = true;
      void options
        .waitForPendingUpdates(outgoingReadinessController.signal)
        .then(() => {
          if (disposed) return;
          outgoingReady = true;
          // Include edits made during the wait, then ask for the server's vector
          // after its original durable operation; never re-upload the old diff.
          if (!options.freezeRealtimeUpdate)
            cachedStateAtAttach = captureAttachedState(options.document.ydoc);
          if (bootstrapWhileWaiting) retryFromServer();
        })
        .catch((error: unknown) => {
          readinessPending = false;
          if (disposed) return;
          if (
            error instanceof DocumentUpdateRejectedError &&
            mayLackServerHistory(error) &&
            !laneCatchUpAttempted
          ) {
            // The queue cannot drain: its head builds on history the server
            // never received, which only the live document still carries.
            // Send that first instead of waiting on a queue that cannot move.
            laneCatchUpAttempted = true;
            outgoingReady = true;
            catchUpOwed = true;
            if (bootstrapWhileWaiting) retryFromServer();
            return;
          }
          failProtocol(error);
        });
    }
    const prior = options.head.store.getSnapshot();
    options.head.setConnectivity(
      prior.serverSequence === null ? 'connecting' : 'reconnecting',
    );
    const previous = socket;
    socket = null;
    releaseSocketInFlight();
    socketProtocols = null;
    clearSocketListeners();
    previous?.close(1000, 'workspace reconnect');
    const epoch = ++socketEpoch;
    connectionPromise = new Promise<void>((resolve, reject) => {
      resolveConnection = resolve;
      rejectConnection = reject;
    });
    const pending = connectionPromise;
    const openSocket = (protocols: readonly [string, ...string[]]): void => {
      if (disposed || epoch !== socketEpoch) return;
      if (protocols.length === 0) {
        throw new WorkspaceRealtimeProtocolError(
          'SESSION_SUBPROTOCOL_PROOF_REQUIRED',
        );
      }
      if (legacyFallback && protocols[0].endsWith('-v3'))
        protocols = [
          protocols[0].replace(/-v3$/, '-v2'),
          ...protocols.slice(1),
        ];
      collaborationProtocol = protocols[0].endsWith('-v3');
      const nextSocket = createSocket(options.endpoint, protocols);
      socket = nextSocket;
      const armHandshakeTimer = (delayMs: number, reason: string): void => {
        clearHandshakeTimer();
        const handshakeTimer = setTimer(() => {
          if (cancelHandshakeTimer !== handshakeTimer) return;
          cancelHandshakeTimer = null;
          if (disposed || socket !== nextSocket || epoch !== socketEpoch)
            return;
          socket = null;
          socketProtocols = null;
          clearSocketListeners();
          releaseSocketInFlight();
          nextSocket.close(4408, reason);
          scheduleReconnectAfterLoss();
        }, delayMs);
        cancelHandshakeTimer = handshakeTimer;
      };
      armHandshakeTimer(CONNECT_TIMEOUT_MS, 'workspace connect timeout');
      socketProtocols = protocols;

      const sendHello = (): void => {
        if (disposed || socket !== nextSocket || epoch !== socketEpoch) return;
        armHandshakeTimer(
          FIRST_FRAME_TIMEOUT_MS,
          'workspace handshake timeout',
        );
        if (!outgoingReady) bootstrapWhileWaiting = true;
        nextSocket.send(
          JSON.stringify({
            kind: 'hello',
            documentId,
            roomId,
            stateVector: bytesToBase64(
              Y.encodeStateVector(options.document.ydoc),
            ),
            cursor: resumeCursor(),
          }),
        );
      };
      const onOpen = (): void => {
        const applying = partedApply;
        // The socket is open: what it waits for now is this document, which
        // the connect timeout does not measure. `hello` arms the next timer.
        if (applying) clearHandshakeTimer();
        if (applying)
          applying.done.then(sendHello, (error: unknown) => {
            if (!disposed && socket === nextSocket && epoch === socketEpoch)
              failProtocol(error);
          });
        else sendHello();
      };
      let pendingFrame: Promise<void> | null = null;
      const onMessage = (event: unknown): void => {
        if (disposed || socket !== nextSocket || epoch !== socketEpoch) return;
        try {
          const wire: unknown = JSON.parse(socketMessageData(event));
          if (
            wire !== null &&
            typeof wire === 'object' &&
            'kind' in wire &&
            wire.kind === 'collaboration'
          ) {
            if (!collaborationProtocol)
              throw new WorkspaceRealtimeProtocolError(
                'UNNEGOTIATED_COLLABORATION_FRAME',
              );
            collaboration.receive(CollaborationServerFrameSchema.parse(wire));
            return;
          }
          const parsed = serverFrameSchema.parse(wire);
          // Any valid frame proves the server processed `hello`.
          clearHandshakeTimer();
          // A terminal stop jumps the queue: the server closes right after it,
          // and a close seen first would be retried as a transient loss.
          if (parsed.kind === 'kicked' || parsed.kind === 'rejected') {
            handleFrame(parsed)?.catch((error: unknown) => {
              if (!disposed) failProtocol(error);
            });
            return;
          }
          const process = (): void | Promise<void> => {
            if (disposed || socket !== nextSocket || epoch !== socketEpoch)
              return;
            if (partedApply) return partedApply.done.then(process);
            return handleFrame(parsed);
          };
          const result = pendingFrame ? pendingFrame.then(process) : process();
          if (result) {
            const settled = result.catch((error: unknown) => {
              if (!disposed && socket === nextSocket && epoch === socketEpoch)
                failProtocol(error);
            });
            pendingFrame = settled;
            void settled.then(() => {
              if (pendingFrame === settled) pendingFrame = null;
            });
          }
        } catch (error) {
          failProtocol(error);
        }
      };
      const onClose = (event: unknown): void => {
        if (disposed || socket !== nextSocket || epoch !== socketEpoch) return;
        const wasAccepted = handshakeAccepted;
        socket = null;
        socketProtocols = null;
        clearSocketListeners();
        releaseSocketInFlight();
        const code = socketCloseCode(event);
        devTrace('workspace.realtime-closed', () => ({
          documentId,
          code,
          accepted: wasAccepted,
        }));
        if (
          collaborationProtocol &&
          !legacyFallback &&
          !wasAccepted &&
          code !== CLOSE.unauthenticated &&
          code !== CLOSE.forbidden &&
          code !== CLOSE.protocolRetired
        ) {
          legacyFallback = true;
          scheduleReconnectAfterLoss();
          return;
        }
        if (
          options.onCompactDocument &&
          isCompactDocumentClose(code, socketCloseReason(event))
        ) {
          // Not retired: the document moved to the compact format. The host
          // reopens it with the v4 client; nothing here can reconnect.
          options.head.setConnectivity('connecting');
          rejectHandshake(
            new WorkspaceRealtimeProtocolError('DOCUMENT_FORMAT_COMPACT'),
          );
          options.onCompactDocument();
          return;
        }
        if (code === CLOSE.protocolRetired) {
          options.head.setConnectivity('failed', 'protocol-retired');
          rejectHandshake(
            new WorkspaceRealtimeProtocolError('WORKSPACE_PROTOCOL_RETIRED'),
          );
          return;
        }
        if (code === CLOSE.protocolViolation) {
          options.head.setConnectivity('failed');
          rejectHandshake(
            new WorkspaceRealtimeProtocolError(
              'SERVER_REPORTED_PROTOCOL_VIOLATION',
            ),
          );
          return;
        }
        if (code === CLOSE.unauthenticated || code === CLOSE.forbidden) {
          rejectHandshake(
            new WorkspaceRealtimeProtocolError('SESSION_REVOKED'),
          );
          // The server rechecks the socket's ORIGINAL credential, which a rotation or an expiry
          // invalidates without the session being over — so a 4401 is the session's to judge.
          if (code === CLOSE.unauthenticated) credentialRejected(protocols);
          else options.head.setConnectivity('revoked');
          return;
        }
        scheduleReconnectAfterLoss();
      };
      nextSocket.addEventListener('open', onOpen);
      nextSocket.addEventListener('message', onMessage);
      nextSocket.addEventListener('close', onClose);
      detachSocketListeners = () => {
        nextSocket.removeEventListener('open', onOpen);
        nextSocket.removeEventListener('message', onMessage);
        nextSocket.removeEventListener('close', onClose);
      };
    };
    const failConnection = (error: unknown): void => {
      if (disposed || epoch !== socketEpoch) return;
      options.head.setConnectivity('offline');
      rejectHandshake(
        error instanceof Error ? error : new Error(String(error)),
      );
      // Access/credential lookups can fail before a socket exists to emit close.
      // Keep the same reconnect backoff alive without replaying any tool write.
      scheduleReconnectAfterLoss();
    };
    // The first connection opens on the access the caller just read to open
    // the document, and the server authorizes the hello and answers with the
    // access it grants. Re-reading it first only put an HTTP round trip — and
    // whatever the main thread was busy with when it returned — between the
    // document load and the hello. A reconnect re-reads it: time has passed.
    const refresh =
      connectionAttempts++ > 0 ? options.refreshAccess : undefined;
    try {
      if (typeof options.webSocketProtocols === 'function') {
        void options
          .webSocketProtocols()
          .then((protocols) =>
            refresh
              ? refresh('reconnect').then(() => openSocket(protocols))
              : openSocket(protocols),
          )
          .catch(failConnection);
      } else {
        const protocols = options.webSocketProtocols;
        if (refresh)
          void refresh('reconnect')
            .then(() => openSocket(protocols))
            .catch(failConnection);
        else openSocket(protocols);
      }
    } catch (error) {
      failConnection(error);
    }
    return pending;
  }

  return {
    start: connect,
    retryConnection: (retry) =>
      retry?.refreshAdmission ? retryFromServer() : connect(),
    dispose() {
      if (disposal !== null) return disposal;
      disposed = true;
      // Register one barrier before invoking any lifecycle observers. A
      // synchronous observer may dispose while a verified row is being admitted.
      disposal = Promise.resolve().then(async () => {
        const applying = partedApply;
        try {
          outgoingReadinessController.abort();
          detachCollaboration();
          detachCollaborationHead();
          cancelReconnect?.();
          cancelReconnect = null;
          detachDocument();
          const active = socket;
          socket = null;
          socketProtocols = null;
          socketEpoch += 1;
          clearSocketListeners();
          active?.close(1000, 'workspace disposed');
          rejectHandshake(
            new WorkspaceRealtimeProtocolError('REALTIME_CLIENT_DISPOSED'),
          );
          // A verified row now belongs to the document. Its persistence and
          // history receive the rest now, before the caller can destroy it:
          // closing never waits for a presentation nobody will see.
          if (applying) {
            applying.finishNow();
            await applying.done.catch((error: unknown) => {
              // Closing reports the write it could not finish, and still closes.
              console.error('[realtime] a received write failed while closing', error);
            });
          }
        } finally {
          // A row stopped midway lands as far as it got.
          const interrupted = interruptedEntry;
          interruptedEntry = null;
          try {
            interrupted?.entry.commit();
          } catch (error) {
            console.error('[realtime] an interrupted agent entry failed to land', error);
          } finally {
            releaseAgentOrigins(options.document);
            options.head.setConnectivity('offline');
          }
        }
      });
      return disposal;
    },
  };
}
