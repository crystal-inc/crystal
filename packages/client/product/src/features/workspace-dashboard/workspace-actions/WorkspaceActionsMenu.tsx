import { useRef, useState, type ReactNode } from 'react';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { type WorkspaceSummary } from '@repo/workspace';
import { useSeen } from '@/shared/hooks/useSeen';
import { WorkspaceActionButtonMenu } from './components/WorkspaceActionButtonMenu';
import { WorkspaceActionDialogs } from './components/WorkspaceActionDialogs';
import { WorkspaceActionItems } from './components/WorkspaceActionItems';
import { useWorkspaceActions } from './hooks/useWorkspaceActions';
import { type WorkspaceActionSurface } from './types';

export type { WorkspaceActionSurface } from './types';

interface WorkspaceActionsMenuProps {
  workspace: WorkspaceSummary;
  surface: WorkspaceActionSurface;
  children: ReactNode;
}

export function WorkspaceActionsMenu({
  workspace,
  surface,
  children,
}: WorkspaceActionsMenuProps) {
  const cardRef = useRef<HTMLDivElement>(null);
  const [seen, setSeen] = useState(false);
  useSeen(cardRef, () => setSeen(true));
  const { actionItems, closeDialog, confirmation, openDialog } =
    useWorkspaceActions(workspace, surface, seen);

  return (
    <div ref={cardRef} className='relative'>
      <ContextMenu>
        <ContextMenu.Trigger>{children}</ContextMenu.Trigger>
        <ContextMenu.Content>
          <WorkspaceActionItems {...actionItems} />
        </ContextMenu.Content>
      </ContextMenu>

      <WorkspaceActionButtonMenu
        actionItems={actionItems}
        workspaceName={workspace.name}
      />
      <WorkspaceActionDialogs
        confirmation={confirmation}
        openDialog={openDialog}
        workspace={workspace}
        onClose={closeDialog}
      />
    </div>
  );
}
