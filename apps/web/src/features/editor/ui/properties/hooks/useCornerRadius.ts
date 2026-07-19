import { uniformValue } from '@repo/shared';
import { expandShorthandToCorners } from '@repo/ui-kit/inputs/parseCssShorthand';
import {
  cornerRadiusFromTuple,
  cornerRadiusToTuple,
  getGeometryConfig,
  uniformCornerRadiusValue,
} from '@repo/engine/nodes';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';

type RadiusValue = number | [number, number, number, number];

function radiusEq(a: RadiusValue, b: RadiusValue): boolean {
  if (typeof a === 'number' && typeof b === 'number') return a === b;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a[0] === b[0] && a[1] === b[1] && a[2] === b[2] && a[3] === b[3];
  }
  return false;
}

/**
 * Reactive corner-radius bindings for a selection.
 *
 * Multi-id behaviour: per-corner mode is reported only when every node carries
 * the same shape (uniform vs tuple). When shapes differ, callers treat the
 * read as MIXED.
 *
 * Two write paths, split by whether the edit is DRAGGED:
 * - **SCRUB / drag** (`setUniform`, `setCorner`, `setShorthand`, `setSmoothing`
 *   — the radius and smoothing numeric fields are draggable) → `useEditSelection`,
 *   which emits a FULL `cornerRadius` / `cornerSmoothing` component patch per node
 *   through the live-edit session. During an interaction the patch PREVIEWS on the
 *   `LocalScene` overlay (committed graph pristine, no version bump) and the whole
 *   drag lands as ONE undo entry on release; a typed one-shot with no active
 *   gesture is a single discrete atomic. (`cornerRadius` auto-routes to LocalScene
 *   — it carries no world coordinate — see `NodeLiveEditSession` routing.)
 * - **DISCRETE** (`toggleMode` — the uniform↔per-corner toggle button) →
 *   `useImperativeEdit`, the discrete fan-out.
 */
export function useCornerRadius(ids: readonly string[]) {
  const updateComponent = useSceneStore((s) => s.updateComponent);
  const editImperative = useImperativeEdit(ids);
  const editPatch = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  // Scrub write: a FULL `cornerRadius` component patch per node. The component
  // is a single field, so the value IS the whole component — no committed read
  // needed. Previews on LocalScene during a gesture, one atomic on release.
  const writeRadius = (label: string, value: RadiusValue) => {
    editPatch(label, () => ({
      cornerRadius: {
        cornerRadius: typeof value === 'number' ? uniformValue(value) : cornerRadiusFromTuple(value),
      },
    }));
  };

  const writeSmoothing = (label: string, value: number) => {
    editPatch(label, () => ({ cornerSmoothing: { cornerSmoothing: value } }));
  };

  const cr = read<RadiusValue>(
    (n) => {
      const radius = n.components.cornerRadius?.cornerRadius;
      if (!radius) return 0;
      return uniformCornerRadiusValue(radius) ?? cornerRadiusToTuple(radius);
    },
    radiusEq,
  );
  const cs = read((n) => n.components.cornerSmoothing?.cornerSmoothing ?? 0);
  // For UI shaping we degrade MIXED reads to the first node's value — the
  // section component can detect MIXED and surface it visually if needed.
  const concreteCr: RadiusValue = (() => {
    if (cr === undefined) return 0;
    if (typeof cr === 'symbol') return 0;
    return cr as RadiusValue;
  })();

  // Per-corner (tuple) radius is only meaningful for rectilinear corners.
  // Radial shapes (polygon/star) apply ONE radius to every vertex — the kernel
  // reads a scalar and ignores a tuple — so the per-corner toggle must be hidden
  // for them (a tuple would silently drop all rounding). Gate on the geometry
  // primitive, never on `node.type`.
  const supportsPerCorner =
    nodes.length > 0 && nodes.every((n) => getGeometryConfig(n).primitive !== 'radial');

  const perCorner = Array.isArray(concreteCr);
  const values: [number, number, number, number] = perCorner
    ? (concreteCr as [number, number, number, number])
    : [concreteCr as number, concreteCr as number, concreteCr as number, concreteCr as number];
  const hasRadius = perCorner ? values.some((v) => v > 0) : (concreteCr as number) > 0;

  return {
    /** Raw multi-selection read of cornerRadius — may be `MIXED`. */
    cornerRadius: cr,
    /** Raw multi-selection read of cornerSmoothing — may be `MIXED`. */
    cornerSmoothing: cs,
    perCorner,
    /** Whether the selection supports per-corner (tuple) radius. `false` for
     *  radial shapes (polygon/star) — uniform-radius-only. */
    supportsPerCorner,
    values,
    uniformValue: typeof concreteCr === 'number' ? concreteCr : values[0],
    hasRadius,
    smoothing: typeof cs === 'number' ? cs : 0,
    /** Toggle uniform ↔ per-corner. A one-click button (never dragged), so it
     *  stays on the discrete `useImperativeEdit` fan-out — one atomic per click. */
    toggleMode: () => {
      const next: RadiusValue = perCorner
        ? values[0]
        : (() => {
            const v = typeof concreteCr === 'number' ? concreteCr : 0;
            return [v, v, v, v] as [number, number, number, number];
          })();
      editImperative(EDIT_LABEL.cornerRadiusMode, (id) =>
        updateComponent(id, 'cornerRadius', {
          cornerRadius: typeof next === 'number' ? uniformValue(next) : cornerRadiusFromTuple(next),
        }),
      );
    },
    setUniform: (v: number) => {
      writeRadius(EDIT_LABEL.cornerRadius, v);
    },
    /** Apply a CSS-style shorthand (1/2/3/4 values). 1 value → uniform scalar;
     *  2-4 values → expanded tuple per CSS border-radius rules. */
    setShorthand: (parsed: number[]) => {
      if (parsed.length === 1) {
        writeRadius(EDIT_LABEL.cornerRadius, parsed[0]!);
        return;
      }
      const c = expandShorthandToCorners(parsed);
      writeRadius(EDIT_LABEL.cornerRadius, [
        c.topLeft,
        c.topRight,
        c.bottomRight,
        c.bottomLeft,
      ]);
    },
    setCorner: (index: number, v: number) => {
      const next = [values[0], values[1], values[2], values[3]] as [
        number,
        number,
        number,
        number,
      ];
      next[index] = v;
      writeRadius(EDIT_LABEL.cornerRadius, next);
    },
    setSmoothing: (v: number) => {
      writeSmoothing(EDIT_LABEL.cornerSmoothing, Math.max(0, Math.min(1, v / 100)));
    },
  };
}
