import { useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { CANVAS_PLACEMENT_CHANGE } from '@/features/editor/core/workspace/observeOpeningPlacement';

/** Keep the portal target and renderer alive when a visible canvas changes pane. */
export function CanvasOutlet({
  outlet,
  cover = false,
  children,
}: {
  outlet: HTMLElement | null;
  cover?: boolean;
  children: ReactNode;
}) {
  const [surface] = useState(() => {
    const element = document.createElement('div');
    element.className = 'absolute inset-0';
    element.dataset.canvasOpening = '';
    if (cover) {
      element.dataset.nativeCanvasCover = '';
      element.style.backgroundColor =
        'var(--native-canvas-reveal, var(--space-pane-background))';
    }
    return element;
  });
  // The destination ref can arrive a commit after the source pane disappears.
  const [started, setStarted] = useState(outlet !== null);
  if (!started && outlet) setStarted(true);

  useLayoutEffect(() => {
    if (!outlet) return;
    outlet.appendChild(surface);
    surface.dispatchEvent(new Event(CANVAS_PLACEMENT_CHANGE));
    return () => surface.remove();
  }, [outlet, surface]);

  return started ? createPortal(children, surface) : null;
}
