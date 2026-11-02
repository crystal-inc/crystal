import { useLayoutEffect, useMemo } from 'react';
import {
  useFloating,
  useInteractions,
  useDismiss,
  useRole,
  autoUpdate,
  type Placement,
  type UseFloatingReturn,
} from './floating';
import { overlayMiddleware } from './overlayMiddleware';

export interface OverlayVirtualAnchor {
  readonly contextElement?: HTMLElement;
  getBoundingClientRect(): DOMRect;
}

/** An overlay anchor: a live element, a static rect, a raw point, or a virtual reference. */
export type OverlayAnchor =
  | HTMLElement
  | DOMRect
  | { x: number; y: number }
  | OverlayVirtualAnchor;

type Interactions = ReturnType<typeof useInteractions>;

/**
 * Explicit return shape (annotated, not inferred) so the type stays portable —
 * Floating UI's positioning types live in `@floating-ui/react-dom`, which TS
 * can't name across the pnpm symlink layout when inferring.
 */
export interface UseOverlayReturn {
  /** Callback ref for the floating element. Use `ref={setFloating}` directly. */
  setFloating: UseFloatingReturn['refs']['setFloating'];
  floatingStyles: UseFloatingReturn['floatingStyles'];
  context: UseFloatingReturn['context'];
  getReferenceProps: Interactions['getReferenceProps'];
  getFloatingProps: Interactions['getFloatingProps'];
}

export interface UseOverlayOptions {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /**
   * The element / rect / point to anchor against, or `null` for an overlay
   * that is not positioned FROM anything: one whose trigger has not mounted
   * yet, and one that places itself (a centered or free-dragged `Dialog`).
   * Positioning — and with it `autoUpdate` — is skipped for as long as it is
   * `null`, so the rest of the composition (Escape, outside-press, role) is
   * available without an anchor to hang it on.
   * IMPORTANT: pass a STABLE value (an element from state, or a memoised rect) —
   * a fresh object every render (e.g. `triggerEl ?? new DOMRect()`) re-runs the
   * positioning effect each render and loops. Use `null` as the "not ready yet"
   * value, never a throwaway rect.
   */
  anchor: OverlayAnchor | null;
  placement?: Placement;
  role?: 'menu' | 'listbox' | 'dialog' | 'tooltip';
  gap?: number;
  viewportPadding?: number;
  /** Defaults: escapeKey true, outsidePress true. */
  dismiss?: {
    escapeKey?: boolean;
    outsidePress?: boolean | ((event: MouseEvent) => boolean);
  };
}

/**
 * Composition of Floating UI hooks (NOT a reimplementation): positioning via
 * `useFloating` + the shared `overlayMiddleware` preset, plus `useDismiss`
 * (portal- and nesting-aware outside-press + Escape) and `useRole`. Spread the
 * returned `floatingStyles` + `getFloatingProps()` onto your own floating div
 * and attach `refs.setFloating`.
 */
export function useOverlay({
  open,
  onOpenChange,
  anchor,
  placement,
  role = 'dialog',
  gap,
  viewportPadding,
  dismiss,
}: UseOverlayOptions): UseOverlayReturn {
  const middleware = useMemo(
    () => overlayMiddleware({ gap, viewportPadding }),
    [gap, viewportPadding],
  );

  const floating = useFloating({
    open,
    onOpenChange,
    placement,
    middleware,
    whileElementsMounted: autoUpdate,
  });

  const { refs } = floating;

  // Floating UI keeps DOM interaction and positioning references separately.
  // Reconcile both: setReference alone cannot replace an old virtual anchor.
  useLayoutEffect(() => {
    let positionReference: HTMLElement | OverlayVirtualAnchor | null = null;
    if (anchor && 'getBoundingClientRect' in anchor) {
      positionReference = anchor;
    } else if (anchor) {
      const rect =
        anchor instanceof DOMRect
          ? anchor
          : new DOMRect(anchor.x, anchor.y, 0, 0);
      positionReference = { getBoundingClientRect: () => rect };
    }
    const domReference =
      positionReference instanceof HTMLElement
        ? positionReference
        : (positionReference?.contextElement ?? null);
    refs.setReference(domReference);
    refs.setPositionReference(positionReference);
  }, [anchor, refs]);

  const dismissInteraction = useDismiss(floating.context, {
    escapeKey: dismiss?.escapeKey ?? true,
    outsidePress: dismiss?.outsidePress ?? true,
  });
  const roleInteraction = useRole(floating.context, { role });

  const interactions = useInteractions([dismissInteraction, roleInteraction]);

  return {
    setFloating: floating.refs.setFloating,
    floatingStyles: floating.floatingStyles,
    context: floating.context,
    getReferenceProps: interactions.getReferenceProps,
    getFloatingProps: interactions.getFloatingProps,
  };
}
