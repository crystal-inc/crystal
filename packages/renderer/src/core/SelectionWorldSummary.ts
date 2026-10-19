import type { AffineBox } from '@repo/engine/geometry';

/** Fixed-size current world measurement. No scope/member/node retention. */
export interface SelectionWorldSummary {
  readonly box: AffineBox;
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
