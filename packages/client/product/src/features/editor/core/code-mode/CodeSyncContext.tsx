import { createContext, use, useMemo, type ReactNode } from 'react';
import {
  QueryClientContext,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import {
  codeSyncDesignKey,
  type CodeProjectLocalInput,
  type CodeSyncDesign,
  type CodeSyncListResult,
  type CodeSyncTarget,
} from '@repo/api-contracts';
import {
  codeSyncNodeFingerprint,
  codeSyncTokenFingerprint,
  crystalNodeFromBaseNode,
} from '@repo/crystal-format';
import { parseTokenId } from '@repo/engine/tokens';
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

export function useCodeSyncDocument() {
  return use(Context);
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
  const projects = useQuery({
    ...codeProjectOptions(ownerId, document.id, host, {
      mode: 'workspace',
      scopeKey: scope.scopeKey,
      binding: scope.binding,
      ready: scope.ready,
    }),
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
  const mappings = useQuery({
    queryKey: key,
    networkMode: 'always',
    enabled: active && scope.ready && !!scope.binding && !!attachment,
    refetchOnMount: 'always',
    refetchOnWindowFocus: 'always',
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
        const fingerprint = currentDesignFingerprint(document, mutation.design);
        if (fingerprint === null)
          throw new Error('The design object is no longer available.');
        request = {
          action: mutation.action,
          projectId: attachment,
          design: mutation.design,
          designFingerprint: fingerprint,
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
      {active && service && ownerId && scope.ready && scope.binding ? (
        <AgentCodeSyncChanges
          key={JSON.stringify(family)}
          subscribe={(notify) =>
            service.subscribeProjectChanges(document.id, notify)
          }
          invalidate={invalidate}
        />
      ) : null}
      {children}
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

function currentDesignFingerprint(
  document: WorkspaceDoc,
  design: CodeSyncDesign,
) {
  if (design.kind === 'token') {
    const located = document.tokenStore.getToken(parseTokenId(design.tokenId));
    return located ? codeSyncTokenFingerprint(located) : null;
  }
  const graph = document.getPage(design.pageId)?.sceneGraph;
  const node = graph?.getNode(design.nodeId);
  return graph && node
    ? codeSyncNodeFingerprint(
        crystalNodeFromBaseNode(node, design.pageId),
        (parent) =>
          graph
            .getChildren(parent.id)
            .map((child) => crystalNodeFromBaseNode(child, design.pageId)),
      )
    : null;
}
