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

export interface FreeEdges {
  left: boolean;
  right: boolean;
  top: boolean;
  bottom: boolean;
}

export interface ResizeSnapResult {
  bounds: Bounds;
  guides: SnapLine[];
}

export type XKey = 'left' | 'right' | 'centerX';
export type YKey = 'top' | 'bottom' | 'centerY';

export interface ResizeCandidate {
  axis: SnapAxis;
  value: number;
  delta: number;
  movingKey: string;
  sourceId: string;
}

export interface SnapCandidate {
  axis: SnapAxis;
  value: number;
  delta: number;
  offset: number;
  sourceId: string;
}
