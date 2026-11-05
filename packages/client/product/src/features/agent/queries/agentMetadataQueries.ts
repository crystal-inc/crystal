import {
  QueryClient,
  QueryObserver,
  queryOptions,
} from '@tanstack/react-query';
import type { AgentSessionSummary } from '@repo/api-contracts';
import type { AgentModelCatalog } from '../application/agentSessionService';
import { agentQueryKeys } from './queryKeys';

/** QueryClient owns values (30s fresh/5min GC); this service owns only polling leases.
 * A unique owner/generation separates overlapping account/origin lifetimes.
 * One observer polls each acquired document at 3s active / 30s idle.
 */
export function createAgentMetadataQueries(
  client: QueryClient,
  source: {
    models(signal: AbortSignal): Promise<AgentModelCatalog>;
    sessions(
      documentId: string,
      signal: AbortSignal,
    ): Promise<readonly AgentSessionSummary[]>;
  },
) {
  const owner = crypto.randomUUID();
  let generation = 0;
  let disposed = false;
  type Listener = {
    notify(sessions: readonly AgentSessionSummary[] | undefined): void;
    active?(): boolean;
  };
  type Entry = {
    observer: QueryObserver<readonly AgentSessionSummary[]>;
    listeners: Set<Listener>;
    stop(): void;
  };
  const entries = new Map<string, Entry>();
  const ownerListeners = new Set<() => void>();
  const policy = {
    staleTime: 30_000,
    gcTime: 5 * 60_000,
    retry: false as const,
  };
  const assertActive = () => {
    if (disposed) throw new Error('Agent metadata reader retired.');
  };
  function modelsOptions() {
    return queryOptions<
      AgentModelCatalog,
      Error,
      AgentModelCatalog,
      readonly unknown[]
    >({
      ...policy,
      queryKey: [...agentQueryKeys.models(), owner, generation],
      queryFn: async ({ signal }) => {
        assertActive();
        signal.throwIfAborted();
        const result = await source.models(signal);
        assertActive();
        signal.throwIfAborted();
        return result;
      },
    });
  }
  function sessionsOptions(documentId: string) {
    return queryOptions<
      readonly AgentSessionSummary[],
      Error,
      readonly AgentSessionSummary[],
      readonly unknown[]
    >({
      ...policy,
      queryKey: [...agentQueryKeys.sessions(documentId), owner, generation],
      queryFn: async ({ signal }) => {
        assertActive();
        signal.throwIfAborted();
        const result = await source.sessions(documentId, signal);
        assertActive();
        signal.throwIfAborted();
        return result;
      },
    });
  }
  const observerOptions = (documentId: string) => ({
    ...sessionsOptions(documentId),
    refetchInterval: (query: {
      state: { data: readonly AgentSessionSummary[] | undefined };
    }) =>
      query.state.data?.some(
        (session) =>
          session.lastTurn?.status === 'queued' ||
          session.lastTurn?.status === 'running',
      ) ||
      [...(entries.get(documentId)?.listeners ?? [])].some((listener) =>
        listener.active?.(),
      )
        ? 3000
        : 30000,
  });
  const owned = (query: { queryKey: readonly unknown[] }) =>
    query.queryKey.at(-2) === owner;
  return {
    client,
    subscribeOwner(listener: () => void) {
      ownerListeners.add(listener);
      return () => {
        ownerListeners.delete(listener);
      };
    },
    ownerRevision: () => generation,
    modelsOptions,
    sessionsOptions,
    models() {
      assertActive();
      return client.fetchQuery(modelsOptions());
    },
    sessions(documentId: string) {
      assertActive();
      return client.fetchQuery(sessionsOptions(documentId));
    },
    sessionsRevision(documentId: string) {
      return `${generation}:${client.getQueryState(sessionsOptions(documentId).queryKey)?.dataUpdatedAt ?? 0}`;
    },
    observeSessions(
      documentId: string,
      notify: Listener['notify'],
      active?: () => boolean,
    ) {
      assertActive();
      let entry = entries.get(documentId);
      const listener = { notify, active };
      if (!entry) {
        const observer = new QueryObserver(client, observerOptions(documentId));
        const created: Entry = {
          observer,
          listeners: new Set([listener]),
          stop() {},
        };
        entry = created;
        entries.set(documentId, entry);
        created.stop = observer.subscribe((result) => {
          if (result.data === undefined) return;
          for (const reader of created.listeners) reader.notify(result.data);
        });
      } else entry.listeners.add(listener);
      const current = entry.observer.getCurrentResult().data;
      if (current !== undefined) notify(current);
      let released = false;
      return () => {
        if (released) return;
        released = true;
        entry.listeners.delete(listener);
        if (!entry.listeners.size && entries.get(documentId) === entry) {
          entry.stop();
          entry.observer.destroy();
          entries.delete(documentId);
        }
      };
    },
    invalidateSessions(documentId: string) {
      if (disposed) return Promise.resolve();
      const filters = {
        queryKey: sessionsOptions(documentId).queryKey,
        exact: true,
      };
      void client.cancelQueries(filters).catch(() => {});
      return client.invalidateQueries(filters);
    },
    invalidateModels() {
      if (disposed) return Promise.resolve();
      const filters = { queryKey: modelsOptions().queryKey, exact: true };
      void client.cancelQueries(filters).catch(() => {});
      return client.invalidateQueries(filters);
    },
    clear() {
      if (disposed) return;
      const previous = generation++;
      for (const listener of ownerListeners) listener();
      // Attach readers to fresh empty queries before retiring the previous generation.
      for (const [documentId, entry] of entries) {
        entry.observer.setOptions(observerOptions(documentId));
        for (const reader of entry.listeners) reader.notify(undefined);
      }
      client.removeQueries({
        predicate: (query) =>
          owned(query) && query.queryKey.at(-1) === previous,
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of entries.values()) {
        entry.stop();
        entry.observer.destroy();
        entry.listeners.clear();
      }
      entries.clear();
      ownerListeners.clear();
      client.removeQueries({ predicate: owned });
    },
  };
}
