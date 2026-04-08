import type { Bounds } from '../geometry/types';

export interface SnapPoints {
  left: number;
  right: number;
  centerX: number;
  top: number;
  bottom: number;
  centerY: number;
}

export function getSnapPoints(bounds: Bounds): SnapPoints {
  return {
    left: bounds.x,
    right: bounds.x + bounds.width,
    centerX: bounds.x + bounds.width / 2,
    top: bounds.y,
    bottom: bounds.y + bounds.height,
    centerY: bounds.y + bounds.height / 2,
  };
}
