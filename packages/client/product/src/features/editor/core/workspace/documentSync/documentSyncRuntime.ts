import { subscribeResumeSignals } from '@/shared/sync/resumeSignals';
import { WorkspaceDoc } from '@repo/workspace';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import {
  DocumentSyncCoordinator,
  type DocumentSyncReceipt,
} from './documentSyncCoordinator';
import {
  documentSyncSourceKey,
  hasCompleteDocumentSyncOrigin,
  type DocumentSyncOrigin,
  type OutboxRecord,
} from './outbox';
import { DocumentUpdateRejectedError } from './documentUpdateRejected';
import type { CatchUpBasis } from './updateCoverage';

export type LargeUpdateReceipt = Extract<
  DocumentSyncReceipt,
  { updateId: string }
>;
export type LargeUpdateInput = Readonly<{
  workspaceId: string;
  generation: number;
  updateId: string;
  bytes: Uint8Array;
  /**
   * Set on a catch-up: once the server accepts it, the queued updates it
   * covers retire. Held in memory only; it never reaches the stored record.
   */
  catchUp?: CatchUpBasis;
  /** A copy of an update its document's atomic hold has not released yet. */
  held?: true;
}>;
/** A document state the server is proved to hold, and the deletions it carries. */
export type CoveredState = Readonly<{
  stateVector: Uint8Array;
  deletions: Uint8Array;
}>;
export type DocumentSyncStatus = Readonly<{
  status: 'synced' | 'unsynced' | 'retrying';
  error: string | null;
  /**
   * Set when the server refused this document's local changes themselves —
   * an out-of-sync document, not an access decision. Retrying the same bytes
   * cannot succeed.
   */
  failure?: 'update-rejected';
}>;
const SYNCED: DocumentSyncStatus = { status: 'synced', error: null };
function syncErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof DOMException)
    return error.message.trim() ? error.message : error.name.trim() || fallback;
  const message =
    typeof error === 'string'
      ? error
      : error instanceof Error
        ? error.message
        : null;
  return message?.trim() ? message : fallback;
}
export interface DocumentSyncRuntime {
  getStatus?(workspaceId: string): DocumentSyncStatus;
  subscribeStatus?(listener: () => void): () => void;
  retryWorkspace?(workspaceId: string): Promise<void>;
  freezeRealtimeUpdate?(
    document: WorkspaceDoc,
    input: LargeUpdateInput,
  ): Promise<void>;
  acknowledgeRealtimeUpdate?(
    document: WorkspaceDoc,
    input: LargeUpdateInput,
    receipt: LargeUpdateReceipt,
  ): Promise<void>;
  /** Remove a frozen update a durable replacement of the same document carries. */
  discardRealtimeUpdate?(
    document: WorkspaceDoc,
    input: LargeUpdateInput,
  ): Promise<void>;
  enqueueDocumentUpdate?(
    document: WorkspaceDoc,
    input: LargeUpdateInput,
  ): Promise<LargeUpdateReceipt>;
  /**
   * Queue image bytes a document now references. Reserved in call order, ahead
   * of any update frozen after it.
   */
  enqueueImage?(
    workspaceId: string,
    key: string,
    bytes: Uint8Array,
  ): Promise<void>;
  /** Resolves when every image this document had pending is on the server. */
  whenImagesPublished?(workspaceId: string): Promise<void>;
  /**
   * Retire this document's queued updates that `state` covers — a state the
   * server is already proved to hold — then resume draining.
   */
  retireCoveredUpdates?(
    document: WorkspaceDoc,
    state: CoveredState,
  ): Promise<void>;
  start(): () => void;
  /** Detach the editor without cancelling the application-owned job. */
  ensureConnected(document: WorkspaceDoc, onConnected: () => void): () => void;
  /** An agent session needs server document authority before it can be created. */
  waitForReady(workspaceId: string): Promise<void>;
  enqueueLargeUpdate(input: LargeUpdateInput): Promise<LargeUpdateReceipt>;
  waitForPendingUpdates(
    workspaceId: string,
    signal: AbortSignal,
    acquiredDocument?: WorkspaceDoc,
  ): Promise<void>;
}

