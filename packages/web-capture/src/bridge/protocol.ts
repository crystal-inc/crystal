/** Wire contract between the injected capture bundle (page) and the native browser host. */
export const BRIDGE_HANDLER = 'crystalCapture';
export const PICK_SELECTION_KEY = '__crystalPickerSelection';

export interface PickedElement {
  name: string;
  tag: string;
  /** e.g. 'main > section:nth-of-type(2) > button' */
  path: string;
  /** Viewport CSS px. */
  rect: { x: number; y: number; width: number; height: number };
}

/** page → native (fire-and-forget) */
export type PickerMessage =
  | { type: 'selection'; selection: PickedElement | null }
  | { type: 'picking'; on: boolean };

/** page → native (awaits a reply) during capture */
export type HostRequest =
  | { type: 'snapshot'; rect: { x: number; y: number; width: number; height: number } }
  | { type: 'fetch'; url: string };

export type CaptureTarget = 'page' | 'selection';

export type CaptureResponse =
  | { ok: true; layerTree: unknown; warnings: unknown[]; unresolvedAssets: number }
  | {
      ok: false;
      error: 'element-detached' | 'no-selection' | 'limit' | 'failed';
      message: string;
    };

/** installed as globalThis.__crystalWebCapture inside the content world */
export interface WebCaptureApi {
  setPicking(on: boolean): void;
  clearSelection(): void;
  /** JSON.stringify(CaptureResponse) */
  capture(target: CaptureTarget): Promise<string>;
}
