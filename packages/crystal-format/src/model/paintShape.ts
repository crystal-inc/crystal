import { BLEND_MODES, EFFECT_TYPES } from '@repo/paint';

/**
 * A MINIMAL shape check for the JSON fills / strokes / effects a `.crystal` text can carry.
 *
 * The full, total component validation is engine-owned (`validateComponents` in
 * `@repo/engine/serialization`'s native-snapshot validator), but it is not published on any
 * subpath, and this package does not add engine exports. Until stage 3 wires the engine's
 * validator in, this rejects what would otherwise reach the scene graph as garbage — an
 * unknown paint type, a paint missing the fields its type requires, an unknown blend mode or
 * effect type — and nothing more: exact-key sets, stop ordering, content-hash shape and value
 * ranges beyond colour channels stay the engine's to decide.
 *
 * Each function returns an error message (without the attribute name) or `undefined`.
 */

type Json = unknown;

const isRecord = (v: Json): v is Record<string, Json> => v !== null && typeof v === 'object' && !Array.isArray(v);
const isFiniteNumber = (v: Json): v is number => typeof v === 'number' && Number.isFinite(v);
const has = (values: readonly string[], v: Json): boolean => typeof v === 'string' && values.includes(v);

export const BLEND_MODE_NAMES: readonly string[] = BLEND_MODES;

function rgbaError(v: Json, label: string): string | undefined {
  if (!isRecord(v)) return `${label} must be an { r, g, b, a } object`;
  for (const key of ['r', 'g', 'b', 'a']) {
    const channel = v[key];
    if (!isFiniteNumber(channel) || channel < 0 || channel > 1) return `${label}.${key} must be a number in [0, 1]`;
  }
  return undefined;
}

function pointError(v: Json, label: string): string | undefined {
  return isRecord(v) && isFiniteNumber(v.x) && isFiniteNumber(v.y) ? undefined : `${label} must be an { x, y } object`;
}

const GRADIENT_TYPES = ['linear-gradient', 'radial-gradient', 'angular-gradient', 'diamond-gradient'];
const IMAGE_SCALE_MODES = ['fill', 'fit', 'crop', 'tile'];

/** A program input value: a number, a boolean, or 2..4 numbers. */
function programInputsError(v: Json, label: string): string | undefined {
  if (!isRecord(v)) return `${label} must be an object`;
  for (const [name, value] of Object.entries(v)) {
    const ok =
      isFiniteNumber(value) ||
      typeof value === 'boolean' ||
      (Array.isArray(value) && value.length >= 2 && value.length <= 4 && value.every(isFiniteNumber));
    if (!ok) return `${label}.${name} must be a number, a boolean or 2..4 numbers`;
  }
  return undefined;
}

function exactKeysError(v: Record<string, Json>, allowed: readonly string[], label: string): string | undefined {
  const extra = Object.keys(v).find((key) => !allowed.includes(key));
  return extra === undefined ? undefined : `${label}.${extra} is not a program field`;
}

function programReferenceError(v: Record<string, Json>, label: string): string | undefined {
  if (typeof v.programId !== 'string' || v.programId === '') return `${label}.programId must be a non-empty string`;
  return programInputsError(v.inputs, `${label}.inputs`);
}

