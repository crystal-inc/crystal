import type { Point } from './actionTrace.ts';
import type { W3cPointerInputSource } from './encoding/w3c.ts';

/** A two-finger pinch descriptor. Only a multi-touch binding implements it. */
export interface PinchGesture {
  readonly center: Point;
  readonly scale: number;
}

export interface InputBinding {
  perform(source: W3cPointerInputSource): Promise<void>;
  performControlClick(
    source: W3cPointerInputSource,
    elementId: string,
  ): Promise<void>;
  /**
   * Present only on multi-touch-capable bindings. A mouse-keyboard binding
   * leaves it undefined so `Input.pinch` throws `CapabilityUnavailableError`
   * instead of faking a pinch with mouse input.
   */
  pinch?(gesture: PinchGesture): Promise<void>;
}
