/** Persisted position and header drag handling for the editor devtools window. */

import { useRef, useState, useCallback } from 'react';
import { useMountEffect } from '@repo/shared/react';
import { APP_SHELL_BAR_HEIGHT } from '@/shared/app-shell/metrics';

/** Preferred panel width (px). */
const PANEL_W = 380;
const HEADER_HEIGHT = 32;
const EDGE_INSET = 8;
/** Keep the panel's drag handle below the native window's draggable titlebar. */
export const PANEL_TOP = APP_SHELL_BAR_HEIGHT + 16;
/** localStorage key for the persisted panel position. */
const POS_KEY = 'editor-devtools-pos';

export interface PanelPos {
  x: number;
  y: number;
}

interface PanelBounds {
  width: number;
  viewportHeight: number;
  viewportWidth: number;
}

/** The same geometry determines both the rendered position and each drag. */
function clampPos(x: number, y: number, bounds: PanelBounds): PanelPos {
  const maxX = Math.max(
    EDGE_INSET,
    bounds.viewportWidth - bounds.width - EDGE_INSET,
  );
  const maxY = Math.max(
    EDGE_INSET,
    bounds.viewportHeight - HEADER_HEIGHT - EDGE_INSET,
  );
  const minY = Math.min(PANEL_TOP, maxY);
  return {
    x: Math.min(Math.max(EDGE_INSET, x), maxX),
    y: Math.min(Math.max(minY, y), maxY),
  };
}

/** Read the persisted position; the caller supplies a default below the titlebar. */
function loadPanelPos(): PanelPos | null {
  try {
    const raw = window.localStorage.getItem(POS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PanelPos>;
      if (
        typeof parsed.x === 'number' &&
        Number.isFinite(parsed.x) &&
        typeof parsed.y === 'number' &&
        Number.isFinite(parsed.y)
      ) {
        return { x: parsed.x, y: parsed.y };
      }
    }
  } catch {
    // ignore — fall through to the default corner.
  }
  return null;
}

/** The panel-position view: the current position + the three header drag handlers. */
export interface PanelPositionState {
  pos: PanelPos | null;
  width: number;
  onHeaderPointerDown: (e: React.PointerEvent) => void;
  onHeaderPointerMove: (e: React.PointerEvent) => void;
  onHeaderPointerUp: (e: React.PointerEvent) => void;
}

export function usePanelPosition(): PanelPositionState {
  const [pos, setPos] = useState<PanelPos | null>(null);
  const [viewport, setViewport] = useState<{
    width: number;
    height: number;
  } | null>(null);
  const posRef = useRef<PanelPos | null>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);

  // Load the persisted panel position once on mount (window dims are read here,
  // not during render, so SSR / a 0×0 jsdom window doesn't throw).
  useMountEffect(() => {
    const p = loadPanelPos() ?? {
      x: window.innerWidth - PANEL_W - EDGE_INSET,
      y: PANEL_TOP,
    };
    posRef.current = p;
    setPos(p);
    const updateViewport = () =>
      setViewport({ width: window.innerWidth, height: window.innerHeight });
    updateViewport();
    window.addEventListener('resize', updateViewport);
    return () => window.removeEventListener('resize', updateViewport);
  });

  const width = viewport
    ? Math.min(PANEL_W, Math.max(0, viewport.width - EDGE_INSET * 2))
    : PANEL_W;
  const viewportWidth = viewport?.width ?? PANEL_W + EDGE_INSET * 2;
  const viewportHeight = viewport?.height ?? HEADER_HEIGHT + EDGE_INSET * 2;
  const bounds = { width, viewportWidth, viewportHeight };
  const visiblePos = pos ? clampPos(pos.x, pos.y, bounds) : null;

  // ── Drag the header to reposition ─────────────────────────────────────────
  const onHeaderPointerDown = useCallback(
    (e: React.PointerEvent) => {
      const current = posRef.current ?? { x: EDGE_INSET, y: EDGE_INSET };
      const start = clampPos(current.x, current.y, {
        width,
        viewportWidth,
        viewportHeight,
      });
      dragRef.current = { dx: e.clientX - start.x, dy: e.clientY - start.y };
      (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
    },
    [width, viewportWidth, viewportHeight],
  );

  const onHeaderPointerMove = useCallback(
    (e: React.PointerEvent) => {
      const drag = dragRef.current;
      if (!drag) return;
      const next = clampPos(e.clientX - drag.dx, e.clientY - drag.dy, {
        width,
        viewportWidth,
        viewportHeight,
      });
      posRef.current = next;
      setPos(next);
    },
    [width, viewportWidth, viewportHeight],
  );

  const onHeaderPointerUp = useCallback((e: React.PointerEvent) => {
    if (!dragRef.current) return;
    dragRef.current = null;
    (e.currentTarget as HTMLElement).releasePointerCapture?.(e.pointerId);
    const p = posRef.current;
    if (p) {
      try {
        window.localStorage.setItem(POS_KEY, JSON.stringify(p));
      } catch {
        // ignore — persistence is best-effort.
      }
    }
  }, []);

  return {
    pos: visiblePos,
    width,
    onHeaderPointerDown,
    onHeaderPointerMove,
    onHeaderPointerUp,
  };
}
