import type { MouseEvent } from 'react';
import { Plus } from '@repo/ui-kit/icons';
import type { Project, WorkspaceSummary } from '@repo/workspace';
import { previewStyle } from '@/shared/utils/workspaceGradient';
import { WorkspacePreviewImage } from '../../../workspace-collection/workspace-card/WorkspacePreviewImage';
import { projectTileSlots } from './projectTileSlots';

export interface ProjectTileActions {
  projectHref: string;
  onOpenProject(event: MouseEvent<HTMLAnchorElement>): void;
  workspaceHref(workspaceId: string): string;
  onOpenWorkspace(
    workspaceId: string,
    event: MouseEvent<HTMLAnchorElement>,
  ): void;
  onCreate(): void;
  createPending: boolean;
}

interface ProjectPreviewProps {
  error: boolean;
  loading: boolean;
  project: Project;
  workspaces: readonly WorkspaceSummary[];
  actions: ProjectTileActions;
}

const TILE_CLASS =
  'relative aspect-[16/10] overflow-hidden rounded-md bg-app-surface ring-1 ring-foreground/[0.06]';

const SLOT_CLASS =
  'flex min-w-0 items-center justify-center rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30';

export function ProjectPreview({
  error,
  loading,
  project,
  workspaces,
  actions,
}: ProjectPreviewProps) {
  if (loading) {
    return (
      <div className={TILE_CLASS}>
        <div
          role='status'
          aria-label={`Loading ${project.name} workspace previews`}
          className='absolute inset-0 animate-pulse bg-app-control motion-reduce:animate-none'
        />
      </div>
    );
  }

  if (error) {
    return (
      <div className={TILE_CLASS}>
        <div className='absolute inset-0 flex items-center justify-center px-4 text-center text-section-label text-foreground-muted'>
          Workspace preview unavailable
        </div>
      </div>
    );
  }

  const slots = projectTileSlots(workspaces);
  const hidden = Math.max(
    0,
    workspaces.length - slots.filter((slot) => slot.kind === 'workspace').length,
  );

  return (
    <div className={TILE_CLASS}>
      {/* One spacing for the whole tile — the same 6px a bar row leaves above
          its buttons, so the gutter between slots and the inset around them
          match the rhythm the rest of the view is already on. */}
      <div className='absolute inset-0 grid grid-cols-2 grid-rows-2 gap-1.5 p-1.5'>
        {slots.map((slot, index) => {
          if (slot.kind === 'workspace') {
            const { workspace } = slot;
            return (
              <a
                key={workspace.id}
                href={actions.workspaceHref(workspace.id)}
                onClick={(event) => actions.onOpenWorkspace(workspace.id, event)}
                aria-label={`Open ${workspace.name}`}
                // The add slot's edge without its dashes — dashed is what marks
                // the one slot that holds nothing yet. A border, not a ring, so
                // the two are the same box down to the pixel: a ring paints
                // outside the box and would make a filled slot read wider than
                // the empty one beside it.
                className={`${SLOT_CLASS} overflow-hidden border border-foreground/15`}
              >
                <WorkspacePreviewImage
                  workspaceId={workspace.id}
                  placeholder={previewStyle(workspace.id)}
                  className='size-full rounded-md'
                  imageClassName='size-full object-cover'
                />
              </a>
            );
          }

          if (slot.kind === 'more') {
            return (
              <a
                key='more'
                href={actions.projectHref}
                onClick={actions.onOpenProject}
                aria-label={`Show all ${workspaces.length} workspaces in ${project.name}`}
                className={`${SLOT_CLASS} gap-1 bg-app-control text-foreground-muted hover:text-foreground`}
              >
                <span aria-hidden='true' className='flex items-center gap-1'>
                  <Dot />
                  <Dot />
                  <Dot />
                </span>
                <span className='sr-only'>{`${hidden} more`}</span>
              </a>
            );
          }

          if (slot.kind === 'add') {
            return (
              <button
                key='add'
                type='button'
                onClick={actions.onCreate}
                disabled={actions.createPending}
                aria-label={`New workspace in ${project.name}`}
                className={`${SLOT_CLASS} cursor-pointer border border-dashed border-foreground/15 text-foreground-muted transition-colors hover:border-foreground/25 hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40`}
              >
                <Plus aria-hidden='true' size={15} />
              </button>
            );
          }

          // An empty slot draws nothing at all — it exists so the slots beside it
          // keep the size they have in a full project.
          return <div key={`empty-${index}`} aria-hidden='true' />;
        })}
      </div>
    </div>
  );
}

function Dot() {
  return <span className='size-[3px] rounded-full bg-current' />;
}
