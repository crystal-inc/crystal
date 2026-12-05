import { PauseSolid, PlaySolid } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';
import { CompactSwitchTrack } from '@/features/editor/ui/shared/CompactSwitchTrack';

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
        <CompactSwitchTrack
          position={live ? 'right' : 'left'}
          icon={<Icon size={8} />}
        />
      </button>
    </Tooltip>
  );
}
