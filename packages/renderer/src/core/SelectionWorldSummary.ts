import type { AffineBox, Point } from '@repo/engine/geometry';

/** Fixed-size current world measurement. No scope/member/node retention. */
export interface SelectionWorldSummary {
  readonly box: AffineBox;
  readonly segment?: readonly [Point, Point];
  readonly resize: {
    readonly enabled: boolean;
    readonly visible: boolean;
    readonly handleMask: number;
  };
  readonly rotation: {
    readonly enabled: boolean;
    readonly visible: boolean;
  };
}
