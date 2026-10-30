import { SELECTION_ROTATION_SNAP_DEGREES } from '@repo/engine/selection';
import type { BindingTarget } from '@repo/engine/tokens';

/** Properties share the canvas angle grid; other fields use ten base steps. */
export function propertyScrubSnapStep(
  target: BindingTarget | undefined,
  step = 1,
): number {
  return target?.kind === 'transform' && target.field === 'rotation'
    ? SELECTION_ROTATION_SNAP_DEGREES
    : step * 10;
}
