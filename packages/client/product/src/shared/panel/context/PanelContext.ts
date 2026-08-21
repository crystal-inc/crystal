import { createContext, use } from 'react';
import type { PanelSide } from '../geometry';

export interface PanelContextValue {
  state: {
    collapsed: boolean;
    /** Extent along the panel's own axis — width for left/right, height for top/bottom. */
    size: number;
    side: PanelSide;
    offset: number;
    topOffset: number;
  };
  actions: {
    toggle: () => void;
    resize: (size: number) => void;
    /**
     * A continuous resize GESTURE is starting, and has ended.
     *
     * The pointer drag brackets every `resize` it makes with this pair, so a
     * provider whose range depends on the layout can compute that range ONCE,
     * at the start, and hold it for the gesture. A range recomputed per pointer
     * move is measured against a layout the same gesture is producing, and a
     * bound that chases its own drag walks the panel to its minimum without the
     * reader asking for it.
     *
     * Optional, because most providers have a declared range that no gesture
     * can move — `usePanelController` uses only the end signal to flush size
     * persistence. A keyboard resize is a single discrete step rather than a
     * gesture, so it is deliberately NOT bracketed: each press may measure
     * afresh.
     */
    beginResize?: () => void;
    endResize?: () => void;
  };
  meta: {
    /**
     * The range the resize action actually ENFORCES, which is what the handle
     * reports as `aria-valuemin` / `aria-valuemax`.
     *
     * For a panel with a declared range those are the declared numbers. For one
     * whose reach depends on the layout around it, they are the measured bound
     * — a handle that advertised the declared ceiling while the drag stopped
     * somewhere else would be describing a control the reader does not have.
     */
    minSize: number;
    maxSize: number;
  };
}

/** Context for panel collapse state, size, and side. */
export const PanelContext = createContext<PanelContextValue | null>(null);

/** Returns panel state and actions. Throws outside PanelProvider. */
export function usePanelContext(): PanelContextValue {
  const ctx = use(PanelContext);
  if (!ctx)
    throw new Error('Panel.* components must be used within <Panel.Provider>');
  return ctx;
}
