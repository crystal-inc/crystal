import { PauseSolid, PlaySolid } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { cn } from '@repo/ui-kit/utils/cn';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';

/**
 * The canvas mode, at the end of the tools: one compact switch. Live:
 * programs animate on the canvas. Static: every program holds its first
 * frame. The knob's icon shows the mode (playing or paused) and the tooltip
 * names it. Sized and hovered like the tools beside it.
 */
export function LiveModeTool() {
  const { programAnimation: live, setProgramAnimation } =
    useCanvasPreferences();
  const Icon = live ? PlaySolid : PauseSolid;
  return (
    <Tooltip
      label={
        live
          ? 'Live mode — animations play · hold Q to interact'
          : 'Static mode — animations hold their first frame · hold Q to interact'
      }
    >
      <button
        type='button'
        role='switch'
        aria-label='Live mode'
        aria-checked={live}
        onClick={() => setProgramAnimation(!live)}
        className='flex h-10 w-11 cursor-pointer items-center justify-center rounded-lg transition-colors hover:bg-surface-hover focus-visible:ring-2 focus-visible:ring-foreground/30 focus-visible:outline-none'
      >
        <span
          aria-hidden='true'
          className={cn(
            'relative inline-flex h-[18px] w-[30px] shrink-0 items-center rounded-full transition-colors',
            live
              ? 'bg-foreground dark:bg-[var(--app-switch-track-on)]'
              : 'bg-foreground/15 dark:bg-[var(--app-switch-track-off)]',
          )}
        >
          <span
            className={cn(
              'absolute left-0.5 flex size-[14px] items-center justify-center rounded-full bg-[var(--white)] text-foreground shadow-[0_1px_2px_rgb(0_0_0/0.2)] transition-transform motion-reduce:transition-none',
              live
                ? 'translate-x-3 dark:bg-[var(--app-switch-thumb-on)] dark:text-[var(--app-switch-thumb-off)]'
                : 'translate-x-0 dark:bg-[var(--app-switch-thumb-off)] dark:text-[var(--app-switch-thumb-on)]',
            )}
          >
            <Icon size={8} />
          </span>
        </span>
      </button>
    </Tooltip>
  );
}
