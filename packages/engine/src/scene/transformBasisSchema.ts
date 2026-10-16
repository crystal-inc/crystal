import { isPersistableSkew } from '../geometry/affine';
import { SceneSchemaError } from './errors';

export interface TransformBasis {
  readonly rotation: number;
  readonly skew: number;
}

// Input-independent immutable value; no authored object or node is retained.
const ZERO_BASIS: TransformBasis = Object.freeze({ rotation: 0, skew: 0 });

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
  // A module-owned frozen scalar constant cannot acquire authored mutations.
  if (raw === ZERO_BASIS) return ZERO_BASIS;
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    invalidTransform(['rotation', 'skew']);
  }

  const record = raw as Record<string, unknown>;
  let invalidFields: Array<'rotation' | 'skew'> | undefined;
  const rotation = record.rotation;
  if (
    !Object.prototype.hasOwnProperty.call(record, 'rotation') ||
    typeof rotation !== 'number' ||
    !Number.isFinite(rotation) ||
    rotation < -180 ||
    rotation >= 180
  ) {
    (invalidFields ??= []).push('rotation');
  }

  let skew: number | undefined;
  if (
    !Object.prototype.hasOwnProperty.call(record, 'skew') ||
    record.skew === undefined
  ) {
    (invalidFields ??= []).push('skew');
  } else {
    try {
      skew = decodeCanonicalSkew(record.skew);
    } catch (error) {
      if (!(error instanceof SceneSchemaError)) throw error;
      (invalidFields ??= []).push('skew');
    }
  }

  if (invalidFields !== undefined) invalidTransform(invalidFields);
  if (Object.is(rotation, 0) && Object.is(skew, 0)) return ZERO_BASIS;
  return Object.freeze({ rotation: rotation as number, skew: skew as number });
}
