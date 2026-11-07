import {
  useMutation,
  useMutationState,
  useQueryClient,
} from '@tanstack/react-query';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceDoc } from '@repo/workspace';
import { useOptionalAuthServices } from '@/features/auth/core/authServices';
import { getClientHost } from '@/platform';
import { getCurrentDoc } from '../engine/currentDoc';
import { invalidateCodeProjectOptions } from '../queries/codeProjectQueries';
import { assertWorkspaceCanEdit } from '../workspace/workspaceEditAuthority';
import {
  projectSourceName,
  sourceKey,
  type WorkspaceProjectSource,
} from './workspaceProjectSource';

type ImportRequest = {
  source: WorkspaceProjectSource;
  signal: AbortSignal;
};

/** Mutations outlive both the chooser and the chat displaying their names. */
export function useWorkspaceProjectImports(
  ownerId: string | null,
  document: WorkspaceDoc | null,
) {
  const client = useQueryClient();
  const authentication = useOptionalAuthServices()?.session;
  const workspaceId = document?.id;
  const mutationKey = ['workspace-project-import', ownerId, workspaceId];
  const { mutateAsync } = useMutation({
    mutationKey,
    scope: { id: JSON.stringify(mutationKey) },
    retry: false,
    mutationFn: async ({ source, signal }: ImportRequest) => {
      signal.throwIfAborted();
      if (!ownerId || !workspaceId)
        throw new Error('Local projects are unavailable.');
      const local = getClientHost().localAi;
      const project =
        source.kind === 'folder'
          ? await local
              ?.codeProject?.(
                workspaceId,
                {
                  action: 'connect_folder',
                  directory: source.directory,
                  add: true,
                },
                crypto.randomUUID(),
                signal,
              )
              .then((result) =>
                'project' in result ? result.project : undefined,
              )
          : await local?.repositories?.clone(
              workspaceId,
              source,
              () => {},
              signal,
              true,
            );
      if (project?.workspaceId !== workspaceId || project.status !== 'ready')
        throw new Error('The project could not be connected.');
      await invalidateCodeProjectOptions(client, ownerId);
    },
  });
  const imports = useMutationState({
    filters: { mutationKey, exact: true, status: 'pending' },
    select: (mutation) => (mutation.state.variables as ImportRequest).source,
  });

  function enqueue(sources: readonly WorkspaceProjectSource[]) {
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
      pending.map((mutation) =>
        sourceKey((mutation.state.variables as ImportRequest).source),
      ),
    );
    const batch = sources.filter((source) => {
      const key = sourceKey(source);
      if (keys.has(key)) return false;
      keys.add(key);
      return true;
    });
    void Promise.allSettled(
      batch.map((source) => mutateAsync({ source, signal: controller.signal })),
    ).then((results) => {
      stop?.();
      if (controller.signal.aborted) return;
      const failed = batch.filter(
        (_, index) => results[index]?.status === 'rejected',
      );
      if (!failed.length) return;
      const label =
        failed.length === 1
          ? projectSourceName(failed[0]!)
          : `${failed.length} projects`;
      notify(`Couldn’t connect ${label}.`, {
        severity: 'error',
        ...(getCurrentDoc() === document && {
          button: {
            text: 'Retry',
            action: () => {
              if (isCurrentAccount()) enqueue(failed);
            },
          },
        }),
      });
    });
    return true;
  }
  return { imports, enqueue };
}