type Listener = { document: WorkspaceDoc; connected(): void };
type Job = {
  status: 'pending' | 'recovering' | 'seeding' | 'ready';
  running: boolean;
  listeners: Set<Listener>;
  bytes?: Uint8Array;
  origin?: DocumentSyncOrigin;
  cacheKey?: string;
  cacheBound?: boolean;
  preparationError?: string;
};

/** Owns network work across route changes; holds live documents only while attached. */
export function createDocumentSyncRuntime(input: {
  session: BrowserAuthSession;
  captureOrigin?(workspaceId: string): DocumentSyncOrigin;
  probe(
    workspaceId: string,
    signal: AbortSignal,
  ): Promise<{ status: 'existing' | 'missing' }>;
  createCoordinator(
    onReceipt: (record: OutboxRecord, receipt: DocumentSyncReceipt) => void,
    onBlocked: (record: OutboxRecord, error: unknown) => void,
  ): Pick<
    DocumentSyncCoordinator,
    | 'enqueueSeed'
    | 'enqueueUpdate'
    | 'hasPendingSeed'
    | 'hasPendingUpdate'
    | 'resume'
    | 'stop'
  > &
    Partial<
      Pick<
        DocumentSyncCoordinator,
        | 'retryDocument'
        | 'freezeRealtimeUpdate'
        | 'acknowledgeRealtimeUpdate'
        | 'discardRealtimeUpdate'
        | 'releaseRealtimeUpdate'
        | 'hasPendingRecovery'
        | 'enqueueImage'
        | 'whenImagesPublished'
        | 'retireCoveredUpdates'
      >
    >;
  openDocument?: typeof WorkspaceDoc.open;
}): DocumentSyncRuntime {
  const initial = input.session.getSnapshot();
  const accountId =
    initial.status === 'authenticated' ? initial.principal.userId : null;
  const sessionId =
    initial.status === 'authenticated' ? initial.principal.sessionId : null;
  const statuses = new Map<string, DocumentSyncStatus>();
  const statusListeners = new Set<() => void>();
  const statusRevisions = new Map<string, number>();
  const pendingFreezes = new Map<string, number>();
  function publishStatus(workspaceId: string, next: DocumentSyncStatus) {
    if (!authorized()) return;
    statuses.set(workspaceId, next);
    statusRevisions.set(
      workspaceId,
      (statusRevisions.get(workspaceId) ?? 0) + 1,
    );
    for (const listener of [...statusListeners]) listener();
  }
  const jobs = new Map<string, Job>();
  const documentOrigins = new WeakMap<
    WorkspaceDoc,
    DocumentSyncOrigin | undefined
  >();
  const documentUpdates = new WeakMap<
    WorkspaceDoc,
    Map<string, LargeUpdateInput>
  >();
  /** Runs `release` once `document` holds no outbound updates. */
  const afterOutboundHold = (document: WorkspaceDoc, release: () => void) => {
    if (!document.outboundHeld) return release();
    const stop = document.onOutboundRelease(() => {
      stop();
      release();
    });
  };
  const waiting = new Map<
    string,
    {
      workspaceId: string;
      origin?: DocumentSyncOrigin;
      resolve(receipt: LargeUpdateReceipt): void;
      reject(error: unknown): void;
    }
  >();
  const outgoingWaiters = new Map<
    string,
    Set<{
      origin?: DocumentSyncOrigin;
      document?: WorkspaceDoc;
      resolve(): void;
      reject(error: unknown): void;
    }>
  >();
  const readyWaiters = new Map<
    string,
    Set<{ resolve(): void; reject(error: unknown): void }>
  >();
  /**
   * The content refusal currently blocking a workspace's updates. An editor
   * waiting for those updates to drain is told instead of waiting forever, so
   * it can send what the server lacks. Cleared once the lane can move again.
   */
  const rejectedLanes = new Map<
    string,
    { error: DocumentUpdateRejectedError; origin?: DocumentSyncOrigin }
  >();
  const sameSource = (
    workspaceId: string,
    a: DocumentSyncOrigin | undefined,
    b: DocumentSyncOrigin | undefined,
  ) =>
    !hasCompleteDocumentSyncOrigin(a) ||
    !hasCompleteDocumentSyncOrigin(b) ||
    documentSyncSourceKey(accountId!, workspaceId, a) ===
      documentSyncSourceKey(accountId!, workspaceId, b);
  let started = false;
  let controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let retryDelay = 500;
  let draining = false;
  let drainRequested = false;
  const authorized = () => {
    const snapshot = input.session.getSnapshot();
    return (
      accountId !== null &&
      snapshot.status === 'authenticated' &&
      snapshot.principal.userId === accountId &&
      snapshot.principal.sessionId === sessionId
    );
  };
  const available = () => started && authorized() && navigator.onLine;
  const updateKey = (value: LargeUpdateInput) =>
    JSON.stringify([value.workspaceId, value.generation, value.updateId]);
  function notify(workspaceId: string, job: Job) {
    if (!available()) return;
    const waiters = readyWaiters.get(workspaceId);
    if (waiters) {
      readyWaiters.delete(workspaceId);
      for (const waiter of waiters) waiter.resolve();
    }
    for (const listener of job.listeners) listener.connected();
  }
  const coordinator = input.createCoordinator(
    (record, receipt) => {
      if (!authorized() || record.accountId !== accountId) return;
      retryDelay = 500;
      void refreshStatus(record.workspaceId).catch(retry);
      if ('documentId' in receipt) {
        // Both seed publication and an authenticated existing outcome release
        // only the connection gate. Realtime reconciles the retained local doc
        // by state vector; an existing outcome does not ACK its local edits.
        // Recovery can finish before an editor has attached. Remember completion
        // so a subsequently attached route cannot recreate this seed.
        const job = jobs.get(record.workspaceId) ?? {
          status: 'ready',
          running: false,
          listeners: new Set<Listener>(),
          origin: record.origin,
        };
        if (
          documentSyncSourceKey(accountId, record.workspaceId, job.origin) !==
          documentSyncSourceKey(accountId, record.workspaceId, record.origin)
        ) {
          // A retained foreign seed can release recovery work, never this
          // source's authority. Prepare this source independently afterward.
          if (job.status === 'recovering') {
            job.status = 'pending';
            schedule();
          }
          return;
        }
        jobs.set(record.workspaceId, job);
        job.status = 'ready';
        job.preparationError = undefined;
        job.bytes = undefined;
        notify(record.workspaceId, job);
      } else if ('updateId' in receipt) {
        const key = updateKey({
          ...record,
          generation: receipt.generation,
          updateId: receipt.updateId,
        });
        waiting.get(key)?.resolve(receipt);
        waiting.delete(key);
        void releaseOutgoing(record.workspaceId).catch(retry);
      }
    },
    (record, error) => {
      if (!authorized() || record.accountId !== accountId) return;
      const rejected = error instanceof DocumentUpdateRejectedError;
      if (rejected && record.kind === 'update') {
        // The realtime client awaiting this receipt must learn the update was
        // refused rather than wait for a receipt that never comes.
        const key = updateKey(record);
        waiting.get(key)?.reject(error);
        waiting.delete(key);
        rejectedLanes.set(record.workspaceId, { error, origin: record.origin });
        void releaseOutgoing(record.workspaceId).catch(retry);
      }
      publishStatus(record.workspaceId, {
        status: 'unsynced',
        error: syncErrorMessage(error, 'These changes could not be synced.'),
        ...(rejected ? { failure: 'update-rejected' as const } : {}),
      });
    },
  );

  async function refreshStatus(workspaceId: string) {
    if (!authorized() || accountId === null) return;
    const revision = statusRevisions.get(workspaceId);
    const [update, seed] = await Promise.all([
      coordinator.hasPendingUpdate(accountId, workspaceId),
      coordinator.hasPendingSeed(accountId, workspaceId),
    ]);
    // A lookup begun before another capture/error cannot overwrite its status.
    if (!authorized() || statusRevisions.get(workspaceId) !== revision) return;
    const preparationError = jobs.get(workspaceId)?.preparationError;
    publishStatus(
      workspaceId,
      update ||
        seed ||
        pendingFreezes.has(workspaceId) ||
        preparationError !== undefined
        ? preparationError !== undefined
          ? { status: 'unsynced', error: preparationError }
          : {
              // A retained failure keeps its kind with its message.
              ...(statuses.get(workspaceId) ?? SYNCED),
              status: 'unsynced',
            }
        : SYNCED,
    );
  }

  function ownsForeground(
    document: WorkspaceDoc | undefined,
    workspaceId: string,
  ): boolean {
    if (!document) return true; // Compatibility: workspace-wide caller.
    if (
      !authorized() ||
      document.id !== workspaceId ||
      !documentOrigins.has(document)
    )
      return false;
    const origin = documentOrigins.get(document);
    return (
      !hasCompleteDocumentSyncOrigin(origin) || origin.sessionId === sessionId
    );
  }
  async function releaseOutgoing(workspaceId: string) {
    const listeners = outgoingWaiters.get(workspaceId);
    if (!listeners || !authorized() || accountId === null) return;
    for (const listener of [...listeners]) {
      if (!ownsForeground(listener.document, workspaceId)) {
        listener.reject(
          new Error('The original document sync lifetime ended.'),
        );
        continue;
      }
      const refused = rejectedLanes.get(workspaceId);
      if (refused && sameSource(workspaceId, listener.origin, refused.origin)) {
        listener.reject(refused.error);
        continue;
      }
      const origin = hasCompleteDocumentSyncOrigin(listener.origin)
        ? listener.origin
        : undefined;
      const pending = await (coordinator.hasPendingRecovery?.(
        accountId,
        workspaceId,
        origin,
      ) ?? coordinator.hasPendingUpdate(accountId, workspaceId));
      if (!listeners.has(listener)) continue;
      if (!authorized() || !ownsForeground(listener.document, workspaceId)) {
        listener.reject(
          new Error('The original document sync lifetime ended.'),
        );
        continue;
      }
      if (
        pending ||
        [...waiting.values()].some(
          (item) =>
            item.workspaceId === workspaceId &&
            (!origin ||
              !hasCompleteDocumentSyncOrigin(item.origin) ||
              documentSyncSourceKey(accountId!, workspaceId, item.origin) ===
                documentSyncSourceKey(accountId!, workspaceId, origin)),
        )
      )
        continue;
      listener.resolve();
    }
  }

  function retry(error: unknown) {
    if (!available()) return;
    const status =
      error && typeof error === 'object' && 'status' in error
        ? error.status
        : null;
    if (status === 401) {
      input.session.invalidate();
      return;
    }
    // Authority/validation failures require changed input or sign-in, not a retry loop.
    if (
      typeof status === 'number' &&
      status >= 400 &&
      status < 500 &&
      status !== 408 &&
      status !== 429
    )
      return;
    schedule(retryDelay);
    retryDelay = Math.min(retryDelay * 2, 30_000);
  }
  function schedule(delay = 0) {
    if (!available() || timer !== undefined) return;
    timer = setTimeout(() => {
      timer = undefined;
      wake();
    }, delay);
  }
  function requestDrain() {
    drainRequested = true;
    if (draining || !available() || accountId === null) return;
    draining = true;
    void (async () => {
      while (drainRequested && available()) {
        drainRequested = false;
        await coordinator.resume(accountId);
      }
    })()
      .catch(retry)
      .finally(() => {
        draining = false;
        // An enqueue that raced a finishing drain must trigger another pass.
        if (drainRequested && available()) requestDrain();
      });
  }
  async function prepare(workspaceId: string, job: Job) {
    if (job.running || job.status !== 'pending') return;
    job.running = true;
    const signal = controller.signal;
    const stillPending = () => {
      signal.throwIfAborted();
      return available() && job.status === 'pending';
    };
    try {
      // Startup recovery owns any already-frozen seed. Do not recapture or
      // hash newer local state while that exact durable operation is draining.
      const pendingSeed = await coordinator.hasPendingSeed(
        accountId!,
        workspaceId,
      );
      if (!stillPending()) return;
      if (pendingSeed) {
        job.status = 'recovering';
        requestDrain();
        return;
      }
      const probe = await input.probe(workspaceId, signal);
      if (!stillPending()) return;
      if (probe.status === 'existing') {
        retryDelay = 500;
        job.status = 'ready';
        job.preparationError = undefined;
        void refreshStatus(workspaceId).catch(retry);
        notify(workspaceId, job);
        return;
      }
      if (!job.bytes) {
        // Navigation may have closed the route document during the probe.
        // Reopen local persistence only if no editor is currently attached.
        // An origin-bearing seed never adopts the old unbound cache. Wait for
        // its own acquisition to bind a cache before reopening after navigation.
        if (job.origin && !job.cacheBound) return;
        const attached = [...job.listeners].find(
          (listener) => listener.document.cacheKey === job.cacheKey,
        )?.document;
        const document =
          attached ??
          (await (input.openDocument ?? WorkspaceDoc.open)({
            workspaceId,
            ...(job.cacheKey === undefined ? {} : { cacheKey: job.cacheKey }),
          }));
        try {
          if (!stillPending()) return;
          // A document awaiting authority is seeded only once the server
          // reports it missing; this is the creator path.
          if (document.isAwaitingAuthority())
            await document.completeFreshHydration('seed');
          if (!stillPending()) return;
          job.bytes = document.captureSnapshot().update;
        } finally {
          if (!attached) await document.destroy();
        }
      }
      if (!stillPending()) return;
      await coordinator.enqueueSeed({
        origin: job.origin,
        accountId: accountId!,
        workspaceId,
        bytes: job.bytes,
      });
      if (!stillPending()) return;
      job.status = 'seeding';
      job.bytes = undefined;
      requestDrain();
    } catch (error) {
      if (
        !signal.aborted &&
        available() &&
        jobs.get(workspaceId) === job &&
        job.status === 'pending'
      ) {
        job.preparationError ??= syncErrorMessage(
          error,
          'These changes could not be synced.',
        );
        publishStatus(workspaceId, {
          status: 'unsynced',
          error: job.preparationError,
        });
        retry(error);
      }
    } finally {
      job.running = false;
      if (signal.aborted && available()) schedule();
    }
  }
  function wake() {
    if (!available()) return;
    requestDrain();
    for (const [id, job] of jobs) {
      if (job.status === 'ready') notify(id, job);
      else void prepare(id, job);
    }
    for (const id of outgoingWaiters.keys())
      void releaseOutgoing(id).catch(retry);
  }
  function pause() {
    clearTimeout(timer);
    timer = undefined;
    controller.abort();
    controller = new AbortController();
    void coordinator.stop();
  }
  const boundInput = (document: WorkspaceDoc, update: LargeUpdateInput) => {
    if (
      !authorized() ||
      accountId === null ||
      update.workspaceId !== document.id ||
      !documentOrigins.has(document)
    )
      throw new Error('The original document sync lifetime ended.');
    return { ...update, accountId, origin: documentOrigins.get(document) };
  };
  /** A catch-up retired what it covered: the remaining updates may drain again. */
  function laneRecovered(workspaceId: string) {
    rejectedLanes.delete(workspaceId);
    // The refusal no longer describes the document; what remains is ordinary pending work.
    publishStatus(workspaceId, { status: 'unsynced', error: null });
    requestDrain();
    void refreshStatus(workspaceId).catch(retry);
  }
  async function enqueueUpdate(
    { catchUp, ...update }: LargeUpdateInput,
    origin: DocumentSyncOrigin | undefined,
  ): Promise<LargeUpdateReceipt> {
    if (!authorized() || accountId === null)
      throw new Error('The upload account changed.');
    const key = updateKey(update);
    if (waiting.has(key)) throw new Error('This update is already queued.');
    const receipt = new Promise<LargeUpdateReceipt>((resolve, reject) => {
      waiting.set(key, {
        workspaceId: update.workspaceId,
        origin,
        resolve,
        reject,
      });
    });
    void receipt.catch(() => undefined);
    try {
      publishStatus(update.workspaceId, { status: 'unsynced', error: null });
      await coordinator.enqueueUpdate(
        { ...update, accountId, origin },
        catchUp,
      );
      requestDrain();
      return await receipt;
    } catch (error) {
      waiting.delete(key);
      void releaseOutgoing(update.workspaceId).catch(retry);
      throw error;
    }
  }
  return {
    async enqueueImage(workspaceId, key, bytes) {
      if (!authorized() || accountId === null || !coordinator.enqueueImage)
        throw new Error('Image upload is unavailable for this account.');
      const pending = coordinator.enqueueImage({
        accountId,
        workspaceId,
        key,
        bytes,
        origin:
          jobs.get(workspaceId)?.origin ?? input.captureOrigin?.(workspaceId),
      });
      publishStatus(workspaceId, { status: 'unsynced', error: null });
      await pending;
      requestDrain();
    },
    async whenImagesPublished(workspaceId) {
      if (
        !authorized() ||
        accountId === null ||
        !coordinator.whenImagesPublished
      )
        return;
      await coordinator.whenImagesPublished(accountId, workspaceId);
    },
    async freezeRealtimeUpdate(document, { catchUp, held, ...update }) {
      const frozen = boundInput(document, {
        ...update,
        bytes: update.bytes.slice(),
      });
      if (!coordinator.freezeRealtimeUpdate)
        throw new Error('Durable realtime storage is unavailable.');
      const updates =
        documentUpdates.get(document) ?? new Map<string, LargeUpdateInput>();
      documentUpdates.set(document, updates);
      updates.set(updateKey(update), held ? { ...frozen, held } : frozen);
      pendingFreezes.set(
        update.workspaceId,
        (pendingFreezes.get(update.workspaceId) ?? 0) + 1,
      );
      publishStatus(update.workspaceId, { status: 'unsynced', error: null });
      try {
        await coordinator.freezeRealtimeUpdate(frozen, catchUp);
        publishStatus(update.workspaceId, {
          status: 'unsynced',
          error: statuses.get(update.workspaceId)?.error ?? null,
        });
      } catch (error) {
        publishStatus(update.workspaceId, {
          status: 'unsynced',
          error: syncErrorMessage(error, 'Could not save this change.'),
        });
        throw error;
      } finally {
        const remaining = (pendingFreezes.get(update.workspaceId) ?? 1) - 1;
        if (remaining === 0) pendingFreezes.delete(update.workspaceId);
        else pendingFreezes.set(update.workspaceId, remaining);
      }
      if (!documentOrigins.has(document)) {
        const release = () => {
          coordinator.releaseRealtimeUpdate?.(frozen);
          requestDrain();
        };
        if (held) afterOutboundHold(document, release);
        else release();
      }
    },
    async acknowledgeRealtimeUpdate(
      document,
      { catchUp: _catchUp, ...update },
      receipt,
    ) {
      const frozen = boundInput(document, update);
      if (!coordinator.acknowledgeRealtimeUpdate)
        throw new Error('Durable realtime storage is unavailable.');
      const recovered = await coordinator.acknowledgeRealtimeUpdate(
        frozen,
        receipt,
      );
      documentUpdates.get(document)?.delete(updateKey(update));
      if (recovered) laneRecovered(update.workspaceId);
    },
    async discardRealtimeUpdate(
      document,
      { catchUp: _catchUp, held: _held, ...update },
    ) {
      if (!coordinator.discardRealtimeUpdate) return;
      await coordinator.discardRealtimeUpdate(boundInput(document, update));
      documentUpdates.get(document)?.delete(updateKey(update));
    },
    enqueueDocumentUpdate(document, update) {
      return enqueueUpdate(update, boundInput(document, update).origin);
    },
    async retireCoveredUpdates(document, state) {
      if (!coordinator.retireCoveredUpdates)
        throw new Error('Recovery is unavailable for this account.');
      if (!authorized() || accountId === null || !documentOrigins.has(document))
        throw new Error('The original document sync lifetime ended.');
      await coordinator.retireCoveredUpdates({
        accountId,
        workspaceId: document.id,
        stateVector: state.stateVector,
        deletions: state.deletions,
      });
      laneRecovered(document.id);
    },
    getStatus: (workspaceId) =>
      authorized() ? (statuses.get(workspaceId) ?? SYNCED) : SYNCED,
    subscribeStatus(listener) {
      statusListeners.add(listener);
      return () => {
        statusListeners.delete(listener);
      };
    },
    async retryWorkspace(workspaceId) {
      if (!authorized() || accountId === null || !coordinator.retryDocument)
        throw new Error('Recovery is unavailable for this account.');
      publishStatus(workspaceId, {
        status: 'retrying',
        error: jobs.get(workspaceId)?.preparationError ?? null,
      });
      try {
        rejectedLanes.delete(workspaceId);
        await coordinator.retryDocument(accountId, workspaceId);
        if (!authorized()) return;
        await refreshStatus(workspaceId);
        wake();
      } catch (error) {
        publishStatus(workspaceId, {
          status: 'unsynced',
          error: syncErrorMessage(error, 'Recovery could not finish.'),
        });
        throw error;
      }
    },
    start() {
      started = true;
      const recover = () => {
        if (available()) {
          retryDelay = 500;
          schedule();
        } else pause();
      };
      const unsubscribe = input.session.subscribe(recover);
      const stopSignals = subscribeResumeSignals(recover, {
        window,
        document,
        signals: ['online', 'offline'],
      });
      schedule();
      return () => {
        started = false;
        unsubscribe();
        stopSignals();
        pause();
        for (const pending of waiting.values())
          pending.reject(new Error('The document sync session ended.'));
        waiting.clear();
        for (const listeners of outgoingWaiters.values())
          for (const listener of listeners)
            listener.reject(new Error('The document sync session ended.'));
        outgoingWaiters.clear();
        for (const listeners of readyWaiters.values())
          for (const listener of listeners)
            listener.reject(new Error('DOCUMENT_SYNC_PENDING'));
        readyWaiters.clear();
        rejectedLanes.clear();
        statuses.clear();
        statusRevisions.clear();
        pendingFreezes.clear();
        statusListeners.clear();
      };
    },
    ensureConnected(document, connected) {
      if (!documentOrigins.has(document)) {
        const captured = input.captureOrigin?.(document.id);
        documentOrigins.set(
          document,
          captured === undefined ? undefined : Object.freeze({ ...captured }),
        );
      }
      let job = jobs.get(document.id);
      if (!job) {
        job = {
          status: 'pending',
          running: false,
          listeners: new Set(),
          origin: documentOrigins.get(document),
          cacheKey: document.cacheKey,
          cacheBound: true,
        };
        jobs.set(document.id, job);
      }
      const origin = documentOrigins.get(document);
      if (
        !job.cacheBound &&
        job.origin?.endpoint === origin?.endpoint &&
        job.origin?.sessionId === origin?.sessionId &&
        job.origin?.linkId === origin?.linkId
      ) {
        job.cacheKey = document.cacheKey;
        job.cacheBound = true;
      }
      const listener = { document, connected };
      job.listeners.add(listener);
      if (job.status === 'ready')
        queueMicrotask(() => {
          if (job.listeners.has(listener) && available()) connected();
        });
      else schedule();
      return () => {
        job.listeners.delete(listener);
        const origin = documentOrigins.get(document);
        documentOrigins.delete(document);
        for (const listener of [...(outgoingWaiters.get(document.id) ?? [])])
          if (listener.document === document)
            listener.reject(
              new Error('The original document sync lifetime ended.'),
            );
        for (const { held, ...update } of documentUpdates
          .get(document)
          ?.values() ?? []) {
          if (accountId === null) continue;
          const input = { ...update, accountId, origin };
          if (!held) coordinator.releaseRealtimeUpdate?.(input);
          else
            afterOutboundHold(document, () => {
              coordinator.releaseRealtimeUpdate?.(input);
              requestDrain();
            });
        }
        documentUpdates.delete(document);
        requestDrain();
      };
    },
    waitForReady(workspaceId) {
      if (!authorized())
        return Promise.reject(new Error('DOCUMENT_SYNC_PENDING'));
      if (available() && jobs.get(workspaceId)?.status === 'ready')
        return Promise.resolve();
      return new Promise<void>((resolve, reject) => {
        const listeners = readyWaiters.get(workspaceId) ?? new Set();
        const timeout = setTimeout(
          () => listener.reject(new Error('DOCUMENT_SYNC_PENDING')),
          60_000,
        );
        const cleanup = () => {
          clearTimeout(timeout);
          listeners.delete(listener);
          if (
            listeners.size === 0 &&
            readyWaiters.get(workspaceId) === listeners
          )
            readyWaiters.delete(workspaceId);
        };
        const listener = {
          resolve() {
            cleanup();
            resolve();
          },
          reject(error: unknown) {
            cleanup();
            reject(error);
          },
        };
        listeners.add(listener);
        readyWaiters.set(workspaceId, listeners);
        if (!jobs.has(workspaceId))
          jobs.set(workspaceId, {
            origin: input.captureOrigin?.(workspaceId),
            status: 'pending',
            running: false,
            listeners: new Set(),
          });
        schedule();
      });
    },
    waitForPendingUpdates(workspaceId, signal, acquiredDocument) {
      if (signal.aborted) return Promise.reject(signal.reason);
      if (!authorized())
        return Promise.reject(new Error('The upload account changed.'));
      if (!ownsForeground(acquiredDocument, workspaceId))
        return Promise.reject(
          new Error('The original document sync lifetime ended.'),
        );
      return new Promise<void>((resolve, reject) => {
        const listeners = outgoingWaiters.get(workspaceId) ?? new Set();
        const cleanup = () => {
          signal.removeEventListener('abort', abort);
          listeners.delete(listener);
          if (
            listeners.size === 0 &&
            outgoingWaiters.get(workspaceId) === listeners
          )
            outgoingWaiters.delete(workspaceId);
        };
        const listener = {
          document: acquiredDocument,
          origin: acquiredDocument
            ? documentOrigins.get(acquiredDocument)
            : undefined,
          resolve() {
            cleanup();
            resolve();
          },
          reject(error: unknown) {
            cleanup();
            reject(error);
          },
        };
        const abort = () => listener.reject(signal.reason);
        listeners.add(listener);
        outgoingWaiters.set(workspaceId, listeners);
        signal.addEventListener('abort', abort, { once: true });
        void releaseOutgoing(workspaceId).catch(listener.reject);
      });
    },
    enqueueLargeUpdate(update) {
      return enqueueUpdate(update, input.captureOrigin?.(update.workspaceId));
    },
  };
}
