/**
 * The host side of a COMPACT document's realtime connection: the v4 client
 * (`compactRealtimeClient`) connected to a compact-backed `WorkspaceDoc`.
 *
 * - **Transport.** The document's `CompactTransport` is an adapter over the
 *   client: its link's `send` is the client's outbox, its `attach` hands the
 *   client the document. The client is created first, so the document can be
 *   opened by the client's own snapshot load.
 * - **Opening.** A device that holds the document resumes by the cursor
 *   stored beside it (`WorkspaceDoc.readStoredCompactCursor`): the document is
 *   opened from IndexedDB at once and the hello carries the cursor. A device
 *   that does not (or whose cursor the server refuses) opens the document
 *   from the server's snapshot (compact state, resource roots and, within
 *   the same generation, the batches still pending) never by seeding.
 * - **Replacing.** A snapshot that arrives while the document is already open
 *   (a refused cursor, a new generation) cannot be swapped in place; the
 *   session hands it to the host (`onReplace`), which reopens the document
 *   from it, and the client stops (`CompactDocumentHandoff`).
 * - **Cursor.** Every head the client publishes is written beside the
 *   document (`WorkspaceDoc.persistCompactCursor`) after the batches it
 *   covers, so a reload resumes where it stopped.
 * - **Collaboration.** Presence, previews and authored-gesture receipts ride
 *   v4 unchanged; a batch is associated with its gesture by the transaction
 *   origin that made it, and its receipt by its op id.
 */
import {
  WORKSPACE_COMPACT_SUBPROTOCOLS,
  type CollaborationReceipt,
  type CollaborationState,
  type CompactResumeCursor,
} from '@repo/api-contracts';
import type { ClientBatch } from '@repo/document-ops';
import {
  WorkspaceDoc,
  type CompactTransport,
  type CompactWorkspaceOptions,
} from '@repo/workspace';
import { observeWorkspaceCanonicalApply } from './workspaceCanonicalActivity';
import type { AuthorizedFetch } from '@/features/auth/authorizedFetch';
import { getWorkspaceCollaboration } from './collaboration/documentPresence';
import {
  CompactDocumentHandoff,
  createCompactRealtimeClient,
  type CompactBatchRejection,
  type CompactCollaborationPort,
  type CompactRealtimeClient,
  type CompactRealtimeClientOptions,
  type CompactSnapshotLoad,
} from './compactRealtimeClient';
import { notifyCompactBatchRejected } from './compactBatchRejectionNotice';
import type { WorkspaceHeadController } from './workspaceHead';

type Protocols = readonly [string, ...string[]];

/** The v4 pair for a session's v3 (or v2) pair: same credential, compact subprotocol. */
export function toCompactProtocols(protocols: Protocols): Protocols {
  const [name, ...credential] = protocols;
  const carrier = name.includes('bearer') ? 'bearer' : 'cookie';
  return [WORKSPACE_COMPACT_SUBPROTOCOLS[carrier], ...credential];
}

/** The v3 spelling of a v4 pair (what the session's reauthorization expects back). */
function toYjsProtocols(protocols: Protocols): Protocols {
  const [name, ...credential] = protocols;
  return [name.replace(/-v4$/, '-v3'), ...credential];
}

/** What a compact document is opened with (`WorkspaceDoc.open`, or a test double). */
export type CompactDocumentOpener = (input: {
  workspaceId: string;
  cacheKey?: string;
  backend: 'compact';
  compact: CompactWorkspaceOptions;
}) => Promise<WorkspaceDoc>;

export interface CompactDocumentSessionInput {
  /** Owned by acquisition until the document is handed to its caller. */
  readonly signal?: AbortSignal;
  readonly documentId: string;
  readonly cacheKey?: string;
  readonly roomId?: string;
  readonly endpoint: string;
  /** The session's (v3) subprotocol pair; mapped to v4 here. */
  readonly webSocketProtocols: Protocols | (() => Promise<Protocols>);
  readonly reauthorizeWebSocketProtocols?: (
    rejected: Protocols,
  ) => Promise<Protocols | null>;
  readonly fetch?: AuthorizedFetch;
  readonly head: WorkspaceHeadController;
  readonly openDocument: CompactDocumentOpener;
  /** A snapshot the replaced session already downloaded (see `onReplace`). */
  readonly reopenFrom?: CompactSnapshotLoad | null;
  readonly refreshAccess?: CompactRealtimeClientOptions['refreshAccess'];
  readonly onRoomAccess?: CompactRealtimeClientOptions['onRoomAccess'];
  /** The server holds the document as Yjs (4427): reopen with the v3 client. */
  readonly onFormatMismatch: () => void;
  /** A snapshot superseding the open document: reopen it from `load`. */
  readonly onReplace: (load: CompactSnapshotLoad) => void;
  readonly whenImagesPublished?: () => Promise<void>;
  readonly onBatchRejected?: (rejection: CompactBatchRejection) => void;
  /** Test seam: client options beyond what the session decides (socket factory, timers, …). */
  readonly clientOptions?: Partial<CompactRealtimeClientOptions>;
}

