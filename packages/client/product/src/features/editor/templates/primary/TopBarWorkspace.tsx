import { Folder, Play } from '@repo/ui-kit/icons';
import { cn } from '@repo/ui-kit/utils/cn';
import { useWorkspaceName } from '@/features/editor/core/hooks';
import { useNavigation } from '@/navigation/RouterProvider';
import { WorkspaceNameField } from './shell/WorkspaceNameField';
import {
  TITLEBAR_CONTROLS_WIDTH,
  TRAFFIC_LIGHT_RESERVE,
} from './shell/metrics';

/** Left cluster of the top bar: the workspace name (inline-renameable) and the
 *  preview action. While the left panel is collapsed it shifts right to clear
 *  the floating titlebar controls. */
export function TopBarWorkspace({ collapsed }: { collapsed: boolean }) {
  const { route } = useNavigation();
  const workspaceId = route.screen === 'editor' ? route.workspaceId : null;
  const { name, rename } = useWorkspaceName(workspaceId);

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
          className='shrink-0 text-editor-ink'
          size={18}
          strokeWidth={1.8}
        />
        <WorkspaceNameField
          key={`topbar-workspace-${workspaceId ?? 'none'}`}
          name={name}
          onRename={rename}
          displayClassName='block min-w-0 flex-1 truncate text-section-label font-medium leading-[1.25] text-foreground-secondary hover:text-foreground'
          inputClassName='h-[30px] min-w-[120px] max-w-40 appearance-none rounded-xl border-0 bg-editor-surface px-2.5 text-section-label font-medium leading-[1.25] text-foreground outline-none [box-shadow:var(--editor-surface-shadow)] [field-sizing:content]'
        />
      </div>
      <button
        type='button'
        aria-label='Play preview'
        className='pointer-events-auto ml-8 flex size-[30px] shrink-0 items-center justify-center rounded-xl text-foreground-secondary transition-[color,background-color,transform] hover:bg-editor-control-hover hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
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
