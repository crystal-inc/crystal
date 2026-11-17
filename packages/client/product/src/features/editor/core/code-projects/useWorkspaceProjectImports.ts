import {
  useMutation,
  useMutationState,
  useQueryClient,
} from '@tanstack/react-query';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceDoc } from '@repo/workspace';
import type { CodeProjectScopeBinding } from '@repo/api-contracts';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import { getClientHost } from '@/platform';
import { getCurrentDoc } from '../engine/currentDoc';
import { invalidateCodeProjectOptions } from '../queries/codeProjectQueries';
import { assertWorkspaceCanEdit } from '../workspace/workspaceEditAuthority';
import { type WorkspaceProjectFolder } from './workspaceProjectSource';

type ImportRequest = {
  source: WorkspaceProjectFolder;
  signal: AbortSignal;
  promote: boolean;
  binding?: CodeProjectScopeBinding;
};

/** Mutations outlive both the chooser and the chat displaying their names. */
export function useWorkspaceProjectImports(
  ownerId: string | null,
  document: WorkspaceDoc | null,
  binding?: CodeProjectScopeBinding,
) {
  const client = useQueryClient();
  const authentication = useOptionalAuthServices()?.session;
  const workspaceId = document?.id;
  const mutationKey = ['workspace-project-import', ownerId, workspaceId];
  const { mutateAsync } = useMutation({
    mutationKey,
    scope: { id: JSON.stringify(mutationKey) },
    retry: false,
    mutationFn: async ({ source, signal, promote, binding }: ImportRequest) => {
      signal.throwIfAborted();
      if (!ownerId || !workspaceId)
        throw new Error('Local projects are unavailable.');
      const local = getClientHost().localAi;
      const project = await local
        ?.codeProject?.(
          workspaceId,
          {
            action: 'connect_folder',
            directory: source.directory,
            add: true,
          },
          crypto.randomUUID(),
          signal,
          ...(binding ? [binding] : []),
        )
        .then((result) => ('project' in result ? result.project : undefined));
      if (project?.workspaceId !== workspaceId || project.status !== 'ready')
        throw new Error('The project could not be connected.');
      try {
        if (promote && !project.connected) {
          const selected = await local?.codeProject?.(
            workspaceId,
            { action: 'set_main', projectId: project.id },
            crypto.randomUUID(),
            signal,
            ...(binding ? [binding] : []),
          );
          if (
            !selected ||
            !('project' in selected) ||
            !selected.project.connected
          )
            throw new Error('The main project could not be changed.');
        }
      } finally {
        await invalidateCodeProjectOptions(client, ownerId);
      }
    },
  });
  const imports = useMutationState({
    filters: { mutationKey, exact: true, status: 'pending' },
    select: (mutation) => (mutation.state.variables as ImportRequest).source,
  });

  function enqueue(
    sources: readonly WorkspaceProjectFolder[],
    replaceMain = false,
  ) {
    if (!document || !ownerId || getCurrentDoc() !== document) return false;
    try {
      assertWorkspaceCanEdit(document);
    } catch {
      notify('This workspace is currently read only.', { severity: 'error' });
      return false;
    }
    const snapshot = authentication?.getSnapshot();
    const isCurrentAccount = () => {
      const current = authentication?.getSnapshot();
      return snapshot?.status === 'authenticated'
        ? current?.status === 'authenticated' &&
            current.principal.userId === snapshot.principal.userId &&
            current.principal.sessionId === snapshot.principal.sessionId
        : current?.status === snapshot?.status;
    };
    const controller = new AbortController();
    const stop = authentication?.subscribe(() => {
      if (!isCurrentAccount()) controller.abort();
    });
    const pending = client
      .getMutationCache()
      .findAll({ mutationKey, exact: true, status: 'pending' });
    const keys = new Set(
      pending.map(
        (mutation) =>
          (mutation.state.variables as ImportRequest).source.directory,
      ),
    );
    const batch = sources.filter((source) => {
      const key = source.directory;
      if (keys.has(key)) return false;
      keys.add(key);
      return true;
    });
    void Promise.allSettled(
      batch.map((source, index) =>
        mutateAsync({
          source,
          signal: controller.signal,
          promote: replaceMain && index === 0,
          binding,
        }),
      ),
    ).then((results) => {
      stop?.();
      if (controller.signal.aborted) return;
      const failed = batch.filter(
        (_, index) => results[index]?.status === 'rejected',
      );
      if (!failed.length) return;
      const label =
        failed.length === 1 ? failed[0]!.name : `${failed.length} projects`;
      notify(`Couldn’t connect ${label}.`, {
        severity: 'error',
        ...(getCurrentDoc() === document && {
          button: {
            text: 'Retry',
            action: () => {
              if (isCurrentAccount())
                enqueue(failed, replaceMain && failed[0] === batch[0]);
            },
          },
        }),
      });
    });
    return true;
  }
  return { imports, enqueue };
}
