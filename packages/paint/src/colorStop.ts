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
