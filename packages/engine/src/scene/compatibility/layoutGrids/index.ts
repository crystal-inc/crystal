/**
 * Layout grids as documents hold them, read into the current model.
 *
 * The `.crystal` writer of releases up to 1.0.14 stored any object as a grid, so
 * documents and instance overrides carry grids without a colour, or without a pattern.
 * Every reader takes a `LayoutGrid` as complete, and one such grid stopped the
 * canvas from drawing. Reading completes them; the stored rows stay as they are
 * until someone edits the grids.
 */
import { completeLayoutGrids } from '../../../layout/completeLayoutGrids';
import type { LayoutGrid } from '../../../nodes/types';
import type { InstancePropertyOverride } from '../../componentIdentity';

/** Those releases did not draw a grid that never said it was visible; it stays hidden. */
export function readStoredLayoutGrids(rows: readonly unknown[]): LayoutGrid[] {
  return completeLayoutGrids(rows, { visibleWhenUnset: false });
}

function holdsLayoutGrids({
  property,
  value,
}: InstancePropertyOverride): boolean {
  return (
    property.kind === 'component-field' &&
    property.component === 'layoutGrids' &&
    value.kind === 'value' &&
    Array.isArray(value.value)
  );
}

/** Overrides that replace a layer's grids hold the same rows; without one the list is returned as is. */
export function readStoredLayoutGridOverrides(
  overrides: readonly InstancePropertyOverride[],
): readonly InstancePropertyOverride[] {
  if (!overrides.some(holdsLayoutGrids)) return overrides;
  return overrides.map((override) =>
    holdsLayoutGrids(override) && override.value.kind === 'value'
      ? ({
          ...override,
          value: {
            ...override.value,
            value: readStoredLayoutGrids(override.value.value as unknown[]),
          },
        } as InstancePropertyOverride)
      : override,
  );
}
