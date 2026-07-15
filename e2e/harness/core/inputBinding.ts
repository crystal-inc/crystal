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

export interface KeyDown {
  readonly type: "keyDown";
  readonly value: string;
}

export interface KeyUp {
  readonly type: "keyUp";
  readonly value: string;
}

export type KeyStep = KeyDown | KeyUp;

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

export type InputSource = PointerInputSource | KeyInputSource;

export interface InputBinding {
  perform(source: InputSource): Promise<void>;
  performControlClick(
    source: PointerInputSource,
    elementId: string,
  ): Promise<void>;
}
