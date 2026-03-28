import type { Fill } from './fill';
import type { Stroke } from './stroke';
import { BLACK, WHITE } from '../types/constants';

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
