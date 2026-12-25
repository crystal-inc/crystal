import {
  LoadingBar,
  useLoadingPulsePhase,
} from '@/features/editor/ui/status/LoadingBar';

/** Stands where the file's name will be. The loading surface announces the opening itself. */
export function WorkspaceNamePlaceholder() {
  const phase = useLoadingPulsePhase();
  return (
    <span
      aria-hidden='true'
      className='flex h-[30px] items-center px-1.5'
      style={phase}
    >
      <LoadingBar className='h-2.5 w-28' />
    </span>
  );
}
