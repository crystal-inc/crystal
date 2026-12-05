import { useCallback, useLayoutEffect, useMemo, useRef } from 'react';
import {
  useIsMutating,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import type { CodeProject } from '@repo/api-contracts';
import { getClientHost } from '@/platform';
import { useCodeProjectOptions } from '../../queries/useCodeProjectOptions';
import { useCodeProjectOwnerId } from '../useCodeProjectOwnerId';
import { invalidateQueriesIncludingInFlight } from '@/shared/api/invalidateQueries';

export type WorkspaceProject = Readonly<
  Pick<CodeProject, 'id' | 'name' | 'workspaceId'>
>;
type ProjectScope = {
  readonly ownerId: string | null;
  readonly documentId: string;
};
type ProjectAction =
  | { action: 'attach'; directory: string }
  | { action: 'detach'; projectId: string }
  | { action: 'pick' };

/** The existing device-local catalogue is shared by every chat in this document. */
export function useWorkspaceProjects(documentId: string): {
  projects: readonly WorkspaceProject[];
  available: boolean;
  pending: boolean;
  error: string | null;
  attach(directory: string): Promise<void>;
  pickProject(): Promise<void>;
  detach(projectId: string): Promise<void>;
  refresh(): Promise<void>;
} {
  const ownerId = useCodeProjectOwnerId();
  const host = getClientHost();
  const client = useQueryClient();
  const query = useCodeProjectOptions(documentId);
  const scope = useMemo(() => ({ ownerId, documentId }), [ownerId, documentId]);
  const currentScope = useRef(scope);
  const mounted = useRef(true);
  // Native picker callbacks must observe committed ownership before the next user event.
  useLayoutEffect(() => {
    currentScope.current = scope;
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, [scope]);
  const available = ownerId !== null && !!host.localAi?.codeProject;
  const refresh = useCallback(async () => {
    if (ownerId !== null)
      await invalidateQueriesIncludingInFlight(client, [
        'local-code-projects',
        ownerId,
      ]);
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
      if (!mounted.current || currentScope.current !== origin) return;
      if (!available || !host.localAi?.codeProject)
        throw new Error('Local projects are unavailable.');
      let request: Exclude<ProjectAction, { action: 'pick' }>;
      if (input.action === 'pick') {
        const result = await host.files.pickFiles({
          kind: 'directory',
          selection: 'single',
        });
        if (
          !mounted.current ||
          currentScope.current !== origin ||
          result.status === 'cancelled'
        )
          return;
        if (result.status === 'failed')
          throw new Error('The project folder could not be selected.');
        const folder = result.files[0];
        if (folder.kind !== 'directory' || !folder.localReference)
          throw new Error('Local project folders are unavailable.');
        request = { action: 'attach', directory: folder.localReference.path };
      } else request = input;
      if (!mounted.current || currentScope.current !== origin) return;
      await host.localAi.codeProject(documentId, request, crypto.randomUUID());
      await refresh();
    },
  });
  const run = async (input: ProjectAction) => {
    await mutation.mutateAsync({ input, origin: scope });
  };
  const mutationError =
    mutation.variables?.origin === scope ? mutation.error : null;
  return {
    projects: available
      ? (query.data ?? []).filter(
          (project) => project.workspaceId === documentId,
        )
      : [],
    available,
    pending: available && (query.isFetching || pendingActions > 0),
    // Only what the user just did is theirs to read here: a list that cannot be read means local
    // AI is unreachable, which the chat already says once.
    error: mutationError ? projectActionMessage(mutationError) : null,
    attach: (directory) => run({ action: 'attach', directory }),
    pickProject: () => run({ action: 'pick' }),
    detach: (projectId) => run({ action: 'detach', projectId }),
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
