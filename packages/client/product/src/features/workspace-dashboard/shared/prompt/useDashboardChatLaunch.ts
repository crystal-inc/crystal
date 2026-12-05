import type { WorkspaceLocation } from '@repo/workspace';
import {
  CommittedWorkspaceError,
  useCatalogNavigation,
  useCreateWorkspaceMutation,
  type ResourceOrigin,
} from '@/features/workspace-catalog';
import {
  setPendingEditorPrompt,
  type PendingEditorPrompt,
} from '@/features/editor/core/pending-prompt/pendingEditorPrompt';

/** Owns the first-message hand-off for any dashboard action that creates a file and chat. */
export function useDashboardChatLaunch(
  location: WorkspaceLocation,
  origin?: ResourceOrigin,
) {
  const create = useCreateWorkspaceMutation(location, origin);
  const { captureNavigation } = useCatalogNavigation();

  function captureLaunch() {
    const navigate = captureNavigation();
    return {
      isCurrent: navigate.isCurrent,
      async open(prompt: PendingEditorPrompt, signal?: AbortSignal) {
        const isCurrent = () => !signal?.aborted && navigate.isCurrent();
        if (!isCurrent()) return false;
        const { text, ...options } = prompt;
        try {
          const file = await create.mutateAsync(undefined);
          if (!isCurrent()) return false;
          setPendingEditorPrompt(file.id, text, options);
          navigate({
            screen: 'editor',
            workspaceId: file.id,
            ...(origin?.linkId ? { linkId: origin.linkId } : {}),
          });
          return true;
        } catch (error) {
          if (isCurrent() && error instanceof CommittedWorkspaceError) {
            setPendingEditorPrompt(
              error.committed.origin.resource.id,
              text,
              options,
            );
          }
          throw error;
        }
      },
    };
  }

  return { create, captureLaunch };
}
