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

/** The longest structural path a picked element carries. */
export const MAX_PICKED_PATH = 512;

/**
 * A selector that matches no element. A path too long to send even as the picked element's own
 * part becomes this, so a capture refuses it rather than widening to the whole page (`''`).
 */
const UNADDRESSABLE_PATH = ':not(*)';

/**
 * The deepest whole parts of a structural path that fit in `max` characters. Leading parts are
 * dropped whole — a part is never cut short, since `div:nth-of-type(3)` sliced to `div` names
 * another element.
 */
export function fitPickedPath(parts: readonly string[], max: number): string {
  let path = '';
  for (let at = parts.length - 1; at >= 0; at--) {
    const next = path ? `${parts[at]} > ${path}` : parts[at]!;
    if (next.length > max) break;
    path = next;
  }
  return path || (parts.length ? UNADDRESSABLE_PATH : '');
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
  /** What the picker would pick under a pointer at viewport CSS px `(x, y)`, or `null`. */
  elementAt(x: number, y: number): PickedElement | null;
}
