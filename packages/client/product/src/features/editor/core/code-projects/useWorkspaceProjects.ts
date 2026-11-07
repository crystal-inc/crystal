import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import type { CodeProject } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import { getClientHost } from '@/platform';
import { getCurrentDoc } from '../engine/currentDoc';
import { useCodeProjectOptions } from '../queries/useCodeProjectOptions';
import { invalidateCodeProjectOptions } from '../queries/codeProjectQueries';
import { useOptionalWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { assertWorkspaceCanEdit } from '../workspace/workspaceEditAuthority';
import { connectGithubRepository } from './connectGithubRepository';
import { useCodeProjectOwnerId } from './useCodeProjectOwnerId';
import { useWorkspaceProjectImports } from './useWorkspaceProjectImports';
import {
  repositoryKey,
  sourceKey,
  type WorkspaceProjectSource,
} from './workspaceProjectSource';

export type WorkspaceProject = Readonly<
  Pick<
    CodeProject,
    'id' | 'name' | 'workspaceId' | 'directory' | 'repositoryUrl' | 'connected'
  >
>;
type ProjectScope = {
  readonly ownerId: string | null;
  readonly documentId: string;
  readonly document: WorkspaceDoc | null;
};
type ProjectAction =
  | { action: 'connect_folder'; directory: string }
  | { action: 'clone'; repositoryUrl: string }
  | { action: 'detach' | 'set_main'; projectId: string }
  | { action: 'pick' };

/** The existing device-local catalogue is shared by every chat in this document. */
export function useWorkspaceProjects(documentId: string): {
  projects: readonly WorkspaceProject[];
  ownerId: string | null;
  available: boolean;
  pending: boolean;
  error: string | null;
  connectFolder(directory: string): Promise<WorkspaceProject | undefined>;
  connectRepository?: (
    repositoryUrl: string,
  ) => Promise<WorkspaceProject | undefined>;
  pickProject(): Promise<void>;
  importing: readonly WorkspaceProjectSource[];
  enqueueImports(sources: readonly WorkspaceProjectSource[]): boolean;
  selectMain(projectId: string): Promise<void>;
  detach(projectId: string): Promise<void>;
  refresh(): Promise<void>;
} {
  const ownerId = useCodeProjectOwnerId();
  const document = useOptionalWorkspaceDoc();
  const authentication = useOptionalAuthServices()?.session;
  const host = getClientHost();
  const client = useQueryClient();
  const query = useCodeProjectOptions(documentId);
  const scope = useMemo(
    () => ({
      ownerId,
      documentId,
      document: document?.id === documentId ? document : null,
    }),
    [ownerId, documentId, document],
  );
  const { imports, enqueue } = useWorkspaceProjectImports(
    ownerId,
    scope.document,
  );
  const currentScope = useRef<{
    origin: ProjectScope;
    signal: AbortSignal;
  } | null>(null);
  // Native picker callbacks must observe committed ownership before the next user event.
  useLayoutEffect(() => {
    const lifetime = new AbortController();
    currentScope.current = { origin: scope, signal: lifetime.signal };
    return () => {
      currentScope.current = null;
      lifetime.abort();
    };
  }, [scope]);
  const available = ownerId !== null && !!host.localAi?.codeProject;
  const refresh = useCallback(async () => {
    if (ownerId !== null) await invalidateCodeProjectOptions(client, ownerId);
  }, [client, ownerId]);
  const mutationKey = ['workspace-project-action', ownerId, documentId];
  const pendingActions = useIsMutating({ mutationKey });
  const mutation = useMutation({
    mutationKey,
    mutationFn: async ({
      input,
      origin,
    }: {
      input: ProjectAction;
      origin: ProjectScope;
    }) => {
      const lifetime = currentScope.current;
      const isCurrent = () =>
        currentScope.current === lifetime &&
        (!origin.document || getCurrentDoc() === origin.document);
      if (lifetime?.origin !== origin || !isCurrent()) {
        if (input.action === 'connect_folder' || input.action === 'clone')
          throw new Error('The project connection was cancelled.');
        return;
      }
      if (!available || !host.localAi?.codeProject)
        throw new Error('Local projects are unavailable.');
      if (input.action === 'clone') {
        const repositories = host.localAi.repositories;
        if (!origin.document || !authentication || !repositories)
          throw new Error('GitHub repository import is unavailable.');
        const project = await connectGithubRepository({
          document: origin.document,
          authentication,
          client,
          host: repositories,
          repositoryUrl: input.repositoryUrl,
          signal: lifetime.signal,
        });
        if (isCurrent()) await refresh();
        return project;
      }
      let request: Exclude<ProjectAction, { action: 'pick' | 'clone' }>;
      if (input.action === 'pick') {
        const result = await host.files.pickFiles({
          kind: 'directory',
          selection: 'single',
        });
        if (!isCurrent() || result.status === 'cancelled') return;
        if (result.status === 'failed')
          throw new Error('The project folder could not be selected.');
        const folder = result.files[0];
        if (folder?.kind !== 'directory' || !folder.localReference)
          throw new Error('Local project folders are unavailable.');
        request = {
          action: 'connect_folder',
          directory: folder.localReference.path,
        };
      } else request = input;
      if (!isCurrent()) return;
      if (
        (request.action === 'connect_folder' ||
          request.action === 'set_main') &&
        origin.document
      )
        assertWorkspaceCanEdit(origin.document);
      const result = await host.localAi.codeProject(
        documentId,
        request,
        crypto.randomUUID(),
      );
      if (
        request.action === 'connect_folder' &&
        (!('project' in result) || result.project.status !== 'ready')
      )
        throw new Error('The project folder could not be connected.');
      if (request.action === 'set_main' && !('project' in result))
        throw new Error('The main project could not be changed.');
      await refresh();
      return 'project' in result ? result.project : undefined;
    },
  });
  const run = (input: ProjectAction) =>
    mutation.mutateAsync({ input, origin: scope });
  const lastAction = mutation.variables?.input.action;
  const mutationError =
    mutation.variables?.origin === scope &&
    (lastAction === 'pick' ||
      lastAction === 'detach' ||
      lastAction === 'set_main')
      ? mutation.error
      : null;
  const projects = available
    ? (query.data ?? []).filter((project) => project.workspaceId === documentId)
    : [];
  const registered = new Set(
    projects.flatMap(({ directory, repositoryUrl }) => [
      `folder:${directory}`,
      ...(repositoryUrl ? [repositoryKey(repositoryUrl)] : []),
    ]),
  );
  return {
    projects,
    importing: imports.filter((source) => !registered.has(sourceKey(source))),
    enqueueImports: enqueue,
    ownerId,
    available,
    pending: available && (query.isFetching || pendingActions > 0),
    error: (mutationError ?? query.error)?.message ?? null,
    connectFolder: (directory) => run({ action: 'connect_folder', directory }),
    connectRepository:
      available &&
      scope.document &&
      authentication &&
      host.localAi?.repositories
        ? (repositoryUrl) => run({ action: 'clone', repositoryUrl })
        : undefined,
    pickProject: async () => {
      await run({ action: 'pick' });
    },
    selectMain: async (projectId) => {
      await run({ action: 'set_main', projectId });
    },
    detach: async (projectId) => {
      await run({ action: 'detach', projectId });
    },
    refresh,
  };
}
