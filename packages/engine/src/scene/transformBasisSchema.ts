import { isPersistableSkew } from '../geometry/affine';
import { SceneSchemaError } from './errors';

export interface TransformBasis {
  readonly rotation: number;
  readonly skew: number;
}

const INVALID_TRANSFORM_FIELDS = Object.freeze(['skew'] as const);

function invalidTransform(fields: readonly ('rotation' | 'skew')[]): never {
  throw new SceneSchemaError({
    kind: 'InvalidComponentFields',
    component: 'transform',
    fields: Object.freeze([...fields]),
  });
}

/** Decode one canonical skew angle. Absent skew is the unsheared default. */
export function decodeCanonicalSkew(raw: unknown): number {
  if (raw === undefined) return 0;
  if (typeof raw !== 'number' || !isPersistableSkew(raw)) {
    invalidTransform(INVALID_TRANSFORM_FIELDS);
  }
  return raw;
}

/**
 * Decode the persisted rotation/skew cell without guessing missing data.
 * Rotation is already normalized into `[-180, 180)` at the write boundary;
 * skew uses the same non-singular domain as transform geometry.
 */
export function decodeCanonicalTransformBasis(raw: unknown): TransformBasis {
  // Every hydrated node passes through here, and a stored basis is almost
  // always valid: accept that case without the diagnostic bookkeeping below.
  // Any doubt falls through to the full check, which owns every error.
  if (raw !== null && typeof raw === 'object' && !Array.isArray(raw)) {
    const { rotation, skew } = raw as Record<string, unknown>;
    if (
      typeof rotation === 'number' &&
      Number.isFinite(rotation) &&
      rotation >= -180 &&
      rotation < 180 &&
      typeof skew === 'number' &&
      Object.hasOwn(raw, 'rotation') &&
      Object.hasOwn(raw, 'skew') &&
      isPersistableSkew(skew)
    ) {
      return Object.freeze({ rotation, skew });
    }
  }
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    invalidTransform(['rotation', 'skew']);
  }

  const record = raw as Record<string, unknown>;
  const invalidFields: Array<'rotation' | 'skew'> = [];
  const rotation = record.rotation;
  if (
    !Object.prototype.hasOwnProperty.call(record, 'rotation') ||
    typeof rotation !== 'number' ||
    !Number.isFinite(rotation) ||
    rotation < -180 ||
    rotation >= 180
  ) {
    invalidFields.push('rotation');
  }

  let skew: number | undefined;
  if (
    !Object.prototype.hasOwnProperty.call(record, 'skew') ||
    record.skew === undefined
  ) {
    invalidFields.push('skew');
  } else {
    try {
      skew = decodeCanonicalSkew(record.skew);
    } catch (error) {
      if (!(error instanceof SceneSchemaError)) throw error;
      invalidFields.push('skew');
    }
  }

  if (invalidFields.length > 0) invalidTransform(invalidFields);
  return Object.freeze({ rotation: rotation as number, skew: skew as number });
}
