import {
  createReconnectBackoff,
  type ReconnectBackoff,
} from '@/shared/sync/retryBackoff';
/**
 * The realtime client of a COMPACT document (protocol v4, `@repo/api-contracts`
 * `workspace-realtime/compact`). The v3 client (`workspaceRealtimeClient`) keeps
 * Yjs documents; this one keeps a compact document — `@repo/engine/compact`
 * `CompactDocument`, or anything with the same five members
 * ({@link CompactRealtimeDocument}) — in step with the server's op log.
 *
 * It IS the document's `CompactOutbox` ({@link CompactRealtimeClient.outbox}):
 * a finished batch is sent at once while the socket is live, and every batch
 * the document still holds as pending is (re)sent, in order, after each hello
 * — the server makes a resend idempotent by `opId`. Answers come back as
 * `acknowledge` / `reject` / `applyRemote`, applied OUTSIDE the document's
 * transactions (an answer that arrives during one waits for it to close).
 *
 * Catching up is by cursor: the contiguous server sequence this client has
 * applied. Frames may arrive out of sequence order (the acknowledgement of this
 * client's row N can precede the broadcast of another client's N-1), so rows
 * seen above the contiguous point are remembered and a gap that does not close
 * by itself is replayed over HTTP (`GET /rpc/documents/:id/updates`, whose rows
 * are encoded batches). A document the client has never seen, or a cursor the
 * server cannot verify, is loaded from the compact snapshot at the head through
 * {@link CompactRealtimeClientOptions.loadSnapshot}.
 */
import {
  COMPACT_MAX_FRAME_CHARACTERS,
  type CollaborationGestureAssociation,
  type CollaborationReceipt,
  type CollaborationState,
  COMPACT_REALTIME_CLOSE_CODE,
  CompactServerFrameSchema,
  CollaborationServerFrameSchema,
  WORKSPACE_REALTIME_CLOSE_CODE,
  clientBatchSchema,
  decodeCompactSnapshotEnvelope,
  type CollaborationServerFrame,
  type CompactBatchRefusal,
  type CompactResumeCursor,
  type CompactServerFrame,
  type RealtimeAuthor,
} from '@repo/api-contracts';
import {
  decodeBatch,
  type BroadcastBatch,
  type ClientBatch,
  type Rejection,
} from '@repo/document-ops';
import { devTrace, sha256Async } from '@repo/shared';
import { canonicalWorkspaceOrigin } from './documentSync/canonicalWorkspaceOrigin';
import type { WorkspaceCanonicalCommit } from './workspaceCanonicalActivity';
import type { AuthorizedFetch } from '@/features/auth/authorizedFetch';
import {
  CanonicalUpdateHttpError,
  documentHttpOrigin,
  readCanonicalUpdates,
} from './documentSync/readCanonicalUpdates';
import {
  WorkspaceRealtimeProtocolError,
  type WorkspaceRealtimeSocket,
} from './workspaceRealtimeClient';
import type { WorkspaceHeadController } from './workspaceHead';

/** What the client needs of the document it keeps in sync (`CompactDocument` has all of it). */
export interface CompactRealtimeDocument {
  /** This client's batches the server has not answered yet, in the order they were made. */
  readonly pendingBatches: readonly ClientBatch[];
  readonly inTransaction: boolean;
  /**
   * Hand every pending batch to the outbox again, in order (after a hello). The document decides
   * which: a batch it is still holding to coalesce is sent once, when released.
   */
  resendPending(): void;
  acknowledge(opId: string, seq: number): boolean;
  reject(opId: string, rejection: Rejection): boolean;
  applyRemote(batch: BroadcastBatch, origin?: unknown): void;
}

/** The compact snapshot at a head, for {@link CompactRealtimeClientOptions.loadSnapshot}. */
export type CompactSnapshotLoad = Readonly<{
  /** CDS2 (`@repo/document-ops` `openSnapshot`). */
  compact: Uint8Array;
  /** The resource roots (images, fonts, plugin data) as one Yjs update; may be empty. */
  resources: Uint8Array;
  generation: number;
  serverSeq: number;
  stateHash: string;
  /**
   * The batches the replaced document still had pending. Within the same generation they are
   * still valid edits: the new document should hold them again (`CompactDocument.restorePending`
   * before anything reads it; the client resends them after the hello). Across a generation they
   * were made against a document that no longer exists; the host decides whether to replay them.
   */
  pending: readonly ClientBatch[];
  /** False when the generation changed: `pending` was made against a document that no longer exists. */
  sameGeneration: boolean;
}>;

/**
 * What the client needs of the document's collaboration owner
 * (`WorkspaceCollaboration`): the v3 presence vocabulary rides v4 unchanged,
 * and an authored gesture's receipt is correlated by the batch's op id (the
 * server's update id for a compact row).
 */
