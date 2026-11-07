import { useState } from 'react';
import { useMountEffect } from '@repo/shared/react';

/**
 * Where the editor's chrome is in its entrance:
 *
 * - `pending` — mounted but held back (faded, nudged toward its edge) for the
 *   frame or two it takes the browser to commit that starting pose;
 * - `entering` — released, so each piece transitions into place;
 * - `settled` — done. Nothing about the entrance is left on the DOM, so later
 *   renders, page switches and panel toggles cannot replay it.
 */
export type EditorChromeEntrancePhase = 'pending' | 'entering' | 'settled';

/** The attribute the shell carries while the entrance runs. */
export const EDITOR_CHROME_ENTRANCE_ATTRIBUTE = 'data-editor-chrome-entrance';

/**
 * The attribute each piece of chrome carries to say which edge it enters from.
 * `top` only fades: the titlebar holds the active page tab, whose measured
 * position draws the tab's bridge into the work surface, so it must not move.
 */
export type EditorChromeEdge = 'top' | 'left' | 'right' | 'bottom';

/**
 * The longest piece's delay plus its duration (see `index.css`,
 * `[data-editor-chrome-entrance]`), with a little slack so the attribute goes
 * only after the last transition has finished.
 */
export const EDITOR_CHROME_ENTRANCE_MS = 460;

function prefersReducedMotion(): boolean {
  return (
    globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false
  );
}

function nextFrame(callback: () => void): () => void {
  if (typeof globalThis.requestAnimationFrame !== 'function') {
    const timer = setTimeout(callback, 16);
    return () => clearTimeout(timer);
  }
  const frame = globalThis.requestAnimationFrame(callback);
  return () => globalThis.cancelAnimationFrame(frame);
}

/**
 * The editor chrome's one entrance, played when the editor first mounts — the
 * moment the opening file stops being a loading surface and becomes the
 * editor. The canvas is not part of it: it never moves, so the canvas pane
 * keeps exactly the box the loading surface gave it.
 *
 * Mount-scoped, so it plays once per opened file. Readers who asked for reduced
 * motion get the chrome in place at once.
 */
export function useEditorChromeEntrance(
  skip = false,
): EditorChromeEntrancePhase {
  const [phase, setPhase] = useState<EditorChromeEntrancePhase>(() =>
    skip || prefersReducedMotion() ? 'settled' : 'pending',
  );
  useMountEffect(() => {
    if (skip || prefersReducedMotion()) return;
    let cancelTimer: (() => void) | null = null;
    // Two frames: the first lets the starting pose be committed, the second
    // releases it, so the browser has a "from" to transition out of.
    let cancelFrame = nextFrame(() => {
      cancelFrame = nextFrame(() => {
        setPhase('entering');
        const timer = setTimeout(
          () => setPhase('settled'),
          EDITOR_CHROME_ENTRANCE_MS,
        );
        cancelTimer = () => clearTimeout(timer);
      });
    });
    return () => {
      cancelFrame();
      cancelTimer?.();
    };
  });
  return phase;
}

/** The props the shell spreads to carry the entrance's phase. */
export function editorChromeEntranceProps(phase: EditorChromeEntrancePhase): {
  readonly [EDITOR_CHROME_ENTRANCE_ATTRIBUTE]?: EditorChromeEntrancePhase;
} {
  return phase === 'settled'
    ? {}
    : { [EDITOR_CHROME_ENTRANCE_ATTRIBUTE]: phase };
}
