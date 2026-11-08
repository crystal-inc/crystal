import { withRequestDeadline } from '@/shared/sync/requestDeadline';
import {
  ProductAnalyticsAckSchema,
  type ProductAnalyticsAck,
  type ProductAnalyticsEvent,
} from '@repo/api-contracts';
import { createReconnectBackoff } from '@/shared/sync/retryBackoff';
import type { AnalyticsOutbox } from './analyticsOutbox';
import { parseRetryAfter } from '@/shared/sync/retryAfter';

export function createAnalyticsRuntime(input: {
  store: AnalyticsOutbox;
  owner: string;
  mode: 'local' | 'remote';
  authorized(): boolean;
  online(): boolean;
  consentEpoch?: () => string | null;
  beforeSend?(events: readonly ProductAnalyticsEvent[]): Promise<boolean>;
  send(
    events: readonly ProductAnalyticsEvent[],
    signal: AbortSignal,
  ): Promise<ProductAnalyticsAck>;
  subscribeResume?(listener: () => void): () => void;
  ownStore?: boolean;
}) {
  let running = false;
  let closed = false;
  let inFlight: Promise<void> | undefined;
  let again = false;
  let cancelRetry: (() => void) | undefined;
  const controller = new AbortController();
  const writes = new Set<Promise<unknown>>(); // Canonical in-flight disk writes, owned until close.
  const backoff = createReconnectBackoff();
  const allowed = () =>
    running &&
    !closed &&
    input.mode === 'remote' &&
    input.online() &&
    input.authorized();
  async function deliver(
    events: readonly ProductAnalyticsEvent[],
  ): Promise<void> {
    if (
      !allowed() ||
      (input.beforeSend && !(await input.beforeSend(events))) ||
      !allowed()
    )
      return;
    let ack: ProductAnalyticsAck;
    try {
      ack = ProductAnalyticsAckSchema.parse(
        await withRequestDeadline(controller.signal, (signal) =>
          input.send(events, signal),
        ),
      );
    } catch (error) {
      if (!allowed()) return;
      const status =
        error && typeof error === 'object' && 'status' in error
          ? error.status
          : null;
      // Isolate rejected protocol/schema records without throwing away the rest of the batch.
      if (status === 400 || status === 413 || status === 422) {
        if (events.length === 1)
          await input.store.quarantine(input.owner, [events[0]!.eventId]);
        else {
          const middle = Math.floor(events.length / 2);
          await deliver(events.slice(0, middle));
          await deliver(events.slice(middle));
        }
        return;
      }
      throw error;
    }
    if (!allowed()) return;
    const sentIds = new Set(events.map((event) => event.eventId));
    const answered = [
      ...ack.acceptedEventIds,
      ...ack.rejected.map((event) => event.eventId),
    ];
    if (
      answered.some((id) => !sentIds.has(id)) ||
      new Set(answered).size !== answered.length
    )
      throw new Error('ANALYTICS_INVALID_ACK');
    if (!answered.length) throw new Error('ANALYTICS_EMPTY_ACK');
    if (ack.rejected.length)
      await input.store.quarantine(
        input.owner,
        ack.rejected.map((event) => event.eventId),
      );
    await input.store.ack(input.owner, ack.acceptedEventIds);
    backoff.reset();
  }
  async function drain() {
    if (!allowed()) return;
    do {
      again = false;
      await input.store.prune(input.owner);
      while (allowed()) {
        const events = await input.store.readBatch(input.owner);
        if (!events.length || !allowed()) break;
        if (input.beforeSend && !(await input.beforeSend(events))) break;
        await deliver(events);
      }
    } while (again && allowed());
  }
  function flush(): Promise<void> {
    if (inFlight) {
      again = true;
      return inFlight;
    }
    // New facts and resume notifications cannot override an existing retry deadline.
    if (cancelRetry) return Promise.resolve();
    inFlight = drain()
      .catch((error: unknown) => {
        again = false;
        const status =
          error && typeof error === 'object' && 'status' in error
            ? error.status
            : null;
        if (allowed() && status !== 401 && status !== 403) {
          const retryAfterMs =
            error &&
            typeof error === 'object' &&
            'retryAfterMs' in error &&
            typeof error.retryAfterMs === 'number'
              ? error.retryAfterMs
              : error &&
                  typeof error === 'object' &&
                  'headers' in error &&
                  error.headers instanceof Headers
                ? (parseRetryAfter(
                    error.headers.get('retry-after'),
                    Date.now(),
                  ) ?? 0)
                : 0;
          cancelRetry = backoff.schedule(() => {
            cancelRetry = undefined;
            void flush();
          }, retryAfterMs);
        }
      })
      .finally(() => {
        inFlight = undefined;
        if (again && allowed() && !cancelRetry) void flush();
      });
    return inFlight;
  }
  return {
    start() {
      running = true;
      const stop = input.subscribeResume?.(() => {
        void flush();
      });
      void flush();
      return () => {
        running = false;
        stop?.();
        cancelRetry?.();
        controller.abort();
      };
    },
    capture(event: ProductAnalyticsEvent) {
      if (closed) return Promise.resolve('closed' as const);
      const epoch = input.consentEpoch?.();
      if (!epoch) return Promise.resolve('denied' as const);
      const write = input.store
        .append(input.owner, event, epoch)
        .then((result) => {
          if (running) void flush();
          return result;
        });
      writes.add(write);
      void write.finally(() => writes.delete(write)).catch(() => {});
      return write;
    },
    flush,
    async close() {
      running = false;
      closed = true;
      cancelRetry?.();
      controller.abort();
      await Promise.allSettled([...writes]);
      await inFlight;
      if (input.ownStore !== false) await input.store.close();
    },
  };
}
