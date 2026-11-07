import type {
  PipBounds,
  PipRect,
} from '@/shared/picture-in-picture/pipGeometry';
import { createPipPlacement } from '@/shared/picture-in-picture/pipPlacement';
import { codeModeCanvasTransform, PIP_ANCHORS } from './codeModeGeometry';
import type { CodeModeSwapAnimation } from './animateCodeModeSwap';

export type EditorMode = 'design' | 'code';
export type CodeModeScreen = 'canvas' | 'app';

/** Presentation-local ownership: pointer movement never updates the editor shell or document. */
export function createCodeModePresentation(
  animateSwap?: CodeModeSwapAnimation,
) {
  let mode: EditorMode = 'design';
  let mainScreen: CodeModeScreen = 'app';
  let transition: { canvas: PipRect; app: PipRect } | null = null;
  let stopAnimation: (() => void) | undefined;
  const listeners = new Set<() => void>();
  const notify = () => {
    for (const listener of listeners) listener();
  };
  const pip = createPipPlacement({
    anchors: PIP_ANCHORS,
    initialAnchor: 'preview:bottom-right',
    animate: animateSwap,
    notify,
  });
  const openingRect = (screen: CodeModeScreen) =>
    transition?.[screen] ??
    (mainScreen === screen ? pip.getBounds().preview : pip.getOpeningRect());
  const isTucked = (screen: CodeModeScreen) =>
    mainScreen !== screen && !!pip.getTucked() && !pip.isSliding();
  const settle = () => {
    transition = null;
    stopAnimation?.();
    stopAnimation = undefined;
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
    getCanvasViewportRect: () => pip.getBounds().preview,
    getCanvasTransform() {
      return codeModeCanvasTransform(
        openingRect('canvas'),
        pip.getBounds().preview,
      );
    },
    getOpeningRect: openingRect,
    isSwitching: () => transition !== null,
    finishTransition() {
      if (!transition && !pip.isSliding()) return;
      settle();
      pip.settle();
      notify();
    },
    swapScreens() {
      if (mode !== 'code') return;
      pip.settle();
      const from = { canvas: openingRect('canvas'), app: openingRect('app') };
      settle();
      mainScreen = mainScreen === 'app' ? 'canvas' : 'app';
      // An explicit main-pane action can still switch screens while the PiP is tucked.
      if (animateSwap && !pip.getTucked()) {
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
    getRect: pip.getRect,
    getBounds: pip.getBounds,
    getTucked: pip.getTucked,
    getTuckedEdge: () => pip.getTucked()?.edge ?? null,
    movePipHandle: pip.moveHandle,
    dropPipHandle: pip.dropHandle,
    isPipSliding: pip.isSliding,
    isCanvasTucked: () => isTucked('canvas'),
    isAppVisible: () => !isTucked('app'),
    revealPip: pip.reveal,
    setBounds(next: PipBounds) {
      pip.setBounds(next, settle);
    },
    setMode(next: EditorMode) {
      if (mode !== next) {
        settle();
        pip.settle();
        mode = next;
        notify();
      }
    },
    move(position: Pick<PipRect, 'x' | 'y'>) {
      settle();
      pip.move(position);
    },
    resize(
      next: Pick<PipRect, 'width' | 'height'>,
      position: Pick<PipRect, 'x' | 'y'>,
    ) {
      settle();
      pip.resize(next, position);
    },
    park: pip.park,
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
