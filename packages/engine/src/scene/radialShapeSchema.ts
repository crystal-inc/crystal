import type { RadialShapeComponent } from '../nodes/components/RadialShape';
import {
  isValidRadialPointCount,
  isPersistableInnerRatio,
} from '../nodes/components/RadialShape';
import { SceneSchemaError } from './errors';

/**
 * Decode + validate a persisted radial-shape record against the PERSISTED /
 * IMPORT model (point count a safe integer in `[3, 60]`, inner ratio absent or
 * finite in `[0, 1]`). Throws `SceneSchemaError` on any out-of-range value —
 * the engine NEVER silently clamps corrupt geometry. `innerRatio === undefined`
 * ⇒ polygon; a finite value ⇒ star.
 *
 * Mirrors `decodeCanonicalConstraints` — the single fail-closed decode gate
 * shared by `SceneGraph.addNode` (up-front, before any Yjs write),
 * `writeComponentPartial` (merge-then-validate), and `rebuildShadow`.
 */
export function decodeCanonicalRadialShape(
  pointCount: unknown,
  innerRatio: unknown,
): RadialShapeComponent {
  const invalidFields: Array<'pointCount' | 'innerRatio'> = [];

  if (typeof pointCount !== 'number' || !isValidRadialPointCount(pointCount)) {
    invalidFields.push('pointCount');
  }

  const hasRatio = innerRatio !== undefined;
  if (hasRatio && (typeof innerRatio !== 'number' || !isPersistableInnerRatio(innerRatio))) {
    invalidFields.push('innerRatio');
  }

  if (invalidFields.length > 0) {
    throw new SceneSchemaError({
      kind: 'InvalidComponentFields',
      component: 'radialShape',
      fields: Object.freeze(invalidFields),
    });
  }

  return hasRatio
    ? { pointCount: pointCount as number, innerRatio: innerRatio as number }
    : { pointCount: pointCount as number };
}
