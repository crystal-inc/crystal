import type { RadialShapeComponent } from '@repo/engine/nodes';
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

const clampCount = (v: number) =>
  Math.round(Math.max(RADIAL_MIN_POINT_COUNT, Math.min(RADIAL_MAX_POINT_COUNT, v)));

const clampRatio = (v: number) =>
  Math.max(RADIAL_MIN_AUTHORING_INNER_RATIO, Math.min(RADIAL_MAX_INNER_RATIO, v));

/**
 * Reactive radial-shape bindings (`pointCount` + star `innerRatio`) for a
 * polygon/star selection.
 *
 * Read fields return `WithMixed<T> | undefined` — the same convention as
 * `useAppearance` / `useCornerRadius`: `undefined` for an empty selection,
 * `MIXED` when values differ, else the common value.
 *
 * Writes fan out through `useEditSelection` as a partial `radialShape` component
 * patch — which the commit routes through `SceneGraph.updateComponent`
 * (merge-then-validate). Editing the count keeps a star's inner ratio (and vice
 * versa), and NEVER rewrites the node type — the contour is derived from these
 * params, never baked. A scrub previews on the LocalScene overlay and lands as
 * one undo entry on release; a typed commit is a single discrete atomic.
 *
 * Values are clamped to the AUTHORING ranges (count `[3, 60]`, inner ratio
 * `[0.001, 1]`) before the write, so a control can never drive the engine's
 * fail-closed decode into a silent no-op.
 */
export function useRadialShape(ids: readonly string[]) {
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const nodeById = new Map(nodes.map((n) => [n.id, n]));

  const isStar =
    nodes.length > 0 && nodes.every((n) => n.components.radialShape?.innerRatio !== undefined);

  // A node override is a FULL `radialShape` component (replace semantics), so
  // spread the node's current params under the change — this preserves a star's
  // inner ratio when the count changes (and vice versa) per id, mirroring
  // `useAppearance`. Skips ids missing the component.
  const write = (label: string, partial: Partial<RadialShapeComponent>) =>
    edit(label, (id) => {
      const cur = nodeById.get(id)?.components.radialShape;
      return cur ? { radialShape: { ...cur, ...partial } } : undefined;
    });

  return {
    exists: nodes.length > 0,
    /** `true` when EVERY selected node is a star (carries an inner ratio). */
    isStar,
    pointCount: read((n) => n.components.radialShape?.pointCount ?? RADIAL_MIN_POINT_COUNT),
    /** Star inner ratio. Falls back to the default for the star-gated field so
     *  the read is always a number (polygons never surface this control). */
    innerRatio: read((n) => n.components.radialShape?.innerRatio ?? DEFAULT_STAR_INNER_RATIO),
    setPointCount: (v: number) => write(EDIT_LABEL.pointCount, { pointCount: clampCount(v) }),
    setInnerRatio: (v: number) => write(EDIT_LABEL.starRatio, { innerRatio: clampRatio(v) }),
  };
}
