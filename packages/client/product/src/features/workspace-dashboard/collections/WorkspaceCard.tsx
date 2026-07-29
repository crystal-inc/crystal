import { useState, type MouseEvent, type ReactNode } from 'react';
import type { WorkspaceSummary } from '@repo/workspace';
import { routeToPath } from '@/navigation/routes';
import { previewStyle } from '@/shared/utils/workspaceGradient';
import {
  WorkspaceActionsMenu,
  type WorkspaceActionSurface,
} from '../workspace-actions/WorkspaceActionsMenu';

interface WorkspaceCardProps {
  workspace: WorkspaceSummary;
  onNavigate: (workspaceId: string) => void;
  actionSurface?: WorkspaceActionSurface;
  children?: ReactNode;
}

function locationLabel(workspace: WorkspaceSummary): string {
  return workspace.location.kind === 'draft' ? 'Draft' : 'Project workspace';
}

function dateLabel(workspace: WorkspaceSummary): string {
  const timestamp = workspace.lastOpenedAt ?? workspace.updatedAt;
  return new Date(timestamp).toLocaleDateString(undefined, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  });
}

export function WorkspaceCard({
  workspace,
  onNavigate,
  actionSurface,
  children,
}: WorkspaceCardProps) {
  const [thumbnailFailed, setThumbnailFailed] = useState(false);
  const initial = workspace.name.trim().charAt(0).toUpperCase() || 'U';
  const editorRoute = {
    screen: 'editor' as const,
    workspaceId: workspace.id,
  };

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
      aria-label={`Open ${workspace.name}, ${locationLabel(workspace)}`}
      className='block min-w-0 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
    >
      <div className='relative aspect-[16/10] overflow-hidden rounded-2xl bg-editor-control ring-1 ring-foreground/[0.06] transition-[transform,box-shadow,--tw-ring-color] duration-200 group-hover:-translate-y-1 group-hover:ring-foreground/10 group-hover:shadow-[0_12px_32px_rgba(0,0,0,0.12)] motion-reduce:transition-none motion-reduce:group-hover:translate-y-0'>
        {workspace.thumbnail && !thumbnailFailed ? (
          <img
            src={workspace.thumbnail}
            alt=''
            loading='lazy'
            decoding='async'
            onError={() => setThumbnailFailed(true)}
            className='absolute inset-0 size-full object-cover'
          />
        ) : (
          <>
            <div
              aria-hidden='true'
              className='absolute inset-0'
              style={previewStyle(workspace.id)}
            />
            <span className='absolute inset-0 flex select-none items-center justify-center font-display text-display-lg font-medium leading-none text-white/55'>
              {initial}
            </span>
          </>
        )}
        <div
          aria-hidden='true'
          className='pointer-events-none absolute inset-x-0 top-0 h-1/2 bg-gradient-to-b from-white/25 to-transparent'
        />
      </div>

      <div className='mt-2.5 min-w-0 px-0.5'>
        <p className='truncate font-display text-title font-medium text-foreground'>
          {workspace.name}
        </p>
        <p className='truncate text-label text-foreground-subtle'>
          {`${locationLabel(workspace)} · ${dateLabel(workspace)}`}
        </p>
      </div>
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
