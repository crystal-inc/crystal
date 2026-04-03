import type { HandlePosition } from '../geometry/types';
import type { FreeEdges } from './types';

export function getFreeEdges(handle: HandlePosition, alt: boolean): FreeEdges {
  let left = handle.includes('w');
  let right = handle.includes('e');
  let top = handle.includes('n');
  let bottom = handle.includes('s');

  if (alt) {
    if (left || right) {
      left = true;
      right = true;
    }
    if (top || bottom) {
      top = true;
      bottom = true;
    }
  }

  return { left, right, top, bottom };
}
