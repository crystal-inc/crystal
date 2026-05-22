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

export interface FitBoundsOptions {
  /** Fraction of screen the bounds should occupy. Default 0.8. */
  fillRatio?: number;
  /** Maximum scale; prevents tiny elements from zooming to absurd levels. Default 2. */
  maxScale?: number;
  /** Minimum scale; prevents enormous elements from zooming below 5%. Default 0.05. */
  minScale?: number;
}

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
