import { createContext, use, useMemo, type ReactNode } from 'react';
import {
  focusManager,
  QueryClientContext,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  codeSyncDesignKey,
  type CodeProjectLocalInput,
  type CodeProjectLocalResult,
  type CodeSyncDesign,
  type CodeSyncListResult,
  type CodeSyncTarget,
} from '@repo/api-contracts';
import { useMountEffect } from '@repo/shared/react';
import type { WorkspaceDoc } from '@repo/workspace';
import { useOptionalAgentSessionService } from '@/features/agent/context/AgentSessionContext';
import { getClientHost } from '@/platform';
import type { LocalAiHost } from '@/platform/ClientHost';
import { useCodeProjectOwnerId } from '../code-projects/useCodeProjectOwnerId';
import { useCodeProjectScope } from '../code-projects/useCodeProjectScope';
import {
  codeProjectOptions,
  codeProjectQueryKey,
} from '../queries/codeProjectQueries';
import { assertWorkspaceCanEdit } from '../workspace/workspaceEditAuthority';
import {
  observeCodeSyncDesigns,
  readCodeSyncDesign,
} from './codeSyncDesignObservation';

type SyncEntry = CodeSyncListResult['sync'][number];
type Mutation = { design: CodeSyncDesign } & (
  | {
      action: 'save_sync';
      target: Pick<
        CodeSyncTarget,
        'targetId' | 'location' | 'files' | 'verification'
      >;
    }
  | { action: 'remove_sync'; targetId: string }
);
type CodeSyncContext = {
  documentId: string;
  entries: ReadonlyMap<string, SyncEntry>;
  mutate(input: Mutation): Promise<void>;
};

const Context = createContext<CodeSyncContext | null>(null);
const StatusesReady = createContext(true);

export function useCodeSyncDocument() {
  return use(Context);
}

export function useCodeSyncStatusesReady() {
  return use(StatusesReady);
}
export function CodeSyncProvider({
  document,
  active,
  children,
}: {
  document: WorkspaceDoc;
  active: boolean;
  children: ReactNode;
}) {
  const queryClient = use(QueryClientContext);
  const host = getClientHost().localAi;
  if (!queryClient || !host?.codeProject || !host.bindCodeProjectScope)
    return children;
  return (
    <CodeSyncConnection document={document} active={active} host={host}>
      {children}
    </CodeSyncConnection>
  );
}

