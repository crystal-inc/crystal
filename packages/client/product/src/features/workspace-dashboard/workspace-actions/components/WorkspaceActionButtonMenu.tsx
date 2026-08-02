import type { MouseEvent } from 'react';
import { ContextMenu } from '@repo/ui-kit/overlays';
import type { WorkspaceActionItemsModel } from '../types';
import { WorkspaceActionItems } from './WorkspaceActionItems';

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

interface WorkspaceActionButtonMenuProps {
  actionItems: WorkspaceActionItemsModel;
  workspaceName: string;
}

export function WorkspaceActionButtonMenu({
  actionItems,
  workspaceName,
}: WorkspaceActionButtonMenuProps) {
  return (
    <div className='absolute right-2 top-2 z-10'>
      <ContextMenu>
        <ContextMenu.Trigger>
          <button
            type='button'
            aria-label={`Actions for ${workspaceName}`}
            onClick={openButtonMenu}
            className='flex size-8 items-center justify-center rounded-lg bg-app-control/90 text-title font-semibold tracking-widest text-foreground opacity-0 shadow-sm transition-opacity hover:bg-app-control-hover focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30 group-hover:opacity-100'
          >
            <span aria-hidden='true'>•••</span>
          </button>
        </ContextMenu.Trigger>
        <ContextMenu.Content initialFocus='first-item'>
          <WorkspaceActionItems {...actionItems} />
        </ContextMenu.Content>
      </ContextMenu>
    </div>
  );
}
