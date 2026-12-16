import { generateId } from '@repo/shared';
import type { ColorStop, RGBA } from './types';

export interface CreateColorStopOptions {
  readonly id?: string;
  readonly position: number;
  readonly color: RGBA;
}

/** Create a gradient stop with interaction-stable internal identity. */
export function createColorStop(
  options: CreateColorStopOptions,
  idGenerator: () => string = generateId,
): ColorStop {
  return {
    id: options.id ?? idGenerator(),
    position: options.position,
    color: options.color,
  };
}

const clamp01 = (v: number) => (v > 0 ? Math.min(1, v) : 0);

/**
 * Make stops a valid gradient ramp, the shape every renderer and the snapshot
 * validator require: each position and color channel clamped to 0..1 (a
 * non-finite value reads as 0), stops in ascending position order (stable, as
 * the gradient editor orders them), only `id`, `position` and `color` kept, and
 * a fresh id for any stop arriving without one.
 */
export function normalizeColorStops(
  stops: readonly CreateColorStopOptions[],
  idGenerator: () => string = generateId,
): ColorStop[] {
  return stops
    .map(({ id, position, color }) =>
      createColorStop(
        {
          ...(id ? { id } : {}),
          position: clamp01(position),
          color: {
            r: clamp01(color.r),
            g: clamp01(color.g),
            b: clamp01(color.b),
            a: clamp01(color.a),
          },
        },
        idGenerator,
      ),
    )
    .sort((a, b) => a.position - b.position);
}
