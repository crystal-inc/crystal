import { ORPCError } from '@orpc/client';
import { nextUntilAborted } from '@repo/shared';
import type {
  AgentSessionStreamItem,
  AgentSessionsStreamItem,
} from '@repo/api-contracts';

export const MAX_AGENT_EVENT_READERS = 200;
export const MAX_AGENT_EVENT_QUEUE = 512;
/** UTF-16 characters across every queued reader, owned and released by this transport. */
export const MAX_AGENT_EVENT_QUEUE_CHARS = 4 * 1024 * 1024;

interface EventRequest {
  readonly api: object;
  readonly eventScope?: string;
  readonly signal?: AbortSignal;
}
export function sameAgentEventSource(
  first: EventRequest,
  second: EventRequest,
) {
  return (
    first.signal === second.signal &&
    (second.eventScope !== undefined
      ? first.eventScope === second.eventScope
      : first.eventScope === undefined && first.api === second.api)
  );
}

interface QueuedItem {
  readonly item: AgentSessionStreamItem;
  readonly chars: number;
}
interface Reader {
  readonly sessionId: string;
  cursor: number;
  readonly queue: QueuedItem[];
  closed: boolean;
  error?: unknown;
  waiting?: {
    resolve(value: IteratorResult<AgentSessionStreamItem>): void;
    reject(error: unknown): void;
  };
  release(): void;
}
interface Group<Request> {
  readonly request: Request;
  readonly readers: Set<Reader>;
  scheduled: boolean;
  source: AbortController | null;
  iterator: AsyncIterator<AgentSessionsStreamItem> | null;
  release(): void;
}

