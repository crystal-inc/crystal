import { useState, type MouseEvent, type ReactNode } from 'react';
import { useMutation } from '@tanstack/react-query';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { notify } from '@repo/ui-kit/feedback/notify';
import type { WorkspaceSummary } from '@repo/workspace';
import { useWorkspaceCatalog } from '@/features/workspace-catalog';
import { useNavigation } from '@/navigation/RouterProvider';
import { useConfirmDialog } from '@/shared/components/ConfirmDialog';
import { MoveWorkspaceDialog } from '../dialogs/MoveWorkspaceDialog';
import { RenameWorkspaceDialog } from '../dialogs/RenameWorkspaceDialog';

export type WorkspaceActionSurface =
  | { kind: 'recent' }
  | { kind: 'drafts' }
  | { kind: 'project' };

interface WorkspaceActionsMenuProps {
  workspace: WorkspaceSummary;
  surface: WorkspaceActionSurface;
  children: ReactNode;
}

type OpenDialog = 'rename' | 'move' | null;

interface WorkspaceActionItemsProps {
  canShowProject: boolean;
  trashPending: boolean;
  onRename: () => void;
  onMove: () => void;
  onShowProject: () => void;
  onTrash: () => void;
}

function WorkspaceActionItems({
  canShowProject,
  trashPending,
  onRename,
  onMove,
  onShowProject,
  onTrash,
}: WorkspaceActionItemsProps) {
  return (
    <>
      <ContextMenu.Item onSelect={onRename}>Rename</ContextMenu.Item>
      <ContextMenu.Item onSelect={onMove}>Move…</ContextMenu.Item>
      {canShowProject ? (
        <ContextMenu.Item onSelect={onShowProject}>
          Show in project
        </ContextMenu.Item>
      ) : null}
      <ContextMenu.Separator />
      <ContextMenu.Item onSelect={onTrash} destructive disabled={trashPending}>
        Move to trash
      </ContextMenu.Item>
    </>
  );
}

function openButtonMenu(event: MouseEvent<HTMLButtonElement>) {
  event.preventDefault();
  event.stopPropagation();
  const rect = event.currentTarget.getBoundingClientRect();
  event.currentTarget.dispatchEvent(
    new globalThis.MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
      clientX: rect.left,
      clientY: rect.bottom,
    }),
  );
}

export function WorkspaceActionsMenu({
  workspace,
  surface,
  children,
}: WorkspaceActionsMenuProps) {
  const [openDialog, setOpenDialog] = useState<OpenDialog>(null);
  const { catalog, identity, mutationOptions } = useWorkspaceCatalog();
  const { navigate } = useNavigation();
  const { confirm, element: confirmation } = useConfirmDialog();
  const trashMutation = useMutation({
    ...mutationOptions,
    mutationFn: () =>
      catalog.trashWorkspace(workspace.id, identity.userId, Date.now()),
  });
  const canShowProject =
    surface.kind === 'recent' && workspace.location.kind === 'project';
  const handleShowProject = () => {
    if (workspace.location.kind !== 'project') return;
    navigate({
      screen: 'project',
      projectId: workspace.location.projectId,
    });
  };
  const handleTrash = () => {
    void confirm({
      title: 'Move workspace to trash?',
      message: `Move “${workspace.name}” to trash? Its document content will be preserved.`,
      confirmLabel: 'Move to trash',
      destructive: true,
    }).then((confirmed) => {
      if (!confirmed) return;
      void trashMutation.mutateAsync().then(
        () => notify(`Moved ${workspace.name} to trash.`),
        () =>
          notify("Couldn't move workspace to trash. Try again.", {
            error: true,
          }),
      );
    });
  };
  const actionItems = {
    canShowProject,
    trashPending: trashMutation.isPending,
    onRename: () => setOpenDialog('rename'),
    onMove: () => setOpenDialog('move'),
    onShowProject: handleShowProject,
    onTrash: handleTrash,
  };
  const dialogs = (
    <>
      {openDialog === 'rename' ? (
        <RenameWorkspaceDialog
          workspace={workspace}
          onClose={() => setOpenDialog(null)}
        />
      ) : null}
      {openDialog === 'move' ? (
        <MoveWorkspaceDialog
          workspace={workspace}
          onClose={() => setOpenDialog(null)}
        />
      ) : null}
      {confirmation}
    </>
  );

  return (
    <div className='relative'>
      <ContextMenu>
        <ContextMenu.Trigger>{children}</ContextMenu.Trigger>
        <ContextMenu.Content>
          <WorkspaceActionItems {...actionItems} />
        </ContextMenu.Content>
      </ContextMenu>

      <div className='absolute right-2 top-2 z-10'>
        <ContextMenu>
          <ContextMenu.Trigger>
            <button
              type='button'
              aria-label={`Actions for ${workspace.name}`}
              onClick={openButtonMenu}
              className='flex size-8 items-center justify-center rounded-lg bg-editor-control/90 text-title font-semibold tracking-widest text-foreground opacity-0 shadow-sm transition-opacity hover:bg-editor-control-hover focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 group-hover:opacity-100'
            >
              <span aria-hidden='true'>•••</span>
            </button>
          </ContextMenu.Trigger>
          <ContextMenu.Content initialFocus='first-item'>
            <WorkspaceActionItems {...actionItems} />
          </ContextMenu.Content>
        </ContextMenu>
      </div>

      {dialogs}
    </div>
  );
}