export function paintError(v: Json, label: string): string | undefined {
  if (!isRecord(v)) return `${label} must be an object`;
  if (v.type === 'solid') return rgbaError(v.color, `${label}.color`);
  if (v.type === 'program') {
    return exactKeysError(v, ['type', 'programId', 'inputs'], label) ?? programReferenceError(v, label);
  }
  if (v.type === 'image') {
    if (typeof v.imageHash !== 'string' || v.imageHash === '') return `${label}.imageHash must be a non-empty string`;
    return has(IMAGE_SCALE_MODES, v.scaleMode) ? undefined : `${label}.scaleMode must be one of ${IMAGE_SCALE_MODES.join(' | ')}`;
  }
  if (!has(GRADIENT_TYPES, v.type)) return `${label}.type must be solid | image | program | ${GRADIENT_TYPES.join(' | ')}`;
  if (!Array.isArray(v.stops)) return `${label}.stops must be an array`;
  for (const [index, stop] of (v.stops as Json[]).entries()) {
    if (!isRecord(stop) || !isFiniteNumber(stop.position)) return `${label}.stops[${index}] must have a numeric position`;
    const colour = rgbaError(stop.color, `${label}.stops[${index}].color`);
    if (colour) return colour;
  }
  if ((v.type === 'linear-gradient' || v.type === 'angular-gradient') && !isFiniteNumber(v.angle)) return `${label}.angle is required`;
  if (v.type !== 'linear-gradient') {
    const center = pointError(v.center, `${label}.center`);
    if (center) return center;
  }
  if (v.type === 'radial-gradient' || v.type === 'diamond-gradient') return pointError(v.radius, `${label}.radius`);
  return undefined;
}

/** The fields a Fill and a Stroke share: paint, opacity, visible, optional blend mode. */
function paintedItemError(v: Json, label: string): string | undefined {
  if (!isRecord(v)) return `${label} must be an object`;
  const paint = paintError(v.paint, `${label}.paint`);
  if (paint) return paint;
  if (!isFiniteNumber(v.opacity)) return `${label}.opacity must be a number`;
  if (typeof v.visible !== 'boolean') return `${label}.visible must be a boolean`;
  if (v.blendMode !== undefined && !has(BLEND_MODE_NAMES, v.blendMode)) return `${label}.blendMode is not a blend mode`;
  return undefined;
}

export function fillError(v: Json, label: string): string | undefined {
  return paintedItemError(v, label);
}

export function strokeError(v: Json, label: string): string | undefined {
  const base = paintedItemError(v, label);
  if (base) return base;
  const stroke = v as Record<string, Json>;
  const weight = stroke.weight;
  if (!isRecord(weight) || typeof weight.kind !== 'string') return `${label}.weight must be a stroke weight`;
  const widths = weight.kind === 'uniform' ? [weight.value] : isRecord(weight.values) ? Object.values(weight.values) : [undefined];
  if (!widths.every((w) => isFiniteNumber(w) && w >= 0)) return `${label}.weight must hold non-negative numbers`;
  return has(['inside', 'outside', 'center'], stroke.position) ? undefined : `${label}.position must be inside | outside | center`;
}

export function effectError(v: Json, label: string): string | undefined {
  if (!isRecord(v)) return `${label} must be an object`;
  if (v.type === 'program') {
    if (typeof v.visible !== 'boolean') return `${label}.visible must be a boolean`;
    if (v.referenceId !== undefined && typeof v.referenceId !== 'string') return `${label}.referenceId must be a string`;
    return (
      exactKeysError(v, ['type', 'programId', 'inputs', 'visible', 'referenceId'], label) ?? programReferenceError(v, label)
    );
  }
  if (!has(EFFECT_TYPES, v.type)) return `${label}.type must be one of ${EFFECT_TYPES.join(' | ')}`;
  if (typeof v.visible !== 'boolean') return `${label}.visible must be a boolean`;
  if (!isFiniteNumber(v.radius)) return `${label}.radius must be a number`;
  if (v.color !== undefined) {
    const colour = rgbaError(v.color, `${label}.color`);
    if (colour) return colour;
  }
  if (v.offset !== undefined) {
    const offset = pointError(v.offset, `${label}.offset`);
    if (offset) return offset;
  }
  if (v.blendMode !== undefined && !has(BLEND_MODE_NAMES, v.blendMode)) return `${label}.blendMode is not a blend mode`;
  return undefined;
}

/** First error across an array of items, labelled `attr[i]`. */
export function listError(items: readonly Json[], attr: string, itemError: (v: Json, label: string) => string | undefined): string | undefined {
  for (const [index, item] of items.entries()) {
    const error = itemError(item, `${attr}[${index}]`);
    if (error) return error;
  }
  return undefined;
}
