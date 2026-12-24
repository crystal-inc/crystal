import { PauseSolid, PlaySolid } from '@repo/ui-kit/icons';
import { Tooltip } from '@repo/ui-kit/overlays';
import { useCanvasPreferences } from '@/features/editor/core/hooks/useCanvasPreferences';
import { Switch } from '@/shared/components/Switch';

/**
 * The canvas mode, beside the zoom in the page header: one compact switch. Live:
 * programs animate on the canvas. Static: every program holds its first
 * frame. The knob's icon shows the mode (playing or paused) and the tooltip
 * names it.
 */
export function LiveModeSwitch() {
  const { programAnimation: live, setProgramAnimation } =
    useCanvasPreferences();
  const Icon = live ? PlaySolid : PauseSolid;
  return (
    <Tooltip
      label={
        live
          ? 'Live mode: animations play · hold Q to interact'
          : 'Static mode: animations hold their first frame · hold Q to interact'
      }
    >
      <Switch
        size='compact'
        label='Live mode'
        checked={live}
        onChange={setProgramAnimation}
      >
        <Icon size={7} />
      </Switch>
    </Tooltip>
  );
}
