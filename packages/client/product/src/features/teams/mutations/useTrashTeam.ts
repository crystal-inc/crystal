import {
  useWorkspaceCatalog,
  useWorkspaceCatalogResourceCache,
} from '@/features/workspace-catalog';
import { useMutation } from '@tanstack/react-query';
import { type TeamId } from '@repo/workspace';
import { useNavigation } from '@/navigation/RouterProvider';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
export function useTrashTeam(teamId: TeamId) {
  const { hosted, mutationOptions } = useWorkspaceCatalog();
  const client = useWorkspaceCatalogResourceCache();
  const { captureNavigation } = useNavigation();
  const { confirm, element } = useConfirmDialog();
  const mutation = useMutation({
    ...mutationOptions,
    retry: false,
    mutationFn: async () => {
      if (!hosted) throw new Error('Team unavailable');
      const next = captureNavigation();
      if (
        !(await confirm({
          title: 'Move team to trash?',
          message:
            'The team, its projects and files will be unavailable. Only a team owner can restore the team within 30 days.',
          confirmLabel: 'Move team to trash',
          destructive: true,
        }))
      )
        return;
      hosted.scope.assertActive();
      await hosted.api.catalog.trash.move({
        resource: { kind: 'team', id: teamId },
      });
      hosted.scope.assertActive();
      await client.invalidate();
      hosted.scope.assertActive();
      next({ screen: 'team-settings', teamId, section: 'trash' });
    },
  });
  return { mutation, element };
}