/** Active readers and bounded delivery queues, never a history cache. One source per immutable origin/account. */
export function createAgentEventTransport<Request extends EventRequest>(input: {
  openBatch(
    request: Request,
    sessions: readonly { sessionId: string; sinceSeq: number }[],
    signal: AbortSignal,
  ): Promise<AsyncIterable<AgentSessionsStreamItem>>;
}) {
  const groups = new Set<Group<Request>>();
  let disposed = false;
  let readerCount = 0;
  let queuedChars = 0;
  const stopSource = (group: Group<Request>) => {
    group.source?.abort();
    group.source = null;
    void group.iterator?.return?.().catch(() => undefined);
    group.iterator = null;
  };
  const clearQueue = (reader: Reader) => {
    for (const item of reader.queue) queuedChars -= item.chars;
    reader.queue.length = 0;
  };
  const remove = (
    group: Group<Request>,
    reader: Reader,
    error?: unknown,
    updateInterest = true,
  ) => {
    if (reader.closed) return;
    reader.closed = true;
    reader.error = error;
    reader.release();
    clearQueue(reader);
    group.readers.delete(reader);
    readerCount--;
    if (error !== undefined) reader.waiting?.reject(error);
    else reader.waiting?.resolve({ done: true, value: undefined });
    delete reader.waiting;
    if (!group.readers.size) {
      stopSource(group);
      group.release();
      groups.delete(group);
    } else if (updateInterest) schedule(group);
  };
  const closeGroup = (group: Group<Request>, error?: unknown) => {
    stopSource(group);
    for (const reader of [...group.readers]) remove(group, reader, error);
  };
  const deliver = (
    group: Group<Request>,
    sessionId: string,
    item: AgentSessionStreamItem,
  ) => {
    let chars: number | undefined;
    for (const reader of [...group.readers]) {
      if (reader.sessionId !== sessionId) continue;
      const durable = !('kind' in item) && item.payload.kind !== 'stream.ready';
      if (durable && item.seq <= reader.cursor) continue;
      if (reader.waiting) {
        reader.waiting.resolve({ done: false, value: item });
        delete reader.waiting;
      } else {
        chars ??= JSON.stringify(item).length;
        if (
          reader.queue.length >= MAX_AGENT_EVENT_QUEUE ||
          queuedChars + chars > MAX_AGENT_EVENT_QUEUE_CHARS
        ) {
          remove(
            group,
            reader,
            new Error('Agent event reader exceeded its delivery queue.'),
          );
          continue;
        }
        reader.queue.push({ item, chars });
        queuedChars += chars;
      }
      if (durable) reader.cursor = item.seq;
    }
  };
  function schedule(group: Group<Request>) {
    if (group.scheduled) return;
    group.scheduled = true;
    queueMicrotask(() => {
      group.scheduled = false;
      if (disposed || !groups.has(group) || !group.readers.size) return;
      stopSource(group);
      const source = new AbortController();
      group.source = source;
      const cursors = new Map<string, number>();
      for (const reader of group.readers)
        cursors.set(
          reader.sessionId,
          Math.min(
            cursors.get(reader.sessionId) ?? reader.cursor,
            reader.cursor,
          ),
        );
      const sessions = [...cursors].map(([sessionId, sinceSeq]) => ({
        sessionId,
        sinceSeq,
      }));
      void (async () => {
        const stream = await input.openBatch(
          group.request,
          sessions,
          source.signal,
        );
        const iterator = stream[Symbol.asyncIterator]();
        if (source.signal.aborted || group.source !== source) {
          void iterator.return?.().catch(() => undefined);
          return;
        }
        group.iterator = iterator;
        while (!source.signal.aborted && group.source === source) {
          const next = await nextUntilAborted(iterator, source.signal);
          if (source.signal.aborted || group.source !== source) return;
          if (next.done) throw new Error('Agent batch event stream ended.');
          const frame = next.value;
          if (frame.kind === 'error') {
            for (const reader of [...group.readers])
              if (reader.sessionId === frame.sessionId)
                remove(group, reader, new ORPCError(frame.code), false);
          } else deliver(group, frame.sessionId, frame.item);
        }
      })().catch((error: unknown) => {
        if (!source.signal.aborted && group.source === source)
          closeGroup(group, error);
      });
    });
  }
  const clear = () => {
    for (const group of [...groups]) closeGroup(group);
  };
  return {
    open(
      request: Request,
      sessionId: string,
      sinceSeq: number,
      signal: AbortSignal,
    ): Promise<AsyncIterable<AgentSessionStreamItem>> {
      if (disposed)
        return Promise.reject(new Error('Agent event transport disposed.'));
      request.signal?.throwIfAborted();
      signal.throwIfAborted();
      if (readerCount >= MAX_AGENT_EVENT_READERS)
        return Promise.reject(new Error('Too many agent event readers.'));
      let group = [...groups].find(({ request: existing }) =>
        sameAgentEventSource(existing, request),
      );
      if (!group) {
        const abort = () => closeGroup(created);
        const created: Group<Request> = {
          request,
          readers: new Set(),
          scheduled: false,
          source: null,
          iterator: null,
          release: () => request.signal?.removeEventListener('abort', abort),
        };
        request.signal?.addEventListener('abort', abort, { once: true });
        groups.add(created);
        group = created;
      }
      const owner = group;
      const abort = () => remove(owner, reader);
      const reader: Reader = {
        sessionId,
        cursor: sinceSeq,
        queue: [],
        closed: false,
        release: () => signal.removeEventListener('abort', abort),
      };
      signal.addEventListener('abort', abort, { once: true });
      group.readers.add(reader);
      readerCount++;
      schedule(group);
      const iterator: AsyncIterableIterator<AgentSessionStreamItem> = {
        [Symbol.asyncIterator]() {
          return this;
        },
        next() {
          if (reader.error !== undefined) return Promise.reject(reader.error);
          if (reader.closed)
            return Promise.resolve({ done: true, value: undefined });
          const queued = reader.queue.shift();
          if (queued) {
            queuedChars -= queued.chars;
            return Promise.resolve({ done: false, value: queued.item });
          }
          return new Promise((resolve, reject) => {
            reader.waiting = { resolve, reject };
          });
        },
        return() {
          remove(owner, reader);
          return Promise.resolve({ done: true, value: undefined });
        },
      };
      return Promise.resolve(iterator);
    },
    clear,
    dispose() {
      disposed = true;
      clear();
    },
  };
}
