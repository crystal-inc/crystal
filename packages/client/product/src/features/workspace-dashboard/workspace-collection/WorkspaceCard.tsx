import { use, type ReactNode } from 'react';
import type { WorkspaceSummary } from '@repo/workspace';
import {
  WorkspaceActionsMenu,
  type WorkspaceActionSurface,
} from '../workspace-actions/WorkspaceActionsMenu';
import { useWorkspaceLink } from './workspace-card/useWorkspaceLink';
import { WorkspaceListRowContent } from './workspace-card/WorkspaceListRowContent';
import { WorkspaceMetadata } from './workspace-card/WorkspaceMetadata';
import { WorkspacePreview } from './workspace-card/WorkspacePreview';
import { CollectionLayoutContext } from './view-mode/CollectionLayoutContext';
import { APP_CORNER_CLASS } from '@/shared/app-shell';

interface WorkspaceCardProps {
  workspace: WorkspaceSummary;
  onNavigate: (workspaceId: string) => void;
  actionSurface?: WorkspaceActionSurface;
  children?: ReactNode;
}

/**
 * One file in a collection. Its container's layout decides the shape (a
 * preview card in a grid, a row in a list) while the link, the navigation and
 * the actions menu are the same in both.
 */
export function WorkspaceCard({
  workspace,
  onNavigate,
  actionSurface,
  children,
}: WorkspaceCardProps) {
  const layout = use(CollectionLayoutContext);
  const link = useWorkspaceLink(workspace, onNavigate);

  const anchor =
    layout === 'list' ? (
      <a
        {...link}
        className={`flex h-11 min-w-0 items-center gap-3 rounded-lg px-3 transition-colors hover:bg-[var(--dashboard-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30 ${children ? 'pr-12' : ''}`}
      >
        <WorkspaceListRowContent workspace={workspace} />
      </a>
    ) : (
      <a
        {...link}
        className={`block min-w-0 ${APP_CORNER_CLASS} transition-transform active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-foreground/30`}
      >
        <WorkspacePreview workspace={workspace} />
        <WorkspaceMetadata workspace={workspace} />
      </a>
    );

  return (
    <li className='group relative min-w-0'>
      {actionSurface ? (
        <WorkspaceActionsMenu workspace={workspace} surface={actionSurface}>
          {anchor}
        </WorkspaceActionsMenu>
      ) : (
        anchor
      )}

      {children ? (
        <div
          className={
            layout === 'list'
              ? 'absolute right-3 top-1/2 z-10 -translate-y-1/2'
              : 'absolute right-2 top-2 z-10'
          }
        >
          {children}
        </div>
      ) : null}
    </li>
  );
}
