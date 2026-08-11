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
import { useSceneNodes } from '@/features/editor/core/stores/scene';
import { useEditSelection } from '@/features/editor/ui/properties/hooks/useEditSelection';
import { useNodeReader } from '@/features/editor/ui/properties/hooks/useNodeReader';
import { createSetPropertyIntent } from '@repo/engine/operations';

/**
 * Reactive corner-radius bindings for a selection.
 *
 * Multi-id behaviour: per-corner mode is reported only when every node carries
 * the same shape (uniform vs per-corner). When shapes differ, callers treat the
 * read as MIXED.
 *
 * Every write uses the same exact semantic property intent. Scrubs preview on
 * LocalScene and commit once on release; the mode toggle is one discrete batch.
 */
export function useCornerRadius(ids: readonly string[]) {
  const edit = useEditSelection(ids);
  const nodes = useSceneNodes(ids);
  const read = useNodeReader(ids, nodes);

  const writeRadius = (label: string, value: CornerRadius) => {
    edit(label, (nodeId) =>
      createSetPropertyIntent(
        { kind: 'node', nodeId },
        {
          kind: 'component-field',
          component: 'cornerRadius',
          path: ['cornerRadius'],
        },
        value,
      ),
    );
  };

  const writeSmoothing = (label: string, value: number) => {
    edit(label, (nodeId) =>
      createSetPropertyIntent(
        { kind: 'node', nodeId },
        {
          kind: 'component-field',
          component: 'cornerSmoothing',
          path: ['cornerSmoothing'],
        },
        value,
      ),
    );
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
    nodes.length > 0 &&
    nodes.every((n) => getGeometryConfig(n).primitive !== 'radial');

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
    /** Toggle uniform ↔ per-corner as one discrete semantic edit batch. */
    toggleMode: () => {
      const next: CornerRadius = perCorner
        ? uniformValue(values.topLeft)
        : perCornerValue(values);
      writeRadius(EDIT_LABEL.cornerRadiusMode, next);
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
      writeSmoothing(
        EDIT_LABEL.cornerSmoothing,
        Math.max(0, Math.min(1, v / 100)),
      );
    },
  };
}
