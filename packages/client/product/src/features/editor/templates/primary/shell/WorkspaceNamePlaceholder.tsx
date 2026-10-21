import {
  LoadingBar,
  useLoadingPulsePhase,
} from '@/features/editor/ui/status/LoadingBar';

/**
 * Stands where the crumb will be, at the crumb's own height and inset. The
 * loading surface draws it too, under its own announcement, so there it is
 * silent (`announce={false}`).
 */
export function WorkspaceNamePlaceholder({
  announce = true,
}: {
  readonly announce?: boolean;
}) {
  const phase = useLoadingPulsePhase();
  return (
    <span
      role={announce ? 'status' : undefined}
      aria-label={announce ? 'Loading file name' : undefined}
      className='flex h-[30px] translate-y-px items-center px-1.5'
      style={phase}
    >
      <LoadingBar className='h-2.5 w-28' />
    </span>
  );
}
