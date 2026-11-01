import {
  BEHAVIOR_PARAM_KEY_PATTERN,
  MAX_BEHAVIOR_PARAMS,
} from '../../nodes/behavior';
import type { TwinBehaviorEntry, TwinBehaviorParamValue } from './types';

/** Longest string param value the runtime accepts (a select option is at most 48). */
const MAX_PARAM_STRING_LENGTH = 48;

/**
 * Whether two runtime entries run the same way: same code, node, enabled flag
 * and param/reference values (absent records equal empty ones). The ONE
 * identity the twin and behavior runtime diff entries by — a value edit
 * re-runs the entry with its new `crystal.params` and `crystal.refs`.
 */
export function sameTwinBehaviorEntry(
  a: TwinBehaviorEntry,
  b: TwinBehaviorEntry,
): boolean {
  return (
    a.js === b.js &&
    a.nodeId === b.nodeId &&
    a.enabled === b.enabled &&
    sameValues(a.params, b.params) &&
    sameValues(a.nodeRefs, b.nodeRefs)
  );
}

function sameValues(
  a: TwinBehaviorEntry['params'],
  b: TwinBehaviorEntry['params'],
): boolean {
  const left = a ? Object.keys(a) : [];
  const right = b ? Object.keys(b) : [];
  if (left.length !== right.length) return false;
  return left.every(
    (key) =>
      b !== undefined &&
      Object.prototype.hasOwnProperty.call(b, key) &&
      Object.is(a![key], b[key]),
  );
}

/**
 * Untrusted `params` of a manifest or patch entry: a fresh record of at most
 * `MAX_BEHAVIOR_PARAMS` slug keys, each a finite number, a bounded string or a
 * boolean — or null when the value is not one. Never throws.
 */
export function readTwinBehaviorParams(
  value: unknown,
): Record<string, TwinBehaviorParamValue> | null {
  try {
    if (typeof value !== 'object' || value === null || Array.isArray(value))
      return null;
    const proto: unknown = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return null;
    const keys = Object.keys(value);
    if (keys.length > MAX_BEHAVIOR_PARAMS) return null;
    const out: Record<string, TwinBehaviorParamValue> = {};
    for (const key of keys) {
      if (!BEHAVIOR_PARAM_KEY_PATTERN.test(key)) return null;
      const param: unknown = (value as Record<string, unknown>)[key];
      if (
        (typeof param === 'number' && Number.isFinite(param)) ||
        typeof param === 'boolean' ||
        (typeof param === 'string' && param.length <= MAX_PARAM_STRING_LENGTH)
      )
        out[key] = param;
      else return null;
    }
    return out;
  } catch {
    return null;
  }
}