export interface CompactCollaborationPort {
  attachTransport(
    send: (state: CollaborationState | null) => void,
    finish?: (receipt: CollaborationReceipt) => void,
  ): () => void;
  getLocalState(): CollaborationState;
  receive(frame: CollaborationServerFrame): void;
  captureQueuedUpdate(
    updateId: string,
    origin?: unknown,
  ): CollaborationGestureAssociation | null;
  queuedAssociation(
    updateId: string,
  ): CollaborationGestureAssociation | undefined;
  acknowledgeQueuedUpdate(
    receipt: Omit<
      CollaborationReceipt,
      'connectionId' | 'viewId' | 'gestureId'
    >,
  ): void;
  publishApplied(head: {
    generation: number | null;
    serverSequence: number | null;
    stateHash: string | null;
  }): void;
  connectionLost(): void;
}

/**
 * Thrown by {@link CompactRealtimeClientOptions.loadSnapshot} when the host
 * cannot swap the document in place and reopens it from the load instead: the
 * client stops without reporting a failure (the reopened document gets a new
 * client).
 */
export class CompactDocumentHandoff extends Error {
  constructor() {
    super('COMPACT_DOCUMENT_HANDOFF');
    this.name = 'CompactDocumentHandoff';
  }
}

/** A batch the server refused, as the user should hear of it. */
export type CompactBatchRejection = Readonly<{
  opId: string;
  reason: CompactBatchRefusal;
  /** The typed reason `applyOps` gave, for an `invalid` batch. */
  rejection: Rejection | null;
}>;

export interface CompactRealtimeClientOptions {
  readonly observeRemoteCommit?: (
    commit: WorkspaceCanonicalCommit,
    apply: () => void,
  ) => void;
  readonly documentId: string;
  readonly roomId?: string;
  readonly endpoint: string;
  /** The v4 subprotocol pair (`WORKSPACE_COMPACT_SUBPROTOCOLS[carrier]`, then the credential). */
  readonly webSocketProtocols:
    | readonly [string, ...string[]]
    | (() => Promise<readonly [string, ...string[]]>);
  readonly head: WorkspaceHeadController;
  /** The document as the client starts; null when this device has never held it. */
  readonly document: CompactRealtimeDocument | null;
  /** The head `document` holds; null makes the first hello ask for a snapshot. */
  readonly cursor?: CompactResumeCursor | null;
  /** Build the document from a snapshot (a first load, a refused cursor, a new generation). */
  readonly loadSnapshot: (
    load: CompactSnapshotLoad,
  ) => CompactRealtimeDocument | Promise<CompactRealtimeDocument>;
  /** Document reads (snapshot, replay); the session's authorized fetch. */
  readonly fetch: AuthorizedFetch;
  /** A refused batch, after the document dropped it (`notifyCompactBatchRejected` tells the user). */
  readonly onBatchRejected?: (rejection: CompactBatchRejection) => void;
  /** The server holds this document in the Yjs format: the host reconnects with the v3 client. */
  readonly onFormatMismatch?: () => void;
  /** A collaboration frame (cursors, selections, previews; v3 vocabulary, unchanged in v4). */
  readonly onCollaborationFrame?: (frame: CollaborationServerFrame) => void;
  readonly onRoomAccess?: (
    access: 'owner' | 'editor' | 'commenter' | 'viewer',
  ) => void;
  readonly refreshAccess?: (reason?: 'reconnect') => Promise<void>;
  /** As in the v3 client: the session decides what a refused credential becomes. */
  readonly reauthorizeWebSocketProtocols?: (
    rejected: readonly [string, ...string[]],
  ) => Promise<readonly [string, ...string[]] | null>;
  readonly webSocketFactory?: (
    endpoint: string,
    protocols: readonly string[],
  ) => WorkspaceRealtimeSocket;
  readonly reconnectBackoff?: ReconnectBackoff;
  readonly setTimer?: (callback: () => void, delayMs: number) => () => void;
  /** How long a sequence gap may stay open before it is replayed over HTTP. */
  readonly gapReplayDelayMs?: number;
  /** Socket creation to `open` (no browser bounds it). Default 20 s, as v3. */
  readonly connectTimeoutMs?: number;
  /** `open` to the hello's answer (a cold document loads first). Default 120 s, as v3. */
  readonly firstFrameTimeoutMs?: number;
  /** First pause after a `rate-limited` refusal; doubles per refusal in a row (max 30 s). */
  readonly rateLimitRetryMs?: number;
  /**
   * Presence, previews and authored-gesture receipts. Omitted: collaboration
   * frames are only handed to {@link onCollaborationFrame}.
   */
  readonly collaboration?: CompactCollaborationPort;
  /** The transaction origin of a local batch (for gesture association); see `compactDocumentSession`. */
  readonly batchOrigin?: (opId: string) => unknown;
  /**
   * Resolves once every image the document had pending is on the server: a
   * batch is sent only after it, so it never names bytes the server lacks.
   */
  readonly whenImagesPublished?: () => Promise<void>;
}

export interface CompactRealtimeClient {
  /** Hand this to the document as its `CompactOutbox`. */
  readonly outbox: { send(batch: ClientBatch): void };
  /** The head the document holds (persist it beside the document to resume later). */
  readonly cursor: CompactResumeCursor | null;
  /** The document currently kept in sync (a snapshot load replaces it). */
  readonly document: CompactRealtimeDocument | null;
  /**
   * Keep `document` in sync from now on (a host that opens the document after
   * the client exists, e.g. through its transport link). Its pending batches
   * go out after the next hello, or at once while live.
   */
  attachDocument(document: CompactRealtimeDocument): void;
  /** Resolves on the first completed hello; rejects on a terminal refusal. */
  start(): Promise<void>;
  retryConnection(): Promise<void>;
  dispose(): Promise<void>;
}

