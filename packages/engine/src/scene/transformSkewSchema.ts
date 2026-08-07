import { isPersistableSkew } from '../geometry/affine';
import { SceneSchemaError } from './errors';

/**
 * Decode + validate a persisted transform `skew` against the canonical model
 * (`isPersistableSkew`: strictly inside ±90°, and far enough from it that the
 * matrix still inverts). Throws `SceneSchemaError` on anything else — the
 * engine NEVER silently clamps a corrupt angle. Absent ⇒ `0`, the unsheared
 * default.
 *
 * Mirrors `decodeCanonicalRadialShape` — the fail-closed gate shared by the
 * transform WRITE path (`transformForWrite`, which both the full-node write and
 * the partial update funnel through) and the shadow rebuild.
 *
 * Unlike the radial-shape gate this needs no merge-then-validate step: `skew`
 * is valid or not on its own, independently of the other transform fields, so a
 * partial patch carrying only `skew` can be judged without reading back what is
 * already stored.
 */
export function decodeCanonicalSkew(raw: unknown): number {
  if (raw === undefined) return 0;
  // isPersistableSkew already rejects NaN and ±Infinity: both fail its
  // `Math.abs(skew) < MAX_ABS_SKEW_DEG` comparison.
  if (typeof raw !== 'number' || !isPersistableSkew(raw)) {
    throw new SceneSchemaError({
      kind: 'InvalidComponentFields',
      component: 'transform',
      fields: Object.freeze(['skew']),
    });
  }
  return raw;
}
