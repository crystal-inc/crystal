/**
 * Panel position + drag handling for the DEV-only render profiler. Owns the
 * persisted position (localStorage), the viewport clamp, and the header pointer
 * drag. Split out of `RenderProfilerOverlay` so the container stays a thin shell.
 */

import { useRef, useState, useCallback } from 'react';
import { useMountEffect } from '@repo/shared/react';

/** Panel width (px) — used by the drag clamp AND the container's panel style. */
export const PANEL_W = 380;
/** localStorage key for the persisted panel position. */
const POS_KEY = 'render-profiler-pos';

export interface PanelPos {
  x: number;
  y: number;
}

/** Clamp a position so the panel header stays on-screen. */
function clampPos(x: number, y: number): PanelPos {
  const maxX = Math.max(0, window.innerWidth - PANEL_W);
  const maxY = Math.max(0, window.innerHeight - 32);
  return { x: Math.min(Math.max(0, x), maxX), y: Math.min(Math.max(0, y), maxY) };
}

/** Read the persisted panel position; defaults to the top-right corner. */
function loadPanelPos(): PanelPos {
  try {
    const raw = window.localStorage.getItem(POS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PanelPos>;
      if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
        return clampPos(parsed.x, parsed.y);
      }
    }
  } catch {
    // ignore — fall through to the default corner.
  }
  return clampPos(window.innerWidth - PANEL_W - 8, 8);
}

/** The panel-position view: the current position + the three header drag handlers. */
export interface PanelPositionState {
  pos: PanelPos | null;
  onHeaderPointerDown: (e: React.PointerEvent) => void;
  onHeaderPointerMove: (e: React.PointerEvent) => void;
  onHeaderPointerUp: (e: React.PointerEvent) => void;
}

export function usePanelPosition(): PanelPositionState {
  const [pos, setPos] = useState<PanelPos | null>(null);
  const posRef = useRef<PanelPos | null>(null);
  const dragRef = useRef<{ dx: number; dy: number } | null>(null);

  // Load the persisted panel position once on mount (window dims are read here,
  // not during render, so SSR / a 0×0 jsdom window doesn't throw).
  useMountEffect(() => {
    const p = loadPanelPos();
    posRef.current = p;
    setPos(p);
  });

  // ── Drag the header to reposition ─────────────────────────────────────────
  const onHeaderPointerDown = useCallback((e: React.PointerEvent) => {
    const start = posRef.current ?? { x: 0, y: 0 };
    dragRef.current = { dx: e.clientX - start.x, dy: e.clientY - start.y };
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }, []);

  const onHeaderPointerMove = useCallback((e: React.PointerEvent) => {
    const drag = dragRef.current;
    if (!drag) return;
    const next = clampPos(e.clientX - drag.dx, e.clientY - drag.dy);
    posRef.current = next;
    setPos(next);
  }, []);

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

  return { pos, onHeaderPointerDown, onHeaderPointerMove, onHeaderPointerUp };
}
