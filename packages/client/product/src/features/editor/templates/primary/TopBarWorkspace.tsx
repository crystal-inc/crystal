import { ChevronLeft, Folder } from '@repo/ui-kit/icons';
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

/** Lightweight workspace identity. The page tab owns the raised canvas shape;
 *  this control stays quiet and carries the canvas color only as a swatch. */
const WORKSPACE_IDENTITY_CLASS_NAME =
  'group ml-2 flex h-[28px] w-fit min-w-0 max-w-52 items-center gap-1.5 rounded-[8px] px-2 transition-colors hover:bg-[var(--page-tab-hover-bg)]';

/** Shared name slot, so editable and read-only states keep the same metrics. */
const NAME_SLOT =
  'flex h-full min-w-0 max-w-40 items-center truncate rounded-[8px] text-label font-[375] leading-[1.25] text-foreground';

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
        <ChevronLeft aria-hidden='true' size={16} strokeWidth={1.5} />
      </button>
      <div className={WORKSPACE_IDENTITY_CLASS_NAME}>
        <Folder
          aria-hidden='true'
          size={14}
          strokeWidth={1.5}
          className='pointer-events-none shrink-0 text-foreground'
        />
        {availability === 'ready' ? (
          <EditableWorkspaceName
            key={`topbar-workspace-${workspaceId ?? 'none'}`}
            workspaceId={workspaceId}
          />
        ) : (
          <UnnamedWorkspace availability={availability} />
        )}
        <span
          aria-hidden='true'
          className='h-1.5 w-1.5 shrink-0 rounded-full [box-shadow:inset_0_0_0_1px_rgba(0,0,0,0.12)]'
          style={{ backgroundColor: canvasBackground.color }}
        />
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
        'transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--page-strip-feedback)]',
      )}
      inputClassName='h-full min-w-[72px] max-w-40 appearance-none rounded-[8px] border-0 bg-transparent p-0 text-label font-[375] leading-[1.25] text-foreground outline-none [field-sizing:content]'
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
      className={NAME_SLOT}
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
