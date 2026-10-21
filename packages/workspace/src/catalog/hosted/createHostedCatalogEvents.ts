import type { ResourceCatalogEvent } from '@repo/api-contracts';

export type HostedCatalogEventListener = (
  event: ResourceCatalogEvent | null,
) => void;
export interface HostedCatalogSubscribeOptions {
  /** A position the subscriber already reflects (a bootstrap's `eventSeq`):
   *  the feed resumes after it rather than replaying older events. It only
   *  ever moves the shared cursor forward. */
  readonly sinceSeq?: number;
}
export type OpenHostedCatalogEvents = (
  sinceSeq: number,
  signal: AbortSignal,
) => Promise<AsyncIterableIterator<ResourceCatalogEvent>>;

/** One owned actor feed. Null announces a connection, including a late subscriber.
 * Cursor/retry state belongs to this live subscription, never a document grant. */
export function createHostedCatalogEvents(input: {
  readonly open: OpenHostedCatalogEvents;
  readonly assertActive: () => void;
  readonly signal?: AbortSignal;
}) {
  const listeners = new Set<HostedCatalogEventListener>();
  let disposed = false;
  let connection: AbortController | null = null;
  let iterator: Awaited<ReturnType<OpenHostedCatalogEvents>> | null = null;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let connected = false;
  let sinceSeq = 0;
  const notify = (
    listener: HostedCatalogEventListener,
    event: ResourceCatalogEvent | null,
  ) => {
    try {
      listener(event);
    } catch {
      /* A reader cannot terminate another owner's feed. */
    }
  };
  const publish = (event: ResourceCatalogEvent | null) => {
    for (const listener of [...listeners])
      if (listeners.has(listener)) notify(listener, event);
  };
  const close = () => {
    const previous = connection;
    connection = null;
    connected = false;
    previous?.abort();
    if (retry !== undefined) clearTimeout(retry);
    retry = undefined;
    const closing = iterator;
    iterator = null;
    try {
      void closing?.return?.().catch(() => undefined);
    } catch {
      /* Releasing a broken iterator must still end the owned connection. */
    }
  };
  const start = () => {
    if (disposed || input.signal?.aborted || connection || !listeners.size)
      return;
    const current = new AbortController();
    connection = current;
    const signal = input.signal
      ? AbortSignal.any([input.signal, current.signal])
      : current.signal;
    void (async () => {
      input.assertActive();
      const stream = await input.open(sinceSeq, signal);
      if (signal.aborted || disposed || connection !== current) {
        void stream.return?.().catch(() => undefined);
        return;
      }
      iterator = stream;
      connected = true;
      input.assertActive();
      publish(null);
      for await (const event of stream) {
        input.assertActive();
        if (signal.aborted || disposed || connection !== current) return;
        if (event.kind !== 'resync-required' && event.seq <= sinceSeq) continue;
        sinceSeq = event.seq;
        publish(event);
      }
    })()
      .catch(() => {
        /* A transport loss reconnects from the last delivered sequence. */
      })
      .finally(() => {
        if (connection !== current) return;
        connection = null;
        connected = false;
        iterator = null;
        if (!disposed && !input.signal?.aborted && listeners.size)
          retry = setTimeout(start, 1000);
      });
  };
  const destroy = () => {
    if (disposed) return;
    disposed = true;
    close();
    listeners.clear();
    input.signal?.removeEventListener('abort', destroy);
  };
  input.signal?.addEventListener('abort', destroy, { once: true });
  if (input.signal?.aborted) destroy();
  return {
    subscribe(
      listener: HostedCatalogEventListener,
      options?: HostedCatalogSubscribeOptions,
    ): () => void {
      input.assertActive();
      if (disposed) throw new Error('The hosted catalog feed was released.');
      if (options?.sinceSeq !== undefined && options.sinceSeq > sinceSeq)
        sinceSeq = options.sinceSeq;
      // Each subscription owns its listener even when callbacks are identical.
      const owned: HostedCatalogEventListener = (event) => listener(event);
      listeners.add(owned);
      if (connected) notify(owned, null);
      else start();
      let active = true;
      return () => {
        if (!active) return;
        active = false;
        listeners.delete(owned);
        if (!listeners.size) close();
      };
    },
    destroy,
  };
}
