import {
  cornerValueEqual,
  expandCornerValue,
  perCornerValue,
  uniformValue,
  uniformValueOrNull,
  withCornerValue,
  type Corner,
} from '@repo/shared';
import { expandShorthandToCorners } from '@repo/ui-kit/inputs/parseCssShorthand';
import { getGeometryConfig, type CornerRadius } from '@repo/engine/nodes';
import { EDIT_LABEL } from '@/features/editor/core/constants';
import { useSceneStore, useSceneNodes } from '@/features/editor/core/stores/scene';
import { useImperativeEdit } from '@/features/editor/ui/properties/hooks/useImperativeEdit';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';

/**
 * Reactive corner-radius bindings for a selection.
 *
 * Multi-id behaviour: per-corner mode is reported only when every node carries
 * the same shape (uniform vs per-corner). When shapes differ, callers treat the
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
  const writeRadius = (label: string, value: CornerRadius) => {
    editPatch(label, () => ({
      cornerRadius: { cornerRadius: value },
    }));
  };

  const writeSmoothing = (label: string, value: number) => {
    editPatch(label, () => ({ cornerSmoothing: { cornerSmoothing: value } }));
  };

  const cr = read<CornerRadius | undefined>(
    (n) => n.components.cornerRadius?.cornerRadius ?? uniformValue(0),
    (a, b) => {
      if (a === undefined || b === undefined) return a === b;
      return cornerValueEqual(a, b);
    },
  );
  const cs = read((n) => n.components.cornerSmoothing?.cornerSmoothing ?? 0);
  // For UI shaping we degrade MIXED reads to the first node's value — the
  // section component can detect MIXED and surface it visually if needed.
  const concreteCr: CornerRadius =
    cr === undefined || typeof cr === 'symbol' ? uniformValue(0) : cr;

  // Per-corner radius is only meaningful for rectilinear corners.
  // Radial shapes (polygon/star) apply ONE radius to every vertex — the kernel
  // reads a scalar and ignores per-corner values — so the toggle must be hidden
  // for them (per-corner values would silently drop all rounding). Gate on the geometry
  // primitive, never on `node.type`.
  const supportsPerCorner =
    nodes.length > 0 && nodes.every((n) => getGeometryConfig(n).primitive !== 'radial');

  const perCorner = concreteCr.kind === 'per-corner';
  const values = expandCornerValue(concreteCr);
  const hasRadius = Object.values(values).some((value) => value > 0);

  return {
    /** Raw multi-selection read of cornerRadius — may be `MIXED`. */
    cornerRadius: cr,
    /** Raw multi-selection read of cornerSmoothing — may be `MIXED`. */
    cornerSmoothing: cs,
    perCorner,
    /** Whether the selection supports per-corner radius. `false` for
     *  radial shapes (polygon/star) — uniform-radius-only. */
    supportsPerCorner,
    values,
    uniformValue: uniformValueOrNull(concreteCr) ?? values.topLeft,
    hasRadius,
    smoothing: typeof cs === 'number' ? cs : 0,
    /** Toggle uniform ↔ per-corner. A one-click button (never dragged), so it
     *  stays on the discrete `useImperativeEdit` fan-out — one atomic per click. */
    toggleMode: () => {
      const next: CornerRadius = perCorner
        ? uniformValue(values.topLeft)
        : perCornerValue(values);
      editImperative(EDIT_LABEL.cornerRadiusMode, (id) =>
        updateComponent(id, 'cornerRadius', { cornerRadius: next }),
      );
    },
    setUniform: (v: number) => {
      writeRadius(EDIT_LABEL.cornerRadius, uniformValue(v));
    },
    /** Apply a CSS-style shorthand (1/2/3/4 values). 1 value → uniform scalar;
     *  2-4 values → named corners per CSS border-radius rules. */
    setShorthand: (parsed: number[]) => {
      if (parsed.length === 1) {
        writeRadius(EDIT_LABEL.cornerRadius, uniformValue(parsed[0]!));
        return;
      }
      const c = expandShorthandToCorners(parsed);
      writeRadius(EDIT_LABEL.cornerRadius, perCornerValue(c));
    },
    setCorner: (corner: Corner, v: number) => {
      writeRadius(
        EDIT_LABEL.cornerRadius,
        withCornerValue(concreteCr, corner, v),
      );
    },
    setSmoothing: (v: number) => {
      writeSmoothing(EDIT_LABEL.cornerSmoothing, Math.max(0, Math.min(1, v / 100)));
    },
  };
}
