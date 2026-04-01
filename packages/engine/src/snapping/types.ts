import type { Bounds } from '../geometry/types';

export type SnapAxis = 'x' | 'y';

export interface SnapLine {
  axis: SnapAxis;
  value: number;
  sourceId: string;
}

export interface SnapResult {
  x: number;
  y: number;
  guides: SnapLine[];
}

export interface SnapTarget {
  id: string;
  bounds: Bounds;
}