function CodeSyncConnection({
  document,
  active,
  host,
  children,
}: {
  document: WorkspaceDoc;
  active: boolean;
  host: LocalAiHost;
  children: ReactNode;
}) {
  const ownerId = useCodeProjectOwnerId();
  const scope = useCodeProjectScope(document.id);
  const client = useQueryClient();
  const service = useOptionalAgentSessionService();
  const projectOptions = codeProjectOptions(ownerId, document.id, host, {
    mode: 'workspace',
    scopeKey: scope.scopeKey,
    binding: scope.binding,
    ready: scope.ready,
  });
  const projects = useQuery({
    ...projectOptions,
    networkMode: 'always',
    enabled: active && ownerId !== null && scope.ready && !!scope.binding,
  });
  const connected = projects.data?.find(
    (project) =>
      project.connected &&
      !project.legacyConnection &&
      project.workspaceId === document.id,
  );
  const attachment = connected?.id;
  const family = useMemo(
    () =>
      [
        ...codeProjectQueryKey(ownerId),
        'sync',
        document.id,
        scope.scopeKey,
      ] as const,
    [ownerId, document.id, scope.scopeKey],
  );
  const key = [...family, attachment] as const;
  async function replaceMappings(
    result: CodeProjectLocalResult,
    signal: AbortSignal,
  ) {
    if (signal.aborted) return;
    if (!('sync' in result)) throw new Error('Code mappings are unavailable.');
    await client.cancelQueries({ queryKey: key, exact: true });
    if (!signal.aborted) client.setQueryData(key, result.sync);
  }
  const mappings = useQuery<CodeSyncListResult['sync']>({
    queryKey: key,
    networkMode: 'always',
    enabled: active && scope.ready && !!scope.binding && !!attachment,
    staleTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: (query) => query.state.data?.length === 0,
    refetchInterval: (query) =>
      query.state.data?.length || query.state.status === 'error'
        ? 2_000
        : false,
    retry: false,
    queryFn: async ({ signal }) => {
      const result = await host.codeProject!(
        document.id,
        { action: 'list_sync', projectId: attachment! },
        crypto.randomUUID(),
        signal,
        scope.binding,
      );
      if (!('sync' in result))
        throw new Error('Code mappings are unavailable.');
      return result.sync;
    },
  });
  const invalidate = async () => {
    await client.cancelQueries({ queryKey: family });
    await client.invalidateQueries({ queryKey: family });
  };
  const { mutateAsync } = useMutation({
    networkMode: 'always',
    mutationFn: async (mutation: Mutation) => {
      if (!attachment || !scope.binding || !scope.ready)
        throw new Error('The code connection changed.');
      assertWorkspaceCanEdit(document);
      let request: CodeProjectLocalInput;
      if (mutation.action === 'remove_sync')
        request = { ...mutation, projectId: attachment };
      else {
        const observation = readCodeSyncDesign(document, mutation.design);
        if (observation.designFingerprint === null)
          throw new Error('The design object is no longer available.');
        request = {
          action: mutation.action,
          projectId: attachment,
          ...observation,
          designFingerprint: observation.designFingerprint,
          ...mutation.target,
        };
      }
      const result = await host.codeProject!(
        document.id,
        request,
        crypto.randomUUID(),
        undefined,
        scope.binding,
      );
      if (!('targets' in result))
        throw new Error('The code mapping could not be updated.');
      await invalidate();
    },
  });
  const entries = useMemo(
    () =>
      new Map(
        mappings.data?.map((entry) => [codeSyncDesignKey(entry.design), entry]),
      ),
    [mappings.data],
  );
  const observedDesigns = JSON.stringify(
    [...entries.values()].map(({ design }) => design),
  );
  const statusesReady =
    !active ||
    ownerId === null ||
    (scope.ready &&
      !!scope.binding &&
      projects.data !== undefined &&
      (!attachment || mappings.data !== undefined));
  return (
    <Context
      value={
        active && scope.ready && scope.binding && attachment
          ? {
              documentId: document.id,
              entries,
              mutate: mutateAsync,
            }
          : null
      }
    >
      {active &&
      scope.ready &&
      scope.binding &&
      attachment &&
      entries.size > 0 ? (
        <CodeSyncDesignChanges
          key={JSON.stringify([key, observedDesigns])}
          document={document}
          designs={[...entries.values()].map(({ design }) => design)}
          refresh={async (signal) => {
            const result = await host.codeProject!(
              document.id,
              { action: 'list_sync', projectId: attachment, reconcile: true },
              crypto.randomUUID(),
              signal,
              scope.binding,
            );
            await replaceMappings(result, signal);
          }}
          publish={async (observations, signal) => {
            const result = await host.codeProject!(
              document.id,
              { action: 'observe_sync', projectId: attachment, observations },
              crypto.randomUUID(),
              signal,
              scope.binding,
            );
            await replaceMappings(result, signal);
          }}
        />
      ) : null}
      {active && service && ownerId && scope.ready && scope.binding ? (
        <AgentCodeSyncChanges
          key={JSON.stringify(family)}
          subscribe={(notify) =>
            service.subscribeProjectChanges(document.id, notify)
          }
          invalidate={async () => {
            const queryKey = projectOptions.queryKey;
            await client.cancelQueries({ queryKey, exact: true });
            await Promise.all([
              invalidate(),
              client.invalidateQueries({ queryKey, exact: true }),
            ]);
          }}
        />
      ) : null}
      <StatusesReady value={statusesReady}>{children}</StatusesReady>
    </Context>
  );
}

function AgentCodeSyncChanges({
  subscribe,
  invalidate,
}: {
  subscribe(notify: () => void): () => void;
  invalidate(): Promise<void>;
}) {
  useMountEffect(() =>
    subscribe(() => {
      void invalidate().catch(() => undefined);
    }),
  );
  return null;
}

function CodeSyncDesignChanges({
  document,
  designs,
  refresh,
  publish,
}: {
  document: WorkspaceDoc;
  designs: readonly CodeSyncDesign[];
  refresh(signal: AbortSignal): Promise<void>;
  publish(
    observations: Extract<
      CodeProjectLocalInput,
      { action: 'observe_sync' }
    >['observations'],
    signal: AbortSignal,
  ): Promise<void>;
}) {
  useMountEffect(() => {
    const lifetime = new AbortController();
    type Change = Parameters<typeof publish>[0][number];
    const pending = new Map<string, Change>();
    let retry: ReturnType<typeof setTimeout> | undefined;
    let sending = false;

    async function flush() {
      if (sending || lifetime.signal.aborted) return;
      sending = true;
      try {
        while (pending.size > 0 && !lifetime.signal.aborted) {
          const batch = [...pending.entries()].slice(0, 128);
          await publish(
            batch.map(([, change]) => change),
            lifetime.signal,
          );
          for (const [key, sent] of batch)
            if (pending.get(key) === sent) pending.delete(key);
        }
      } catch {
        if (!lifetime.signal.aborted)
          retry = setTimeout(() => void flush(), 2_000);
      } finally {
        sending = false;
      }
    }

    function resume() {
      void refresh(lifetime.signal).catch(() => undefined);
      if (pending.size > 0) void flush();
    }

    const stop = observeCodeSyncDesigns(document, designs, (changes) => {
      for (const change of changes)
        pending.set(codeSyncDesignKey(change.design), change);
      clearTimeout(retry);
      void flush();
    });
    const stopFocus = focusManager.subscribe((focused) => {
      if (focused) resume();
    });
    resume();
    return () => {
      lifetime.abort();
      clearTimeout(retry);
      stopFocus();
      stop();
    };
  });
  return null;
}
