import type {
  AgentSessionStreamItem,
  AgentSessionsStreamItem,
} from '@repo/api-contracts';

/** Script each root at the fake network boundary while exercising the production batch transport. */
export function fakeAgentEventsMany(
  open: (
    input: { sessionId: string; sinceSeq: number },
    options: { signal: AbortSignal },
  ) => Promise<AsyncIterable<AgentSessionStreamItem>>,
) {
  return async (
    {
      sessions,
    }: { sessions: readonly { sessionId: string; sinceSeq: number }[] },
    options: { signal: AbortSignal },
  ): Promise<AsyncIterable<AgentSessionsStreamItem>> => {
    const readers = await Promise.all(
      sessions.map(async (input) => ({
        sessionId: input.sessionId,
        iterator: (await open(input, options))[Symbol.asyncIterator](),
      })),
    );
    return (async function* () {
      const pending = new Map(
        readers.map((reader) => [
          reader,
          reader.iterator.next().then((next) => ({ reader, next })),
        ]),
      );
      try {
        while (pending.size && !options.signal.aborted) {
          const { reader, next } = await Promise.race(pending.values());
          if (next.done) {
            pending.delete(reader);
            continue;
          }
          yield {
            kind: 'event',
            sessionId: reader.sessionId,
            item: next.value,
          };
          pending.set(
            reader,
            reader.iterator.next().then((next) => ({ reader, next })),
          );
        }
      } finally {
        for (const reader of readers)
          void reader.iterator.return?.().catch(() => undefined);
      }
    })();
  };
}
