import {
  QueryClient,
  QueryObserver,
  queryOptions,
} from '@tanstack/react-query';
import type { AgentSessionSummary } from '@repo/api-contracts';
import { refreshQueriesAfterWrite } from '@/shared/api/invalidateQueries';
import type { AgentModelCatalog } from '../application/agentSessionService';
import { agentQueryKeys } from './queryKeys';

/** QueryClient owns values (30s fresh/5min GC); this service owns only polling leases.
 * A unique owner/generation separates overlapping account/origin lifetimes.
 * One observer polls each acquired document at 3s active / 30s idle.
 */
export function createAgentMetadataQueries(
  client: QueryClient,
  source: {
    scope?(
      documentId: string,
      libraryId?: string,
    ): {
      key: string;
      libraryId?: string;
    };
    models(
      signal: AbortSignal,
      documentId?: string,
      libraryId?: string,
    ): Promise<AgentModelCatalog>;
    sessions(
      documentId: string,
      signal: AbortSignal,
      libraryId?: string,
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
    documentId: string;
    libraryId?: string;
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
  const scope = (documentId: string, libraryId?: string) =>
    source.scope?.(documentId, libraryId) ?? {
      key: libraryId
        ? JSON.stringify(['local', libraryId, documentId])
        : documentId,
      libraryId,
    };
  // Hooks supply library proof; imperative captures can also prove an unbound local document.
  function modelsOptions(
    documentId?: string,
    libraryId?: string,
    onDevice?: true,
  ) {
    const document = documentId ? scope(documentId, libraryId) : undefined;
    return queryOptions<
      AgentModelCatalog,
      Error,
      AgentModelCatalog,
      readonly unknown[]
    >({
      ...policy,
      queryKey: [
        ...agentQueryKeys.models(
          onDevice || document?.libraryId ? document?.key : undefined,
        ),
        owner,
        generation,
      ],
      queryFn: async ({ signal }) => {
        assertActive();
        signal.throwIfAborted();
        const result = await source.models(
          signal,
          documentId,
          document?.libraryId,
        );
        assertActive();
        signal.throwIfAborted();
        return result;
      },
    });
  }
  function sessionsOptions(documentId: string, libraryId?: string) {
    const document = scope(documentId, libraryId);
    return queryOptions<
      readonly AgentSessionSummary[],
      Error,
      readonly AgentSessionSummary[],
      readonly unknown[]
    >({
      ...policy,
      // This device answers for its own files, with a network or without one.
      ...(document.libraryId ? { networkMode: 'always' as const } : {}),
      queryKey: [...agentQueryKeys.sessions(document.key), owner, generation],
      queryFn: async ({ signal }) => {
        assertActive();
        signal.throwIfAborted();
        const result = await source.sessions(
          documentId,
          signal,
          document.libraryId,
        );
        assertActive();
        signal.throwIfAborted();
        return result;
      },
    });
  }
  const observerOptions = (documentId: string, libraryId?: string) => ({
    ...sessionsOptions(documentId, libraryId),
    // An agent on this device ends its work, or needs the person, with the window hidden too.
    refetchIntervalInBackground:
      scope(documentId, libraryId).libraryId !== undefined,
    refetchInterval: (query: {
      state: { data: readonly AgentSessionSummary[] | undefined };
    }) =>
      query.state.data?.some(
        (session) =>
          session.lastTurn?.status === 'queued' ||
          session.lastTurn?.status === 'running',
      ) ||
      [
        ...(entries.get(scope(documentId, libraryId).key)?.listeners ?? []),
      ].some((listener) => listener.active?.())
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
    models(documentId?: string, libraryId?: string, onDevice?: true) {
      assertActive();
      return client.fetchQuery(modelsOptions(documentId, libraryId, onDevice));
    },
    sessions(documentId: string, libraryId?: string) {
      assertActive();
      return client.fetchQuery(sessionsOptions(documentId, libraryId));
    },
    sessionsRevision(documentId: string, libraryId?: string) {
      return `${generation}:${client.getQueryState(sessionsOptions(documentId, libraryId).queryKey)?.dataUpdatedAt ?? 0}`;
    },
    observeSessions(
      documentId: string,
      notify: Listener['notify'],
      active?: () => boolean,
      libraryId?: string,
    ) {
      assertActive();
      // Capture library proof when acquiring the lease; future refreshes must not
      // follow whichever document happens to be foreground later.
      const document = scope(documentId, libraryId);
      libraryId = document.libraryId;
      const key = document.key;
      let entry = entries.get(key);
      const listener = { notify, active };
      if (!entry) {
        const observer = new QueryObserver(
          client,
          observerOptions(documentId, libraryId),
        );
        const created: Entry = {
          observer,
          listeners: new Set([listener]),
          stop() {},
          documentId,
          libraryId,
        };
        entry = created;
        entries.set(key, entry);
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
        if (!entry.listeners.size && entries.get(key) === entry) {
          entry.stop();
          entry.observer.destroy();
          entries.delete(key);
        }
      };
    },
    invalidateSessions(documentId: string, libraryId?: string) {
      if (disposed) return Promise.resolve();
      const filters = {
        queryKey: sessionsOptions(documentId, libraryId).queryKey,
        exact: true,
      };
      void client.cancelQueries(filters).catch(() => {});
      return client.invalidateQueries(filters);
    },
    invalidateModels() {
      if (disposed) return Promise.resolve();
      const current = generation;
      return refreshQueriesAfterWrite(client, {
        predicate: (query: { queryKey: readonly unknown[] }) =>
          owned(query) &&
          query.queryKey[1] === 'models' &&
          query.queryKey.at(-1) === current,
      });
    },
    clear() {
      if (disposed) return;
      const previous = generation++;
      for (const listener of ownerListeners) listener();
      // Attach readers to fresh empty queries before retiring the previous generation.
      for (const entry of entries.values()) {
        entry.observer.setOptions(
          observerOptions(entry.documentId, entry.libraryId),
        );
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
