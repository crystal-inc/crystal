import { useState } from 'react';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceSummary } from '@repo/workspace';
import {
  CrystalExportError,
  exportCrystalWorkspace,
} from '@/features/crystal-file/exportCrystal';
import { useTrashWorkspaceMutation } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import type {
  OpenWorkspaceDialog,
  WorkspaceActionItemsModel,
  WorkspaceActionSurface,
} from '../types';

export function useWorkspaceActions(
  workspace: WorkspaceSummary,
  surface: WorkspaceActionSurface,
) {
  const [openDialog, setOpenDialog] = useState<OpenWorkspaceDialog>(null);
  const { navigate } = useNavigation();
  const { confirm, element: confirmation } = useConfirmDialog();
  const trashMutation = useTrashWorkspaceMutation();
  const canShowProject =
    surface.kind === 'recent' && workspace.location.kind === 'project';

  const handleShowProject = () => {
    if (workspace.location.kind !== 'project') return;
    navigate({
      screen: 'project',
      projectId: workspace.location.projectId,
    });
  };
  // `saveFile` already reports a failed save and a cancelled one needs no
  // word, so only an export that throws before reaching it is surfaced here.
  // A workspace this device never opened has no local copy to export yet.
  const handleExport = () => {
    void exportCrystalWorkspace(workspace.id, workspace.name).catch(
      (error: unknown) => {
        if (error instanceof CrystalExportError && error.code === 'not-local') {
          notify('Open this workspace once before exporting it.', {
            severity: 'warning',
          });
          return;
        }
        console.error('.crystal export error:', error);
        notify("Couldn't export workspace. Try again.", { severity: 'error' });
      },
    );
  };
  const handleTrash = () => {
    void confirm({
      title: 'Move workspace to trash?',
      message: `Move “${workspace.name}” to trash? Its document content will be preserved.`,
      confirmLabel: 'Move to trash',
      destructive: true,
    }).then((confirmed) => {
      if (!confirmed) return;
      void trashMutation.mutateAsync(workspace.id).then(
        () => notify(`Moved ${workspace.name} to trash.`),
        () =>
          notify("Couldn't move workspace to trash. Try again.", {
            severity: 'error',
          }),
      );
    });
  };
  const actionItems: WorkspaceActionItemsModel = {
    canShowProject,
    trashPending: trashMutation.isPending,
    onRename: () => setOpenDialog('rename'),
    onMove: () => setOpenDialog('move'),
    onShowProject: handleShowProject,
    onExport: handleExport,
    onTrash: handleTrash,
  };

  return {
    actionItems,
    closeDialog: () => setOpenDialog(null),
    confirmation,
    openDialog,
  };
}
