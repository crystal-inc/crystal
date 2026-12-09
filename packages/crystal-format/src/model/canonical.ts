import { jsonEqual } from '@repo/engine/compact';
import { NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH } from '@repo/engine/serialization';
import {
  canonicalJsonStringify,
  type CanonicalJsonStringBudget,
} from '@repo/shared';

/**
 * The per-string ceiling for every canonical string this package builds.
 *
 * `canonicalJsonStringify`'s default (16 384 code units) is the size of an ordinary FIELD —
 * but a Crystal value is not always one: an Image node's `src` can be a data URL, and a text
 * run can be a whole chapter. This package canonicalizes values only to COMPARE and PRINT
 * them, never to admit them, so the ceiling is the largest string the engine's own snapshot
 * could carry at all — the serialized-document bound (64 MiB of canonical JSON). A string
 * longer than that cannot be part of a document the engine would accept anyway.
 */
const BUDGET: CanonicalJsonStringBudget = {
  maxStringLength: NATIVE_SCENE_SERIALIZED_DOCUMENT_MAX_LENGTH,
};

/** A stand-in no canonical JSON text can equal, for a top-level `undefined`. */
const ABSENT = 'undefined';

/** Drops `undefined` object members (absent, as `JSON.stringify` treats them) and maps an `undefined` array slot to `null`. */
function withoutUndefined(value: unknown): unknown {
  if (Array.isArray(value))
    return value.map((item) =>
      item === undefined ? null : withoutUndefined(item),
    );
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value))
      if (item !== undefined) out[key] = withoutUndefined(item);
    return out;
  }
  return value;
}

/**
 * THE canonical (key-sorted) JSON text of a value, for equality and printing inside this
 * package. `undefined` is absent: a missing member and an `undefined` one are the same value,
 * and a top-level `undefined` has its own stand-in rather than throwing.
 */
export function canonicalString(value: unknown): string {
  if (value === undefined) return ABSENT;
  return canonicalJsonStringify(withoutUndefined(value), BUDGET);
}

/** Structural equality through `canonicalString`: key order and `undefined` members never matter. */
export function sameCanonical(a: unknown, b: unknown): boolean {
  return canonicalString(a) === canonicalString(b);
}

/** Fast path for the format's already-validated JSON records. The canonical fallback
 * preserves the treatment of omitted members, array holes and signed zero. */
export function sameDocumentJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    a === null ||
    b === null ||
    typeof a !== 'object' ||
    typeof b !== 'object'
  )
    return false;
  return jsonEqual(a, b) || sameCanonical(a, b);
}
