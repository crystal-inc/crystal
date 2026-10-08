import { WorkspaceDoc } from '@repo/workspace';
import type { BrowserAuthSession } from '@/features/auth/authSession';
import {
  DocumentSyncCoordinator,
  type DocumentSyncReceipt,
} from './documentSyncCoordinator';
import type { DocumentSyncOrigin, OutboxRecord } from './outbox';

export type LargeUpdateReceipt = Extract<
  DocumentSyncReceipt,
  { updateId: string }
>;
export type LargeUpdateInput = Readonly<{
  workspaceId: string;
  generation: number;
  updateId: string;
  bytes: Uint8Array;
}>;
export interface DocumentSyncRuntime {
  start(): () => void;
  /** Detach the editor without cancelling the application-owned job. */
  ensureConnected(document: WorkspaceDoc, onConnected: () => void): () => void;
  /** An agent session needs server document authority before it can be created. */
  waitForReady(workspaceId: string): Promise<void>;
  enqueueLargeUpdate(input: LargeUpdateInput): Promise<LargeUpdateReceipt>;
  waitForPendingUpdates(
    workspaceId: string,
    signal: AbortSignal,
  ): Promise<void>;
}

type Listener = { document: WorkspaceDoc; connected(): void };
type Job = {
  status: 'pending' | 'seeding' | 'ready';
  running: boolean;
  listeners: Set<Listener>;
  bytes?: Uint8Array;
  origin?: DocumentSyncOrigin;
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
  ): Pick<
    DocumentSyncCoordinator,
    | 'enqueueSeed'
    | 'enqueueUpdate'
    | 'hasPendingSeed'
    | 'hasPendingUpdate'
    | 'resume'
    | 'stop'
  >;
  openDocument?: typeof WorkspaceDoc.open;
}): DocumentSyncRuntime {
  const initial = input.session.getSnapshot();
  const accountId =
    initial.status === 'authenticated' ? initial.principal.userId : null;
  const sessionId =
    initial.status === 'authenticated' ? initial.principal.sessionId : null;
  const jobs = new Map<string, Job>();
  const waiting = new Map<
    string,
    {
      workspaceId: string;
      resolve(receipt: LargeUpdateReceipt): void;
      reject(error: unknown): void;
    }
  >();
  const outgoingWaiters = new Map<
    string,
    Set<{ resolve(): void; reject(error: unknown): void }>
  >();
  const readyWaiters = new Map<
    string,
    Set<{ resolve(): void; reject(error: unknown): void }>
  >();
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
  const coordinator = input.createCoordinator((record, receipt) => {
    if (!authorized() || record.accountId !== accountId) return;
    retryDelay = 500;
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
      };
      jobs.set(record.workspaceId, job);
      job.status = 'ready';
      job.bytes = undefined;
      notify(record.workspaceId, job);
    } else {
      const key = updateKey({
        ...record,
        generation: receipt.generation,
        updateId: receipt.updateId,
      });
      waiting.get(key)?.resolve(receipt);
      waiting.delete(key);
      void releaseOutgoing(record.workspaceId).catch(retry);
    }
  });

  async function releaseOutgoing(workspaceId: string) {
    const listeners = outgoingWaiters.get(workspaceId);
    if (!listeners || !authorized() || accountId === null) return;
    if (await coordinator.hasPendingUpdate(accountId, workspaceId)) return;
    // An enqueue is registered before its first await; include bytes that are
    // still being frozen and not yet visible in the durable identity index.
    if (
      !authorized() ||
      outgoingWaiters.get(workspaceId) !== listeners ||
      [...waiting.values()].some((item) => item.workspaceId === workspaceId)
    )
      return;
    outgoingWaiters.delete(workspaceId);
    for (const listener of listeners) listener.resolve();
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
        job.status = 'seeding';
        requestDrain();
        return;
      }
      const probe = await input.probe(workspaceId, signal);
      if (!stillPending()) return;
      if (probe.status === 'existing') {
        retryDelay = 500;
        job.status = 'ready';
        notify(workspaceId, job);
        return;
      }
      if (!job.bytes) {
        // Navigation may have closed the route document during the probe.
        // Reopen local persistence only if no editor is currently attached.
        const attached = job.listeners.values().next().value?.document;
        const document =
          attached ??
          (await (input.openDocument ?? WorkspaceDoc.open)({ workspaceId }));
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
      if (!signal.aborted) retry(error);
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
  return {
    start() {
      started = true;
      const recover = () => {
        if (available()) {
          retryDelay = 500;
          schedule();
        } else pause();
      };
      const unsubscribe = input.session.subscribe(recover);
      window.addEventListener('online', recover);
      window.addEventListener('offline', recover);
      schedule();
      return () => {
        started = false;
        unsubscribe();
        window.removeEventListener('online', recover);
        window.removeEventListener('offline', recover);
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
      };
    },
    ensureConnected(document, connected) {
      let job = jobs.get(document.id);
      if (!job) {
        job = {
          status: 'pending',
          running: false,
          listeners: new Set(),
          origin: input.captureOrigin?.(document.id),
        };
        jobs.set(document.id, job);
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
    waitForPendingUpdates(workspaceId, signal) {
      if (signal.aborted) return Promise.reject(signal.reason);
      if (!authorized())
        return Promise.reject(new Error('The upload account changed.'));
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
    async enqueueLargeUpdate(update) {
      if (!authorized() || accountId === null)
        throw new Error('The upload account changed.');
      const key = updateKey(update);
      if (waiting.has(key)) throw new Error('This update is already queued.');
      const receipt = new Promise<LargeUpdateReceipt>((resolve, reject) => {
        waiting.set(key, { workspaceId: update.workspaceId, resolve, reject });
      });
      // Attach a rejection observer before asynchronous local persistence.
      void receipt.catch(() => undefined);
      try {
        await coordinator.enqueueUpdate({
          ...update,
          accountId,
          origin: input.captureOrigin?.(update.workspaceId),
        });
        requestDrain();
        return await receipt;
      } catch (error) {
        waiting.delete(key);
        void releaseOutgoing(update.workspaceId).catch(retry);
        throw error;
      }
    },
  };
}
