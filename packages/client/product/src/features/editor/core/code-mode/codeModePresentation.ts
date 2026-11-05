import {
  clampPipRect,
  nearestPipAnchor,
  resolvePipRect,
  type PipAnchor,
  type PipBounds,
  type PipRect,
} from './codeModeGeometry';
import type { CodeModeSwapAnimation } from './animateCodeModeSwap';

export type EditorMode = 'design' | 'code';
export type CodeModeScreen = 'canvas' | 'app';
const EMPTY_RECT: PipRect = { x: 0, y: 0, width: 0, height: 0 };
const sameRect = (a: PipRect, b: PipRect) =>
  a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height;

/** Presentation-local ownership: pointer movement never updates the editor shell or document. */
export function createCodeModePresentation(
  animateSwap?: CodeModeSwapAnimation,
) {
  let mode: EditorMode = 'design';
  let mainScreen: CodeModeScreen = 'app';
  let rect: PipRect = EMPTY_RECT;
  let bounds: PipBounds = { application: EMPTY_RECT, preview: EMPTY_RECT };
  let size = { width: 300, height: 200 };
  let anchor: PipAnchor | null = 'preview:bottom-right';
  let transition: { canvas: PipRect; app: PipRect } | null = null;
  let stopAnimation: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const openingRect = (screen: CodeModeScreen) =>
    transition?.[screen] ?? (mainScreen === screen ? bounds.preview : rect);
  const settle = () => {
    transition = null;
    stopAnimation?.();
    stopAnimation = undefined;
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
    getMainScreen: () => mainScreen,
    getCanvasRect: () => openingRect('canvas'),
    // Rendering stays at the full pane size; the opening only presents its pixels.
    getCanvasViewportRect: () => bounds.preview,
    getCanvasTransform() {
      const opening = openingRect('canvas');
      // Cover the opening at any aspect ratio, keeping the rendered centre fixed.
      const scale = Math.max(
        opening.width / Math.max(1, bounds.preview.width),
        opening.height / Math.max(1, bounds.preview.height),
      );
      return {
        scale,
        offsetX: (opening.width - bounds.preview.width * scale) / 2,
        offsetY: (opening.height - bounds.preview.height * scale) / 2,
      };
    },
    getOpeningRect: openingRect,
    isSwitching: () => transition !== null,
    finishTransition() {
      if (!transition) return;
      settle();
      notify();
    },
    swapScreens() {
      if (mode !== 'code') return;
      const from = { canvas: openingRect('canvas'), app: openingRect('app') };
      settle();
      mainScreen = mainScreen === 'app' ? 'canvas' : 'app';
      if (animateSwap) {
        const to = { canvas: openingRect('canvas'), app: openingRect('app') };
        // Identity also retires callbacks from an interrupted or reversed swap.
        let current = from;
        transition = current;
        const cancel = animateSwap((progress) => {
          if (transition !== current) return;
          current = {
            canvas: interpolateRect(from.canvas, to.canvas, progress),
            app: interpolateRect(from.app, to.app, progress),
          };
          transition = progress < 1 ? current : null;
          if (!transition) stopAnimation = undefined;
          notify();
        });
        if (transition) stopAnimation = cancel;
        else cancel();
      }
      notify();
    },
    getRect: () => rect,
    getBounds: () => bounds,
    setBounds(next: PipBounds) {
      if (
        sameRect(bounds.application, next.application) &&
        sameRect(bounds.preview, next.preview)
      )
        return;
      settle();
      bounds = next;
      rect = anchor
        ? resolvePipRect(anchor, bounds, size)
        : clampPipRect({ ...rect, ...size }, bounds.application);
      notify();
    },
    setMode(next: EditorMode) {
      if (mode !== next) {
        settle();
        mode = next;
        notify();
      }
    },
    move(position: Pick<PipRect, 'x' | 'y'>) {
      settle();
      anchor = null;
      place(clampPipRect({ ...rect, ...position }, bounds.application));
    },
    resize(
      next: Pick<PipRect, 'width' | 'height'>,
      position: Pick<PipRect, 'x' | 'y'>,
    ) {
      settle();
      size = next;
      anchor = null;
      place(clampPipRect({ ...next, ...position }, bounds.application));
    },
    park() {
      anchor = nearestPipAnchor(rect, bounds);
      if (anchor) place(resolvePipRect(anchor, bounds, size));
    },
  };
}
export type CodeModePresentation = ReturnType<
  typeof createCodeModePresentation
>;

function interpolateRect(
  from: PipRect,
  to: PipRect,
  progress: number,
): PipRect {
  if (progress >= 1) return to;
  return {
    x: from.x + (to.x - from.x) * progress,
    y: from.y + (to.y - from.y) * progress,
    width: from.width + (to.width - from.width) * progress,
    height: from.height + (to.height - from.height) * progress,
  };
}
