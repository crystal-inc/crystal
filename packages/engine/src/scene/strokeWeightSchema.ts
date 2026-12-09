import type { StrokeWeight } from '@repo/paint';
import { parseStrokeWeight } from '@repo/paint';
import { SceneSchemaError } from './errors';

/**
 * Decode + validate a persisted stroke `weight` against the canonical
 * `StrokeWeight` model (every edge finite + non-negative). Throws a typed
 * `SceneSchemaError` on any corrupt value — the engine NEVER produces `NaN` and
 * NEVER silently clamps a corrupt weight. There is no legacy scalar-`width`
 * compatibility path: a bare number is corrupt.
 *
 * Mirrors `decodeCanonicalRadialShape` — the fail-closed decode gate the shadow
 * rebuild runs on every stroke.
 */
export function decodeStrokeWeight(raw: unknown): StrokeWeight {
  const parsed = parseStrokeWeight(raw);
  if (parsed === null) {
    throw new SceneSchemaError({
      kind: 'InvalidStrokeWeight',
      component: 'strokes',
      value: raw,
    });
  }
  return parsed;
}
