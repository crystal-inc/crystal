import type { Point } from "./actionTrace.ts";

export interface PointerMove {
  readonly type: "pointerMove";
  readonly origin: "viewport";
  readonly x: number;
  readonly y: number;
  readonly duration: number;
}

/** Left = 0, middle = 1, right = 2 (the W3C pointer button numbering). */
export type PointerButton = 0 | 1 | 2;

export interface PointerDown {
  readonly type: "pointerDown";
  readonly button: PointerButton;
}

export interface PointerUp {
  readonly type: "pointerUp";
  readonly button: PointerButton;
}

/**
 * A protocol-defined hold. The ONLY place a fixed duration is allowed to exist:
 * it is a W3C `pause` action inside an input sequence (double-click gap,
 * long-press hold), never an out-of-band `sleep`.
 */
export interface PointerPause {
  readonly type: "pause";
  readonly duration: number;
}

export type PointerStep = PointerMove | PointerDown | PointerUp | PointerPause;

export interface KeyDown {
  readonly type: "keyDown";
  readonly value: string;
}

export interface KeyUp {
  readonly type: "keyUp";
  readonly value: string;
}

export type KeyStep = KeyDown | KeyUp;

export interface WheelScroll {
  readonly type: "scroll";
  readonly x: number;
  readonly y: number;
  readonly deltaX: number;
  readonly deltaY: number;
  readonly duration: number;
}

export interface PointerInputSource {
  readonly type: "pointer";
  readonly id: string;
  readonly parameters: Readonly<{ pointerType: "mouse" }>;
  readonly actions: readonly PointerStep[];
}

export interface KeyInputSource {
  readonly type: "key";
  readonly id: string;
  readonly actions: readonly KeyStep[];
}

export interface WheelInputSource {
  readonly type: "wheel";
  readonly id: string;
  readonly actions: readonly WheelScroll[];
}

export type InputSource =
  | PointerInputSource
  | KeyInputSource
  | WheelInputSource;

/** A two-finger pinch descriptor. Only a multi-touch binding implements it. */
export interface PinchGesture {
  readonly center: Point;
  readonly scale: number;
}

export interface InputBinding {
  perform(source: InputSource): Promise<void>;
  performControlClick(
    source: PointerInputSource,
    elementId: string,
  ): Promise<void>;
  /**
   * Present only on multi-touch-capable bindings. A mouse-keyboard binding
   * leaves it undefined so `Input.pinch` throws `CapabilityUnavailableError`
   * instead of faking a pinch with mouse input.
   */
  pinch?(gesture: PinchGesture): Promise<void>;
}
