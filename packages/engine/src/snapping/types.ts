import type { Bounds, Point } from '../geometry/types';

export type SnapAxis = 'x' | 'y';
export type XKey = 'left' | 'right' | 'centerX';
export type YKey = 'top' | 'bottom' | 'centerY';

export interface SnapLine {
  axis: SnapAxis;
  value: number;
  sourceId: string;
  from: number;
  to: number;
  contacts: readonly Point[];
}
export interface SnapResult {
  x: number;
  y: number;
  guides: SnapLine[];
}
export interface SnapTarget {
  id: string;
  kind: 'object' | 'frame';
  bounds: Bounds;
}
export interface FreeEdges {
  left: boolean;
  right: boolean;
  top: boolean;
  bottom: boolean;
}
export interface SnapConstraints {
  readonly allowedAxes?: readonly SnapAxis[];
  readonly freeEdges?: FreeEdges;
  readonly resizeCoupling?: 'free' | 'uniform';
  readonly minimumSize?: { readonly width: number; readonly height: number };
  /**
   * Also snap a moved box to where its gaps to the nearest neighbours on an
   * axis are equal. Only a move asks for it: a resize or a placement has no
   * box to centre between its neighbours.
   */
  readonly equalSpacing?: boolean;
}
export interface SnapMatch {
  readonly axis: SnapAxis;
  readonly value: number;
  readonly offset: number;
  readonly sourceId: string;
  readonly movingKey: XKey | YKey;
  readonly targetKey: XKey | YKey;
  /**
   * The box's `movingKey` edge lands where its two gaps on `axis` are equal,
   * between `sourceId` and another neighbour: no target edge is aligned, so
   * this relation draws no guide line (`computeEqualSpacing` marks it).
   */
  readonly equalSpacing?: true;
}
export interface SnapCandidate extends SnapMatch {
  readonly delta: number;
  readonly targetKind: SnapTarget['kind'];
}
export interface SnapCornerMatch {
  readonly sourceId: string;
  readonly movingPoint: Point;
  readonly targetPoint: Point;
  readonly dx: number;
  readonly dy: number;
}
export interface SnapDecision {
  readonly dx: number;
  readonly dy: number;
  readonly matches: readonly SnapMatch[];
  readonly corner: SnapCornerMatch | null;
}
export interface ResizeSnapResult {
  bounds: Bounds;
  guides: SnapLine[];
}
export interface ResizeCandidate {
  axis: SnapAxis;
  value: number;
  delta: number;
  movingKey: string;
  sourceId: string;
}
