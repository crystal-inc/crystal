import { useState, useCallback, createContext, use } from 'react';
import { clampAnchorToViewport, MANAGER_MODAL_MARGIN } from '../managerModalAnchor';

interface ManagerVisibility {
  open: boolean;
  minimized: boolean;
  anchor: { x: number; y: number } | undefined;
  toggle: (buttonRef: React.RefObject<HTMLElement | null>) => void;
  close: () => void;
  minimize: () => void;
  expand: () => void;
}

const Ctx = createContext<ManagerVisibility | null>(null);
export const VariableManagerVisibilityProvider = Ctx;

export function useVariableManagerVisibility(): ManagerVisibility {
  const ctx = use(Ctx);
  if (!ctx) throw new Error('useVariableManagerVisibility must be used within VariableManagerVisibilityProvider');
  return ctx;
}

/** Creates the visibility state. Use at the provider level. */
export function useVariableManagerVisibilityValue(): ManagerVisibility {
  const [anchor, setAnchor] = useState<{ x: number; y: number } | undefined>();
  const [minimized, setMinimized] = useState(false);

  const toggle = useCallback((buttonRef: React.RefObject<HTMLElement | null>) => {
    if (anchor) {
      if (minimized) setMinimized(false);
      return;
    }
    const rect = buttonRef.current?.getBoundingClientRect();
    if (!rect) return;
    // Prefer just to the right of the trigger, then clamp so the whole modal
    // stays on-screen — a right-edge pop-out would otherwise push it off.
    setAnchor(
      clampAnchorToViewport(
        { x: rect.right + MANAGER_MODAL_MARGIN, y: rect.top },
        { width: window.innerWidth, height: window.innerHeight },
      ),
    );
  }, [anchor, minimized]);

  const close = useCallback(() => {
    setAnchor(undefined);
    setMinimized(false);
  }, []);

  return {
    open: !!anchor,
    minimized,
    anchor,
    toggle,
    close,
    minimize: useCallback(() => setMinimized(true), []),
    expand: useCallback(() => setMinimized(false), []),
  };
}
