import type { TransformComponent } from './types';

/**
 * Rounds x, y, width, height to whole integers (pixel snapping).
 * Rotation is left untouched — it's in radians, rounding would break it.
 *
 * Accepts a full or partial transform (from updateComponent partials).
 */
export function roundTransform<T extends Partial<TransformComponent>>(t: T): T {
  const result = { ...t };
  if (result.x !== undefined) result.x = Math.round(result.x);
  if (result.y !== undefined) result.y = Math.round(result.y);
  if (result.width !== undefined) result.width = Math.round(result.width);
  if (result.height !== undefined) result.height = Math.round(result.height);
  return result;
}
