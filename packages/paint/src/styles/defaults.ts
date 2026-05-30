import type { Fill, Stroke, RGBA, BlendMode } from '../types';
import { BLACK, WHITE } from '../constants';

/**
 * Build a solid `Fill` from a color. The common shape every importer and
 * factory reaches for when it has an RGBA and wants a fill. `opacity` defaults
 * to 1 and `visible` to true; `blendMode` is omitted unless supplied.
 */
export function solidFill(
  color: RGBA,
  opts?: { opacity?: number; visible?: boolean; blendMode?: BlendMode },
): Fill {
  return {
    paint: { type: 'solid', color },
    opacity: opts?.opacity ?? 1,
    visible: opts?.visible ?? true,
    ...(opts?.blendMode ? { blendMode: opts.blendMode } : {}),
  };
}

export function createDefaultFill(): Fill {
  return {
    paint: { type: 'solid', color: { ...WHITE } },
    opacity: 1,
    visible: true,
  };
}

export function createDefaultStroke(): Stroke {
  return {
    paint: { type: 'solid', color: { ...BLACK } },
    width: 1,
    opacity: 1,
    position: 'center',
    visible: true,
  };
}
