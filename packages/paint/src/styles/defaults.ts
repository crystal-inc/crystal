import { generateId } from '@repo/shared/utils/id';
import type { Fill, Stroke } from '../types';
import { BLACK, WHITE } from '../constants';

export function createDefaultFill(): Fill {
  return {
    id: generateId(),
    paint: { type: 'solid', color: { ...WHITE } },
    opacity: 1,
    visible: true,
  };
}

export function createDefaultStroke(): Stroke {
  return {
    id: generateId(),
    paint: { type: 'solid', color: { ...BLACK } },
    width: 1,
    opacity: 1,
    position: 'center',
    visible: true,
  };
}