const CLOSE = WORKSPACE_REALTIME_CLOSE_CODE;
const DEFAULT_GAP_REPLAY_DELAY_MS = 300;
// The v3 client's bounds: socket creation to `open`, and `open` to the first frame.
const CONNECT_TIMEOUT_MS = 20_000;
const FIRST_FRAME_TIMEOUT_MS = 120_000;
const RATE_LIMIT_RETRY_MS = 1_000;
const RATE_LIMIT_MAX_RETRY_MS = 30_000;
/** Collaboration state is coalesced to at most one frame per tick, as in v3. */
const COLLABORATION_TICK_MS = 33;
const COLLABORATION_BACKLOG_BYTES = 64 * 1024;

function defaultSetTimer(callback: () => void, delayMs: number): () => void {
  const handle = setTimeout(callback, delayMs);
  return () => clearTimeout(handle);
}

function defaultSocketFactory(
  endpoint: string,
  protocols: readonly string[],
): WorkspaceRealtimeSocket {
  return new WebSocket(endpoint, [
    ...protocols,
  ]) as unknown as WorkspaceRealtimeSocket;
}

/** The writer a replayed row names, spelled as the server's broadcast spells it. */
function actorOf(author: RealtimeAuthor | undefined): string {
  return author?.kind === 'agent' ? `agent:${author.runId}` : 'user';
}

function closeCodeOf(event: unknown): number {
  return typeof event === 'object' &&
    event !== null &&
    'code' in event &&
    typeof event.code === 'number'
    ? event.code
    : 1006;
}

function closeReasonOf(event: unknown): string {
  return typeof event === 'object' &&
    event !== null &&
    'reason' in event &&
    typeof event.reason === 'string'
    ? event.reason
    : '';
}

function messageText(event: unknown): string {
  const data =
    typeof event === 'object' && event !== null && 'data' in event
      ? event.data
      : undefined;
  if (typeof data !== 'string')
    throw new WorkspaceRealtimeProtocolError('BINARY_FRAME_UNSUPPORTED');
  return data;
}

/** Thrown out of the frame chain to drop the socket and resume from the cursor. */
class ResyncRequired extends Error {
  readonly withSnapshot: boolean;
  constructor(withSnapshot: boolean) {
    super('COMPACT_REALTIME_RESYNC');
    this.withSnapshot = withSnapshot;
  }
}

/** The server asked this client to slow down: reconnect after the backoff, never give up. */
class RateLimited extends Error {
  constructor() {
    super('COMPACT_REALTIME_RATE_LIMITED');
  }
}

/** The server refused the connection for good (access, integrity): reconnecting cannot help. */
class TerminalRefusal extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`COMPACT_REALTIME_REFUSED:${reason}`);
    this.reason = reason;
  }
}

