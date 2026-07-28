import { ArrowLeft, ArrowRight } from '@repo/ui-kit/icons';
import { useNavigation } from '@/navigation/RouterProvider';
import {
  AppShell,
  CONTROL_HEIGHT,
  TRAFFIC_LIGHT_RESERVE,
  useAppShellContext,
} from '@/shared/app-shell';

export function WorkspaceTopBar() {
  const { back, forward } = useNavigation();
  const {
    state: { leftCollapsed },
  } = useAppShellContext();

  return (
    <AppShell.TopBar aria-label='Workspace titlebar'>
      <div
        role='toolbar'
        aria-label='Window navigation'
        className='pointer-events-auto flex items-center gap-0.5 px-3'
        style={
          leftCollapsed
            ? {
                left: TRAFFIC_LIGHT_RESERVE + CONTROL_HEIGHT,
                position: 'absolute',
              }
            : undefined
        }
      >
        <button
          type='button'
          aria-label='Back'
          onClick={back}
          className='flex size-7 items-center justify-center rounded-[9px] text-foreground-muted transition-[color,background-color] hover:bg-editor-control-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
        >
          <ArrowLeft aria-hidden='true' size={16} strokeWidth={1.5} />
        </button>
        <button
          type='button'
          aria-label='Forward'
          onClick={forward}
          className='flex size-7 items-center justify-center rounded-[9px] text-foreground-muted transition-[color,background-color] hover:bg-editor-control-hover hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
        >
          <ArrowRight aria-hidden='true' size={16} strokeWidth={1.5} />
        </button>
      </div>
    </AppShell.TopBar>
  );
}
