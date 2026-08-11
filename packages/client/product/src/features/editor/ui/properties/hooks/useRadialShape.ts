import {
  RADIAL_MAX_INNER_RATIO,
  RADIAL_MIN_AUTHORING_INNER_RATIO,
} from '@repo/engine/nodes';
import {
  DEFAULT_STAR_INNER_RATIO,
  RADIAL_MAX_POINT_COUNT,
  RADIAL_MIN_POINT_COUNT,
} from '@repo/engine/geometry';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import { createSetPropertyIntent } from '@repo/engine/operations';

const clampCount = (v: number) =>
  Math.round(
    Math.max(RADIAL_MIN_POINT_COUNT, Math.min(RADIAL_MAX_POINT_COUNT, v)),
  );

const clampRatio = (v: number) =>
  Math.max(
    RADIAL_MIN_AUTHORING_INNER_RATIO,
    Math.min(RADIAL_MAX_INNER_RATIO, v),
  );

/**
 * Reactive radial-shape bindings (`pointCount` + star `innerRatio`) for a
 * polygon/star selection.
 *
 * Read fields return `WithMixed<T> | undefined` — the same convention as
 * `useAppearance` / `useCornerRadius`: `undefined` for an empty selection,
 * `MIXED` when values differ, else the common value.
 *
 * Writes are exact semantic property intents, so editing the count never
 * rewrites a star's inner ratio (and vice versa). A scrub previews on LocalScene
 * and lands as one undo entry on release.
 *
 * Values are clamped to the AUTHORING ranges (count `[3, 60]`, inner ratio
 * `[0.001, 1]`) before the write, so a control can never drive the engine's
 * fail-closed decode into a silent no-op.
 */
export function useRadialShape(ids: readonly string[]) {
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const isStar =
    nodes.length > 0 &&
    nodes.every((n) => n.components.radialShape?.innerRatio !== undefined);

  return {
    exists: nodes.length > 0,
    /** `true` when EVERY selected node is a star (carries an inner ratio). */
    isStar,
    pointCount: read(
      (n) => n.components.radialShape?.pointCount ?? RADIAL_MIN_POINT_COUNT,
    ),
    /** Star inner ratio. Falls back to the default for the star-gated field so
     *  the read is always a number (polygons never surface this control). */
    innerRatio: read(
      (n) => n.components.radialShape?.innerRatio ?? DEFAULT_STAR_INNER_RATIO,
    ),
    setPointCount: (v: number) =>
      edit(EDIT_LABEL.pointCount, (nodeId) =>
        createSetPropertyIntent(
          { kind: 'node', nodeId },
          {
            kind: 'component-field',
            component: 'radialShape',
            path: ['pointCount'],
          },
          clampCount(v),
        ),
      ),
    setInnerRatio: (v: number) =>
      edit(EDIT_LABEL.starRatio, (nodeId) =>
        createSetPropertyIntent(
          { kind: 'node', nodeId },
          {
            kind: 'component-field',
            component: 'radialShape',
            path: ['innerRatio'],
          },
          clampRatio(v),
        ),
      ),
  };
}
