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
import type { AuthorizedFetch } from '@/features/auth/authorizedFetch';
import {
  CanonicalUpdateHttpError,
  documentHttpOrigin,
  readCanonicalUpdates,
} from './documentSync/readCanonicalUpdates';
import {
  createReconnectBackoff,
  WorkspaceRealtimeProtocolError,
  type ReconnectBackoff,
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
  applyRemote(batch: BroadcastBatch): void;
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

/** A batch the server refused, as the user should hear of it. */
export type CompactBatchRejection = Readonly<{
  opId: string;
  reason: CompactBatchRefusal;
  /** The typed reason `applyOps` gave, for an `invalid` batch. */
  rejection: Rejection | null;
}>;

export interface CompactRealtimeClientOptions {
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
  readonly onRoomAccess?: (access: 'owner' | 'editor' | 'commenter' | 'viewer') => void;
  readonly refreshAccess?: (reason?: 'reconnect') => Promise<void>;
  /** As in the v3 client: the session decides what a refused credential becomes. */
  readonly reauthorizeWebSocketProtocols?: (
    rejected: readonly [string, ...string[]],
  ) => Promise<readonly [string, ...string[]] | null>;
  readonly webSocketFactory?: (endpoint: string, protocols: readonly string[]) => WorkspaceRealtimeSocket;
  readonly reconnectBackoff?: ReconnectBackoff;
  readonly setTimer?: (callback: () => void, delayMs: number) => () => void;
  /** How long a sequence gap may stay open before it is replayed over HTTP. */
  readonly gapReplayDelayMs?: number;
}

export interface CompactRealtimeClient {
  /** Hand this to the document as its `CompactOutbox`. */
  readonly outbox: { send(batch: ClientBatch): void };
  /** The head the document holds (persist it beside the document to resume later). */
  readonly cursor: CompactResumeCursor | null;
  /** The document currently kept in sync (a snapshot load replaces it). */
  readonly document: CompactRealtimeDocument | null;
  /** Resolves on the first completed hello; rejects on a terminal refusal. */
  start(): Promise<void>;
  retryConnection(): Promise<void>;
  dispose(): Promise<void>;
}

const CLOSE = WORKSPACE_REALTIME_CLOSE_CODE;
const DEFAULT_GAP_REPLAY_DELAY_MS = 300;

function defaultSetTimer(callback: () => void, delayMs: number): () => void {
  const handle = setTimeout(callback, delayMs);
  return () => clearTimeout(handle);
}

function defaultSocketFactory(endpoint: string, protocols: readonly string[]): WorkspaceRealtimeSocket {
  return new WebSocket(endpoint, [...protocols]) as unknown as WorkspaceRealtimeSocket;
}

/** The writer a replayed row names, spelled as the server's broadcast spells it. */
function actorOf(author: RealtimeAuthor | undefined): string {
  return author?.kind === 'agent' ? `agent:${author.runId}` : 'user';
}

function closeCodeOf(event: unknown): number {
  return typeof event === 'object' && event !== null && 'code' in event && typeof event.code === 'number'
    ? event.code
    : 1006;
}

function closeReasonOf(event: unknown): string {
  return typeof event === 'object' && event !== null && 'reason' in event && typeof event.reason === 'string'
    ? event.reason
    : '';
}

function messageText(event: unknown): string {
  const data = typeof event === 'object' && event !== null && 'data' in event ? event.data : undefined;
  if (typeof data !== 'string') throw new WorkspaceRealtimeProtocolError('BINARY_FRAME_UNSUPPORTED');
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

/** The server refused the connection for good (access, integrity): reconnecting cannot help. */
class TerminalRefusal extends Error {
  readonly reason: string;
  constructor(reason: string) {
    super(`COMPACT_REALTIME_REFUSED:${reason}`);
    this.reason = reason;
  }
}

export function createCompactRealtimeClient(options: CompactRealtimeClientOptions): CompactRealtimeClient {
  const documentId = options.documentId;
  const roomId = options.roomId ?? documentId;
  const setTimer = options.setTimer ?? defaultSetTimer;
  const backoff = options.reconnectBackoff ?? createReconnectBackoff({ setTimer });
  const gapDelay = options.gapReplayDelayMs ?? DEFAULT_GAP_REPLAY_DELAY_MS;
  const createSocket = options.webSocketFactory ?? defaultSocketFactory;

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
  let disposed = false;
  let chain: Promise<void> = Promise.resolve();
  let cancelReconnect: (() => void) | null = null;
  let cancelGap: (() => void) | null = null;
  let replayAbort: AbortController | null = null;
  let handshake: { resolve: () => void; reject: (error: Error) => void; promise: Promise<void> } | null = null;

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

  const cursor = (): CompactResumeCursor | null =>
    generation === null || forceSnapshot
      ? null
      : { generation, serverSeq: applied, ...(appliedHash ? { stateHash: appliedHash } : {}) };

  const publishHead = (): void => {
    if (generation !== null && appliedHash)
      options.head.publishApplied({ generation, serverSequence: applied, stateHash: appliedHash });
  };

  /** Wait until the document has no open transaction (answers are applied outside them). */
  const idle = async (): Promise<void> => {
    while (document?.inTransaction) await new Promise<void>((resolve) => setTimer(resolve, 0));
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

  const applyRemote = (batch: BroadcastBatch, stateHash: string | undefined): void => {
    if (isSeen(batch.seq) || !document) return;
    document.applyRemote(batch);
    markSeen(batch.seq, stateHash);
  };

  const sendFrame = (batch: ClientBatch): void => {
    if (!socket || generation === null) return;
    const frame = JSON.stringify({ kind: 'batch', documentId, generation, batch });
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
    if (document?.reject(rejected.opId, rejection)) options.onBatchRejected?.(rejected);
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
    const response = await options.fetch(url.toString(), { cache: 'no-store', redirect: 'error' });
    if (!response.ok) {
      if (response.status === 409 || response.status === 503) throw new ResyncRequired(true);
      throw new WorkspaceRealtimeProtocolError(`SNAPSHOT_HTTP_${response.status}`);
    }
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength !== frame.byteLength || `sha256:${await sha256Async(bytes)}` !== frame.digest)
      throw new WorkspaceRealtimeProtocolError('SNAPSHOT_DIGEST_MISMATCH');
    const envelope = decodeCompactSnapshotEnvelope(bytes);
    if (!envelope) throw new WorkspaceRealtimeProtocolError('SNAPSHOT_ENVELOPE_INVALID');
    await idle();
    const previous = document;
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
        if (!batch.success) throw new WorkspaceRealtimeProtocolError('REPLAYED_ROW_NOT_A_BATCH');
        await idle();
        applyRemote(
          { seq: row.serverSeq, opId: batch.data.opId, actorId: actorOf(row.author), ops: batch.data.ops },
          row.stateHash,
        );
      }
    } catch (error) {
      // History the server no longer has, or a moved generation: start over from a snapshot.
      if (error instanceof CanonicalUpdateHttpError && (error.status === 410 || error.status === 409))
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
        throw new TerminalRefusal(frame.reason);
      case 'snapshotPointer':
        await loadSnapshotAt(frame);
        return goLive(frame.access);
      case 'accepted':
      case 'missingBatches': {
        if (generation !== null && frame.generation !== generation) throw new ResyncRequired(true);
        generation = frame.generation;
        target = Math.max(target, frame.serverSeq);
        if (frame.kind === 'accepted' || frame.serverSeq === applied) {
          appliedHash = frame.stateHash;
          publishHead();
        }
        if (frame.kind === 'missingBatches') {
          await idle();
          for (const { batch, stateHash } of frame.batches) applyRemote(batch, stateHash);
          goLive(frame.access);
          if (!frame.complete || applied < frame.serverSeq) await replay(frame.serverSeq);
          return;
        }
        return goLive(frame.access);
      }
      case 'batchAccepted':
        if (frame.generation !== generation) return;
        if (isSeen(frame.seq)) return;
        await idle();
        document?.acknowledge(frame.opId, frame.seq);
        markSeen(frame.seq, frame.stateHash);
        return;
      case 'batchRejected':
        if (frame.generation !== generation) return;
        if (frame.reason === 'stale-permission') throw new ResyncRequired(false);
        await idle();
        refuse({ opId: frame.opId, reason: frame.reason, rejection: frame.rejection ?? null });
        if (frame.reason === 'forbidden') await accessChanged('viewer');
        return;
      case 'headAdvanced':
        if (frame.generation !== generation) throw new ResyncRequired(true);
        target = Math.max(target, frame.seq);
        if (frame.batch && frame.batch.seq === frame.seq) {
          await idle();
          applyRemote(frame.batch, frame.stateHash);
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
        throw new TerminalRefusal(frame.reason);
    }
  };

  const accessChanged = async (access: 'owner' | 'editor' | 'commenter' | 'viewer'): Promise<void> => {
    if (options.refreshAccess) await options.refreshAccess();
    options.onRoomAccess?.(access);
  };

  const goLive = (access: 'owner' | 'editor' | 'commenter' | 'viewer'): void => {
    options.onRoomAccess?.(access);
    live = true;
    backoff.reset();
    options.head.setConnectivity('online');
    publishHead();
    // Through the outbox (`live` is set): a resend after a reconnect lands once, by opId.
    document?.resendPending();
    handshake?.resolve();
    devTrace('workspace.compact-realtime-live', () => ({ documentId, applied, pending: document?.pendingBatches.length ?? 0 }));
  };

  // ── socket lifecycle ────────────────────────────────────────────────────────────────────────────

  const dropSocket = (code: number, reason: string): void => {
    const active = socket;
    socket = null;
    live = false;
    replayAbort?.abort();
    cancelGap?.();
    cancelGap = null;
    active?.close(code, reason);
  };

  const scheduleReconnect = (): void => {
    if (disposed || cancelReconnect) return;
    options.head.setConnectivity('reconnecting');
    cancelReconnect = backoff.schedule(() => {
      cancelReconnect = null;
      void connect();
    });
  };

  const fail = (error: unknown): void => {
    if (disposed) return;
    if (error instanceof ResyncRequired) {
      if (error.withSnapshot) forceSnapshot = true;
      dropSocket(1000, 'resync');
      void connect();
      return;
    }
    if (error instanceof TerminalRefusal) {
      dropSocket(1000, 'refused');
      if (error.reason === 'document-integrity') options.head.setConnectivity('failed', 'document-integrity');
      else options.head.setConnectivity('revoked');
      handshake?.reject(error);
      return;
    }
    devTrace('workspace.compact-realtime-failed', () => ({
      documentId,
      error: error instanceof Error ? error.message : String(error),
    }));
    dropSocket(CLOSE.protocolViolation, 'protocol violation');
    options.head.setConnectivity('failed');
    handshake?.reject(error instanceof Error ? error : new Error(String(error)));
  };

  const onClose = (closed: WorkspaceRealtimeSocket, event: unknown): void => {
    if (disposed || socket !== closed) return;
    socket = null;
    live = false;
    replayAbort?.abort();
    const code = closeCodeOf(event);
    if (code === COMPACT_REALTIME_CLOSE_CODE.formatMismatch) {
      options.head.setConnectivity('offline');
      handshake?.reject(new WorkspaceRealtimeProtocolError('DOCUMENT_FORMAT_YJS'));
      options.onFormatMismatch?.();
      return;
    }
    if (code === CLOSE.protocolRetired) {
      options.head.setConnectivity('failed', 'protocol-retired');
      handshake?.reject(new WorkspaceRealtimeProtocolError(`WORKSPACE_PROTOCOL_RETIRED:${closeReasonOf(event)}`));
      return;
    }
    if (code === CLOSE.protocolViolation) {
      options.head.setConnectivity('failed');
      handshake?.reject(new WorkspaceRealtimeProtocolError('SERVER_REPORTED_PROTOCOL_VIOLATION'));
      return;
    }
    if (code === CLOSE.forbidden) {
      options.head.setConnectivity('revoked');
      handshake?.reject(new WorkspaceRealtimeProtocolError('SESSION_REVOKED'));
      return;
    }
    if (code === CLOSE.unauthenticated) {
      const rejected = socketProtocols;
      if (rejected && options.reauthorizeWebSocketProtocols) {
        void options.reauthorizeWebSocketProtocols(rejected).then((next) => {
          if (disposed) return;
          if (next === null) {
            handshake?.reject(new WorkspaceRealtimeProtocolError('SESSION_REVOKED'));
            return;
          }
          void openSocket(next);
        }, fail);
        return;
      }
      options.head.setConnectivity('revoked', 'session-ended');
      handshake?.reject(new WorkspaceRealtimeProtocolError('SESSION_REVOKED'));
      return;
    }
    scheduleReconnect();
  };

  const openSocket = (protocols: readonly [string, ...string[]]): void => {
    if (disposed) return;
    const next = createSocket(options.endpoint, protocols);
    socket = next;
    socketProtocols = protocols;
    next.addEventListener('open', () => {
      if (socket !== next) return;
      next.send(JSON.stringify({ kind: 'hello', documentId, roomId, cursor: cursor() }));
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
        if (typeof json === 'object' && json !== null && 'kind' in json && json.kind === 'collaboration') {
          options.onCollaborationFrame?.(CollaborationServerFrameSchema.parse(json));
          return;
        }
        const parsed = CompactServerFrameSchema.safeParse(json);
        if (!parsed.success) throw new WorkspaceRealtimeProtocolError('UNKNOWN_FRAME');
        await handleFrame(parsed.data);
      });
    });
    next.addEventListener('close', (event) => onClose(next, event));
  };

  const connect = async (): Promise<void> => {
    if (disposed) return;
    cancelReconnect?.();
    cancelReconnect = null;
    if (!handshake) handshake = newHandshake();
    const current = handshake;
    options.head.setConnectivity('connecting');
    try {
      const protocols =
        typeof options.webSocketProtocols === 'function'
          ? await options.webSocketProtocols()
          : options.webSocketProtocols;
      openSocket(protocols);
    } catch (error) {
      options.head.setConnectivity('offline');
      current.reject(error instanceof Error ? error : new Error(String(error)));
    }
    return current.promise;
  };

  return {
    outbox: {
      send(batch) {
        if (live) sendFrame(batch);
        // Otherwise the batch stays in the document's pending list and goes out after the hello.
      },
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
      disposed = true;
      cancelReconnect?.();
      cancelGap?.();
      replayAbort?.abort();
      const active = socket;
      socket = null;
      live = false;
      active?.close(1000, 'workspace disposed');
      handshake?.reject(new WorkspaceRealtimeProtocolError('REALTIME_CLIENT_DISPOSED'));
      options.head.setConnectivity('offline');
    },
  };
}
