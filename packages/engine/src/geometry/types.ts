export interface Point {
  x: number;
  y: number;
}

export interface Bounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ViewportState {
  x: number;
  y: number;
  scale: number;
}

export const DEFAULT_VIEWPORT: ViewportState = {
  x: 0,
  y: 0,
  scale: 1,
};

export interface WorldTransform extends Point {
  rotation: number;
  scaleX: number;
  scaleY: number;
}

export interface TransformSnapshot {
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
}

export type HandlePosition =
  | 'nw'
  | 'n'
  | 'ne'
  | 'e'
  | 'se'
  | 's'
  | 'sw'
  | 'w';

export interface ResizeModifiers {
  shift: boolean;
  alt: boolean;
}

export interface ScaleModifiers {
  shift: boolean;
  alt: boolean;
}