export interface CompactDocumentSession {
  readonly client: CompactRealtimeClient;
  /** The open document: at once for a stored copy, after the first snapshot otherwise. */
  readonly document: Promise<WorkspaceDoc>;
  /** Connect (idempotent; the snapshot path is already connecting). */
  connect(): Promise<void>;
  /** The batches the document still holds unanswered (carried into a reopen). */
  pendingBatches(): readonly ClientBatch[];
  /** Stop the client and unfinished opening; a handed-over document is the caller's to destroy. */
  dispose(): Promise<void>;
}

/** The collaboration owner is bound once the document exists; until then nothing is sent. */
function deferredCollaboration() {
  let bound: CompactCollaborationPort | null = null;
  let transport: {
    send: (state: CollaborationState | null) => void;
    finish?: (receipt: CollaborationReceipt) => void;
  } | null = null;
  let detach: (() => void) | null = null;
  const port: CompactCollaborationPort = {
    attachTransport(send, finish) {
      transport = { send, finish };
      detach = bound?.attachTransport(send, finish) ?? null;
      return () => {
        detach?.();
        detach = null;
        transport = null;
      };
    },
    getLocalState: () => bound?.getLocalState() ?? { seq: 0, views: [] },
    receive: (frame) => bound?.receive(frame),
    captureQueuedUpdate: (updateId, origin) =>
      bound?.captureQueuedUpdate(updateId, origin) ?? null,
    queuedAssociation: (updateId) => bound?.queuedAssociation(updateId),
    acknowledgeQueuedUpdate: (receipt) =>
      bound?.acknowledgeQueuedUpdate(receipt),
    publishApplied: (head) => bound?.publishApplied(head),
    connectionLost: () => bound?.connectionLost(),
  };
  return {
    port,
    bind(owner: CompactCollaborationPort) {
      bound = owner;
      if (transport)
        detach = owner.attachTransport(transport.send, transport.finish);
    },
  };
}

/** Whether a transaction origin is an authored local write (the v3 client's rule). */
function isAuthoredOrigin(origin: unknown, document: WorkspaceDoc): boolean {
  return (
    origin === document ||
    (origin !== null &&
      typeof origin === 'object' &&
      'kind' in origin &&
      (origin.kind === 'local' ||
        origin.kind === 'action' ||
        origin.kind === 'drag'))
  );
}

