import { Play } from '@repo/ui-kit/icons';

/**
 * Trailing action of the top bar: run the workspace preview. It closes the bar
 * — after the resource cluster — so the "leave the editor and look at the
 * result" action is the last thing on the row rather than sitting next to the
 * workspace name it has nothing to do with.
 */
export function TopBarPlay() {
  return (
    <button
      type='button'
      aria-label='Play preview'
      className='flex size-7 shrink-0 items-center justify-center rounded-[9px] text-foreground-secondary transition-[color,background-color,transform] hover:bg-app-control-hover hover:text-foreground active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary/30'
    >
      <Play
        aria-hidden='true'
        size={14}
        strokeWidth={1.75}
        fill='currentColor'
      />
    </button>
  );
}
