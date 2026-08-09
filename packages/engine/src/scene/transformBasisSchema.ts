import { isPersistableSkew } from '../geometry/affine';
import { SceneSchemaError } from './errors';

export interface TransformBasis {
  readonly rotation: number;
  readonly skew: number;
}

const INVALID_TRANSFORM_FIELDS = Object.freeze(['skew'] as const);

function invalidTransform(): never {
  throw new SceneSchemaError({
    kind: 'InvalidComponentFields',
    component: 'transform',
    fields: INVALID_TRANSFORM_FIELDS,
  });
}

/** Decode one canonical skew angle. Absent skew is the unsheared default. */
export function decodeCanonicalSkew(raw: unknown): number {
  if (raw === undefined) return 0;
  if (typeof raw !== 'number' || !isPersistableSkew(raw)) {
    invalidTransform();
  }
  return raw;
}

/**
 * Decode the persisted rotation/skew cell without guessing missing data.
 * Rotation is already normalized into `[-180, 180)` at the write boundary;
 * skew uses the same non-singular domain as transform geometry.
 */
export function decodeCanonicalTransformBasis(raw: unknown): TransformBasis {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    invalidTransform();
  }

  const record = raw as Record<string, unknown>;
  if (
    !Object.prototype.hasOwnProperty.call(record, 'rotation') ||
    !Object.prototype.hasOwnProperty.call(record, 'skew') ||
    record.skew === undefined
  ) {
    invalidTransform();
  }

  const rotation = record.rotation;
  if (
    typeof rotation !== 'number' ||
    !Number.isFinite(rotation) ||
    rotation < -180 ||
    rotation >= 180
  ) {
    invalidTransform();
  }

  const skew = decodeCanonicalSkew(record.skew);
  return Object.freeze({ rotation, skew });
}
