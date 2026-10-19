import { ShareDialog } from '@/features/sharing/ui/ShareDialog';
import type { ReactNode } from 'react';
import type { WorkspaceSummary } from '@repo/workspace';
import { MoveWorkspaceDialog } from '../move-workspace/MoveWorkspaceDialog';
import { RenameWorkspaceDialog } from '../rename-workspace/RenameWorkspaceDialog';
import type { OpenWorkspaceDialog } from '../types';

interface WorkspaceActionDialogsProps {
  confirmation: ReactNode;
  openDialog: OpenWorkspaceDialog;
  workspace: WorkspaceSummary;
  onClose(): void;
}

export function WorkspaceActionDialogs({
  confirmation,
  openDialog,
  workspace,
  onClose,
}: WorkspaceActionDialogsProps) {
  return (
    <>
      {openDialog === 'rename' ? (
        <RenameWorkspaceDialog workspace={workspace} onClose={onClose} />
      ) : null}
      {openDialog === 'move' ? (
        <MoveWorkspaceDialog workspace={workspace} onClose={onClose} />
      ) : null}
      {openDialog === 'share' ? (
        <ShareDialog
          resource={{ kind: 'workspace', id: workspace.id }}
          onClose={onClose}
        />
      ) : null}
      {confirmation}
    </>
  );
}
