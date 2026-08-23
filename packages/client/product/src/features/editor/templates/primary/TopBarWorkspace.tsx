import { ArrowLeft, Folder } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  useWorkspaceName,
  useWorkspaceNameAvailability,
  type WorkspaceNameAvailability,
} from '@/features/editor/core/hooks';
import { useNavigation } from '@/navigation/RouterProvider';
import { WorkspaceNameField } from './shell/WorkspaceNameField';
import { TRAFFIC_LIGHT_RESERVE } from '@/shared/app-shell';
import { TOP_BAR_ICON_BUTTON_CLASS_NAME } from './topBarStyles';

/** Shared box of the name slot, so the editable and the read-only presentation
 *  occupy identical space and the top bar cannot shift as one replaces the
 *  other. */
const NAME_SLOT =
  'block min-w-0 flex-1 truncate text-label font-medium leading-[1.25]';

/** Left cluster of the canvas titlebar: the workspace name (inline-renameable).
 *  With no work-space open it reserves the native window controls. When a
 *  work-space is open, its own titlebar owns that reserve and this cluster
 *  begins with the canvas track. */
export function TopBarWorkspace({
  panelCloseVisible,
}: {
  panelCloseVisible: boolean;
}) {
  const { route, navigate } = useNavigation();
  const workspaceId = route.screen === 'editor' ? route.workspaceId : null;
  // The name lives in the workspace catalog, which the editor does NOT wait
  // for — the document opens from its own database. Splitting the two
  // presentations here is also what keeps `useWorkspaceName` mounted only where
  // its catalog exists.
  const availability = useWorkspaceNameAvailability();

  return (
    <div
      className='pointer-events-auto flex min-w-0 items-center'
      style={{
        marginLeft: panelCloseVisible ? 0 : TRAFFIC_LIGHT_RESERVE,
      }}
    >
      <button
        type='button'
        aria-label='Back to dashboard'
        className={TOP_BAR_ICON_BUTTON_CLASS_NAME}
        onClick={() => navigate({ screen: 'agent' })}
      >
        <ArrowLeft aria-hidden='true' size={16} strokeWidth={1.5} />
      </button>
      <div className='ml-3 flex min-w-0 max-w-52 items-center gap-1.5'>
        <Folder
          aria-hidden='true'
          className='shrink-0 text-foreground-secondary'
          size={16}
          strokeWidth={1.5}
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
    </div>
  );
}

function EditableWorkspaceName({
  workspaceId,
}: {
  workspaceId: string | null;
}) {
  const { name, rename } = useWorkspaceName(workspaceId);

  return (
    <WorkspaceNameField
      name={name}
      onRename={rename}
      displayClassName={cn(
        NAME_SLOT,
        'text-foreground-secondary hover:text-foreground',
      )}
      inputClassName='h-7 min-w-[120px] max-w-40 appearance-none rounded-[9px] border-0 bg-[var(--app-toolbar-active-bg)] px-2.5 text-label font-medium leading-[1.25] text-foreground outline-none [box-shadow:var(--app-surface-shadow)] [field-sizing:content]'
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
