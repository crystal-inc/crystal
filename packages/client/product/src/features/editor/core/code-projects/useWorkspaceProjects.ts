import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { CodeProject, CodeProjectScopeBinding } from '@repo/api-contracts';
import type { WorkspaceDoc } from '@repo/workspace';
import { getClientHost } from '@/platform';
import { getCurrentDoc } from '../engine/currentDoc';
import {
  codeProjectOptions,
  invalidateCodeProjectOptions,
  type LocalWorkspaceProject,
} from '../queries/codeProjectQueries';
import { useOptionalWorkspaceDoc } from '../workspace/WorkspaceDocContext';
import { assertWorkspaceCanEdit } from '../workspace/workspaceEditAuthority';
import { useCodeProjectOwnerId } from './useCodeProjectOwnerId';
import { useCodeProjectScope } from './useCodeProjectScope';
import { useWorkspaceProjectImports } from './useWorkspaceProjectImports';
import { type WorkspaceProjectFolder } from './workspaceProjectSource';

export type WorkspaceProject = Readonly<
  Pick<
    CodeProject,
    'id' | 'name' | 'workspaceId' | 'directory' | 'repositoryUrl' | 'connected'
  > &
    Pick<LocalWorkspaceProject, 'unavailable' | 'legacyConnection'>
>;
type ProjectScope = {
  readonly ownerId: string | null;
  readonly documentId: string;
  readonly document: WorkspaceDoc | null;
  readonly ready: boolean;
  readonly binding?: CodeProjectScopeBinding;
};
type ProjectAction =
  | { action: 'connect_folder'; directory: string; add: true }
  | { action: 'detach' | 'set_main'; projectId: string }
  | { action: 'pick' };

/** Every chat in this document observes the same local Project connection. */
export function useWorkspaceProjects(documentId: string): {
  projects: readonly WorkspaceProject[];
  ownerId: string | null;
  available: boolean;
  pending: boolean;
  error: string | null;
  connectFolder(directory: string): Promise<WorkspaceProject | undefined>;
  pickProject(): Promise<void>;
  importing: readonly WorkspaceProjectFolder[];
  enqueueImports(
    sources: readonly WorkspaceProjectFolder[],
    replaceMain?: boolean,
  ): boolean;
  selectMain(projectId: string): Promise<WorkspaceProject | undefined>;
  detach(projectId: string): Promise<void>;
  refresh(): Promise<void>;
} {
  const ownerId = useCodeProjectOwnerId();
  const document = useOptionalWorkspaceDoc();
  const host = getClientHost();
  const client = useQueryClient();
  const projectScope = useCodeProjectScope(documentId);
  const query = useQuery(
    codeProjectOptions(ownerId, documentId, host.localAi, {
      mode: 'workspace',
      scopeKey: projectScope.scopeKey,
      binding: projectScope.binding,
      ready: projectScope.ready,
    }),
  );
  const scope = useMemo(
    () => ({
      ownerId,
      documentId,
      document: document?.id === documentId ? document : null,
      ready: projectScope.ready,
      binding: projectScope.binding,
    }),
    [ownerId, documentId, document, projectScope.ready, projectScope.binding],
  );
  const { imports, enqueue } = useWorkspaceProjectImports(
    ownerId,
    scope.document,
    scope.binding,
  );
  const currentScope = useRef<ProjectScope | null>(null);
  // Native picker callbacks must observe committed ownership before the next user event.
  useLayoutEffect(() => {
    currentScope.current = scope;
    return () => {
      currentScope.current = null;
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
      const isCurrent = () =>
        currentScope.current === origin &&
        (!origin.document || getCurrentDoc() === origin.document);
      if (!isCurrent()) {
        if (input.action === 'connect_folder')
          throw new Error('The project connection was cancelled.');
        return;
      }
      if (!available || !origin.ready || !host.localAi?.codeProject)
        throw new Error('Local projects are unavailable.');
      let request: Exclude<ProjectAction, { action: 'pick' }>;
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
          add: true,
        };
      } else request = input;
      if (!isCurrent()) return;
      if (
        (request.action === 'connect_folder' ||
          request.action === 'set_main') &&
        origin.document
      )
        assertWorkspaceCanEdit(origin.document);
      const scopeFence: [
        signal?: undefined,
        expectedScope?: CodeProjectScopeBinding,
      ] = origin.binding ? [undefined, origin.binding] : [];
      const result = await host.localAi.codeProject(
        documentId,
        request,
        crypto.randomUUID(),
        ...scopeFence,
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
  const projects =
    available && projectScope.ready
      ? (query.data ?? []).filter(
          (project) => project.workspaceId === documentId,
        )
      : [];
  const registered = new Set(projects.map(({ directory }) => directory));
  return {
    projects,
    importing: imports.filter(({ directory }) => !registered.has(directory)),
    enqueueImports: (sources, replaceMain) =>
      projectScope.ready && enqueue(sources, replaceMain),
    ownerId,
    available,
    pending:
      available &&
      (projectScope.pending || query.isFetching || pendingActions > 0),
    // Only what the user just did is theirs to read here: a list that cannot be read means local
    // AI is unreachable, which the chat already says once.
    error:
      (mutationError ? projectActionMessage(mutationError) : null) ??
      projectScope.error ??
      (projects.some((project) => project.connected && project.unavailable)
        ? 'The main project folder is missing or inaccessible.'
        : null),
    connectFolder: (directory) =>
      run({ action: 'connect_folder', directory, add: true }),
    pickProject: async () => {
      await run({ action: 'pick' });
    },
    selectMain: (projectId) => run({ action: 'set_main', projectId }),
    detach: async (projectId) => {
      await run({ action: 'detach', projectId });
    },
    refresh,
  };
}

/**
 * A failed project action as a sentence: the ones this hook throws already are; a host failure
 * arrives as a bare code (`PROVIDER_STORAGE_FAILED`), which means nothing to the reader.
 */
function projectActionMessage(error: Error): string {
  return /^[A-Z0-9_:.-]+$/.test(error.message.trim())
    ? 'Couldn’t update the project. Try again.'
    : error.message;
}
