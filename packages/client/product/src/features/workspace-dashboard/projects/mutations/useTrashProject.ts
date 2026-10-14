import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceCache,
} from '@/features/workspace-catalog';
import { useMutation } from '@tanstack/react-query';
import { type ProjectRecord } from '@repo/api-contracts';
import { useNavigation } from '@/navigation/RouterProvider';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
export function useTrashProject(project: ProjectRecord) {
  const { hosted, mutationOptions } = useWorkspaceCatalog();
  const client = useWorkspaceCatalogResourceCache();
  const { captureNavigation } = useNavigation();
  const { confirm, element } = useConfirmDialog();
  const trash = useMutation({
    ...mutationOptions,
    retry: false,
    mutationFn: async () => {
      if (!hosted) throw new Error('Project unavailable');
      const next = captureNavigation();
      if (
        !(await confirm({
          title: 'Move project to trash?',
          message:
            'All files in this project will be unavailable until the project is restored. Recovery lasts 30 days from the original deletion.',
          confirmLabel: 'Move project to trash',
          destructive: true,
        }))
      )
        return;
      hosted.scope.assertActive();
      await hosted.api.catalog.trash.move({
        resource: { kind: 'project', id: project.id },
      });
      hosted.scope.assertActive();
      await client.invalidate();
      hosted.scope.assertActive();
      next({
        screen: 'team',
        teamId: project.teamId as import('@repo/workspace').TeamId,
      });
    },
  });
  return { trash, element };
}