export async function openCompactDocumentSession(
  input: CompactDocumentSessionInput,
): Promise<CompactDocumentSession> {
  const { documentId, cacheKey, signal } = input;
  signal?.throwIfAborted();
  const reopen = input.reopenFrom ?? null;
  const storedCursor: CompactResumeCursor | null = reopen
    ? null
    : await WorkspaceDoc.readStoredCompactCursor(documentId, cacheKey);
  signal?.throwIfAborted();

  let workspace: WorkspaceDoc | null = null;
  let disposal: Promise<void> | undefined;
  let documentOpening: Promise<WorkspaceDoc> | undefined;
  let started: Promise<void> | null = null;
  const cleanups: Array<() => void> = [];
  /** Origins of local batches by op id, for gesture association at send time. */
  const origins = new Map<string, unknown>();
  const collaboration = deferredCollaboration();

  let resolveDocument!: (doc: WorkspaceDoc) => void;
  let rejectDocument!: (error: unknown) => void;
  const document = new Promise<WorkspaceDoc>((resolve, reject) => {
    resolveDocument = resolve;
    rejectDocument = reject;
  });
  document.catch(() => undefined);

  // The transport's link is called only once a document opens, by then `client` exists.
  const transport: CompactTransport = {
    link() {
      let open = true;
      return {
        send: (batch) => {
          if (open) client.outbox.send(batch);
        },
        attach: (doc) => {
          if (open) client.attachDocument(doc);
        },
        close: () => {
          open = false;
        },
      };
    },
  };

  let lastCursor = '';
  const persistCursor = (): void => {
    const cursor = client.cursor;
    if (!workspace || !cursor) return;
    const key = `${cursor.generation}:${cursor.serverSeq}:${cursor.stateHash ?? ''}`;
    if (key === lastCursor) return;
    lastCursor = key;
    workspace.persistCompactCursor(cursor);
  };

  const cancellationReason = () =>
    signal?.reason ??
    new DOMException('Compact document session disposed.', 'AbortError');
  const adopt = (doc: WorkspaceDoc): WorkspaceDoc => {
    if (doc.backend !== 'compact' || !doc.compactDocument)
      throw new Error(
        `Document ${documentId} did not open on the compact store.`,
      );
    workspace = doc;
    const compact = doc.compactDocument;
    cleanups.push(
      compact.subscribe((change) => {
        if (!change.provenance.local || !change.batch) return;
        if (isAuthoredOrigin(change.provenance.origin, doc))
          origins.set(change.batch.opId, change.provenance.origin);
      }),
    );
    collaboration.bind(getWorkspaceCollaboration(doc));
    return doc;
  };
  const openDocument = (
    compact: CompactWorkspaceOptions,
    cursor?: CompactResumeCursor,
  ): Promise<WorkspaceDoc> => {
    documentOpening = input
      .openDocument({
        workspaceId: documentId,
        ...(cacheKey === undefined ? {} : { cacheKey }),
        backend: 'compact',
        compact,
      })
      .then(async (doc) => {
        if (disposal) {
          await doc.destroy();
          throw cancellationReason();
        }
        adopt(doc);
        if (cursor) {
          doc.persistCompactCursor(cursor);
          lastCursor = `${cursor.generation}:${cursor.serverSeq}:${cursor.stateHash}`;
        }
        // Adoption and handover share one turn: cancellation can never strand
        // an adopted document between these ownership boundaries.
        detachAbort();
        resolveDocument(doc);
        return doc;
      });
    return documentOpening;
  };

  const openFrom = (load: CompactSnapshotLoad): Promise<WorkspaceDoc> =>
    openDocument(
      {
        transport,
        snapshot: load.compact,
        resources: load.resources,
        replaceStored: true,
        pending: load.sameGeneration ? load.pending : [],
      },
      {
        generation: load.generation,
        serverSeq: load.serverSeq,
        stateHash: load.stateHash,
      },
    );

  const protocols = input.webSocketProtocols;
  const reauthorize = input.reauthorizeWebSocketProtocols;
  const client: CompactRealtimeClient = createCompactRealtimeClient({
    documentId,
    roomId: input.roomId,
    endpoint: input.endpoint,
    webSocketProtocols:
      typeof protocols === 'function'
        ? async () => toCompactProtocols(await protocols())
        : toCompactProtocols(protocols),
    reauthorizeWebSocketProtocols: reauthorize
      ? async (rejected) => {
          const next = await reauthorize(toYjsProtocols(rejected));
          return next ? toCompactProtocols(next) : null;
        }
      : undefined,
    head: input.head,
    observeRemoteCommit: (commit, apply) => {
      if (workspace) observeWorkspaceCanonicalApply(workspace, commit, apply);
      else apply();
    },
    document: null,
    cursor: reopen
      ? {
          generation: reopen.generation,
          serverSeq: reopen.serverSeq,
          stateHash: reopen.stateHash,
        }
      : storedCursor,
    fetch: input.fetch ?? ((url, init) => globalThis.fetch(url, init)),
    loadSnapshot: async (load) => {
      if (disposal) throw cancellationReason();
      if (workspace) {
        // Open already: the host reopens it from this snapshot.
        input.onReplace(load);
        throw new CompactDocumentHandoff();
      }
      const doc = await openFrom(load);
      return doc.compactDocument!;
    },
    onBatchRejected: input.onBatchRejected ?? notifyCompactBatchRejected,
    onFormatMismatch: input.onFormatMismatch,
    onRoomAccess: input.onRoomAccess,
    refreshAccess: input.refreshAccess,
    collaboration: collaboration.port,
    batchOrigin: (opId) => {
      const origin = origins.get(opId);
      // Batches coalesced away keep no entry beyond the ones still pending.
      const pending = workspace?.compactDocument?.effectiveBatches;
      if (pending && origins.size > pending.length * 2 + 16) {
        const live = new Set(pending.map((batch) => batch.opId));
        for (const id of origins.keys()) if (!live.has(id)) origins.delete(id);
      }
      return origin;
    },
    whenImagesPublished: input.whenImagesPublished,
    ...input.clientOptions,
  });
  cleanups.push(input.head.store.subscribe(persistCursor));

  const connect = (): Promise<void> => (started ??= client.start());
  const dispose = (): Promise<void> =>
    (disposal ??= (async () => {
      for (const cleanup of cleanups.splice(0)) cleanup();
      origins.clear();
      rejectDocument(cancellationReason());
      await client.dispose();
      // A storage open already in progress must finish releasing its document
      // before this cache identity can be acquired by a successor.
      await documentOpening?.then(
        () => undefined,
        () => undefined,
      );
    })());
  const abort = () => {
    void dispose();
  };
  signal?.addEventListener('abort', abort, { once: true });
  // After handover, the resource owner drains accepted actions before disposal.
  const detachAbort = () => signal?.removeEventListener('abort', abort);
  void document.then(detachAbort, detachAbort);
  if (signal?.aborted) abort();

  try {
    signal?.throwIfAborted();
    if (reopen) await openFrom(reopen);
    else if (storedCursor) await openDocument({ transport });
    else {
      // Nothing to resume: the first hello asks for the snapshot the document opens from.
      void connect().catch((error: unknown) => {
        if (!workspace) rejectDocument(error);
      });
    }
  } catch (error) {
    rejectDocument(error);
    await dispose();
    throw error;
  }

  return {
    client,
    document,
    connect,
    pendingBatches: () => workspace?.compactDocument?.pendingBatches ?? [],
    dispose,
  };
}
