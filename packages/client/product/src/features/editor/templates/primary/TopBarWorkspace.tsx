import { ArrowLeft, Folder } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import {
  useWorkspaceName,
  useWorkspaceNameAvailability,
  type WorkspaceNameAvailability,
} from '@/features/editor/core/hooks';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';
import { useNavigation } from '@/navigation/RouterProvider';
import { WorkspaceNameField } from './shell/WorkspaceNameField';
import { TRAFFIC_LIGHT_RESERVE } from '@/shared/app-shell';
import { TOP_BAR_ICON_BUTTON_CLASS_NAME } from './topBarStyles';

/** Canvas-colored workspace capsule. The name, its editor, and the catalog
 *  fallback all occupy this one surface so the identity never changes shape
 *  when its content state changes. */
const WORKSPACE_PILL_CLASS_NAME =
  'relative ml-2 flex h-[32px] w-fit min-w-[112px] max-w-52 items-center rounded-[10px]';

/** Shared box inside the capsule, so the editable and read-only presentations
 *  keep the same type and inset as one replaces the other. */
const NAME_SLOT =
  'flex h-full w-full min-w-0 max-w-full items-center justify-center truncate rounded-[10px] px-8 text-label font-medium leading-[1.25]';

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
  const { background: canvasBackground } = useCanvasPreferences();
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
      <div
        className={WORKSPACE_PILL_CLASS_NAME}
        style={{
          backgroundColor: canvasBackground.color,
          boxShadow: 'var(--app-work-surface-inset-shadow)',
        }}
      >
        <Folder
          aria-hidden='true'
          size={15}
          strokeWidth={1.5}
          className='pointer-events-none absolute left-3 shrink-0 text-app-menu'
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
        'text-app-menu transition-colors hover:bg-[var(--page-tab-hover-bg)] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--page-strip-feedback)]',
      )}
      inputClassName='h-full min-w-[112px] max-w-full appearance-none rounded-[10px] border-0 bg-transparent px-8 text-center text-label font-medium leading-[1.25] text-app-menu outline-none [field-sizing:content]'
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
      className={cn(NAME_SLOT, 'text-app-menu')}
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
