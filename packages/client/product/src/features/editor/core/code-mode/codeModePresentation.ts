import {
  clampPipRect,
  nearestPipAnchor,
  resolvePipRect,
  type PipAnchor,
  type PipBounds,
  type PipRect,
} from './codeModeGeometry';

export type EditorMode = 'design' | 'code';
const EMPTY_RECT: PipRect = { x: 0, y: 0, width: 0, height: 0 };
const sameRect = (a: PipRect, b: PipRect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** Presentation-local ownership: pointer movement never updates the editor shell or document. */
export function createCodeModePresentation() {
  let mode: EditorMode = 'design';
  let rect: PipRect = EMPTY_RECT;
  let bounds: PipBounds = { application: EMPTY_RECT, preview: EMPTY_RECT };
  let size = { width: 300, height: 200 };
  let anchor: PipAnchor = 'preview:bottom-right';
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const place = (next: PipRect) => {
    if (!sameRect(rect, next)) {
      rect = next;
      notify();
    }
  };
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getMode: () => mode,
    getRect: () => rect,
    getBounds: () => bounds,
    setBounds(next: PipBounds) {
      if (
        sameRect(bounds.application, next.application) &&
        sameRect(bounds.preview, next.preview)
      )
        return;
      bounds = next;
      place(resolvePipRect(anchor, bounds, size));
    },
    setMode(next: EditorMode) {
      if (mode !== next) {
        mode = next;
        notify();
      }
    },
    move(position: Pick<PipRect, 'x' | 'y'>) {
      place(clampPipRect({ ...rect, ...position }, bounds.application));
    },
    resize(
      next: Pick<PipRect, 'width' | 'height'>,
      position: Pick<PipRect, 'x' | 'y'>,
    ) {
      size = next;
      place(clampPipRect({ ...next, ...position }, bounds.application));
    },
    park() {
      anchor = nearestPipAnchor(rect, bounds);
      place(resolvePipRect(anchor, bounds, size));
    },
  };
}
export type CodeModePresentation = ReturnType<
  typeof createCodeModePresentation
>;