export function createCompactRealtimeClient(
  options: CompactRealtimeClientOptions,
): CompactRealtimeClient {
  const documentId = options.documentId;
  const roomId = options.roomId ?? documentId;
  const setTimer = options.setTimer ?? defaultSetTimer;
  const backoff =
    options.reconnectBackoff ?? createReconnectBackoff({ setTimer });
  const gapDelay = options.gapReplayDelayMs ?? DEFAULT_GAP_REPLAY_DELAY_MS;
  const createSocket = options.webSocketFactory ?? defaultSocketFactory;
  const connectTimeout = options.connectTimeoutMs ?? CONNECT_TIMEOUT_MS;
  const firstFrameTimeout =
    options.firstFrameTimeoutMs ?? FIRST_FRAME_TIMEOUT_MS;
  const rateLimitBase = options.rateLimitRetryMs ?? RATE_LIMIT_RETRY_MS;
  const collaboration = options.collaboration ?? null;

  let document = options.document;
  /** The generation the document belongs to; null until a hello or snapshot named it. */
  let generation: number | null = options.cursor?.generation ?? null;
  /** Every row up to and including this sequence is in the document. */
  let applied = options.cursor?.serverSeq ?? 0;
  let appliedHash: string | undefined = options.cursor?.stateHash;
  /** Rows above `applied` already in the document, with their state hashes when known. */
  const seenAbove = new Map<number, string | undefined>();
  /** The highest sequence the server said exists. */
  let target = applied;
  let forceSnapshot = options.cursor == null || document === null;

  let socket: WorkspaceRealtimeSocket | null = null;
  let socketProtocols: readonly [string, ...string[]] | null = null;
  let live = false;
  // The welcome head fences catch-up from writes made on the active subscription.
  let liveAfterSequence: number | null = null;
  let disposed = false;
  let connectionAttempts = 0;
  let connectEpoch = 0;
  let chain: Promise<void> = Promise.resolve();
  let cancelReconnect: (() => void) | null = null;
  let cancelGap: (() => void) | null = null;
  let replayAbort: AbortController | null = null;
  /** Bounds the current socket's connect / first-frame wait. */
  let cancelHandshakeTimer: (() => void) | null = null;
  /** Sending is paused after a `rate-limited` refusal until this timer fires. */
  let cancelRateLimit: (() => void) | null = null;
  let rateLimitStreak = 0;
  /** Sends wait for the images they may name (see `whenImagesPublished`). */
  let sendGate: Promise<void> = Promise.resolve();
  let latestCollaboration: CollaborationState | null | undefined;
  let cancelCollaborationTick: (() => void) | null = null;

  const newHandshake = () => {
    let resolve!: () => void;
    let reject!: (error: Error) => void;
    const promise = new Promise<void>((res, rej) => {
      resolve = res;
      reject = rej;
    });
    // A refusal nobody awaited is reported through the head, not as an unhandled rejection.
    promise.catch(() => undefined);
    return { resolve, reject, promise };
  };
  // First admission spans connection attempts; only a terminal failure rejects it.
  const handshake = newHandshake();

  const cursor = (): CompactResumeCursor | null =>
    generation === null || forceSnapshot
      ? null
      : {
          generation,
          serverSeq: applied,
          ...(appliedHash ? { stateHash: appliedHash } : {}),
        };

  const publishHead = (): void => {
    if (generation !== null && appliedHash)
      options.head.publishApplied({
        generation,
        serverSequence: applied,
        stateHash: appliedHash,
      });
  };

  /** Wait until the document has no open transaction (answers are applied outside them). */
  const idle = async (): Promise<void> => {
    while (document?.inTransaction)
      await new Promise<void>((resolve) => setTimer(resolve, 0));
  };

  const markSeen = (seq: number, stateHash: string | undefined): void => {
    if (seq <= applied) return;
    seenAbove.set(seq, stateHash);
    target = Math.max(target, seq);
    while (seenAbove.has(applied + 1)) {
      applied += 1;
      appliedHash = seenAbove.get(applied) ?? undefined;
      seenAbove.delete(applied);
    }
    publishHead();
    if (seenAbove.size > 0 || target > applied) scheduleGapReplay();
  };

  const isSeen = (seq: number): boolean => seq <= applied || seenAbove.has(seq);

  const applyRemote = (
    batch: BroadcastBatch,
    commit: WorkspaceCanonicalCommit,
  ): void => {
    const current = document;
    if (isSeen(batch.seq) || !current) return;
    const apply = () => {
      current.applyRemote(batch, canonicalWorkspaceOrigin(commit.author));
      markSeen(batch.seq, commit.stateHash);
    };
    if (
      options.observeRemoteCommit &&
      liveAfterSequence !== null &&
      commit.serverSequence > liveAfterSequence
    )
      options.observeRemoteCommit(commit, apply);
    else apply();
  };

  const flushCollaboration = (): boolean => {
    if (!collaboration || !live || !socket || latestCollaboration === undefined)
      return false;
    if ((socket.bufferedAmount ?? 0) > COLLABORATION_BACKLOG_BYTES)
      return false;
    const state = latestCollaboration;
    latestCollaboration = undefined;
    socket.send(
      JSON.stringify({ kind: 'collaboration', version: 1, documentId, state }),
    );
    return true;
  };

  const scheduleCollaboration = (): void => {
    if (!collaboration || disposed || cancelCollaborationTick) return;
    cancelCollaborationTick = setTimer(() => {
      cancelCollaborationTick = null;
      flushCollaboration();
      if (latestCollaboration !== undefined && live) scheduleCollaboration();
    }, COLLABORATION_TICK_MS);
  };

  /** The gesture a batch finishes, when the room already holds its preview (as v3 decides). */
  const gestureOf = (
    opId: string,
  ): CollaborationGestureAssociation | undefined => {
    const gesture = collaboration?.queuedAssociation(opId);
    if (!collaboration || !gesture) return undefined;
    latestCollaboration = collaboration.getLocalState();
    const advertised = latestCollaboration?.views.some(
      (view) =>
        view.viewId === gesture.viewId &&
        (view.gesture?.id === gesture.gestureId ||
          view.pendingGestures?.some(
            (entry) => entry.gesture.id === gesture.gestureId,
          )),
    );
    return advertised && flushCollaboration() ? gesture : undefined;
  };

  const sendFrame = (batch: ClientBatch): void => {
    if (!socket || generation === null || !live || cancelRateLimit) return;
    // Answered meanwhile (a resend racing its own acknowledgement): nothing to send.
    if (
      document &&
      !document.pendingBatches.some((pending) => pending.opId === batch.opId)
    )
      return;
    const gesture = gestureOf(batch.opId);
    const frame = JSON.stringify({
      kind: 'batch',
      documentId,
      generation,
      batch,
      ...(gesture ? { gesture } : {}),
    });
    if (frame.length > COMPACT_MAX_FRAME_CHARACTERS) {
      // The socket would be closed for it, again on every reconnect: it can never land this way.
      enqueue(async () => {
        await idle();
        refuse({ opId: batch.opId, reason: 'too-large', rejection: null });
      });
      return;
    }
    socket.send(frame);
  };

  const refuse = (rejected: CompactBatchRejection): void => {
    const rejection: Rejection = rejected.rejection ?? {
      code: rejected.reason === 'too-large' ? 'too-large' : 'policy',
      opIndex: -1,
      message: `refused: ${rejected.reason}`,
    };
    if (document?.reject(rejected.opId, rejection))
      options.onBatchRejected?.(rejected);
  };

  // ── frame handling (strictly sequential) ────────────────────────────────────────────────────────

  const enqueue = (step: () => Promise<void> | void): void => {
    chain = chain
      .then(async () => {
        if (!disposed) await step();
      })
      .catch((error: unknown) => fail(error));
  };

  const loadSnapshotAt = async (
    frame: Extract<CompactServerFrame, { kind: 'snapshotPointer' }>,
  ): Promise<void> => {
    const url = new URL(frame.url, documentHttpOrigin(options.endpoint));
    if (url.origin !== documentHttpOrigin(options.endpoint).origin)
      throw new WorkspaceRealtimeProtocolError('SNAPSHOT_URL_INVALID');
    const response = await options.fetch(url.toString(), {
      cache: 'no-store',
      redirect: 'error',
    });
    if (!response.ok) {
      if (response.status === 409 || response.status === 503)
        throw new ResyncRequired(true);
      throw new WorkspaceRealtimeProtocolError(
        `SNAPSHOT_HTTP_${response.status}`,
      );
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (
      bytes.byteLength !== frame.byteLength ||
      `sha256:${await sha256Async(bytes)}` !== frame.digest
    )
      throw new WorkspaceRealtimeProtocolError('SNAPSHOT_DIGEST_MISMATCH');
    const envelope = decodeCompactSnapshotEnvelope(bytes);
    if (!envelope)
      throw new WorkspaceRealtimeProtocolError('SNAPSHOT_ENVELOPE_INVALID');
    await idle();
    const previous = document;
    // A host that reopens the document instead throws `CompactDocumentHandoff`: `fail` stops quietly.
    document = await options.loadSnapshot({
      compact: envelope.compact,
      resources: envelope.resources,
      generation: frame.generation,
      serverSeq: frame.serverSeq,
      stateHash: frame.stateHash,
      pending: previous?.pendingBatches ?? [],
      sameGeneration: generation === frame.generation,
    });
    generation = frame.generation;
    applied = frame.serverSeq;
    appliedHash = frame.stateHash;
    target = frame.serverSeq;
    seenAbove.clear();
    forceSnapshot = false;
  };

  /** Rows after `applied` up to `upTo`, over HTTP, applied as they arrive. */
  const replay = async (upTo: number): Promise<void> => {
    if (generation === null || upTo <= applied || !document) return;
    replayAbort?.abort();
    const abort = new AbortController();
    replayAbort = abort;
    try {
      for await (const row of readCanonicalUpdates({
        endpoint: options.endpoint,
        documentId,
        generation,
        afterSeq: applied,
        targetSeq: upTo,
        fetch: options.fetch,
        signal: abort.signal,
      })) {
        if (isSeen(row.serverSeq)) {
          markSeen(row.serverSeq, row.stateHash);
          continue;
        }
        let decoded: unknown;
        try {
          decoded = decodeBatch(row.update);
        } catch {
          decoded = null;
        }
        const batch = clientBatchSchema.safeParse(decoded);
        if (!batch.success)
          throw new WorkspaceRealtimeProtocolError('REPLAYED_ROW_NOT_A_BATCH');
        await idle();
        if (abort.signal.aborted) return;
        applyRemote(
          {
            seq: row.serverSeq,
            opId: batch.data.opId,
            actorId: actorOf(row.author),
            ops: batch.data.ops,
          },
          {
            generation: row.generation,
            serverSequence: row.serverSeq,
            stateHash: row.stateHash,
            author: row.author,
          },
        );
      }
    } catch (error) {
      // A replay owned by a retired socket must not fail its replacement.
      if (abort.signal.aborted) return;
      // History the server no longer has, or a moved generation: start over from a snapshot.
      if (
        error instanceof CanonicalUpdateHttpError &&
        (error.status === 410 || error.status === 409)
      )
        throw new ResyncRequired(true);
      throw error;
    } finally {
      if (replayAbort === abort) replayAbort = null;
    }
  };

  const scheduleGapReplay = (): void => {
    if (cancelGap || !live) return;
    cancelGap = setTimer(() => {
      cancelGap = null;
      enqueue(async () => {
        const upTo = Math.max(target, ...seenAbove.keys());
        if (upTo > applied) await replay(upTo);
      });
    }, gapDelay);
  };

  const handleFrame = async (frame: CompactServerFrame): Promise<void> => {
    if ('documentId' in frame && frame.documentId !== documentId)
      throw new WorkspaceRealtimeProtocolError('DOCUMENT_FENCE_MISMATCH');
    switch (frame.kind) {
      case 'rejected':
        if (frame.reason === 'rate-limited') throw new RateLimited();
        throw new TerminalRefusal(frame.reason);
      case 'snapshotPointer':
        await loadSnapshotAt(frame);
        return goLive(frame.access, frame.serverSeq);
      case 'accepted':
      case 'missingBatches': {
        if (generation !== null && frame.generation !== generation)
          throw new ResyncRequired(true);
        generation = frame.generation;
        target = Math.max(target, frame.serverSeq);
        if (frame.kind === 'accepted' || frame.serverSeq === applied) {
          appliedHash = frame.stateHash;
          publishHead();
        }
        if (frame.kind === 'missingBatches') {
          await idle();
          for (const { batch, stateHash, author } of frame.batches)
            applyRemote(batch, {
              generation: frame.generation,
              serverSequence: batch.seq,
              stateHash,
              author,
            });
          goLive(frame.access, frame.serverSeq);
          if (!frame.complete || applied < frame.serverSeq)
            await replay(frame.serverSeq);
          return;
        }
        return goLive(frame.access, frame.serverSeq);
      }
      case 'batchAccepted':
        if (frame.generation !== generation) return;
        rateLimitStreak = 0;
        if (!isSeen(frame.seq)) {
          await idle();
          document?.acknowledge(frame.opId, frame.seq);
          markSeen(frame.seq, frame.stateHash);
        }
        // The receipt finishes the gesture even when the row's broadcast landed first.
        collaboration?.acknowledgeQueuedUpdate({
          updateId: frame.opId,
          generation: frame.generation,
          serverSeq: frame.seq,
          stateHash: frame.stateHash,
        });
        return;
      case 'batchRejected':
        if (frame.generation !== generation) return;
        if (frame.reason === 'stale-permission')
          throw new ResyncRequired(false);
        if (frame.reason === 'rate-limited') return pauseForRateLimit();
        await idle();
        refuse({
          opId: frame.opId,
          reason: frame.reason,
          rejection: frame.rejection ?? null,
        });
        if (frame.reason === 'forbidden') await accessChanged('viewer');
        return;
      case 'headAdvanced':
        if (frame.generation !== generation) throw new ResyncRequired(true);
        target = Math.max(target, frame.seq);
        // A head-only notification may precede this inline batch. Replay the gap
        // first so the canvas observes each write against its actual prior scene.
        if (
          frame.batch &&
          frame.batch.seq === frame.seq &&
          frame.seq === applied + 1
        ) {
          await idle();
          applyRemote(frame.batch, {
            generation: frame.generation,
            serverSequence: frame.seq,
            stateHash: frame.stateHash,
            author: frame.author,
          });
        } else if (isSeen(frame.seq)) {
          markSeen(frame.seq, frame.stateHash);
        }
        if (frame.seq === applied) {
          appliedHash = frame.stateHash;
          publishHead();
        }
        if (target > applied) scheduleGapReplay();
        return;
      case 'snapshotRequired':
        throw new ResyncRequired(true);
      case 'permissionChanged':
        return accessChanged(frame.access);
      case 'kicked':
        if (frame.reason === 'rate-limited') throw new RateLimited();
        throw new TerminalRefusal(frame.reason);
    }
  };

  /**
   * The server refused a batch for its rate: stop sending, then resend every
   * pending batch in order — the refused one stays pending (never dropped),
   * and holding the later ones keeps their order.
   */
  const pauseForRateLimit = (): void => {
    if (cancelRateLimit) return;
    const delay = Math.min(
      RATE_LIMIT_MAX_RETRY_MS,
      rateLimitBase * 2 ** Math.min(rateLimitStreak, 8),
    );
    rateLimitStreak += 1;
    devTrace('workspace.compact-realtime-rate-limited', () => ({
      documentId,
      delay,
    }));
    cancelRateLimit = setTimer(() => {
      cancelRateLimit = null;
      if (live && !disposed) document?.resendPending();
    }, delay);
  };

  const accessChanged = async (
    access: 'owner' | 'editor' | 'commenter' | 'viewer',
  ): Promise<void> => {
    if (options.refreshAccess) await options.refreshAccess();
    options.onRoomAccess?.(access);
  };

  const goLive = (
    access: 'owner' | 'editor' | 'commenter' | 'viewer',
    serverSequence: number,
  ): void => {
    options.onRoomAccess?.(access);
    live = true;
    liveAfterSequence = serverSequence;
    backoff.reset();
    options.head.setConnectivity('online');
    publishHead();
    if (collaboration) {
      latestCollaboration = collaboration.getLocalState();
      flushCollaboration();
    }
    // Through the outbox (`live` is set): a resend after a reconnect lands once, by opId.
    document?.resendPending();
    handshake.resolve();
    devTrace('workspace.compact-realtime-live', () => ({
      documentId,
      applied,
      pending: document?.pendingBatches.length ?? 0,
    }));
  };

  // ── socket lifecycle ────────────────────────────────────────────────────────────────────────────

  /** Everything that lives for one socket; every path that loses a socket passes here. */
  const socketLost = (): void => {
    live = false;
    liveAfterSequence = null;
    replayAbort?.abort();
    cancelGap?.();
    cancelGap = null;
    cancelHandshakeTimer?.();
    cancelHandshakeTimer = null;
    cancelRateLimit?.();
    cancelRateLimit = null;
    cancelCollaborationTick?.();
    cancelCollaborationTick = null;
    latestCollaboration = undefined;
    collaboration?.connectionLost();
  };

  const dropSocket = (code: number, reason: string): void => {
    const active = socket;
    socket = null;
    socketLost();
    active?.close(code, reason);
  };

  const scheduleReconnect = (): void => {
    if (disposed || cancelReconnect) return;
    options.head.setConnectivity('reconnecting');
    cancelReconnect = backoff.schedule(() => {
      cancelReconnect = null;
      void connectAttempt();
    });
  };

  const fail = (error: unknown): void => {
    if (disposed) return;
    if (error instanceof CompactDocumentHandoff) {
      // The host reopens the document from the snapshot; this client is done.
      dropSocket(1000, 'handoff');
      stop();
      handshake.reject(error);
      return;
    }
    if (error instanceof RateLimited) {
      dropSocket(1000, 'rate limited');
      scheduleReconnect();
      return;
    }
    if (error instanceof ResyncRequired) {
      if (error.withSnapshot) forceSnapshot = true;
      dropSocket(1000, 'resync');
      void connectAttempt();
      return;
    }
    if (error instanceof TerminalRefusal) {
      dropSocket(1000, 'refused');
      if (error.reason === 'document-integrity')
        options.head.setConnectivity('failed', 'document-integrity');
      else options.head.setConnectivity('revoked');
      handshake.reject(error);
      return;
    }
    devTrace('workspace.compact-realtime-failed', () => ({
      documentId,
      error: error instanceof Error ? error.message : String(error),
    }));
    dropSocket(CLOSE.protocolViolation, 'protocol violation');
    options.head.setConnectivity('failed');
    handshake.reject(error instanceof Error ? error : new Error(String(error)));
  };

  const onClose = (closed: WorkspaceRealtimeSocket, event: unknown): void => {
    if (disposed || socket !== closed) return;
    socket = null;
    socketLost();
    const code = closeCodeOf(event);
    if (code === COMPACT_REALTIME_CLOSE_CODE.formatMismatch) {
      options.head.setConnectivity('offline');
      handshake.reject(
        new WorkspaceRealtimeProtocolError('DOCUMENT_FORMAT_YJS'),
      );
      options.onFormatMismatch?.();
      return;
    }
    if (code === CLOSE.protocolRetired) {
      options.head.setConnectivity('failed', 'protocol-retired');
      handshake.reject(
        new WorkspaceRealtimeProtocolError(
          `WORKSPACE_PROTOCOL_RETIRED:${closeReasonOf(event)}`,
        ),
      );
      return;
    }
    if (code === CLOSE.protocolViolation) {
      options.head.setConnectivity('failed');
      handshake.reject(
        new WorkspaceRealtimeProtocolError(
          'SERVER_REPORTED_PROTOCOL_VIOLATION',
        ),
      );
      return;
    }
    if (code === CLOSE.forbidden) {
      options.head.setConnectivity('revoked');
      handshake.reject(new WorkspaceRealtimeProtocolError('SESSION_REVOKED'));
      return;
    }
    if (code === CLOSE.unauthenticated) {
      const rejected = socketProtocols;
      const reauthorize = options.reauthorizeWebSocketProtocols;
      if (rejected && reauthorize) {
        // Credential rotation is a reconnect too: its access read and socket
        // must share the same attempt fence as network and manual retries.
        void connectAttempt(() => reauthorize(rejected));
        return;
      }
      options.head.setConnectivity('revoked', 'session-ended');
      handshake.reject(new WorkspaceRealtimeProtocolError('SESSION_REVOKED'));
      return;
    }
    scheduleReconnect();
  };

  const openSocket = (protocols: readonly [string, ...string[]]): void => {
    if (disposed) return;
    const next = createSocket(options.endpoint, protocols);
    socket = next;
    socketProtocols = protocols;
    const armHandshakeTimer = (delayMs: number, reason: string): void => {
      cancelHandshakeTimer?.();
      const cancel = setTimer(() => {
        if (cancelHandshakeTimer !== cancel || socket !== next) return;
        cancelHandshakeTimer = null;
        devTrace('workspace.compact-realtime-timeout', () => ({
          documentId,
          reason,
        }));
        dropSocket(4408, reason);
        scheduleReconnect();
      }, delayMs);
      cancelHandshakeTimer = cancel;
    };
    armHandshakeTimer(connectTimeout, 'workspace connect timeout');
    next.addEventListener('open', () => {
      if (socket !== next) return;
      armHandshakeTimer(firstFrameTimeout, 'workspace handshake timeout');
      next.send(
        JSON.stringify({ kind: 'hello', documentId, roomId, cursor: cursor() }),
      );
    });
    next.addEventListener('message', (event) => {
      if (socket !== next) return;
      let text: string;
      try {
        text = messageText(event);
      } catch (error) {
        fail(error);
        return;
      }
      enqueue(async () => {
        if (socket !== next) return;
        let json: unknown;
        try {
          json = JSON.parse(text);
        } catch {
          throw new WorkspaceRealtimeProtocolError('MALFORMED_FRAME');
        }
        // Collaboration frames (cursors, previews) belong to the collaboration layer.
        if (
          typeof json === 'object' &&
          json !== null &&
          'kind' in json &&
          json.kind === 'collaboration'
        ) {
          const frame = CollaborationServerFrameSchema.parse(json);
          collaboration?.receive(frame);
          options.onCollaborationFrame?.(frame);
          return;
        }
        const parsed = CompactServerFrameSchema.safeParse(json);
        if (!parsed.success)
          throw new WorkspaceRealtimeProtocolError('UNKNOWN_FRAME');
        // Any valid document frame proves the server processed the hello.
        cancelHandshakeTimer?.();
        cancelHandshakeTimer = null;
        await handleFrame(parsed.data);
      });
    });
    next.addEventListener('close', (event) => onClose(next, event));
  };

  // Each attempt owns protocol/access lookup and socket creation.
  const connectAttempt = async (
    resolveProtocols?: () => Promise<readonly [string, ...string[]] | null>,
  ): Promise<void> => {
    if (disposed) return;
    cancelReconnect?.();
    cancelReconnect = null;
    const epoch = ++connectEpoch;
    const refresh =
      connectionAttempts++ > 0 ? options.refreshAccess : undefined;
    options.head.setConnectivity('connecting');
    try {
      const protocols = resolveProtocols
        ? await resolveProtocols()
        : typeof options.webSocketProtocols === 'function'
          ? await options.webSocketProtocols()
          : options.webSocketProtocols;
      if (disposed || epoch !== connectEpoch) return;
      if (protocols === null) {
        options.head.setConnectivity('revoked', 'session-ended');
        handshake.reject(new WorkspaceRealtimeProtocolError('SESSION_REVOKED'));
        return;
      }
      // The first admission uses the acquisition's access read; reconnects
      // must refresh resource authority as well as the socket's room grant.
      await refresh?.('reconnect');
      if (disposed || epoch !== connectEpoch) return;
      openSocket(protocols);
    } catch {
      if (disposed || epoch !== connectEpoch) return;
      options.head.setConnectivity('offline');
      // A failed lookup has no socket whose close event could retry it.
      scheduleReconnect();
    }
  };

  const connect = async (): Promise<void> => {
    if (disposed) return;
    await connectAttempt();
    return handshake.promise;
  };

  // ── collaboration and stop ──────────────────────────────────────────────────────────────────────

  const detachCollaboration =
    collaboration?.attachTransport(
      (state) => {
        latestCollaboration = state;
        scheduleCollaboration();
      },
      (receipt) => {
        if (!live || !socket) return;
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
    ) ?? null;
  const detachCollaborationHead = collaboration
    ? options.head.store.subscribe(() =>
        collaboration.publishApplied(options.head.store.getSnapshot()),
      )
    : null;

  /** Stop for good: no socket, no timer, no collaboration transport. */
  function stop(): void {
    disposed = true;
    cancelReconnect?.();
    cancelReconnect = null;
    cancelGap?.();
    cancelGap = null;
    cancelHandshakeTimer?.();
    cancelHandshakeTimer = null;
    cancelRateLimit?.();
    cancelRateLimit = null;
    cancelCollaborationTick?.();
    cancelCollaborationTick = null;
    replayAbort?.abort();
    detachCollaboration?.();
    detachCollaborationHead?.();
  }

  const send = (batch: ClientBatch): void => {
    // Not live: the batch stays in the document's pending list and goes out after the hello.
    if (!live) return;
    // Local batches are associated with the authored gesture they finish (v3 does this per update).
    if (collaboration) {
      const origin = options.batchOrigin?.(batch.opId);
      if (
        origin !== undefined &&
        collaboration.queuedAssociation(batch.opId) === undefined
      )
        collaboration.captureQueuedUpdate(batch.opId, origin);
    }
    const whenImagesPublished = options.whenImagesPublished;
    if (!whenImagesPublished) {
      sendFrame(batch);
      return;
    }
    sendGate = sendGate
      .then(() => whenImagesPublished())
      .catch(() => undefined)
      .then(() => {
        if (!disposed) sendFrame(batch);
      });
  };

  return {
    outbox: { send },
    attachDocument(next) {
      if (disposed) return;
      // The cursor given at creation describes this document: resume by it.
      if (document === null && options.cursor != null) forceSnapshot = false;
      document = next;
      if (live) next.resendPending();
    },
    get cursor() {
      return cursor();
    },
    get document() {
      return document;
    },
    start: connect,
    retryConnection: () => {
      dropSocket(1000, 'retry');
      return connect();
    },
    async dispose() {
      if (disposed) return;
      stop();
      const active = socket;
      socket = null;
      live = false;
      collaboration?.connectionLost();
      active?.close(1000, 'workspace disposed');
      handshake.reject(
        new WorkspaceRealtimeProtocolError('REALTIME_CLIENT_DISPOSED'),
      );
      options.head.setConnectivity('offline');
    },
  };
}
