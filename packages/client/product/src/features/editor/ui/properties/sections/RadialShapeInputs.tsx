import { useRadialShape } from '../hooks/useRadialShape';
import { Properties } from '../index';
import { PropertyInput } from '../inputs';
import { isMixed, valueOrFallback } from '@/features/editor/core/utils/mixed';
import { DEFAULT_POLYGON_POINT_COUNT } from '@repo/engine/nodes';
import { DEFAULT_STAR_INNER_RATIO } from '@repo/engine/geometry';
import type { PropertyPanelSelection } from '../propertyPanelRegistry';

/**
 * Radial-shape parameters for a polygon/star selection: a Count field (integer,
 * bounded [3, 60]) and — for stars only — a Star ratio field (a percent control
 * over the model's [0.001, 1] inner ratio). Both reuse the shared numeric
 * `PropertyInput` (keyboard + scrub, min/max clamping); mixed selections render
 * the "Mixed" placeholder. Writes route through the canonical `radialShape`
 * component patch and never rewrite the node type.
 */
export function RadialShapeInputs({
  selection,
}: {
  selection: PropertyPanelSelection;
}) {
  const {
    exists,
    isStar,
    pointCount,
    innerRatio,
    setPointCount,
    setInnerRatio,
  } = useRadialShape(selection.targets);

  if (!exists) return null;

  return (
    <Properties.Section label={isStar ? 'Star' : 'Polygon'}>
      <Properties.Field>
        <Properties.Grid>
          <PropertyInput
            label='Count'
            ariaLabel='Count'
            value={valueOrFallback(pointCount, DEFAULT_POLYGON_POINT_COUNT)}
            onChange={setPointCount}
            min={3}
            max={60}
            step={1}
            mixed={isMixed(pointCount)}
          />
          {isStar && (
            <PropertyInput
              label='Ratio'
              ariaLabel='Star ratio'
              value={
                valueOrFallback(innerRatio, DEFAULT_STAR_INNER_RATIO) * 100
              }
              onChange={(v) => setInnerRatio(v / 100)}
              suffix='%'
              min={0.1}
              max={100}
              step={1}
              precision={1}
              mixed={isMixed(innerRatio)}
            />
          )}
        </Properties.Grid>
      </Properties.Field>
    </Properties.Section>
  );
}
