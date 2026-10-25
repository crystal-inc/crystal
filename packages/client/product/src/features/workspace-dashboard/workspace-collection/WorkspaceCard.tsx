import type { MouseEvent, ReactNode } from 'react';
import type { WorkspaceSummary } from '@repo/workspace';
import { routeToPath } from '@/navigation/routes';
import { routeForCatalog } from '@/navigation/workspaceRoutes';
import { useOptionalWorkspaceCatalog } from '@/features/workspace-catalog';
import {
  WorkspaceActionsMenu,
  type WorkspaceActionSurface,
} from '../workspace-actions/WorkspaceActionsMenu';
import { workspaceLocationLabel } from './workspace-card/labels';
import { WorkspaceMetadata } from './workspace-card/WorkspaceMetadata';
import { WorkspacePreview } from './workspace-card/WorkspacePreview';
import { APP_CORNER_CLASS } from '@/shared/app-shell';

interface WorkspaceCardProps {
  workspace: WorkspaceSummary;
  onNavigate: (workspaceId: string) => void;
  actionSurface?: WorkspaceActionSurface;
  children?: ReactNode;
}

export function WorkspaceCard({
  workspace,
  onNavigate,
  actionSurface,
  children,
}: WorkspaceCardProps) {
  const catalog = useOptionalWorkspaceCatalog();
  const editorRoute = routeForCatalog(
    { screen: 'editor', workspaceId: workspace.id },
    catalog?.origin,
  );

  const handleClick = (event: MouseEvent<HTMLAnchorElement>) => {
    if (
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    ) {
      return;
    }
    event.preventDefault();
    onNavigate(workspace.id);
  };

  const cardLink = (
    <a
      href={routeToPath(editorRoute)}
      onClick={handleClick}
      aria-label={`Open ${workspace.name}, ${workspaceLocationLabel(workspace)}`}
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
          {cardLink}
        </WorkspaceActionsMenu>
      ) : (
        cardLink
      )}

      {children ? (
        <div className='absolute right-2 top-2 z-10'>{children}</div>
      ) : null}
    </li>
  );
}
