import { useQuery } from '@tanstack/react-query';
import type { CodeProjectScopeBinding } from '@repo/api-contracts';
import type { WorkspaceId } from '@repo/workspace';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import { hostedAgentLibraryId } from '@/features/agent/local/localAgentDocuments';
import { getWorkspaceDocumentRef } from '@/features/workspace-runtime/workspaceDocumentReferences';
import {
  catalogHoldsDocument,
  useOptionalWorkspaceCatalog,
  useWorkspaceCatalogState,
} from '@/features/workspace-catalog/context/WorkspaceCatalogContext';
import { workspaceCatalogQueryKeys } from '@/features/workspace-catalog/queries/queryKeys';
import { getClientHost } from '@/platform';
import {
  useOptionalWorkspaceDoc,
  useOptionalWorkspaceDocumentBinding,
} from '../workspace/WorkspaceDocContext';
import { useCodeProjectOwnerId } from './useCodeProjectOwnerId';

/** Project membership comes from the account's catalogue, never from the canvas or agent. */
export function useCodeProjectScope(documentId: string) {
  const host = getClientHost().localAi;
  const ownerId = useCodeProjectOwnerId();
  const session = useOptionalAuthServices()?.session;
  const account = session?.getSnapshot();
  const catalog = useOptionalWorkspaceCatalog();
  const acquisition = useWorkspaceCatalogState();
  const document = useOptionalWorkspaceDoc();
  const ref =
    useOptionalWorkspaceDocumentBinding()?.ref ??
    (document && getWorkspaceDocumentRef(document));
  const supported = !!host?.bindCodeProjectScope;
  const trusted =
    supported &&
    ref?.workspaceId === documentId &&
    catalog?.origin &&
    ownerId !== null &&
    account?.status === 'authenticated' &&
    account.principal.userId === ownerId &&
    ref.origin.accountId === ownerId &&
    catalog.identity.userId === ownerId &&
    catalogHoldsDocument(catalog.origin, ref);
  const registration = useQuery({
    ...catalog?.queryOptions,
    queryKey: [
      ...workspaceCatalogQueryKeys.all,
      'code-project-scope',
      catalog?.scopeKey,
      ownerId,
      account?.status === 'authenticated' ? account.principal.sessionId : null,
      ref?.origin,
      documentId,
    ],
    enabled: !!trusted,
    refetchOnMount: 'always',
    retry: (count, error) =>
      count < 3 && error.message === 'LOCAL_AI_UNAUTHORIZED',
    queryFn: async ({ signal }) => {
      const active = session?.getSnapshot();
      if (
        !trusted ||
        active?.status !== 'authenticated' ||
        active.principal.userId !== ownerId
      )
        throw new Error('The project account is unavailable.');
      const workspace = await catalog.catalog
        .getWorkspace(documentId as WorkspaceId)
        .catch(() => null);
      signal.throwIfAborted();
      const current = session?.getSnapshot();
      if (
        current?.status !== 'authenticated' ||
        current.principal.userId !== active.principal.userId ||
        current.principal.sessionId !== active.principal.sessionId
      )
        throw new Error('The project account changed.');
      const origin = ref.origin;
      const storageOrigin =
        origin.kind === 'hosted'
          ? JSON.stringify(['hosted', hostedAgentLibraryId(origin.endpoint)])
          : JSON.stringify(['local', origin.libraryId]);
      const scope: CodeProjectScopeBinding['scope'] =
        !workspace ||
        workspace.id !== documentId ||
        workspace.trashedAt !== null
          ? 'unavailable'
          : workspace.location.kind === 'project'
            ? {
                origin: storageOrigin,
                teamId: workspace.location.teamId,
                projectId: workspace.location.projectId,
              }
            : null;
      await host!.bindCodeProjectScope!(
        documentId,
        ownerId,
        { origin: storageOrigin, scope },
        signal,
      );
      if (scope === 'unavailable')
        throw new Error(
          'This document is unavailable in the project catalogue.',
        );
      return {
        key: JSON.stringify([scope, ref.origin]),
        binding: {
          origin: storageOrigin,
          scope,
        } satisfies CodeProjectScopeBinding,
      };
    },
  });
  return {
    ready: !supported || (!!trusted && registration.isSuccess),
    pending:
      supported &&
      !registration.isSuccess &&
      !registration.isError &&
      (acquisition?.status === 'loading' || !!trusted),
    error: supported
      ? (registration.error?.message ??
        (!trusted && acquisition?.status !== 'loading'
          ? 'The project catalogue is unavailable.'
          : null))
      : null,
    scopeKey: supported ? registration.data?.key : undefined,
    binding: supported ? registration.data?.binding : undefined,
  };
}
