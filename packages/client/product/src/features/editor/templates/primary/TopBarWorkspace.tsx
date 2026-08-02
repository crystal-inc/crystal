import { Folder, Play } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  useWorkspaceName,
  useWorkspaceNameAvailability,
  type WorkspaceNameAvailability,
} from '@/features/editor/core/hooks';
import { useNavigation } from '@/navigation/RouterProvider';
import { WorkspaceNameField } from './shell/WorkspaceNameField';
import {
  TITLEBAR_CONTROLS_WIDTH,
  TRAFFIC_LIGHT_RESERVE,
} from '@/shared/app-shell';

/** Shared box of the name slot, so the editable and the read-only presentation
 *  occupy identical space and the top bar cannot shift as one replaces the
 *  other. */
const NAME_SLOT =
  'block min-w-0 flex-1 truncate text-section-label font-medium leading-[1.25]';

/** Left cluster of the top bar: the workspace name (inline-renameable) and the
 *  preview action. While the left panel is collapsed it shifts right to clear
 *  the floating titlebar controls. */
export function TopBarWorkspace({ collapsed }: { collapsed: boolean }) {
  const { route } = useNavigation();
  const workspaceId = route.screen === 'editor' ? route.workspaceId : null;
  // The name lives in the workspace catalog, which the editor does NOT wait
  // for — the document opens from its own database. Splitting the two
  // presentations here is also what keeps `useWorkspaceName` mounted only where
  // its catalog exists.
  const availability = useWorkspaceNameAvailability();

  return (
    <>
      <div
        className={cn(
          'pointer-events-auto flex min-w-0 max-w-52 items-center gap-2',
          collapsed ? undefined : 'pl-3',
        )}
        style={
          collapsed
            ? { marginLeft: TRAFFIC_LIGHT_RESERVE + TITLEBAR_CONTROLS_WIDTH }
            : undefined
        }
      >
        <Folder
          aria-hidden='true'
          className='shrink-0 text-app-ink'
          size={18}
          strokeWidth={1.8}
        />
        {availability === 'ready' ? (
          <EditableWorkspaceName
            key={`topbar-workspace-${workspaceId ?? 'none'}`}
            workspaceId={workspaceId}
          />
        ) : (
          <UnnamedWorkspace availability={availability} />
        )}
      </div>
      <button
        type='button'
        aria-label='Play preview'
        className='pointer-events-auto ml-8 flex size-[30px] shrink-0 items-center justify-center rounded-xl text-foreground-secondary transition-[color,background-color,transform] hover:bg-app-control-hover hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
      >
        <Play
          aria-hidden='true'
          size={16}
          strokeWidth={1.75}
          fill='currentColor'
        />
      </button>
    </>
  );
}

function EditableWorkspaceName({ workspaceId }: { workspaceId: string | null }) {
  const { name, rename } = useWorkspaceName(workspaceId);

  return (
    <WorkspaceNameField
      name={name}
      onRename={rename}
      displayClassName={cn(
        NAME_SLOT,
        'text-foreground-secondary hover:text-foreground',
      )}
      inputClassName='h-[30px] min-w-[120px] max-w-40 appearance-none rounded-xl border-0 bg-app-surface px-2.5 text-section-label font-medium leading-[1.25] text-foreground outline-none [box-shadow:var(--app-surface-shadow)] [field-sizing:content]'
    />
  );
}

/**
 * The name slot without a catalog behind it.
 *
 * Deliberately inert and deliberately labelled: the document is open and fine,
 * it is the catalog that is missing, so the slot says which of the two states
 * it is in rather than showing a plausible name nobody can change. One live
 * region covers both, so resolving into the failure announces itself.
 */
function UnnamedWorkspace({
  availability,
}: {
  availability: Exclude<WorkspaceNameAvailability, 'ready'>;
}) {
  const unavailable = availability === 'unavailable';

  return (
    <span
      role='status'
      className={cn(NAME_SLOT, 'text-foreground-muted')}
      title={
        unavailable
          ? 'The workspace catalog could not be opened, so this workspace cannot be named or renamed here.'
          : undefined
      }
    >
      {unavailable ? 'Name unavailable' : 'Loading…'}
    </span>
  );
}
