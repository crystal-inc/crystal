export interface PointerMove {
  readonly type: "pointerMove";
  readonly origin: "viewport";
  readonly x: number;
  readonly y: number;
  readonly duration: number;
}

export interface PointerDown {
  readonly type: "pointerDown";
  readonly button: 0;
}

export interface PointerUp {
  readonly type: "pointerUp";
  readonly button: 0;
}

export type PointerStep = PointerMove | PointerDown | PointerUp;

export interface InputBinding {
  perform(steps: readonly PointerStep[]): Promise<void>;
}
