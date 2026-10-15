/** Wire contract between the injected picker bundle (page) and the native browser host. */
export const BRIDGE_HANDLER = 'crystalCapture';

export interface PickedElement {
  name: string;
  tag: string;
  /** e.g. 'main > section:nth-of-type(2) > button' */
  path: string;
  /** Viewport CSS px. */
  rect: { x: number; y: number; width: number; height: number };
}

/** What the picker's action pill asks the editor to do with the selection. */
export type PickerAction = 'insert' | 'copy';

/**
 * page → native (fire-and-forget). Clearing from the pill stays in the page and is
 * reported as `selection: null`; only Insert and Copy cross as an `action`.
 */
export type PickerMessage =
  | { type: 'selection'; selection: PickedElement | null }
  | { type: 'picking'; on: boolean }
  | { type: 'action'; action: PickerAction };

/** What the editor captures from the browser: the whole page or the picked element. */
export type CaptureTarget = 'page' | 'selection';

/** installed as globalThis.__crystalWebCapture inside the content world */
export interface WebCaptureApi {
  setPicking(on: boolean): void;
  clearSelection(): void;
  /** The editor is busy with a capture: the pill shows a spinner and posts nothing. */
  setBusy(on: boolean): void;
}
