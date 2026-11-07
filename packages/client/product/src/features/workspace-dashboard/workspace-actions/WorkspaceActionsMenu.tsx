import { type ReactNode } from 'react';
import { ContextMenu } from '@repo/ui-kit/overlays';
import { DASHBOARD_MENU_CLASS } from '../shared/dashboardMenu';
import { type WorkspaceSummary } from '@repo/workspace';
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
  const { actionItems, closeDialog, confirmation, openDialog } =
    useWorkspaceActions(workspace, surface);

  return (
    <div className='relative'>
      <ContextMenu appearance='toolbar'>
        <ContextMenu.Trigger>{children}</ContextMenu.Trigger>
        <ContextMenu.Content className={DASHBOARD_MENU_CLASS}>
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
