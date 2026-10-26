import type { EndpointComponent } from './types';
import { solidFill, type Fill, type RGBA } from '@repo/paint';

export const DEFAULT_SHAPE_FILL_COLOR = {
  r: 196 / 255,
  g: 196 / 255,
  b: 196 / 255,
  a: 1,
} as const satisfies RGBA;

export function createDefaultShapeFill(): Fill {
  return solidFill(DEFAULT_SHAPE_FILL_COLOR);
}

export function createDefaultEndpoints(): EndpointComponent {
  return { start: 'none', end: 'none' };
}
